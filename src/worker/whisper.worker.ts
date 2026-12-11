/// <reference lib="webworker" />
import { AutoModel, env, pipeline, Tensor } from '@huggingface/transformers'
import ortWasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortMjs from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url'
import { MODEL_HOSTS, SAMPLE_RATE, whisperChoice, type WhisperChoice } from '../lib/config'
import { detectCaps } from '../lib/device'
import { pinnedFetch, revisionOf } from '../lib/mirror'
import { hostedFetch } from '../lib/hosts'
import { installModelCache } from '../lib/modelCache'
import { LANGUAGES, toWhisper } from '../lib/languages'
import type { StartRequest, WindowRequest, WorkerEvent, WorkerRequest } from '../lib/protocol'
import { isSilent, keepChunks, shiftChunks } from '../lib/windows'
import { detectSpeech, hasSpeechIn, VAD_MODEL, type VadModel } from '../lib/vad'
import type { SpeechRegion } from '../lib/timing'
import type { RawChunk } from '../lib/segments'

env.remoteHost = MODEL_HOSTS[0]!
env.allowLocalModels = false
// every request for a model file goes to its pinned commit, also the few transformers.js sends to `main` (mirror.ts),
// is tried on the model hosts in order, and is checked against its sha256 (hosts.ts)
// transformers.js would fetch the ONNX runtime from a CDN by default. Serve it from
// this site instead, so the only network traffic is the model download.
if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm }

const post = (e: WorkerEvent) => self.postMessage(e)
env.fetch = pinnedFetch(hostedFetch(env.fetch, MODEL_HOSTS, (h) => post({ type: 'host', ...h })))
// models are kept in our own, verified cache (see modelCache.ts); a refused write is reported, not hidden
installModelCache(env, (e) => post({ type: 'cache', status: e.kind, file: e.url.split('/').pop() ?? e.url, bytes: e.bytes, reason: e.kind === 'failed' ? e.reason : undefined }))

type AnyPipeline = (input: unknown, opts?: Record<string, unknown>) => Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any
const cache = new Map<string, any>() // eslint-disable-line @typescript-eslint/no-explicit-any

let device: 'webgpu' | 'wasm' = 'wasm'

function progressCb(p: { status: string; file?: string; loaded?: number; total?: number }) {
  if (!p.file) return
  if (p.status === 'progress' || p.status === 'initiate' || p.status === 'done') {
    post({
      type: 'file',
      file: p.file,
      loaded: p.loaded ?? 0,
      total: p.total ?? 0,
      done: p.status === 'done',
    })
  }
}

async function getPipeline(task: string, id: string, opts: Record<string, unknown>) {
  const key = `${task}:${id}:${opts.device}`
  let p = cache.get(key)
  if (!p) {
    p = await pipeline(task as 'automatic-speech-recognition', id, { ...opts, progress_callback: progressCb })
    cache.set(key, p)
  }
  return p as AnyPipeline & { model: any; processor: any; tokenizer: any } // eslint-disable-line @typescript-eslint/no-explicit-any
}

async function loadWhisper(quality: StartRequest['quality']) {
  const choice: WhisperChoice = whisperChoice(quality, await detectCaps())
  device = choice.device
  post({ type: 'device', device, model: `${choice.id} ${typeof choice.dtype === 'string' ? choice.dtype : Object.values(choice.dtype).join('+')}` })
  return getPipeline('automatic-speech-recognition', choice.id, { device, dtype: choice.dtype, revision: revisionOf(choice.id) })
}

/**
 * transformers.js does not auto-detect the language (it silently falls back to
 * English), so we do one decoder step on the first 30 s and read the language token.
 */
