import type { RunRequest, WorkerEvent } from './protocol'
import { mockRun } from './mockEngine'

export interface Engine {
  run(req: RunRequest, onEvent: (e: WorkerEvent) => void): void
  /** Stop everything immediately. */
  cancel(): void
}

export function createEngine(): Engine {
  // Smoke tests build with VITE_MOCK_WORKER=1 so CI never downloads models.
  if (import.meta.env.VITE_MOCK_WORKER) return createMockEngine()
  let worker: Worker | null = null
  return {
    run(req, onEvent) {
      worker?.terminate()
      worker = new Worker(new URL('../worker/whisper.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (e: MessageEvent<WorkerEvent>) => onEvent(e.data)
      worker.onerror = (e) => onEvent({ type: 'error', message: e.message || 'Worker failed' })
      worker.postMessage(req, [req.audio.buffer])
    },
    cancel() {
      worker?.terminate()
      worker = null
    },
  }
}

function createMockEngine(): Engine {
  let cancel: (() => void) | null = null
  return {
    run(req, onEvent) {
      cancel?.()
      cancel = mockRun(req, onEvent)
    },
    cancel() {
      cancel?.()
      cancel = null
    },
  }
}
