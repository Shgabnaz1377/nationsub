/**
 * Where models are downloaded from. This is the ONE place to change if the
 * models are ever served from a self-hosted mirror (Hugging Face can be slow
 * or blocked in some countries). Must end with a slash.
 */
export const MODEL_HOST = 'https://huggingface.co/'

/**
 * An optional mirror of the same files (`npm run mirror:restore` layout, e.g. on Cloudflare R2; README "Model mirror").
 * Set at build time from the repository variable MODEL_MIRROR (deploy workflow → VITE_MODEL_MIRROR); empty = none.
 * VITE_MODEL_MIRROR_FIRST=0 tries Hugging Face first. Every file is checked against its sha256 whichever host sends it.
 */
const viteEnv = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {}) as Record<string, string | undefined>
export const MODEL_MIRROR = (viteEnv.VITE_MODEL_MIRROR ?? '').trim()

/** The hosts to try, in order. A mirror must end with a slash (one is added). */
export function modelHosts(hf = MODEL_HOST, mirror = MODEL_MIRROR, mirrorFirst = viteEnv.VITE_MODEL_MIRROR_FIRST !== '0'): string[] {
  if (!mirror) return [hf]
  const m = mirror.endsWith('/') ? mirror : mirror + '/'
  return mirrorFirst ? [m, hf] : [hf, m]
}
export const MODEL_HOSTS = modelHosts()

export type Quality = 'fast' | 'better'

/**
 * Fast (whisper-base) is the default only where it was measured to make at most about 1 word in 4 wrong on FLEURS read
 * speech (docs/eval/accuracy.md): English 10%, Spanish 10%, Italian 18%, Portuguese 19%, Russian 21%, German 23%.
 * French (37%) and Dutch (50%) do much better on Better; elsewhere Fast is weak, and for Tajik, Pashto and Hindi it
 * even writes the wrong alphabet (docs/eval/language-detection.md). Auto-detect gets Better too.
 */
const FAST_IS_FINE = ['en', 'es', 'it', 'pt', 'ru', 'de']
/**
 * Languages whose transcript stayed very poor even on Better without WebGPU (whisper-small, FLEURS character error rate
 * 63–113%): the page says so before the run, so nobody counts on usable subtitles there.
 */
const VERY_WEAK = ['bn', 'ps', 'tg']
export const veryWeak = (spoken: string) => VERY_WEAK.includes(spoken)
export const fastIsFine = (spoken: string) => FAST_IS_FINE.includes(spoken)
export const defaultQuality = (spoken: string): Quality => (FAST_IS_FINE.includes(spoken) ? 'fast' : 'better')

export interface DeviceCaps {
  webgpu: boolean
  /** WebGPU adapter supports half-precision shaders (needed for the large model) */
  f16: boolean
}

export interface WhisperChoice {
  id: string
  dtype: string | Record<string, string>
  /** MB of the files actually requested (read from the Hub, Dec 2026) */
  approxMB: number
  device: 'webgpu' | 'wasm'
}

/**
 * Which Whisper to use. "Better" is the large-v3-turbo model on WebGPU (much stronger
 * for Persian); without WebGPU (or without fp16 shaders) it falls back to whisper-small.
 */
/**
 * Languages where whisper-small was measured to beat large-v3-turbo (docs/eval/accuracy.md): Tajik,
 * 26% of the letters wrong with small, 101% with turbo. Better uses small for them even with WebGPU,
 * when the language is set by hand (auto-detect hears Tajik as Persian anyway).
 */
export const SMALL_BEATS_TURBO = ['tg']

export function whisperChoice(quality: Quality, caps: DeviceCaps, spoken = 'auto'): WhisperChoice {
  if (quality === 'better' && caps.webgpu && caps.f16 && !SMALL_BEATS_TURBO.includes(spoken))
    return {
      id: 'onnx-community/whisper-large-v3-turbo',
      dtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' },
      approxMB: 1608,
      device: 'webgpu',
    }
  if (quality === 'better')
    return caps.webgpu
      ? { id: 'onnx-community/whisper-small', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, approxMB: 586, device: 'webgpu' }
      : { id: 'onnx-community/whisper-small', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, approxMB: 249, device: 'wasm' }
  return caps.webgpu
    ? { id: 'onnx-community/whisper-base', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, approxMB: 206, device: 'webgpu' }
    : { id: 'onnx-community/whisper-base', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, approxMB: 77, device: 'wasm' }
}

export const NLLB_MODEL = { id: 'Xenova/nllb-200-distilled-600M', approxMB: 895 }
/**
 * TranslateGemma 4B. Two builds of the same model:
 *  - q4:    4-bit weights, full-precision (fp32) maths. What Hugging Face's own TranslateGemma WebGPU demo uses.
 *           Needs no fp16 shaders. Tried first.
 *  - q4f16: 4-bit weights, half-precision maths. Smaller, but Gemma 3's activations overflow fp16 on many GPUs:
 *           the answer is NaN, every token is <pad>, and it decodes to "" (the v1.3 "returned no text for a test
 *           sentence", onnxruntime#26732, transformers#36822). Only tried after q4, and only kept if the test
 *           sentence comes back with text.
 */
