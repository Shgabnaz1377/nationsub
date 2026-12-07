/// <reference lib="webworker" />
import { AutoModelForCausalLM, AutoTokenizer, env, pipeline } from '@huggingface/transformers'
import ortWasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortMjs from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url'
import { MODEL_HOST, type TranslatorChoice } from '../lib/config'
import { revisionOf } from '../lib/mirror'
import { installModelCache } from '../lib/modelCache'
import { getLanguage, toNllb } from '../lib/languages'
import type { TranslateRequest, TranslatorRequest, TranslatorStart, WorkerEvent } from '../lib/protocol'
import { TranslatorUnavailableError, choiceLabel, loadFirstWorking } from '../lib/translatorChain'

env.remoteHost = MODEL_HOST
env.allowLocalModels = false
if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm }

const post = (e: WorkerEvent) => self.postMessage(e)
// models are kept in our own, verified cache (see modelCache.ts); a refused write is reported, not hidden
installModelCache(env, (e) => post({ type: 'cache', status: e.kind, file: e.url.split('/').pop() ?? e.url, bytes: e.bytes, reason: e.kind === 'failed' ? e.reason : undefined }))

/* eslint-disable @typescript-eslint/no-explicit-any */
type Translate = (spoken: string, target: string, texts: string[]) => Promise<string[]>
/** a loaded translator, with a way to free its memory */
interface Loaded {
  translate: Translate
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
  const translate: Translate = async (spoken, target, texts) => {
    const out: string[] = []
    // ONE piece per call. Batched calls (several pieces padded together) make NLLB keep talking after the
    // real translation, in other languages ("Ciao. Pozdro. Witaj. Wir werden..."): measured on the real model
    // in int8 AND full precision (scripts/nllb-lab.mjs). One piece at a time is clean.
    for (const text of texts) {
      const r = await nllb([text], {
        src_lang: toNllb(spoken),
        tgt_lang: toNllb(getLanguage(target).code),
        // the answer may not be much longer than the question (stops runaway "one, two, three, ...")
        max_new_tokens: Math.min(200, Math.ceil(text.split(/\s+/).length * 3.5) + 10),
        no_repeat_ngram_size: 4,
      })
      const first = Array.isArray(r) ? r[0] : r
      out.push(String(first?.translation_text ?? ''))
    }
    return out
  }
  return { translate, dispose: async () => { await nllb.dispose?.() } }
}

/** TranslateGemma: a chat-style translator. One piece at a time (greedy), prompt built by the model's own chat template. */
async function loadGemma(choice: TranslatorChoice): Promise<Loaded> {
  const tokenizer: any = await AutoTokenizer.from_pretrained(choice.id, { revision: revisionOf(choice.id), progress_callback: progressCb })
  const model: any = await AutoModelForCausalLM.from_pretrained(choice.id, { device: choice.device, dtype: choice.dtype as any, revision: revisionOf(choice.id), progress_callback: progressCb })
  const translate: Translate = async (spoken, target, texts) => {
    const out: string[] = []
    for (const text of texts) {
      const inputs = tokenizer.apply_chat_template(
        [{ role: 'user', content: [{ type: 'text', source_lang_code: spoken, target_lang_code: target, text }] }],
        { add_generation_prompt: true, return_dict: true },
      )
      const promptLen: number = inputs.input_ids.dims[1]
      const ids = await model.generate({ ...inputs, max_new_tokens: Math.min(200, Math.ceil(text.split(/\s+/).length * 3.5) + 10), do_sample: false, no_repeat_ngram_size: 4 })
      const gen = ids.slice(null, [promptLen, null])
      out.push(String(tokenizer.batch_decode(gen, { skip_special_tokens: true })[0] ?? '').trim())
    }
    return out
  }
  return { translate, dispose: async () => { await model.dispose?.() } }
}

/**
 * Start the first translator of the plan that loads AND runs. Session creation can fail with out-of-memory
 * ("Can't create a session ... std::bad_alloc") while the speech model is loaded: every failure is reported
 * with its real reason, and the next (lighter) translator is tried.
 */
async function ensure(): Promise<Translate> {
  if (impl) return impl
  if (!cfg) throw new Error('translator not started')
  const { translator } = await loadFirstWorking<Loaded>(cfg.plan, {
    load: (c) => (c.kind === 'gemma' ? loadGemma(c) : loadNllb(c)),
    async smoke(t) {
      // a translator that is created but cannot run (memory runs out on the first real call) is no use either
      const r = await t.translate('en', 'it', ['Hello.'])
      if (!r[0]?.trim()) throw new Error('it returned no text for a test sentence')
    },
    dispose: (t) => t.dispose(),
    onFallback: ({ from, to, reason }) =>
      post({ type: 'translatorFallback', reason, from: choiceLabel(from), fromKind: from.kind, fromDevice: from.device, to: to ? choiceLabel(to) : null }),
  })
  impl = translator.translate
  return impl
}

async function run(req: TranslateRequest) {
  const fn = await ensure()
  const texts = await fn(req.spoken, cfg!.target, req.texts)
  post({ type: 'translated', id: req.id, texts })
}

self.onmessage = (e: MessageEvent<TranslatorRequest>) => {
  if (e.data.type === 'tstart') {
    cfg = e.data
    return
  }
  run(e.data).catch((err: unknown) =>
    post(
      err instanceof TranslatorUnavailableError
        ? { type: 'error', message: err.message, code: 'translatorUnavailable', reasons: err.reasons }
        : { type: 'error', message: err instanceof Error ? err.message : String(err) },
    ),
  )
}
