import type { Engine } from './engine'
import type { WindowResult, WorkerEvent } from './protocol'
import { TranslatorUnavailableError } from './translatorChain'
import { isSilent, keepChunks } from './windows'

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
    /** mock-only: the plan the translator was restarted with after the speech model was released */
    __mockAlonePlan?: string[]
    /** mock-only: the browser refuses to keep the model file in its cache */
    __mockCacheRefused?: boolean
    /** mock-only: the translator cannot start while the speech model is loaded (it works after releaseSpeech) */
    __mockTranslatorNeedsRoom?: boolean
    /** mock-only: the translator can never start */
    __mockTranslatorDead?: boolean
    /** mock-only: the 4th line of every window has no speech under it (the speech detector heard nothing there) */
    __mockNoSpeechLine?: boolean
    /** mock-only: auto-detection hears this language (sure) */
    __mockDetect?: string
    /** mock-only: log of what the engine was asked, in order */
    __mockEvents?: string[]
  }
}

/** Fake worker used only by the Playwright smoke test (VITE_MOCK_WORKER=1). */
export function createMockEngine(): Engine {
  let timers: ReturnType<typeof setTimeout>[] = []
  let rejectors: Array<(e: Error) => void> = []
  let cfg = { spoken: 'en' }
  let translatorTarget = 'en'
  let speechLoaded = false
  const note = (s: string) => (window.__mockEvents ??= []).push(s)
  let emitEvent: (e: WorkerEvent) => void = () => undefined
  const later = <T>(ms: number, fn: () => T) =>
    new Promise<T>((resolve, reject) => {
      rejectors.push(reject)
      timers.push(setTimeout(() => resolve(fn()), ms))
    })
  return {
    async start(req, onEvent) {
      window.__mockLog = []
      window.__mockEvents = []
      speechLoaded = true
      window.__mockTranslateCalls = 0
      const unsure = req.spoken === 'auto' && !!window.__mockUnsure
      cfg = { spoken: req.spoken === 'auto' ? (unsure ? (req.fallbackSpoken ?? 'en') : (window.__mockDetect ?? 'en')) : req.spoken }
      const emit = (emitEvent = (e: WorkerEvent) => onEvent(e))
      emit({ type: 'device', device: 'wasm' })
      emit({ type: 'host', host: 'https://huggingface.co/', failed: [] })
      emit({ type: 'stage', stage: 'loading' })
      await later(100, () => emit({ type: 'file', file: 'mock.onnx', loaded: 50, total: 100, done: false }))
      await later(900, () => emit({ type: 'file', file: 'mock.onnx', loaded: 100, total: 100, done: true }))
      if (req.spoken === 'auto') emit({ type: 'detected', lang: cfg.spoken, confident: !unsure, guess: 'en', usedFallback: unsure && !!req.fallbackSpoken })
      emit(window.__mockCacheRefused
        ? { type: 'cache', status: 'failed', file: 'encoder_model_fp16.onnx', bytes: 1215 * 1048576, reason: 'QuotaExceededError: Quota exceeded' }
        : { type: 'cache', status: 'stored', file: 'encoder_model_fp16.onnx', bytes: 1215 * 1048576 })
      if (window.__mockWorkerError) emit({ type: 'error', message: window.__mockWorkerError })
      emit({ type: 'vad', ok: true })
      emit({ type: 'ready' })
    },
    async process(req) {
      // like the real worker's speech detector: silence never reaches the speech model (and is not in the log)
      if (isSilent(req.audio)) return later<WindowResult>(5, () => ({ index: req.index, spoken: cfg.spoken, original: [], speech: [], noSpeech: true }))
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
      // speech = where the lines are
      const original = window.__mockEmpty ? [] : make('Hello')
      const speech = original
        .filter((c) => !(window.__mockNoSpeechLine && Math.round(c.timestamp[0] - req.keepFrom) === 18))
        .map((c) => ({ start: c.timestamp[0] + 0.3, end: (c.timestamp[1] ?? c.timestamp[0]) - 0.2 }))
      return later<WindowResult>(30, () => ({ index: req.index, spoken: cfg.spoken, original, speech }))
    },
    startTranslator(req) {
      translatorTarget = req.target
    },
    translate(_spoken, texts) {
      window.__mockTranslateCalls = (window.__mockTranslateCalls ?? 0) + 1
      if (window.__mockTranslatorDead || (window.__mockTranslatorNeedsRoom && speechLoaded)) {
        note('translate refused')
        emitEvent({ type: 'translatorFallback', reason: "Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc", from: 'NLLB 4-bit on WebGPU', fromKind: 'nllb', fromDevice: 'webgpu', to: 'NLLB int8 on WASM' })
        return Promise.reject(new TranslatorUnavailableError(["NLLB q4f16 on WebGPU: Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc", "NLLB q8 on WASM: Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc"]))
      }
      note('translate ok')
      return later(40, () => texts.map((t) => `${translatorTarget === 'fa' ? 'سلام' : 'Hello again'} ${t}`))
    },
    releaseSpeech() {
      speechLoaded = false
      note('speech released')
    },
    restartTranslator(plan) {
      window.__mockAlonePlan = plan?.map((c) => `${c.kind}/${c.device}`)
      note('translator restarted')
    },
    cancel() {
      timers.forEach(clearTimeout)
      timers = []
      rejectors.forEach((r) => r(new Error('cancelled')))
      rejectors = []
    },
  }
}
