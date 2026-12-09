/**
 * The subtitler prompt for the opt-in AI translation (Gemini / Claude). Built the way fansub tools that work
 * well do it (LLM-Subtrans, gemini-srt-translator, VideoLingo; see docs/TRANSLATION.md): batches of lines with
 * ids, the previous lines as context, a running story summary, a glossary of names, and strict JSON back.
 * Only TEXT goes into these prompts: never audio or video.
 */
import { getLanguage } from '../languages'

export interface AiLine {
  id: number
  /** the line as Whisper heard it */
  text: string
}

export interface AiContextLine {
  id: number
  source: string
  target: string
}

export interface AiName {
  source: string
  target: string
}

export interface AiBatchInput {
  from: string
  to: string
  lines: AiLine[]
  /** the lines just before, already translated (context only) */
  previous: AiContextLine[]
  /** the story so far, as the model summarised it after the previous batch */
  summary: string
  /** names and terms: the user's list first, then what the model found */
  names: AiName[]
  /** optional notes from the user about the film ("Iranian family drama, 1990s Tehran") */
  notes?: string
  /** set on a retry: what was wrong with the last answer */
  problem?: string
}

const ENGLISH_NAME: Record<string, string> = { en: 'English', it: 'Italian', fa: 'Persian (Farsi)' }
const langName = (code: string) => ENGLISH_NAME[code] ?? getLanguage(code).native

/** The stable part (same for every batch of a film, so providers can cache it). */
export function systemPrompt(from: string, to: string): string {
  const src = langName(from)
  const dst = langName(to)
  const persianIdioms =
    from === 'fa'
      ? `
- Persian politeness formulas (ta'arof), blessings, oaths and idioms become what a ${dst} speaker would say in that moment, never a literal gloss or a transliteration. For example: «دمت گرم» = "Thanks, man" / "Nice one"; «قربونت برم» = "Oh, sweetheart" / "Thanks, dear"; «دستت درد نکنه» = "Thank you"; «خسته نباشی» = "Good work" / "You must be tired"; «نوش جان» = "Enjoy!"; «تعارف نکن» = "Don't be shy"; «قابل نداره» = "It's nothing"; «خدا بیامرزه» = "God rest his soul"; «به خدا» = "I swear"; «جون من» = "Come on" / "Swear to me"; «چه خاکی تو سرم بریزم» = "What the hell do I do now?". Choose what fits the scene and the speaker.
- Forms of address: «خاله» = Auntie, «عمو» = Uncle, «داداش» = bro, «آبجی» = sis, «مادر»/«مامان» to a child = dear/Mom as fits; «جان»/«جون» after a name is affection: usually drop it or use "dear".
- Keep Persian dishes and cultural words that have no English equivalent as they are (tahdig, ghormeh sabzi, kabab koobideh, doogh).`
      : ''
  return `You are an experienced film subtitler. You translate ${src} dialogue into ${dst} subtitles for a film or TV series.
The ${src} lines come from automatic speech recognition (Whisper): punctuation may be missing, a word may be mis-heard, and one sentence may run over several lines.

How to translate:
- Write what a native ${dst} speaker would actually say in that situation: natural, spoken, idiomatic. Translate meaning, intent and tone, never word by word.
- Use the story so far, the previous lines and the glossary to understand who is speaking to whom, and keep names, tone and terms consistent.${persianIdioms}
- Keep the register: slang stays slang, swearing stays swearing, formal stays formal. Do not censor, soften, explain, or add notes or brackets.
- Names: use the glossary spelling. New names: transliterate simply (Ali, Maryam, Reza).
- A sentence that runs over several lines: translate it as one sentence, then give each line the part of the ${dst} sentence that matches its own ${src} words, so every line keeps its own timing. Reorder words across those lines only when ${dst} grammar needs it.
- Every input id gets exactly one output line with the same id, in the same order. Never merge, split, skip or add ids. A line that is only noise (music, a stray sound, "uh") gets "".
- Subtitle style: short and easy to read. At most 42 characters per line and at most 2 lines per subtitle (put "\\n" between the two lines). Prefer fewer words when the meaning survives.
- If a ${src} word was obviously mis-heard (it makes no sense there, while a similar-sounding word fits), translate what was most likely said and put the corrected ${src} line in "fixed". Otherwise "fixed" is "".

Answer with JSON only, in this shape:
{"lines":[{"id":<input id>,"text":"<${dst} subtitle>","fixed":"<corrected ${src} line or empty>"}],"summary":"<the story so far, updated with these lines, at most 80 words: who is who, relationships, what is happening>","names":[{"source":"<name as written in ${src}>","target":"<spelling you used>"}]}`
}

