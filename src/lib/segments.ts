import { isCjkText, joinPair, joinUnits, units } from './units'
/**
 * Turn raw Whisper chunks into readable subtitle cues:
 * at most 2 lines, about 42 characters per line, 1 to 7 seconds each, no overlaps.
 */
export interface RawChunk {
  text: string
  /** [start, end] in seconds; end may be null for the last chunk */
  timestamp: [number, number | null]
}

export interface Cue {
  id: number
  start: number
  end: number
  /** Lines joined by "\n" */
  text: string
  /** still open: the next window may change it, so it is shown but not editable */
  pending?: boolean
  /**
   * The subtitle-language text of THIS cue. It lives on the cue itself (same id, same times), so
   * the two languages can never drift apart. undefined = not translated yet.
   */
  translation?: string
  /** timing problems found when the cue was finished (timing.ts): no speech under it, too fast to read, too short */
  flags?: Array<'noSpeech' | 'tooFast' | 'tooShort' | 'filler' | 'repetitive' | 'aiFixed'>
}

export interface SegmentOptions {
  maxLineChars: number
  maxLines: number
  minDuration: number
  maxDuration: number
  /** merge neighbours only if the silence between them is at most this */
  mergeGap: number
}

export const DEFAULT_SEGMENT_OPTIONS: SegmentOptions = {
  maxLineChars: 42,
  maxLines: 2,
  minDuration: 1,
  maxDuration: 7,
  mergeGap: 0.6,
}

const EPS = 0.001

/** Chinese and Japanese lines hold about 16 characters where spaced scripts hold 42 (Netflix-style limits). */
export const CJK_LINE_SHARE = 16 / 42
/** the line length limit for this text */
export const lineLimitFor = (text: string, maxLineChars: number) => (isCjkText(text) ? Math.round(maxLineChars * CJK_LINE_SHARE) : maxLineChars)

/**
 * Greedy wrap into at most `maxLines` lines; balanced when it fits in two. Words for spaced scripts, characters for
 * Chinese and Japanese (units.ts), with that script's shorter line.
 */
export function wrapText(text: string, maxLineChars = 42, maxLines = 2): string {
  const words = units(text)
  if (!words.length) return ''
  const max = lineLimitFor(text, maxLineChars)
  const whole = joinUnits(words)
  const total = whole.length
  if (total <= max) return whole
  // Pick the split that gives the most balanced lines (2-line case), else greedy.
  if (maxLines === 2 && total <= max * 2 + 1) {
    let best: [string, string] | null = null
    let bestDiff = Infinity
    for (let i = 1; i < words.length; i++) {
      const a = joinUnits(words.slice(0, i))
      const b = joinUnits(words.slice(i))
      if (a.length > max || b.length > max) continue
      const diff = Math.abs(a.length - b.length)
      if (diff < bestDiff) {
        bestDiff = diff
        best = [a, b]
      }
    }
    if (best) return best.join('\n')
  }
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const next = joinPair(cur, w)
    if (cur && next.length > max) {
      lines.push(cur)
      cur = w
    } else cur = next
  }
  if (cur) lines.push(cur)
  return lines.join('\n')
}

/** Cut text into exactly n pieces (fewer if there are not enough words), at word (or CJK character) boundaries. */
function splitInto(text: string, n: number): string[] {
  const words = units(text)
  n = Math.min(n, words.length)
  if (n <= 1) return [text]
  const out: string[] = []
  const total = joinUnits(words).length
  let cur: string[] = []
  let used = 0
  for (const w of words) {
    const k = out.length + 1
    const boundary = (total * k) / n
    const next = used + w.length + (cur.length ? 1 : 0)
    // close the current piece when it is closer to the boundary than it would be with this word
    if (cur.length && k < n && Math.abs(used - boundary) < Math.abs(next - boundary)) {
      out.push(joinUnits(cur))
      cur = []
    }
    used += w.length + (cur.length || out.length ? 1 : 0)
    cur.push(w)
  }
  if (cur.length) out.push(joinUnits(cur))
  return out
}

interface Piece {
  start: number
  end: number
  text: string
}

