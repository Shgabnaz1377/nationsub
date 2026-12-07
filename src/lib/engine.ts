import type { StartRequest, WindowRequest, WindowResult, WorkerEvent } from './protocol'
import { createMockEngine } from './mockEngine'

export interface Engine {
  /** Loads the models; resolves when ready. */
  start(req: StartRequest, onEvent: (e: WorkerEvent) => void): Promise<void>
  /** One window at a time. */
  process(req: WindowRequest): Promise<WindowResult>
  /** Stop everything immediately; pending promises reject with 'cancelled'. */
  cancel(): void
}

export function createEngine(): Engine {
  // Smoke tests build with VITE_MOCK_WORKER=1 so CI never downloads models.
  if (import.meta.env.VITE_MOCK_WORKER) return createMockEngine()
  let worker: Worker | null = null
  let pending: { resolve: (r: WindowResult) => void; reject: (e: Error) => void } | null = null
  let ready: { resolve: () => void; reject: (e: Error) => void } | null = null
  const failAll = (m: string) => {
    pending?.reject(new Error(m))
    ready?.reject(new Error(m))
    pending = ready = null
  }
  return {
    start(req, onEvent) {
      worker?.terminate()
      worker = new Worker(new URL('../worker/whisper.worker.ts', import.meta.url), { type: 'module' })
      return new Promise<void>((resolve, reject) => {
        ready = { resolve, reject }
        worker!.onmessage = (e: MessageEvent<WorkerEvent>) => {
          const ev = e.data
          if (ev.type === 'ready') {
            ready?.resolve()
            ready = null
          } else if (ev.type === 'windowResult') {
            pending?.resolve(ev)
            pending = null
          } else if (ev.type === 'error') failAll(ev.message)
          onEvent(ev)
        }
        worker!.onerror = (e) => failAll(e.message || 'Worker failed')
        worker!.postMessage(req)
      })
    },
    process(req) {
      return new Promise<WindowResult>((resolve, reject) => {
        if (!worker) return reject(new Error('cancelled'))
        pending = { resolve, reject }
        worker.postMessage(req, [req.audio.buffer])
      })
    },
    cancel() {
      worker?.terminate()
      worker = null
      failAll('cancelled')
    },
  }
}
