import { joinPair, joinUnits, units } from './units'
import { wrapText, type Cue } from './segments'

/**
 * Editing a finished subtitle list by hand: split, merge, add, delete, find and replace, and undo.
 * Pure functions on plain arrays (the editor applies them to the reactive list), unit-tested in
 * tests/editOps.test.ts.
 *
 * Cue ids made here start at USER_ID_BASE: the run's assembler numbers its own cues from 1 upwards
 * and goes on doing so after a paused run continues, so hand-made ids can never collide with them.
 */
export const USER_ID_BASE = 1_000_000

const ms = (s: number) => Math.round(s * 1000) / 1000
/** smallest cue a split or an added cue may make, in seconds */
export const MIN_PIECE = 0.2

export function nextUserId(cues: Cue[]): number {
  let max = USER_ID_BASE - 1
  for (const c of cues) if (c.id > max) max = c.id
  return Math.max(USER_ID_BASE, max + 1)
}

/**
 * Split `text` in two at the word boundary closest to `fraction` of its length (0..1). Lines are
 * joined first, so a two-line cue splits where its words are, not at its line break. Text without a
 * space (one long word) is not split: the second half is "".
 */
export function splitText(text: string, fraction: number): [string, string] {
  const u = units(text) // words, or characters for Chinese/Japanese
  if (!u.length) return ['', '']
  const flat = joinUnits(u)
  const target = Math.max(0, Math.min(1, fraction)) * flat.length
  let best = -1
  let bestDist = Infinity
  for (let i = 1; i < u.length; i++) {
    const d = Math.abs(joinUnits(u.slice(0, i)).length - target)
    if (d < bestDist) { best = i; bestDist = d }
  }
  if (best < 0) return [flat, '']
  return [joinUnits(u.slice(0, best)), joinUnits(u.slice(best))]
}

/**
 * Split cue `id` at `at` seconds (the video's time, or the middle when `at` is outside the cue).
 * Its text, and its translation if it has one, are cut at the word nearest the same share of their
 * length. Returns a new array, or null when the cue cannot be split (too short, unknown id).
 */
export function splitCue(cues: Cue[], id: number, at?: number): Cue[] | null {
  const i = cues.findIndex((c) => c.id === id)
  const c = cues[i]
  if (!c || c.end - c.start < MIN_PIECE * 2) return null
  let t = at !== undefined && at > c.start + MIN_PIECE && at < c.end - MIN_PIECE ? at : (c.start + c.end) / 2
  t = ms(t)
  const f = (t - c.start) / (c.end - c.start)
  const [a, b] = splitText(c.text, f)
  const first: Cue = { id: c.id, start: c.start, end: t, text: a }
  const second: Cue = { id: nextUserId(cues), start: t, end: c.end, text: b }
  if (c.translation !== undefined) {
    const [ta, tb] = splitText(c.translation, f)
    first.translation = ta
    second.translation = tb
  }
  return [...cues.slice(0, i), first, second, ...cues.slice(i + 1)]
}

/** Join cue `id` with the one after it: first start, second end, texts (and translations) joined. */
export function mergeWithNext(cues: Cue[], id: number): Cue[] | null {
  const i = cues.findIndex((c) => c.id === id)
  const a = cues[i]
  const b = cues[i + 1]
  if (!a || !b || b.pending) return null
  // joined without the old line breaks, then wrapped again like any cue (2 lines, 42 or 16 characters)
  const join = (x: string, y: string) => wrapText(joinPair(x.replace(/\s*\n\s*/g, ' ').trim(), y.replace(/\s*\n\s*/g, ' ').trim()))
  const merged: Cue = { id: a.id, start: Math.min(a.start, b.start), end: Math.max(a.end, b.end), text: join(a.text, b.text) }
  if (a.translation !== undefined || b.translation !== undefined) merged.translation = join(a.translation ?? '', b.translation ?? '')
  return [...cues.slice(0, i), merged, ...cues.slice(i + 2)]
}

/**
 * A new empty cue after cue `id` (or at the start when `id` is null): in the gap before the next
 * cue, up to 2 s long. If there is no room, it takes the second half of the selected cue's time
 * after that cue is shortened. Returns the new array and the new cue's id.
 */
export function addCueAfter(cues: Cue[], id: number | null, defaultLen = 2): { cues: Cue[]; id: number } {
  const i = id === null ? -1 : cues.findIndex((c) => c.id === id)
  const prev = i >= 0 ? cues[i] : undefined
  const next = cues[i + 1]
  const nid = nextUserId(cues)
  const withTr = cues.some((c) => c.translation !== undefined)
  const start = ms(prev ? prev.end : 0)
  const limit = next ? next.start : Infinity
  const out = cues.map((c) => ({ ...c }))
  let cue: Cue
  if (limit - start >= MIN_PIECE * 2) {
    cue = { id: nid, start, end: ms(Math.min(start + defaultLen, limit)), text: '' }
  } else if (prev && prev.end - prev.start >= MIN_PIECE * 2) {
    const mid = ms((prev.start + prev.end) / 2)
    out[i] = { ...out[i]!, end: mid }
    cue = { id: nid, start: mid, end: prev.end, text: '' }
  } else {
    // no room at all: a short cue that the overlap rule will push into place
    cue = { id: nid, start, end: ms(start + MIN_PIECE * 2), text: '' }
  }
  if (withTr) cue.translation = ''
  out.splice(i + 1, 0, cue)
  return { cues: out, id: nid }
}

