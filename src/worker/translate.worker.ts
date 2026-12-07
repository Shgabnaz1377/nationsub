/// <reference lib="webworker" />
import { AutoModelForCausalLM, AutoTokenizer, env, pipeline } from '@huggingface/transformers'
import ortWasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortMjs from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs?url'
import { MODEL_HOST, translatorChoice, type TranslatorChoice } from '../lib/config'
import { detectCaps } from '../lib/device'
import { revisionOf } from '../lib/mirror'
import { getLanguage, toNllb } from '../lib/languages'
import type { TranslateRequest, TranslatorRequest, TranslatorStart, WorkerEvent } from '../lib/protocol'

env.remoteHost = MODEL_HOST
env.allowLocalModels = false
env.useBrowserCache = true
if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = { mjs: ortMjs, wasm: ortWasm }

const post = (e: WorkerEvent) => self.postMessage(e)

/* eslint-disable @typescript-eslint/no-explicit-any */
type Translate = (spoken: string, target: string, texts: string[]) => Promise<string[]>
let cfg: TranslatorStart | null = null
let impl: Translate | null = null

function progressCb(p: { status: string; file?: string; loaded?: number; total?: number }) {
  if (p.file && (p.status === 'progress' || p.status === 'initiate' || p.status === 'done'))
    post({ type: 'file', file: p.file, loaded: p.loaded ?? 0, total: p.total ?? 0, done: p.status === 'done' })
}

async function loadNllb(choice: TranslatorChoice): Promise<Translate> {
  const nllb: any = await pipeline('translation', choice.id, { device: choice.device, dtype: choice.dtype as any, revision: revisionOf(choice.id), progress_callback: progressCb })
  return async (spoken, target, texts) => {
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
}

/** TranslateGemma: a chat-style translator. One piece at a time (greedy), prompt built by the model's own chat template. */
async function loadGemma(choice: TranslatorChoice): Promise<Translate> {
  const tokenizer: any = await AutoTokenizer.from_pretrained(choice.id, { revision: revisionOf(choice.id), progress_callback: progressCb })
  const model: any = await AutoModelForCausalLM.from_pretrained(choice.id, { device: choice.device, dtype: choice.dtype as any, revision: revisionOf(choice.id), progress_callback: progressCb })
  return async (spoken, target, texts) => {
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
}

async function ensure(): Promise<Translate> {
  if (impl) return impl
  if (!cfg) throw new Error('translator not started')
  const caps = await detectCaps()
  const choice = translatorChoice(cfg.translator, caps)
  try {
    impl = choice.kind === 'gemma' ? await loadGemma(choice) : await loadNllb(choice)
  } catch (e) {
    if (choice.kind === 'gemma') {
      // The big model failed to load (memory, network...): carry on with the standard translator.
      post({ type: 'translatorFallback', reason: e instanceof Error ? e.message : String(e) })
      impl = await loadNllb(translatorChoice('standard', caps))
    } else if (choice.device === 'webgpu') {
      impl = await loadNllb(translatorChoice('standard', { webgpu: false, f16: false }))
    } else throw e
  }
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
  run(e.data).catch((err: unknown) => post({ type: 'error', message: err instanceof Error ? err.message : String(err) }))
}
