import type { StartRequest, TranslatorStart, WindowRequest, WindowResult, WorkerEvent } from './protocol'
import { createMockEngine } from './mockEngine'
import type { TranslatorChoice } from './config'
import { Ladder, choiceLabel } from './translatorChain'
import type { ContextLine } from './contextPlan'

export interface Engine {
  /** Speech worker: loads Whisper; resolves when ready. */
  start(req: StartRequest, onEvent: (e: WorkerEvent) => void): Promise<void>
  /** Speech worker: one window at a time. */
  process(req: WindowRequest): Promise<WindowResult>
  /** Translation worker: remembers the settings; the model loads on the first translate(). */
  startTranslator(req: TranslatorStart, onEvent: (e: WorkerEvent) => void): void
  /** Translation worker: translate sentences in order (spoken language -> subtitle language); `context` = the lines just before. */
  translate(spoken: string, texts: string[], context?: ContextLine[]): Promise<string[]>
  /** Free the speech model's memory (ends the speech worker). Used when speech and translation do not fit together. */
  releaseSpeech(): void
  /** Start the translation worker afresh on the next translate() (clean memory), optionally with another plan. */
  restartTranslator(plan?: TranslatorChoice[]): void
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
  /** what was asked and not answered yet: re-sent to the next translator when one fails to start */
  const asked = new Map<number, { spoken: string; texts: string[]; context?: ContextLine[] }>()
  let ladder: Ladder | null = null
  let nextId = 1
  let cfg: { req: TranslatorStart; onEvent: (e: WorkerEvent) => void } | null = null

  const failAll = (m: string) => {
    pending?.reject(new Error(m))
    ready?.reject(new Error(m))
    pending = ready = null
    translations.forEach((d) => d.reject(new Error(m)))
    translations.clear()
    asked.clear()
  }
  const startTranslatorWorker = () => {
    if (tr || !cfg || !ladder?.current) return
    const { req, onEvent } = cfg
    const lad = ladder
    const worker = new Worker(new URL('../worker/translate.worker.ts', import.meta.url), { type: 'module' })
    tr = worker
    worker.onmessage = (e: MessageEvent<WorkerEvent>) => {
      if (tr !== worker) return // a worker already thrown away
      const ev = e.data
      if (ev.type === 'translated') {
        translations.get(ev.id)?.resolve(ev.texts)
        translations.delete(ev.id)
        asked.delete(ev.id)
      } else if (ev.type === 'error' && ev.code === 'translatorLoadFailed') {
        // This candidate could not start. Throw its worker away (its memory heap would stay big) and try the next
        // one in a brand new worker; the pieces still waiting are sent again.
        const { from, to } = lad.fail(ev.reasons?.[0] ?? ev.message)
        worker.terminate()
        if (tr === worker) tr = null
        onEvent({ type: 'translatorFallback', reason: ev.reasons?.[0] ?? ev.message, from: choiceLabel(from), fromKind: from.kind, fromDevice: from.device, fromDtype: typeof from.dtype === 'string' ? from.dtype : undefined, to: to ? choiceLabel(to) : null })
        if (lad.exhausted) {
          const err = lad.error()
          translations.forEach((d) => d.reject(err))
          translations.clear()
          asked.clear()
        } else {
          startTranslatorWorker()
          asked.forEach((a, id) => tr?.postMessage({ type: 'translate', id, spoken: a.spoken, texts: a.texts, context: a.context }))
        }
        return
      } else if (ev.type === 'error') failAll(ev.message)
      onEvent(ev)
    }
    worker.onerror = (e) => failAll(e.message || 'Translation worker failed')
    worker.postMessage({ ...req, plan: [lad.current] })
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
      ladder = new Ladder(req.plan)
    },
    translate(spoken, texts, context) {
      return new Promise<string[]>((resolve, reject) => {
        if (ladder?.exhausted) return reject(ladder.error()) // nothing can start here: say so at once, with the reasons
        startTranslatorWorker()
        if (!tr) return reject(new Error('cancelled'))
        const id = nextId++
        translations.set(id, { resolve, reject })
        asked.set(id, { spoken, texts, context })
        tr.postMessage({ type: 'translate', id, spoken, texts, context })
      })
    },
    releaseSpeech() {
      asr?.terminate()
      asr = null
      pending?.reject(new Error('cancelled'))
      pending = null
    },
    restartTranslator(plan) {
      tr?.terminate()
      tr = null
      translations.forEach((d) => d.reject(new Error('cancelled')))
      translations.clear()
      asked.clear()
      if (cfg && plan) cfg = { ...cfg, req: { ...cfg.req, plan } }
      if (cfg) ladder = new Ladder(cfg.req.plan)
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
