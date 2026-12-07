import type { Engine } from './engine'
import type { WindowResult, WorkerEvent } from './protocol'
import { keepChunks } from './windows'

declare global {
  interface Window {
    /** mock-only: indexes of the windows the fake worker processed, for the smoke test */
    __mockLog?: number[]
  }
}

/** Fake worker used only by the Playwright smoke test (VITE_MOCK_WORKER=1). */
export function createMockEngine(): Engine {
  let timers: ReturnType<typeof setTimeout>[] = []
  let rejectors: Array<(e: Error) => void> = []
  let cfg = { spoken: 'en', target: 'en' }
  let emitEvent: (e: WorkerEvent) => void = () => undefined
  const later = <T>(ms: number, fn: () => T) =>
    new Promise<T>((resolve, reject) => {
      rejectors.push(reject)
      timers.push(setTimeout(() => resolve(fn()), ms))
    })
  return {
    async start(req, onEvent) {
      window.__mockLog = []
      cfg = { spoken: req.spoken === 'auto' ? 'en' : req.spoken, target: req.target }
      const emit = (emitEvent = (e: WorkerEvent) => onEvent(e))
      emit({ type: 'device', device: 'wasm' })
      emit({ type: 'stage', stage: 'loading' })
      await later(100, () => emit({ type: 'file', file: 'mock.onnx', loaded: 50, total: 100, done: false }))
      await later(900, () => emit({ type: 'file', file: 'mock.onnx', loaded: 100, total: 100, done: true }))
      if (req.spoken === 'auto') emit({ type: 'detected', lang: cfg.spoken, confident: true })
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
      const translated = cfg.target === cfg.spoken ? null : make(cfg.target === 'fa' ? 'سلام' : 'Hello again')
      return later<WindowResult>(30, () => ({
        index: req.index,
        spoken: cfg.spoken,
        original: make('Hello'),
        translated,
      }))
    },
    cancel() {
      timers.forEach(clearTimeout)
      timers = []
      rejectors.forEach((r) => r(new Error('cancelled')))
      rejectors = []
    },
  }
}
