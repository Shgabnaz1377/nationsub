/// <reference lib="webworker" />
import { env, pipeline, Tensor } from '@huggingface/transformers'
import ortWasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortMjs from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url'
import { MODEL_HOST, NLLB_MODEL, SAMPLE_RATE, whisperChoice, type WhisperChoice } from '../lib/config'
import { detectCaps } from '../lib/device'
import { LANGUAGES, getLanguage, toNllb, toWhisper } from '../lib/languages'
import type { StartRequest, WindowRequest, WorkerEvent, WorkerRequest } from '../lib/protocol'
import { keepChunks, shiftChunks } from '../lib/windows'
import type { RawChunk } from '../lib/segments'

env.remoteHost = MODEL_HOST
env.allowLocalModels = false
env.useBrowserCache = true
// transformers.js would fetch the ONNX runtime from a CDN by default. Serve it from
// this site instead, so the only network traffic is the model download.
if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm }

const post = (e: WorkerEvent) => self.postMessage(e)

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
  post({ type: 'device', device })
  return getPipeline('automatic-speech-recognition', choice.id, { device, dtype: choice.dtype })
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

async function start(req: StartRequest) {
  cfg = req
  spoken = req.spoken
  post({ type: 'stage', stage: 'loading' })
  asr = await loadWhisper(req.quality)
  post({ type: 'ready' })
}

async function doWindow(w: WindowRequest) {
  if (!cfg || !asr) throw new Error('worker not started')
  if (spoken === 'auto') {
    // first window that really has sound decides the language
    const d = await detectLanguage(asr, w.audio)
    spoken = d.lang
    post({ type: 'detected', lang: d.lang, confident: d.confident })
  }
  post({ type: 'stage', stage: 'listening' })
  const original = keepChunks(shiftChunks(await transcribe(asr, w.audio, spoken), w.audioFrom), w.keepFrom, w.keepTo)

  let translated: RawChunk[] | null = null
  if (cfg.target !== spoken) {
    post({ type: 'stage', stage: 'translating' })
    const nllb = await getPipeline('translation', NLLB_MODEL.id, { device: 'wasm', dtype: 'q8' })
    translated = []
    for (const c of original) {
      const r = await nllb(c.text, { src_lang: toNllb(spoken), tgt_lang: toNllb(getLanguage(cfg.target).code), max_length: 256, no_repeat_ngram_size: 4 })
      translated.push({ text: r[0].translation_text as string, timestamp: c.timestamp })
    }
  }
  post({ type: 'windowResult', index: w.index, spoken, original, translated })
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const run = e.data.type === 'start' ? start(e.data) : doWindow(e.data)
  run.catch((err: unknown) => post({ type: 'error', message: err instanceof Error ? err.message : String(err) }))
}
