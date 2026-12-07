import type { Engine } from './engine'
import type { WindowResult, WorkerEvent } from './protocol'
import { keepChunks } from './windows'

declare global {
  interface Window {
    /** mock-only: indexes of the windows the fake worker processed, for the smoke test */
    __mockLog?: number[]
    /** mock-only: how many translate() calls were made */
    __mockTranslateCalls?: number
    /** mock-only: make language auto-detection "not sure" */
    __mockUnsure?: boolean
    /** mock-only: the speech model returns no text at all */
    __mockEmpty?: boolean
    /** mock-only: the worker reports an error event while carrying on */
    __mockWorkerError?: string
  }
}

/** Fake worker used only by the Playwright smoke test (VITE_MOCK_WORKER=1). */
export function createMockEngine(): Engine {
  let timers: ReturnType<typeof setTimeout>[] = []
  let rejectors: Array<(e: Error) => void> = []
  let cfg = { spoken: 'en' }
  let translatorTarget = 'en'
  let emitEvent: (e: WorkerEvent) => void = () => undefined
  const later = <T>(ms: number, fn: () => T) =>
    new Promise<T>((resolve, reject) => {
      rejectors.push(reject)
      timers.push(setTimeout(() => resolve(fn()), ms))
    })
  return {
    async start(req, onEvent) {
      window.__mockLog = []
      window.__mockTranslateCalls = 0
      const unsure = req.spoken === 'auto' && !!window.__mockUnsure
      cfg = { spoken: req.spoken === 'auto' ? (unsure ? (req.fallbackSpoken ?? 'en') : 'en') : req.spoken }
      const emit = (emitEvent = (e: WorkerEvent) => onEvent(e))
      emit({ type: 'device', device: 'wasm' })
      emit({ type: 'stage', stage: 'loading' })
      await later(100, () => emit({ type: 'file', file: 'mock.onnx', loaded: 50, total: 100, done: false }))
      await later(900, () => emit({ type: 'file', file: 'mock.onnx', loaded: 100, total: 100, done: true }))
      if (req.spoken === 'auto') emit({ type: 'detected', lang: cfg.spoken, confident: !unsure, guess: 'en', usedFallback: unsure && !!req.fallbackSpoken })
      if (window.__mockWorkerError) emit({ type: 'error', message: window.__mockWorkerError })
      emit({ type: 'ready' })
    },
    async process(req) {
      window.__mockLog?.push(req.index)
      emitEvent({ type: 'stage', stage: 'listening' })
      // one short line every 6 s of the window's own range, like a quiet film
      const from = req.keepFrom
      const to = Number.isFinite(req.keepTo) ? req.keepTo : req.keepFrom + 26
      const make = (prefix: string) => {
        const chunks = []
        for (let t = from; t + 2 <= to; t += 6) chunks.push({ text: `${prefix} ${req.index}.${Math.round(t)}`, timestamp: [t, t + 2] as [number, number] })
        return keepChunks(chunks, req.keepFrom, req.keepTo)
      }
      return later<WindowResult>(30, () => ({ index: req.index, spoken: cfg.spoken, original: window.__mockEmpty ? [] : make('Hello') }))
    },
    startTranslator(req) {
      translatorTarget = req.target
    },
    translate(_spoken, texts) {
      window.__mockTranslateCalls = (window.__mockTranslateCalls ?? 0) + 1
      return later(40, () => texts.map((t) => `${translatorTarget === 'fa' ? 'سلام' : 'Hello again'} ${t}`))
    },
    cancel() {
      timers.forEach(clearTimeout)
      timers = []
      rejectors.forEach((r) => r(new Error('cancelled')))
      rejectors = []
    },
  }
}
