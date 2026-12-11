/**
 * Scoring for the quality harness (`npm run eval`): SRT parsing, WER/CER on normalised Persian, cue timing against
 * human timing, chrF for the translation. Pure functions, unit-tested in tests/eval.test.ts.
 */
import { normalizeForScoring, scoringWords } from '../../src/lib/persianNormalize.ts'
import { chrf, corpusChrf } from '../lib/chrf.ts'

export interface SrtCue {
  start: number
  end: number
  text: string
}

const TIME = /(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})/
const toSeconds = (m: RegExpMatchArray) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]!.padEnd(3, '0')) / 1000

/** SRT (or VTT) → cues. Bidi marks, tags (<i>, {\an8}) and the VTT header are removed; numbering is ignored. */
export function parseSrt(src: string): SrtCue[] {
  const out: SrtCue[] = []
  const blocks = src.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)
  for (const b of blocks) {
    const lines = b.split('\n')
    const i = lines.findIndex((l) => l.includes('-->'))
    if (i < 0) continue
    const [a, z] = lines[i]!.split('-->')
    const ma = a?.match(TIME)
    const mz = z?.match(TIME)
    if (!ma || !mz) continue
    const text = lines
      .slice(i + 1)
      .join('\n')
      .replace(/<[^>]*>|\{[^}]*\}/g, '')
      .replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g, '')
      .trim()
    out.push({ start: toSeconds(ma), end: toSeconds(mz), text })
  }
  return out.sort((x, y) => x.start - y.start)
}

/** Edit distance with the operations counted (Levenshtein, unit costs). */
export interface EditCount {
  errors: number
  substitutions: number
  deletions: number
  insertions: number
  /** length of the reference */
  refLength: number
}

export function editCount<T>(ref: T[], hyp: T[]): EditCount {
  const n = ref.length
  const m = hyp.length
  // one row at a time, each cell = [cost, sub, del, ins]
  let prev: number[][] = Array.from({ length: m + 1 }, (_, j) => [j, 0, 0, j])
  for (let i = 1; i <= n; i++) {
    const cur: number[][] = [[i, 0, i, 0]]
    for (let j = 1; j <= m; j++) {
      const same = ref[i - 1] === hyp[j - 1]
      const diag = prev[j - 1]!
      const up = prev[j]! // deletion (a reference token missing)
      const left = cur[j - 1]! // insertion (an extra token)
      const cDiag = diag[0]! + (same ? 0 : 1)
      const cUp = up[0]! + 1
      const cLeft = left[0]! + 1
      if (cDiag <= cUp && cDiag <= cLeft) cur.push([cDiag, diag[1]! + (same ? 0 : 1), diag[2]!, diag[3]!])
      else if (cUp <= cLeft) cur.push([cUp, up[1]!, up[2]! + 1, up[3]!])
      else cur.push([cLeft, left[1]!, left[2]!, left[3]! + 1])
    }
    prev = cur
  }
  const [errors, substitutions, deletions, insertions] = prev[m]!
  return { errors: errors!, substitutions: substitutions!, deletions: deletions!, insertions: insertions!, refLength: n }
}

const joinCues = (cues: SrtCue[]) => cues.map((c) => c.text).join(' ')

export interface TextScore {
  wer: number
  cer: number
  words: EditCount
  chars: EditCount
}

/**
 * WER and CER of the whole clip (all cue texts joined, in time order), after normalisation. CER is computed on the
 * normalised characters without spaces, so a word typed joined or apart is not a character error.
 */
export function textScore(ref: SrtCue[], hyp: SrtCue[]): TextScore {
  const words = editCount(scoringWords(joinCues(ref)), scoringWords(joinCues(hyp)))
  const chars = editCount([...normalizeForScoring(joinCues(ref)).replace(/ /g, '')], [...normalizeForScoring(joinCues(hyp)).replace(/ /g, '')])
  return {
    words,
    chars,
    wer: words.refLength ? words.errors / words.refLength : 0,
    cer: chars.refLength ? chars.errors / chars.refLength : 0,
  }
}

export interface TimingScore {
  /** generated cues */
  cues: number
  /** generated cues matched to a reference cue (largest time overlap) */
  matched: number
  /** per matched cue: |generated start − reference start|, seconds */
  startErrors: number[]
  endErrors: number[]
  meanStartError: number | null
  medianStartError: number | null
  meanEndError: number | null
  /** share of matched cues whose start is within 200 ms / 500 ms / 1 s of the reference */
  within200: number | null
  within500: number | null
  within1000: number | null
  /** reference cues that no generated cue overlaps (missed speech) */
  missed: number
  referenceCues: number
  /** generated cues that overlap no reference cue (speech that is not there: hallucinations) */
  hallucinated: number
  /**
   * Speech onsets: per reference cue, |start of the earliest generated cue overlapping it − reference start|. Says
   * whether a subtitle appears when someone starts to speak, also when the reference cues are long sentences that
   * the app splits into several cues (where the per-generated-cue error above is not meaningful).
   */
  onsetErrors: number[]
  onsetMedian: number | null
  onsetWithin500: number | null
}

