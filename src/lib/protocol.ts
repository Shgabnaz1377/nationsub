import type { Quality } from './config'
import type { RawChunk } from './segments'

export type Stage = 'loading' | 'listening' | 'translating'

export interface StartRequest {
  type: 'start'
  quality: Quality
  /** language code, or 'auto' (detected on the first window with sound) */
  spoken: string
  /** subtitle language code */
  target: string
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
  translated: RawChunk[] | null
}

export type WorkerEvent =
  | { type: 'device'; device: 'webgpu' | 'wasm' }
  | { type: 'stage'; stage: Stage }
  | { type: 'file'; file: string; loaded: number; total: number; done: boolean }
  | { type: 'ready' }
  | { type: 'detected'; lang: string; confident: boolean }
  | ({ type: 'windowResult' } & WindowResult)
  | { type: 'error'; message: string }
