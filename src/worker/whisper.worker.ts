/// <reference lib="webworker" />
import { env, pipeline, Tensor } from '@huggingface/transformers'
import ortWasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortMjs from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url'
import { MODEL_HOST, NLLB_MODEL, SAMPLE_RATE, WHISPER_MODELS } from '../lib/config'
import { LANGUAGES, getLanguage, toNllb, toWhisper } from '../lib/languages'
import type { RunRequest, WorkerEvent } from '../lib/protocol'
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

const device: 'webgpu' | 'wasm' = 'gpu' in navigator ? 'webgpu' : 'wasm'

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

async function loadWhisper(quality: RunRequest['quality']) {
  // The webgpu device only supports full-precision encoders; fall back to WASM + int8 otherwise.
  const dtype =
    device === 'webgpu'
      ? { encoder_model: 'fp32', decoder_model_merged: 'q4' }
      : { encoder_model: 'q8', decoder_model_merged: 'q8' }
  return getPipeline('automatic-speech-recognition', WHISPER_MODELS[quality].id, { device, dtype })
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

async function transcribe(asr: Awaited<ReturnType<typeof loadWhisper>>, audio: Float32Array, lang: string, task: 'transcribe' | 'translate') {
  const total = Math.max(1, Math.ceil(audio.length / SAMPLE_RATE / 20))
  let done = 0
  const out = await asr(audio, {
    language: toWhisper(lang),
    task,
    return_timestamps: true,
    chunk_length_s: 30,
    stride_length_s: 5,
    chunk_callback: () => {
      done++
      post({ type: 'stageProgress', fraction: Math.min(0.99, done / total) })
    },
  })
  return (out.chunks ?? [{ text: out.text, timestamp: [0, audio.length / SAMPLE_RATE] }]) as RawChunk[]
}

async function run(req: RunRequest) {
  post({ type: 'device', device })
  post({ type: 'stage', stage: 'loading' })
  const asr = await loadWhisper(req.quality)

  let spoken = req.spoken
  if (spoken === 'auto') {
    const d = await detectLanguage(asr, req.audio)
    spoken = d.lang
    post({ type: 'detected', lang: d.lang, confident: d.confident })
  }

  post({ type: 'stage', stage: 'listening' })
  const original = await transcribe(asr, req.audio, spoken, 'transcribe')

  let translated: RawChunk[] | null = null
  if (req.target !== spoken) {
    post({ type: 'stage', stage: 'translating' })
    if (req.target === 'en') {
      // Whisper can translate to English itself: no second model needed.
      translated = await transcribe(asr, req.audio, spoken, 'translate')
    } else {
      const nllb = await getPipeline('translation', NLLB_MODEL.id, { device: 'wasm', dtype: 'q8' })
      translated = []
      for (let i = 0; i < original.length; i++) {
        const c = original[i]!
        const r = await nllb(c.text, { src_lang: toNllb(spoken), tgt_lang: toNllb(getLanguage(req.target).code), max_length: 256 })
        translated.push({ text: r[0].translation_text as string, timestamp: c.timestamp })
        post({ type: 'stageProgress', fraction: (i + 1) / original.length })
      }
    }
  }
  post({ type: 'result', spoken, original, translated })
}

self.onmessage = (e: MessageEvent<RunRequest>) => {
  if (e.data.type !== 'run') return
  run(e.data).catch((err: unknown) => post({ type: 'error', message: err instanceof Error ? err.message : String(err) }))
}