/** The per-batch message: context first, then the lines to translate (as JSON, so ids are unambiguous). */
export function userPrompt(b: AiBatchInput): string {
  const parts: string[] = []
  if (b.notes?.trim()) parts.push(`About this film (from the viewer): ${b.notes.trim()}`)
  parts.push(`Story so far: ${b.summary.trim() || '(this is the beginning)'}`)
  if (b.names.length) parts.push('Glossary (always use these spellings):\n' + b.names.map((n) => `${n.source} = ${n.target}`).join('\n'))
  if (b.previous.length)
    parts.push(
      'Previous lines, already translated (context only, do NOT return them):\n' +
        b.previous.map((p) => `[${p.id}] ${p.source.replace(/\n/g, ' ')} => ${p.target.replace(/\n/g, ' / ')}`).join('\n'),
    )
  parts.push(`Translate these ${b.lines.length} lines (ids ${b.lines[0]?.id}–${b.lines[b.lines.length - 1]?.id}):\n` + JSON.stringify(b.lines.map((l) => ({ id: l.id, text: l.text.replace(/\s*\n\s*/g, ' ') }))))
  if (b.problem) parts.push(`Your previous answer was not usable: ${b.problem} Answer again with exactly one line per id above.`)
  return parts.join('\n\n')
}

/** JSON Schema (Claude structured outputs: every field required, no extra properties). */
export const RESPONSE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'integer' }, text: { type: 'string' }, fixed: { type: 'string' } },
        required: ['id', 'text', 'fixed'],
        additionalProperties: false,
      },
    },
    summary: { type: 'string' },
    names: {
      type: 'array',
      items: {
        type: 'object',
        properties: { source: { type: 'string' }, target: { type: 'string' } },
        required: ['source', 'target'],
        additionalProperties: false,
      },
    },
  },
  required: ['lines', 'summary', 'names'],
  additionalProperties: false,
} as const

/** The same schema in Gemini's OpenAPI subset (responseSchema). */
export const RESPONSE_GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    lines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { id: { type: 'INTEGER' }, text: { type: 'STRING' }, fixed: { type: 'STRING' } },
        required: ['id', 'text'],
        propertyOrdering: ['id', 'text', 'fixed'],
      },
    },
    summary: { type: 'STRING' },
    names: {
      type: 'ARRAY',
      items: { type: 'OBJECT', properties: { source: { type: 'STRING' }, target: { type: 'STRING' } }, required: ['source', 'target'] },
    },
  },
  required: ['lines', 'summary'],
  propertyOrdering: ['lines', 'summary', 'names'],
} as const

export interface AiBatchOutput {
  lines: Map<number, { text: string; fixed: string }>
  summary: string
  names: AiName[]
}

/**
 * Check an answer against the ids that were asked. Returns the parsed batch, or a plain-English problem that is
 * sent back to the model on the retry. Timing can never drift: only the asked ids are accepted, each exactly once.
 */
export function parseAnswer(raw: string, asked: number[]): { ok: true; value: AiBatchOutput } | { ok: false; problem: string; partial?: AiBatchOutput } {
  let data: unknown
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, problem: 'it was not valid JSON.' }
  }
  const d = data as { lines?: unknown; summary?: unknown; names?: unknown }
  if (!d || typeof d !== 'object' || !Array.isArray(d.lines)) return { ok: false, problem: 'it had no "lines" array.' }
  const want = new Set(asked)
  const lines = new Map<number, { text: string; fixed: string }>()
  const extra: number[] = []
  for (const l of d.lines as Array<{ id?: unknown; text?: unknown; fixed?: unknown }>) {
    const id = typeof l?.id === 'string' ? Number(l.id) : l?.id
    if (typeof id !== 'number' || !Number.isInteger(id) || !want.has(id) || lines.has(id)) {
      extra.push(typeof id === 'number' ? id : NaN)
      continue
    }
    if (typeof l.text !== 'string') return { ok: false, problem: `line ${id} had no text.` }
    lines.set(id, { text: tidy(l.text), fixed: typeof l.fixed === 'string' ? l.fixed.trim() : '' })
  }
  const missing = asked.filter((id) => !lines.has(id))
  if (extra.length) return { ok: false, problem: `${missing.length ? `ids ${missing.join(', ')} were missing and ` : ''}it had ids that were not asked or repeated (${extra.join(', ')}).` }
  const names = Array.isArray(d.names)
    ? (d.names as Array<{ source?: unknown; target?: unknown }>)
        .filter((n) => typeof n?.source === 'string' && typeof n?.target === 'string' && n.source.trim() && n.target.trim())
        .map((n) => ({ source: String(n.source).trim(), target: String(n.target).trim() }))
    : []
  const value = { lines, summary: typeof d.summary === 'string' ? d.summary.trim() : '', names }
  // only some ids missing (nothing extra, nothing repeated): the caller may keep the safe part and ask for the rest
  if (missing.length) return { ok: false, problem: `ids ${missing.join(', ')} were missing.`, ...(lines.size ? { partial: value } : {}) }
  return { ok: true, value }
}

/** A subtitle line as a player shows it: literal "\n" turned into a line break, no stray quotes or spaces. */
export function tidy(s: string): string {
  return s
    .replace(/\\n/g, '\n')
    .split('\n')
    .map((x) => x.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/^["“](.*)["”]$/, '$1')
    .trim()
}
