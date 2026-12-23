import { joinUnits, units } from './units'
/**
 * Context-aware planning for the on-device translators.
 *
 * Subtitlers translate SENTENCES, not cues: a sentence that Whisper cut over two cues ("If you come early
 * tomorrow" | "we can go to the bazaar") is translated as one, and the English is then split back over the
 * same cues, so the timing never changes. Each unit also carries the previous lines (source + translation)
 * for translators that can read context (TranslateGemma).
 */

export interface PlanCue {
  id: number
  start: number
  end: number
  text: string
}

export interface Unit {
  /** the cues this sentence covers, in order (usually one) */
  cueIds: number[]
  /** the source text of the whole sentence */
  text: string
  /** length of each cue's source text: the translation is split back in the same proportions */
  weights: number[]
}

const SENTENCE_END = /[.!?؟…۔]["'»”)\]]*\s*$/
// Persian: a cue that ends in a conjunction, or whose last clause opens a condition/reason and never closes it
// (a final «که» is NOT here: in speech it is mostly emphatic, «کاری نکردم که» = "I didn't do anything!")
const FA_OPEN_END = /(?:^|\s)(?:و|ولی|اما|یا|تا|چون|اگه|اگر|وقتی|بعد|با|از|به|برای)\s*$/
const FA_OPEN_CLAUSE = /(?:^|\s)(?:اگه|اگر|وقتی|هر وقت|چون|تا وقتی)\s[^،,]*$/
const FA_SAID = /(?:گفت|میگفت|می‌گفت|گفتم|میگه|می‌گه|میگم|می‌گم|گفتش|پرسید)\s*$/
const EN_OPEN_END = /\b(?:and|but|or|that|if|when|because|so|to|of|the|a|an|with|for|e|ma|o|che|se|quando|perché|di|il|la|un|una|per|con)\s*$/i

/** Does this cue's sentence obviously go on in the next cue? */
export function continuesIntoNext(text: string, next: string, lang: string): boolean {
  const t = text.trim()
  if (!t || !next.trim()) return false
  if (SENTENCE_END.test(t)) return false
  if (/[,،;؛:…-]\s*$/.test(t)) return true
  if (lang === 'fa') return FA_OPEN_END.test(t) || FA_OPEN_CLAUSE.test(t) || FA_SAID.test(t)
  // Latin script: the next cue starts in lower case, or this one ends on a word that needs a continuation
  return /^[\p{Ll}]/u.test(next.trim()) || EN_OPEN_END.test(t)
}

export interface UnitOptions {
  /** never join more cues than this into one sentence */
  maxCues: number
  /** never join across a pause longer than this (seconds) */
  maxGap: number
  /** never build a sentence longer than this many words */
  maxWords: number
}
export const DEFAULT_UNIT_OPTIONS: UnitOptions = { maxCues: 3, maxGap: 1.5, maxWords: 45 }

const words = (s: string) => s.split(/\s+/).filter(Boolean).length
const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim()

/** Group cues into sentences (units). Every cue is in exactly one unit, in order. */
export function buildUnits(cues: PlanCue[], lang: string, o: UnitOptions = DEFAULT_UNIT_OPTIONS): Unit[] {
  const units: Unit[] = []
  let cur: Unit | null = null
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i]!
    const text = oneLine(c.text)
    if (!cur) cur = { cueIds: [], text: '', weights: [] }
    cur.cueIds.push(c.id)
    cur.text = cur.text ? `${cur.text} ${text}` : text
    cur.weights.push(Math.max(1, text.length))
    const next = cues[i + 1]
    const join =
      next !== undefined &&
      cur.cueIds.length < o.maxCues &&
      next.start - c.end <= o.maxGap &&
      words(cur.text) + words(next.text) <= o.maxWords &&
      continuesIntoNext(text, oneLine(next.text), lang)
    if (!join) {
      units.push(cur)
      cur = null
    }
  }
  if (cur) units.push(cur)
  return units
}

/**
 * Split a translated sentence back over its cues, in proportion to the source lengths, at word boundaries.
 * A cut is moved to a nearby punctuation mark when there is one (", " ". "), so each cue reads naturally.
 * Never returns an empty piece while words remain; one cue = the whole text.
 */
export function splitTranslation(text: string, weights: number[]): string[] {
  const n = weights.length
  const clean = text.replace(/\s+/g, ' ').trim()
  if (n <= 1) return [clean]
  const toks = clean ? units(clean) : [] // words, or characters for Chinese/Japanese
  if (toks.length < n) {
    // too few words to give every cue one: first cues get a word each, the rest stay empty
    return weights.map((_, i) => toks[i] ?? '')
  }
  const total = weights.reduce((a, b) => a + b, 0)
  const cuts: number[] = []
  let acc = 0
  const len = clean.length
  // character offset of the end of each token
  const ends: number[] = []
  let pos = 0
  for (let i = 0; i < toks.length; i++) {
    pos = joinUnits(toks.slice(0, i + 1)).length
    ends.push(pos)
  }
  for (let k = 0; k < n - 1; k++) {
    acc += weights[k]!
    const target = (acc / total) * len
    const minTok = (cuts[cuts.length - 1] ?? 0) + 1 // at least one token per piece
    const maxTok = toks.length - (n - 1 - k) // leave a token for each later piece
    // best token boundary: closest to the target, with a bonus for punctuation
    let best = minTok
    let bestScore = Infinity
    for (let j = minTok; j <= maxTok; j++) {
      const dist = Math.abs(ends[j - 1]! - target) / Math.max(1, len)
      const punct = /[,.;:!?،؛؟…]["'»”)]*$/.test(toks[j - 1]!) ? 0.12 : 0
      const score = dist - punct
      if (score < bestScore) {
        bestScore = score
        best = j
      }
    }
    cuts.push(best)
  }
  const out: string[] = []
  let from = 0
  for (const c of [...cuts, toks.length]) {
    out.push(joinUnits(toks.slice(from, c)))
    from = c
  }
  return out
}

/** The previous lines a context-aware translator sees before a unit. */
export interface ContextLine {
  source: string
  target: string
}

/** Keep the last `n` translated lines as context (most recent last). */
export function recentContext(history: ContextLine[], n: number): ContextLine[] {
  return history.filter((h) => h.source.trim() && h.target.trim()).slice(-n)
}
