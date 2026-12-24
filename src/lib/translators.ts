/**
 * The on-device translators, given an already loaded model. Shared by the translation worker (browser) and the
 * lab script (Node), so the lab measures exactly what the app runs.
 */
import type { ContextLine } from './contextPlan'
import { recentContext } from './contextPlan'
import { getLanguage, toNllb } from './languages'
import { cleanGemmaOutput, gemmaMessages, gemmaSource, maxNewTokens, nllbPieces, sourceUnits } from './onDevice'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Translate pieces in order; `context` = the lines just before the first piece (source + translation). */
export type Translate = (spoken: string, target: string, texts: string[], context?: ContextLine[]) => Promise<string[]>

/** How many previous lines TranslateGemma sees (more = slower prompt, little gain after 3). */
export const GEMMA_CONTEXT_LINES = 3

/** NLLB: no context possible. Colloquial Persian rewritten, then ONE sentence per call (batches produce junk). */
export function nllbTranslate(nllb: any): Translate {
  return async (spoken, target, texts) => {
    const out: string[] = []
    for (const text of texts) {
      const parts: string[] = []
      for (const piece of nllbPieces(text, spoken)) {
        const r = await nllb([piece], {
          src_lang: toNllb(spoken),
          tgt_lang: toNllb(getLanguage(target).code),
          max_new_tokens: Math.min(200, Math.ceil(sourceUnits(piece) * 3.5) + 10),
          no_repeat_ngram_size: 4,
        })
        const first = Array.isArray(r) ? r[0] : r
        parts.push(String(first?.translation_text ?? '').trim())
      }
      out.push(parts.filter(Boolean).join(' '))
    }
    return out
  }
}

/** Thrown when TranslateGemma's answer holds no text at all: the decoded tokens explain why. */
export class EmptyOutputError extends Error {}

/**
 * Describe an answer that decoded to nothing. Only special tokens (<pad> over and over) is what a model gives
 * when its numbers overflowed to NaN in half precision (fp16) on the GPU: every score is NaN and the first
 * token (<pad>, id 0) wins.
 */
export function explainEmpty(ids: number[], decodedWithSpecials: string): string {
  const shown = decodedWithSpecials.slice(0, 80)
  if (ids.length > 0 && ids.every((i) => i === 0))
    return `it returned only padding tokens (${ids.length} × <pad>): the GPU's half-precision (fp16) maths overflowed; the full-precision build is tried next`
  if (ids.length === 0) return 'it returned no tokens at all'
  return `it returned no text, only special tokens: ${JSON.stringify(shown)} (ids ${ids.slice(0, 8).join(',')})`
}

/**
 * TranslateGemma: its own chat template (see onDevice.gemmaMessages), greedy, whole sentence at a time, with the
 * previous lines as earlier turns. The worker's own translations are added to the context as it goes.
 * `throwOnEmpty`: the start-up test sentence must come back with text (else EmptyOutputError says why).
 */
export function gemmaTranslate(tokenizer: any, model: any, opts: { contextLines?: number; throwOnEmpty?: boolean; prepare?: (text: string, lang: string) => string } = {}): Translate {
  const contextLines = opts.contextLines ?? GEMMA_CONTEXT_LINES
  const prep = opts.prepare ?? gemmaSource
  return async (spoken, target, texts, context = []) => {
    const out: string[] = []
    const history = [...context]
    for (const text of texts) {
      const src = prep(text, spoken)
      const inputs = tokenizer.apply_chat_template(gemmaMessages(src, spoken, target, recentContext(history, contextLines).map((c) => ({ source: prep(c.source, spoken), target: c.target }))), {
        add_generation_prompt: true,
        return_dict: true,
      })
      const promptLen: number = inputs.input_ids.dims[1]
      const ids = await model.generate({ ...inputs, max_new_tokens: maxNewTokens(src), do_sample: false, repetition_penalty: 1.05, eos_token_id: [1, 106] })
      const gen = ids.slice(null, [promptLen, null])
      const text1 = cleanGemmaOutput(String(tokenizer.batch_decode(gen, { skip_special_tokens: true })[0] ?? ''))
      if (!text1 && opts.throwOnEmpty) {
        const raw: number[] = Array.from(gen.data as ArrayLike<bigint | number>, (x) => Number(x))
        throw new EmptyOutputError(explainEmpty(raw, String(tokenizer.batch_decode(gen, { skip_special_tokens: false })[0] ?? '')))
      }
      out.push(text1)
      history.push({ source: text, target: text1 })
    }
    return out
  }
}
