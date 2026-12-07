/**
 * Where models are downloaded from. This is the ONE place to change if the
 * models are ever served from a self-hosted mirror (Hugging Face can be slow
 * or blocked in some countries). Must end with a slash.
 */
export const MODEL_HOST = 'https://huggingface.co/'

export type Quality = 'fast' | 'better'

/** Sizes in MB of the files actually requested (checked on the Hub, Dec 2026). */
export const WHISPER_MODELS: Record<Quality, { id: string; approxMB: { wasm: number; webgpu: number } }> = {
  fast: { id: 'onnx-community/whisper-base', approxMB: { wasm: 77, webgpu: 206 } },
  better: { id: 'onnx-community/whisper-small', approxMB: { wasm: 249, webgpu: 586 } },
}

export const NLLB_MODEL = { id: 'Xenova/nllb-200-distilled-600M', approxMB: 895 }

export const MAX_MINUTES = 30
export const SAMPLE_RATE = 16000