async function detectLanguage(asr: Awaited<ReturnType<typeof loadWhisper>>, audio: Float32Array) {
  const head = audio.subarray(0, Math.min(audio.length, 30 * SAMPLE_RATE))
  const inputs = await asr.processor(head)
  const gen = asr.model.generation_config
  const sot = gen.decoder_start_token_id as number
  const decoder_input_ids = new Tensor('int64', BigInt64Array.from([BigInt(sot)]), [1, 1])
  const out = await asr.model({ ...inputs, decoder_input_ids })
  const logits = out.logits.data as Float32Array // [1,1,vocab]
  const supported = LANGUAGES.map((l) => ({ code: l.code, id: gen.lang_to_id[`<|${l.code}|>`] as number }))
  let best = supported[0]!
  let bestScore = -Infinity
  let sum = 0
  const scores: number[] = []
  for (const s of supported) {
    const v = logits[s.id] ?? -Infinity
    scores.push(v)
    if (v > bestScore) {
      bestScore = v
      best = s
    }
  }
  for (const v of scores) sum += Math.exp(v - bestScore)
  return { lang: best.code, confident: 1 / sum > 0.6 }
}

async function transcribe(asr: Awaited<ReturnType<typeof loadWhisper>>, audio: Float32Array, lang: string) {
  const out = await asr(audio, {
    language: toWhisper(lang),
    task: 'transcribe',
    return_timestamps: true,
    // stop repetition loops: no 4-token phrase may occur twice in one window
    no_repeat_ngram_size: 4,
    num_beams: 1,
    do_sample: false,
    chunk_length_s: 30,
    stride_length_s: 5,
  })
  return (out.chunks ?? [{ text: out.text, timestamp: [0, audio.length / SAMPLE_RATE] }]) as RawChunk[]
}

let cfg: StartRequest | null = null
let spoken = 'en'
let asr: Awaited<ReturnType<typeof loadWhisper>> | null = null
let vad: VadModel | null = null

/** Silero VAD (2.2 MB, CPU). A failure is reported and the loudness check takes over: never fatal. */
async function loadVad() {
  try {
    const model: any = await AutoModel.from_pretrained(VAD_MODEL.id, { config: { model_type: 'custom' } as any, dtype: 'fp32', device: 'wasm', revision: revisionOf(VAD_MODEL.id), progress_callback: progressCb }) // eslint-disable-line @typescript-eslint/no-explicit-any
    vad = (feeds) => model(feeds)
    post({ type: 'vad', ok: true })
  } catch (e) {
    vad = null
    post({ type: 'vad', ok: false, reason: e instanceof Error ? e.message : String(e) })
  }
}

const tensor = (type: 'float32' | 'int64', data: Float32Array | BigInt64Array, dims: number[]) => new Tensor(type, data, dims)

async function start(req: StartRequest) {
  cfg = req
  spoken = req.spoken
  post({ type: 'stage', stage: 'loading' })
  asr = await loadWhisper(req.quality)
  await loadVad()
  post({ type: 'ready' })
}

async function doWindow(w: WindowRequest) {
  if (!cfg || !asr) throw new Error('worker not started')
  // Is anyone speaking in this window's own part? (VAD; the loudness check when the VAD could not load)
  let speech: SpeechRegion[] | null = null
  if (vad) {
    try {
      speech = await detectSpeech(vad, tensor, w.audio, w.audioFrom)
    } catch (e) {
      vad = null
      post({ type: 'vad', ok: false, reason: e instanceof Error ? e.message : String(e) })
    }
  }
  const noSpeech = speech ? !hasSpeechIn(speech, w.keepFrom, w.keepTo) : isSilent(w.audio)
  if (noSpeech) {
    post({ type: 'windowResult', index: w.index, spoken, original: [], speech, noSpeech: true })
    return
  }
  if (spoken === 'auto') {
    // first window that really has sound decides the language
    const d = await detectLanguage(asr, w.audio)
    // Not sure? Prefer what the user chose last time over a shaky guess (the app also shows a "set it by hand" alert).
    const usedFallback = !d.confident && !!cfg.fallbackSpoken
    spoken = usedFallback ? cfg.fallbackSpoken! : d.lang
    post({ type: 'detected', lang: spoken, confident: d.confident, guess: d.lang, usedFallback })
  }
  post({ type: 'stage', stage: 'listening' })
  const original = keepChunks(shiftChunks(await transcribe(asr, w.audio, spoken), w.audioFrom), w.keepFrom, w.keepTo)

  post({ type: 'windowResult', index: w.index, spoken, original, speech })
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const run = e.data.type === 'start' ? start(e.data) : doWindow(e.data)
  run.catch((err: unknown) => post({ type: 'error', message: err instanceof Error ? err.message : String(err) }))
}
