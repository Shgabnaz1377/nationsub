/**
 * Where models are downloaded from. This is the ONE place to change if the
 * models are ever served from a self-hosted mirror (Hugging Face can be slow
 * or blocked in some countries). Must end with a slash.
 */
export const MODEL_HOST = 'https://huggingface.co/'

export type Quality = 'fast' | 'better'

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
export function whisperChoice(quality: Quality, caps: DeviceCaps): WhisperChoice {
  if (quality === 'better' && caps.webgpu && caps.f16)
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
