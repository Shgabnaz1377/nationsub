/// <reference lib="webworker" />
import { AutoModelForCausalLM, AutoTokenizer, env, pipeline } from '@huggingface/transformers'
import ortWasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortMjs from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url'
import { MODEL_HOSTS, type TranslatorChoice } from '../lib/config'
import { pinnedFetch, revisionOf } from '../lib/mirror'
import { hostedFetch } from '../lib/hosts'
import { installModelCache } from '../lib/modelCache'
import { gemmaTranslate, nllbTranslate, type Translate } from '../lib/translators'
import type { TranslateRequest, TranslatorRequest, TranslatorStart, WorkerEvent } from '../lib/protocol'

env.remoteHost = MODEL_HOSTS[0]!
env.allowLocalModels = false
// every request for a model file goes to its pinned commit, also the few transformers.js sends to `main` (mirror.ts),
// is tried on the model hosts in order, and is checked against its sha256 (hosts.ts)
if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm }

const post = (e: WorkerEvent) => self.postMessage(e)
env.fetch = pinnedFetch(hostedFetch(env.fetch, MODEL_HOSTS, (h) => post({ type: 'host', ...h })))
// models are kept in our own, verified cache (see modelCache.ts); a refused write is reported, not hidden
installModelCache(env, (e) => post({ type: 'cache', status: e.kind, file: e.url.split('/').pop() ?? e.url, bytes: e.bytes, reason: e.kind === 'failed' ? e.reason : undefined }))

/* eslint-disable @typescript-eslint/no-explicit-any */
/** a loaded translator, with a way to free its memory */
interface Loaded {
  translate: Translate
  /** the start-up check: must return text (TranslateGemma: else the reason, e.g. fp16 overflow) */
  probe: () => Promise<string>
  dispose(): Promise<void>
}
let cfg: TranslatorStart | null = null
let impl: Translate | null = null

function progressCb(p: { status: string; file?: string; loaded?: number; total?: number }) {
  if (p.file && (p.status === 'progress' || p.status === 'initiate' || p.status === 'done'))
    post({ type: 'file', file: p.file, loaded: p.loaded ?? 0, total: p.total ?? 0, done: p.status === 'done' })
}

async function loadNllb(choice: TranslatorChoice): Promise<Loaded> {
  const nllb: any = await pipeline('translation', choice.id, { device: choice.device, dtype: choice.dtype as any, revision: revisionOf(choice.id), progress_callback: progressCb })
  const translate = nllbTranslate(nllb)
  return { translate, probe: async () => (await translate('en', 'it', ['Hello.']))[0] ?? '', dispose: async () => { await nllb.dispose?.() } }
}

/** TranslateGemma: its own chat template, whole sentences, previous lines as context (src/lib/translators.ts). */
async function loadGemma(choice: TranslatorChoice): Promise<Loaded> {
  const tokenizer: any = await AutoTokenizer.from_pretrained(choice.id, { revision: revisionOf(choice.id), progress_callback: progressCb })
  const model: any = await AutoModelForCausalLM.from_pretrained(choice.id, { device: choice.device, dtype: choice.dtype as any, revision: revisionOf(choice.id), progress_callback: progressCb })
  const strict = gemmaTranslate(tokenizer, model, { throwOnEmpty: true })
  return {
    translate: gemmaTranslate(tokenizer, model),
    probe: async () => (await strict('en', 'it', ['Hello, how are you?']))[0] ?? '',
    dispose: async () => { await model.dispose?.() },
  }
}

/** What is known about memory when something fails to start (Chrome only): helps to tell "no room" from other causes. */
function memoryNote(): string {
  const m = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory
  const dm = (navigator as unknown as { deviceMemory?: number }).deviceMemory
  return [m ? `JS heap ${Math.round(m.usedJSHeapSize / 1048576)} of ${Math.round(m.jsHeapSizeLimit / 1048576)} MB` : '', dm ? `device memory ${dm} GB` : ''].filter(Boolean).join(', ')
}

/** Why the one translator of this worker could not start; the app then starts the next candidate in a NEW worker. */
let failed: string | null = null

/**
 * This worker loads exactly ONE translator (plan[0]) and runs a test sentence. If that fails (e.g. "Can't create a
 * session ... std::bad_alloc") the worker only reports the real reason: a WebAssembly heap never shrinks, so the
 * app throws this worker away and tries the next candidate in a fresh one.
 */
let starting: Promise<Translate> | null = null
function ensure(): Promise<Translate> {
  return (starting ??= start())
}
async function start(): Promise<Translate> {
  if (impl) return impl
  if (!cfg) throw new Error('translator not started')
  if (failed) throw new LoadFailed(failed)
  const choice = cfg.plan[0]!
  let loaded: Loaded | undefined
  try {
    loaded = choice.kind === 'gemma' ? await loadGemma(choice) : await loadNllb(choice)
    const r = await loaded.probe()
    if (!r.trim()) throw new Error('it returned no text for a test sentence')
  } catch (e) {
    const note = memoryNote()
    failed = (e instanceof Error ? e.message : String(e)) + (note ? ` (${note})` : '')
    await loaded?.dispose().catch(() => undefined)
    throw new LoadFailed(failed)
  }
  impl = loaded.translate
  post({ type: 'translatorReady', model: `${choice.id} ${typeof choice.dtype === 'string' ? choice.dtype : Object.values(choice.dtype).join('+')} ${choice.device}` })
  return impl
}

class LoadFailed extends Error {}

async function run(req: TranslateRequest) {
  const fn = await ensure()
  const texts = await fn(req.spoken, cfg!.target, req.texts, req.context ?? [])
  post({ type: 'translated', id: req.id, texts })
}

self.onmessage = (e: MessageEvent<TranslatorRequest>) => {
  if (e.data.type === 'tstart') {
    cfg = e.data
    return
  }
  run(e.data).catch((err: unknown) =>
    post(
      err instanceof LoadFailed
        ? { type: 'error', message: err.message, code: 'translatorLoadFailed', reasons: [err.message] }
        : { type: 'error', message: err instanceof Error ? err.message : String(err) },
    ),
  )
}
