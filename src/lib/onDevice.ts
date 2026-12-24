/**
 * How each on-device translator is fed. Pure functions, shared by the translation worker and the lab script
 * (scripts/translate-lab), so what is measured is exactly what runs in the browser.
 */
import { collapseRepeats } from './cleanup'
import type { ContextLine } from './contextPlan'
import { applyGlossary } from './glossary'
import { normalizeColloquial } from './idioms'
import { splitSentences } from './sentences'
import { units } from './units'

/** A name or term of this film: how it is written in the spoken language, and how it must appear in the subtitles. */
export interface NameEntry {
  from: string
  to: string
}

/**
 * Read the "names in this film" box: one per line, "علی = Ali" (also ":" or "->" or a tab).
 * Lines without both sides are ignored.
 */
export function parseNames(text: string): NameEntry[] {
  const out: NameEntry[] = []
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.split(/\s*(?:=|->|→|:|\t)\s*/)
    if (m.length < 2) continue
    const from = m[0]!.trim()
    const to = m.slice(1).join(' ').trim()
    if (from && to && from !== to) out.push({ from, to })
  }
  return out
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const LETTER = '\\p{L}\\p{M}\\u200c'

/** Replace the film's names by their subtitle spelling (whole words only), so every translator copies them through. */
export function applyNames(text: string, names: NameEntry[]): string {
  let out = text
  for (const n of [...names].sort((a, b) => b.from.length - a.from.length)) {
    const re = new RegExp(`(?<![${LETTER}])${escapeRe(n.from)}(?![${LETTER}])`, 'gu')
    out = out.replace(re, n.to)
  }
  return out
}

/** What the job sends to the translation worker: loops collapsed, names already in their subtitle spelling. */
export function prepareSource(text: string, lang: string, names: NameEntry[] = []): string {
  return applyNames(collapseRepeats(text.replace(/\s*\n\s*/g, ' ')), names).trim()
}

/**
 * NLLB: colloquial Persian rewritten as written Persian (idioms become their meaning), food names kept,
 * then one short sentence per call (NLLB drops later sentences of a long input).
 */
export function nllbPieces(text: string, lang: string): string[] {
  return splitSentences(applyGlossary(normalizeColloquial(text, lang), lang))
}

/**
 * TranslateGemma: the WHOLE sentence in one go (it is an LLM and handles several sentences), with the idioms
 * rewritten as their meaning (measured: it translates "دمت گرم" literally otherwise) and food names kept.
 */
export function gemmaSource(text: string, lang: string): string {
  return applyGlossary(normalizeColloquial(text, lang), lang)
}

/** The language codes TranslateGemma's chat template knows (ISO 639-1, as in its `languages` table). */
export const gemmaCode = (code: string) => code

type GemmaUser = { role: 'user'; content: [{ type: 'text'; source_lang_code: string; target_lang_code: string; text: string }] }
type GemmaModel = { role: 'assistant'; content: string }
export type GemmaMessage = GemmaUser | GemmaModel

/**
 * The conversation for TranslateGemma's OWN chat template (chat_template.jinja in the model repo): each user
 * turn holds exactly one item {type:'text', source_lang_code, target_lang_code, text}; turns alternate
 * user/assistant. The previous lines go in as earlier turns with their translations: that is the only way the
 * template allows context, and it keeps names, tone and "who is talking" consistent from line to line.
 */
export function gemmaMessages(text: string, from: string, to: string, context: ContextLine[] = []): GemmaMessage[] {
  const user = (t: string): GemmaUser => ({ role: 'user', content: [{ type: 'text', source_lang_code: gemmaCode(from), target_lang_code: gemmaCode(to), text: t }] })
  const msgs: GemmaMessage[] = []
  for (const c of context) {
    msgs.push(user(c.source))
    msgs.push({ role: 'assistant', content: c.target })
  }
  msgs.push(user(text))
  return msgs
}

/** Tidy a TranslateGemma answer: first paragraph only, no quotes or "Translation:" label around it. */
export function cleanGemmaOutput(s: string): string {
  let t = s.replace(/<end_of_turn>|<eos>|<pad>/g, '').trim()
  t = t.split(/\n\s*\n/)[0]!.trim()
  t = t.replace(/^(?:English|Italian|Persian|Translation)\s*(?:translation)?\s*:\s*/i, '')
  if (/^["“«].*["”»]$/.test(t)) t = t.slice(1, -1).trim()
  t = t.replace(/\*{1,2}([^*]+)\*{1,2}/g, '$1') // markdown emphasis (*tahdig*)
  // a lone quote mark at either end, with no partner inside
  if ((t.match(/["“”]/g) ?? []).length === 1) t = t.replace(/^["“”]\s*|\s*["“”]$/g, '')
  return t.replace(/\s*\n\s*/g, ' ')
}

/** How many new tokens a translation of this text may take (stops runaways). */
/**
 * How long the source is, for the token budget of its translation: words, and in Chinese and Japanese
 * (no spaces) each character, so a 12-character Chinese line is not given the budget of one word.
 */
export const sourceUnits = (text: string) => Math.max(1, units(text).length)

export const maxNewTokens = (text: string) => Math.min(256, Math.ceil(sourceUnits(text) * 4) + 16)
