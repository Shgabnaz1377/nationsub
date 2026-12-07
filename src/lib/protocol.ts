import type { Quality, TranslatorChoice } from './config'
import type { RawChunk } from './segments'

export type Stage = 'loading' | 'listening' | 'translating'

export interface StartRequest {
  type: 'start'
  quality: Quality
  /** language code, or 'auto' (detected on the first window with sound) */
  spoken: string
  /** the user's last choice: used when auto-detection is not sure */
  fallbackSpoken?: string
}

export interface WindowRequest {
  type: 'window'
  index: number
  audioFrom: number
  audio: Float32Array
  keepFrom: number
  keepTo: number
}

export type WorkerRequest = StartRequest | WindowRequest

export interface WindowResult {
  index: number
  spoken: string
  /** absolute times, already limited to the window's own range */
  original: RawChunk[]
}

/** The translator runs in its own worker so it can work on window N while Whisper hears window N+1. */
export interface TranslatorStart {
  type: 'tstart'
  /** translators to try in order; the first that loads and runs is used */
  plan: TranslatorChoice[]
  /** subtitle language code */
  target: string
}

export interface TranslateRequest {
  type: 'translate'
  id: number
  /** spoken language code */
  spoken: string
  /** short pieces (sentences), already glossary-processed */
  texts: string[]
}

export type TranslatorRequest = TranslatorStart | TranslateRequest

export type WorkerEvent =
  | { type: 'device'; device: 'webgpu' | 'wasm' }
  | { type: 'stage'; stage: Stage }
  | { type: 'file'; file: string; loaded: number; total: number; done: boolean }
  | { type: 'ready' }
  /** a model file was found in the cache (hit), kept in it (stored), or the browser refused to keep it (failed) */
  | { type: 'cache'; status: 'hit' | 'stored' | 'failed'; file: string; bytes: number; reason?: string }
  /** lang = the language that will be used; guess = what the model thought; usedFallback = the user's last choice replaced an unsure guess */
  | { type: 'detected'; lang: string; confident: boolean; guess: string; usedFallback: boolean }
  | ({ type: 'windowResult' } & WindowResult)
  | { type: 'translated'; id: number; texts: string[] }
  | { type: 'translatorFallback'; reason: string; from: string; fromKind: 'nllb' | 'gemma'; fromDevice: 'webgpu' | 'wasm'; to: string | null }
  | { type: 'error'; message: string; /** set when no translator could be started */ code?: 'translatorUnavailable' | 'translatorLoadFailed'; reasons?: string[] }
