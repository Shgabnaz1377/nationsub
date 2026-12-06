/**
 * Where models are downloaded from. This is the ONE place to change if the
 * models are ever served from a self-hosted mirror (Hugging Face can be slow
 * or blocked in some countries). Must end with a slash.
 */
export const MODEL_HOST = 'https://huggingface.co/'

export type Quality = 'fast' | 'better'

export const WHISPER_MODELS: Record<Quality, { id: string; approxMB: number }> = {
  fast: { id: 'onnx-community/whisper-base', approxMB: 150 },
  better: { id: 'onnx-community/whisper-small', approxMB: 480 },
}

export const NLLB_MODEL = { id: 'Xenova/nllb-200-distilled-600M', approxMB: 880 }

export const MAX_MINUTES = 30
export const SAMPLE_RATE = 16000
