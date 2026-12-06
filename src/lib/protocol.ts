import type { Quality } from './config'
import type { RawChunk } from './segments'

export type Stage = 'loading' | 'listening' | 'translating'

export interface RunRequest {
  type: 'run'
  audio: Float32Array
  quality: Quality
  /** language code, or 'auto' */
  spoken: string
  /** subtitle language code */
  target: string
}

export type WorkerEvent =
  | { type: 'device'; device: 'webgpu' | 'wasm' }
  | { type: 'stage'; stage: Stage }
  | { type: 'file'; file: string; loaded: number; total: number; done: boolean }
  | { type: 'stageProgress'; fraction: number }
  | { type: 'detected'; lang: string; confident: boolean }
  | { type: 'result'; spoken: string; original: RawChunk[]; translated: RawChunk[] | null }
  | { type: 'error'; message: string }