export const GEMMA_MODEL = { id: 'onnx-community/translategemma-text-4b-it-ONNX', approxMB: 2968, approxMBf16: 2715 }

export type Translator = 'standard' | 'best'

export interface TranslatorChoice {
  kind: 'nllb' | 'gemma'
  id: string
  dtype: string | Record<string, string>
  device: 'webgpu' | 'wasm'
  /** MB of the files actually requested (read from the Hub, Dec 2026) */
  approxMB: number
}

/** The "best translation" model (TranslateGemma q4, fp32 maths) needs WebGPU; fp16 shaders are not required. */
export const bestTranslatorAvailable = (caps: DeviceCaps) => caps.webgpu

/** What failed on this computer before (remembered, so a heavy model is not tried and re-downloaded on every run). */
export interface AvoidList {
  /** the WebGPU NLLB (4-bit) could not start (out of memory) */
  nllbWebgpu?: boolean
  /** TranslateGemma q4 (fp32 maths) could not start */
  gemmaQ4?: boolean
  /** TranslateGemma q4f16 could not start (or answered nothing: fp16 overflow) */
  gemmaQ4f16?: boolean
  /** v1.3 name: only the q4f16 build existed then, so it means gemmaQ4f16 */
  gemma?: boolean
}

/**
 * standard: NLLB-200 distilled 600M, on WebGPU (4-bit, fp16 activations) when possible, else int8 on WASM.
 * best:     TranslateGemma 4B on WebGPU (q4, then q4f16), then NLLB. There is no transformers.js-compatible
 *           quantized NLLB 1.3B/3.3B on the Hub, so this is the strongest model that works.
 *
 * What to try, in order. `withSpeech`: the speech model is still loaded (translation overlaps transcription), so
 * memory is tight: standard = NLLB int8 on the CPU only (the setup that has always worked next to Whisper); best =
 * TranslateGemma only (if it does not fit, the job translates after the transcript, alone). Alone (after the speech model was released) the faster WebGPU one goes first.
 */
export function translatorPlan(translator: Translator, caps: DeviceCaps, avoid: AvoidList = {}, withSpeech = false): TranslatorChoice[] {
  const plan: TranslatorChoice[] = []
  const nllbWasm: TranslatorChoice = { kind: 'nllb', id: NLLB_MODEL.id, dtype: 'q8', device: 'wasm', approxMB: NLLB_MODEL.approxMB } // exactly the v1.1 setup
  if (translator === 'best' && bestTranslatorAvailable(caps)) {
    if (!avoid.gemmaQ4) plan.push({ kind: 'gemma', id: GEMMA_MODEL.id, dtype: 'q4', device: 'webgpu', approxMB: GEMMA_MODEL.approxMB })
    if (caps.f16 && !avoid.gemmaQ4f16 && !avoid.gemma) plan.push({ kind: 'gemma', id: GEMMA_MODEL.id, dtype: 'q4f16', device: 'webgpu', approxMB: GEMMA_MODEL.approxMBf16 })
  }
  if (withSpeech) {
    // Best next to the speech model: only TranslateGemma. If it does not fit beside Whisper, translation waits until
    // the transcript is done and the speech model is released, then TranslateGemma runs alone (the "alone" plan),
    // instead of quietly using NLLB for the whole film.
    if (plan.length) return plan
    plan.push(nllbWasm)
  } else {
    if (caps.webgpu && caps.f16 && !avoid.nllbWebgpu)
      plan.push({ kind: 'nllb', id: NLLB_MODEL.id, dtype: { encoder_model: 'q4f16', decoder_model_merged: 'q4f16' }, device: 'webgpu', approxMB: 1254 })
    plan.push(nllbWasm)
  }
  return plan
}

/** The first translator to try (what the start dialog lists). */
export function translatorChoice(translator: Translator, caps: DeviceCaps, avoid: AvoidList = {}): TranslatorChoice {
  return translatorPlan(translator, caps, avoid, true)[0]!
}


/**
 * Whisper's own "translate" task is NOT used: it produced nonsense and repetition loops.
 * Speech is always transcribed in the spoken language, then translated with NLLB,
 * English included.
 */
export const needsNllb = (spoken: string, target: string) => spoken === 'auto' || spoken !== target

/** Streaming path (Mediabunny): the file is read in pieces, so only the length is limited. */
export const MAX_STREAM_HOURS = 4
/** Fallback path (whole file through decodeAudioData): the old 30 minute cap, plus a size cap. */
export const FALLBACK_MAX_MINUTES = 30
export const FALLBACK_MAX_BYTES = 300 * 1024 * 1024
export const SAMPLE_RATE = 16000