export function buildCues(chunks: RawChunk[], options: Partial<SegmentOptions> = {}): Cue[] {
  const o = { ...DEFAULT_SEGMENT_OPTIONS, ...options }
  const limitOf = (text: string) => lineLimitFor(text, o.maxLineChars) * o.maxLines

  // 1. Normalise: clean text, fix missing/invalid ends, drop empties, sort.
  let pieces: Piece[] = chunks
    .map((c) => ({
      start: Math.max(0, c.timestamp[0] ?? 0),
      end: c.timestamp[1] ?? NaN,
      text: c.text.replace(/\s+/g, ' ').trim(),
    }))
    .filter((p) => p.text.length > 0)
    .sort((a, b) => a.start - b.start)
  pieces = pieces.map((p, i) => {
    const next = pieces[i + 1]
    let end = p.end
    if (!Number.isFinite(end) || end <= p.start) end = next ? next.start : p.start + o.minDuration
    if (next && end > next.start) end = Math.max(p.start + EPS, next.start)
    return { ...p, end }
  })

  // 2. Split pieces that are too long (text or time).
  const split: Piece[] = []
  for (const p of pieces) {
    const dur = p.end - p.start
    const byText = Math.ceil(p.text.length / limitOf(p.text))
    const byTime = Math.ceil(dur / o.maxDuration - EPS)
    const n = Math.max(1, byText, byTime)
    if (n === 1) {
      split.push(p)
      continue
    }
    const parts = splitInto(p.text, n)
    const totalChars = parts.reduce((s, x) => s + x.length, 0)
    let t = p.start
    parts.forEach((txt, i) => {
      const share = (txt.length / totalChars) * dur
      const end = i === parts.length - 1 ? p.end : t + share
      split.push({ start: t, end, text: txt })
      t = end
    })
  }

  // 3. Merge neighbours that are too short to read, when it still fits.
  const merged: Piece[] = []
  for (const p of split) {
    const prev = merged[merged.length - 1]
    if (
      prev &&
      (prev.end - prev.start < o.minDuration || p.end - p.start < o.minDuration) &&
      p.start - prev.end <= o.mergeGap &&
      joinPair(prev.text, p.text).length <= limitOf(joinPair(prev.text, p.text)) &&
      p.end - prev.start <= o.maxDuration
    ) {
      prev.end = p.end
      prev.text = joinPair(prev.text, p.text)
    } else merged.push({ ...p })
  }

  // 4. Enforce minimum duration by extending into silence, never into the next cue.
  merged.forEach((p, i) => {
    const next = merged[i + 1]
    const room = next ? next.start - p.start : Infinity
    if (p.end - p.start < o.minDuration) p.end = p.start + Math.min(o.minDuration, room)
    if (p.end - p.start > o.maxDuration) p.end = p.start + o.maxDuration
  })

  // 5. Round to milliseconds. Two chunks that start less than 1 ms apart would give a cue of no length,
  // never shown: its words go to the cue before it (or after it, for the first).
  const timed: Piece[] = []
  for (const p of merged) {
    // rounding may put a start 1 ms before the previous end: it starts at that end
    const prevEnd = timed.length ? timed[timed.length - 1]!.end : -Infinity
    const q = { start: Math.max(round3(p.start), prevEnd), end: round3(p.end), text: p.text }
    if (q.end > q.start) timed.push(q)
    else if (timed.length) timed[timed.length - 1]!.text = joinPair(timed[timed.length - 1]!.text, q.text)
    else timed.push({ ...q, end: q.start + 0.001, carry: true } as Piece)
  }
  for (let i = 0; i + 1 < timed.length; i++) {
    const p = timed[i]! as Piece & { carry?: boolean }
    if (p.carry) { timed[i + 1]!.text = joinPair(p.text, timed[i + 1]!.text); timed[i + 1]!.start = p.start; timed.splice(i, 1); i-- }
  }

  // 6. Wrap and number.
  return timed.map((p, i) => ({
    id: i + 1,
    start: p.start,
    end: round3(p.end),
    text: wrapText(p.text, o.maxLineChars, o.maxLines),
  }))
}

const round3 = (n: number) => Math.round(n * 1000) / 1000

/** Fix overlaps after the user edits times: each cue ends before the next begins. */
export function resolveOverlaps(cues: Cue[]): Cue[] {
  // a stable sort: cues with the same start stay in their order
  const sorted = [...cues].sort((a, b) => a.start - b.start)
  const out: Cue[] = []
  sorted.forEach((c, i) => {
    const prev = out[out.length - 1]
    // two cues given the same start: the later one starts when the earlier one ends, and keeps its length
    const start = prev && c.start < prev.end ? prev.end : c.start
    const next = sorted[i + 1]
    let end = Math.max(c.end, start + (c.end - c.start), start + EPS)
    if (next && end > next.start && next.start > start) end = next.start
    out.push({ ...c, start: round3(start), end: round3(end) })
  })
  return out
}