export function deleteCue(cues: Cue[], id: number): Cue[] | null {
  const i = cues.findIndex((c) => c.id === id)
  if (i < 0) return null
  return [...cues.slice(0, i), ...cues.slice(i + 1)]
}

export interface FindOptions {
  caseSensitive?: boolean
  wholeWord?: boolean
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The pattern for a search. "Whole word" uses letter classes that also know Persian, so «علی» does
 * not match inside «علیرضا» (\b only knows Latin letters). Persian's zero-width non-joiner counts as
 * part of a word.
 */
/** letters that Persian text writes in more than one way: Persian and Arabic yeh and kaf */
const PERSIAN_VARIANTS: Record<string, string> = {
  'ی': '[یيى]', 'ي': '[یيى]', 'ى': '[یيى]',
  'ک': '[کك]', 'ك': '[کك]',
}
const ARABIC_LETTER = /[\u0600-\u06ff]/

/**
 * A Persian search finds the word however it was typed: «می خواهم» or «می‌خواهم» (zero-width non-joiner) in the
 * search finds all of «میخواهم», «می خواهم» and «می‌خواهم»; the invisible non-joiner never stops a match; and «علي»
 * and «علی» (Arabic and Persian yeh, also kaf) are the same word.
 */
function persianTolerant(query: string): string {
  const ch = Array.from(query)
  let out = ''
  for (let i = 0; i < ch.length; i++) {
    const c = ch[i]!
    const prev = ch[i - 1] ?? ''
    const next = ch[i + 1] ?? ''
    if ((c === '\u200c' || c === ' ') && ARABIC_LETTER.test(prev) && ARABIC_LETTER.test(next)) { out += '[\u200c ]?'; continue }
    // a non-joiner (or nothing) may sit between any two Persian letters of the text
    if (out && ARABIC_LETTER.test(prev) && ARABIC_LETTER.test(c)) out += '\u200c?'
    out += PERSIAN_VARIANTS[c] ?? escapeRe(c)
  }
  return out
}

export function findPattern(query: string, o: FindOptions = {}): RegExp | null {
  if (!query) return null
  const body = ARABIC_LETTER.test(query) ? persianTolerant(query) : escapeRe(query)
  const src = o.wholeWord ? `(?<![\\p{L}\\p{N}\\p{M}\\u200c])${body}(?![\\p{L}\\p{N}\\p{M}\\u200c])` : body
  return new RegExp(src, 'gu' + (o.caseSensitive ? '' : 'i'))
}

export function countMatches(texts: string[], query: string, o: FindOptions = {}): number {
  const re = findPattern(query, o)
  if (!re) return 0
  let n = 0
  for (const t of texts) n += t.match(re)?.length ?? 0
  return n
}

/** Replace every match in `text`; the replacement is literal ($ has no special meaning). */
export function replaceAll(text: string, query: string, replacement: string, o: FindOptions = {}): string {
  const re = findPattern(query, o)
  return re ? text.replace(re, () => replacement) : text
}

/**
 * Undo history of the cue list: whole snapshots (a film has a few thousand short cues, so a
 * snapshot is small), at most `limit` of them. `record` is called BEFORE a change with the list as it
 * is; text typing is grouped (one undo step per pause in typing) by the caller.
 */
export class EditHistory {
  private past: string[] = []
  private future: string[] = []
  constructor(private limit = 100) {}

  record(cues: Cue[]) {
    const snap = JSON.stringify(cues)
    if (this.past[this.past.length - 1] === snap) return
    this.past.push(snap)
    if (this.past.length > this.limit) this.past.shift()
    this.future = []
  }

  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }

  undo(current: Cue[]): Cue[] | null {
    const s = this.past.pop()
    if (s === undefined) return null
    this.future.push(JSON.stringify(current))
    return JSON.parse(s) as Cue[]
  }

  redo(current: Cue[]): Cue[] | null {
    const s = this.future.pop()
    if (s === undefined) return null
    this.past.push(JSON.stringify(current))
    return JSON.parse(s) as Cue[]
  }

  clear() { this.past = []; this.future = [] }
}

/** Plain transcript: one cue per line (its own line breaks joined), for reading or quoting. */
export function toPlainText(cues: Cue[]): string {
  return cues.map((c) => c.text.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean).join('\n') + '\n'
}

/**
 * Both languages in one cue (original line(s) on top, translation under them), for language
 * learners and for checking a translation against its source in any player.
 */
export function bilingualCues(cues: Cue[]): Cue[] {
  return cues
    .filter((c) => c.text.trim() || c.translation?.trim())
    .map((c) => {
      const a = c.text.replace(/\s*\n\s*/g, ' ').trim()
      const b = (c.translation ?? '').replace(/\s*\n\s*/g, ' ').trim()
      return { ...c, text: [a, b].filter(Boolean).join('\n') }
    })
}