const overlap = (a: SrtCue, b: SrtCue) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start))
const mean = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : null)
export function median(x: number[]): number | null {
  if (!x.length) return null
  const s = [...x].sort((a, b) => a - b)
  const h = s.length >> 1
  return s.length % 2 ? s[h]! : (s[h - 1]! + s[h]!) / 2
}
const share = (x: number[], limit: number) => (x.length ? x.filter((e) => e <= limit + 1e-9).length / x.length : null)

/** Every generated cue is matched to the reference cue it overlaps most (several may match the same one). */
export function timingScore(ref: SrtCue[], hyp: SrtCue[]): TimingScore {
  const startErrors: number[] = []
  const endErrors: number[] = []
  let hallucinated = 0
  const hit = new Set<number>()
  for (const h of hyp) {
    let best = -1
    let bestOv = 0
    ref.forEach((r, i) => {
      const ov = overlap(h, r)
      if (ov > 0) hit.add(i)
      if (ov > bestOv) {
        bestOv = ov
        best = i
      }
    })
    if (best < 0) {
      hallucinated++
      continue
    }
    startErrors.push(Math.abs(h.start - ref[best]!.start))
    endErrors.push(Math.abs(h.end - ref[best]!.end))
  }
  const onsetErrors: number[] = []
  for (const r of ref) {
    const first = hyp.find((h) => overlap(h, r) > 0)
    if (first) onsetErrors.push(Math.abs(first.start - r.start))
  }
  return pooledTiming({ cues: hyp.length, startErrors, endErrors, missed: ref.length - hit.size, referenceCues: ref.length, hallucinated, onsetErrors })
}

/** The summary numbers from raw errors (also used to pool several clips). */
export function pooledTiming(t: Pick<TimingScore, 'cues' | 'startErrors' | 'endErrors' | 'missed' | 'referenceCues' | 'hallucinated' | 'onsetErrors'>): TimingScore {
  return {
    ...t,
    matched: t.startErrors.length,
    meanStartError: mean(t.startErrors),
    medianStartError: median(t.startErrors),
    meanEndError: mean(t.endErrors),
    within200: share(t.startErrors, 0.2),
    within500: share(t.startErrors, 0.5),
    within1000: share(t.startErrors, 1),
    onsetMedian: median(t.onsetErrors),
    onsetWithin500: share(t.onsetErrors, 0.5),
  }
}

/** Persian/Arabic letters (a line still in the source script was not translated) */
const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g

export interface TranslationScore {
  /** corpus chrF of all generated subtitle lines against all reference lines (0-100) */
  chrf: number
  /** mean chrF of each generated cue against the reference text it overlaps in time */
  meanCueChrf: number | null
  lines: number
  /** generated cues with an empty translation */
  empty: number
  /** generated cues whose translation is still mostly in Persian script, or identical to the source line */
  untranslated: number
  emptyOrUntranslatedShare: number | null
}

/**
 * `hypTarget` and `hypSource` are the two downloads of the same run (same cues, same order): translation and transcript.
 */
export function translationScore(refTarget: SrtCue[], hypTarget: SrtCue[], hypSource: SrtCue[] = []): TranslationScore {
  let empty = 0
  let untranslated = 0
  const cueScores: number[] = []
  hypTarget.forEach((h, i) => {
    const t = h.text.trim()
    if (!t) {
      empty++
      return
    }
    const arabic = (t.match(ARABIC_SCRIPT) ?? []).length
    const letters = (t.match(/\p{L}/gu) ?? []).length
    const src = hypSource[i]?.text.trim()
    if ((letters && arabic / letters > 0.5) || (src && src === t)) untranslated++
    const ref = refTarget.filter((r) => overlap(h, r) > 0).map((r) => r.text).join(' ')
    if (ref) cueScores.push(chrf(t, ref))
  })
  const lines = hypTarget.length
  return {
    chrf: corpusChrf(hypTarget.map((c) => c.text), refTarget.map((c) => c.text)),
    meanCueChrf: mean(cueScores),
    lines,
    empty,
    untranslated,
    emptyOrUntranslatedShare: lines ? (empty + untranslated) / lines : null,
  }
}
