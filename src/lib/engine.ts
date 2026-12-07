import type { StartRequest, TranslatorStart, WindowRequest, WindowResult, WorkerEvent } from './protocol'
import { createMockEngine } from './mockEngine'
import { TranslatorUnavailableError } from './translatorChain'

export interface Engine {
  /** Speech worker: loads Whisper; resolves when ready. */
  start(req: StartRequest, onEvent: (e: WorkerEvent) => void): Promise<void>
  /** Speech worker: one window at a time. */
  process(req: WindowRequest): Promise<WindowResult>
  /** Translation worker: remembers the settings; the model loads on the first translate(). */
  startTranslator(req: TranslatorStart, onEvent: (e: WorkerEvent) => void): void
  /** Translation worker: translate short pieces (spoken language -> subtitle language). */
  translate(spoken: string, texts: string[]): Promise<string[]>
  /** Free the speech model's memory (ends the speech worker). Used when speech and translation do not fit together. */
  releaseSpeech(): void
  /** Start the translation worker afresh on the next translate() (clean memory), keeping its settings. */
  restartTranslator(): void
  /** Stop everything immediately; pending promises reject with 'cancelled'. */
  cancel(): void
}

type Deferred<T> = { resolve: (v: T) => void; reject: (e: Error) => void }

export function createEngine(): Engine {
  // Smoke tests build with VITE_MOCK_WORKER=1 so CI never downloads models.
  if (import.meta.env.VITE_MOCK_WORKER) return createMockEngine()
  let asr: Worker | null = null
  let tr: Worker | null = null
  let pending: Deferred<WindowResult> | null = null
  let ready: Deferred<void> | null = null
  const translations = new Map<number, Deferred<string[]>>()
  let nextId = 1
  let cfg: { req: TranslatorStart; onEvent: (e: WorkerEvent) => void } | null = null

  const failAll = (m: string) => {
    pending?.reject(new Error(m))
    ready?.reject(new Error(m))
    pending = ready = null
    translations.forEach((d) => d.reject(new Error(m)))
    translations.clear()
  }
  const startTranslatorWorker = () => {
    if (tr || !cfg) return
    const { req, onEvent } = cfg
    tr = new Worker(new URL('../worker/translate.worker.ts', import.meta.url), { type: 'module' })
    tr.onmessage = (e: MessageEvent<WorkerEvent>) => {
      const ev = e.data
      if (ev.type === 'translated') {
        translations.get(ev.id)?.resolve(ev.texts)
        translations.delete(ev.id)
      } else if (ev.type === 'error') {
        if (ev.code === 'translatorUnavailable') {
          // not a crash: no translator fits. Only the pending translations fail, with the real reasons.
          const err = new TranslatorUnavailableError(ev.reasons ?? [ev.message])
          translations.forEach((d) => d.reject(err))
          translations.clear()
        } else failAll(ev.message)
      }
      onEvent(ev)
    }
    tr.onerror = (e) => failAll(e.message || 'Translation worker failed')
    tr.postMessage(req)
  }
  return {
    start(req, onEvent) {
      asr?.terminate()
      asr = new Worker(new URL('../worker/whisper.worker.ts', import.meta.url), { type: 'module' })
      return new Promise<void>((resolve, reject) => {
        ready = { resolve, reject }
        asr!.onmessage = (e: MessageEvent<WorkerEvent>) => {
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
        asr!.onerror = (e) => failAll(e.message || 'Worker failed')
        asr!.postMessage(req)
      })
    },
    process(req) {
      return new Promise<WindowResult>((resolve, reject) => {
        if (!asr) return reject(new Error('cancelled'))
        pending = { resolve, reject }
        asr.postMessage(req, [req.audio.buffer])
      })
    },
    startTranslator(req, onEvent) {
      tr?.terminate()
      tr = null
      cfg = { req, onEvent }
    },
    translate(spoken, texts) {
      return new Promise<string[]>((resolve, reject) => {
        startTranslatorWorker()
        if (!tr) return reject(new Error('cancelled'))
        const id = nextId++
        translations.set(id, { resolve, reject })
        tr.postMessage({ type: 'translate', id, spoken, texts })
      })
    },
    releaseSpeech() {
      asr?.terminate()
      asr = null
      pending?.reject(new Error('cancelled'))
      pending = null
    },
    restartTranslator() {
      tr?.terminate()
      tr = null
      translations.forEach((d) => d.reject(new Error('cancelled')))
      translations.clear()
    },
    cancel() {
      asr?.terminate()
      tr?.terminate()
      asr = tr = null
      cfg = null
      failAll('cancelled')
    },
  }
}
