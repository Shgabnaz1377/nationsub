import { isRtl } from './languages'
/**
 * Cue timing after the text is known: move cue edges onto the speech the voice-activity detector (VAD) found, then
 * apply the usual subtitle rules. Pure; unit-tested in tests/timing.test.ts.
 *
 * Why: Whisper's segment timestamps are approximate. Its segments are usually glued end to start, so a line often
 * appears during the silence before someone speaks (in the first harness run, whisper-base started cues a median
 * 0.5 s early on clean speech). The VAD knows where speech really starts and stops.
 */

/** A stretch of speech, absolute seconds. */
export interface SpeechRegion {
  start: number
  end: number
}

export interface TimedCue {
  start: number
  end: number
  /** the text shown (lines joined by "\n"); its length sets the reading speed */
  text: string
}

export type TimingFlag =
  /** the cue lies where the VAD heard no speech at all (a likely hallucination) */
  | 'noSpeech'
  /** more characters per second than the reading-speed limit, and no silence after it to extend into */
  | 'tooFast'
  /** shorter than the minimum and the next cue leaves no room */
  | 'tooShort'

export interface TimingOptions {
  /** how far an edge may move to reach a speech onset/offset that is outside the cue, seconds */
  snap: number
  minDuration: number
  maxDuration: number
  /** reading speed limit, characters per second (spaces and line breaks not counted) */
  maxCps: number
  /** minimum gap between two cues, seconds (2 frames at 24 fps ≈ 83 ms) */
  minGap: number
}

export const DEFAULT_TIMING: TimingOptions = { snap: 0.5, minDuration: 1, maxDuration: 7, maxCps: 17, minGap: 0.083 }

/** Reading speed limits: ~17 characters per second for English and Italian, ~15 for Persian. */
/**
 * Reading speed limit in characters per second: 17 for spaced Latin/Cyrillic/... scripts, 15 for right-to-left ones
 * (Persian, Arabic, ...), and the Netflix Timed Text Style Guide values for Chinese (9) and Japanese (4).
 */
const CPS: Record<string, number> = { zh: 9, ja: 4 }
export const maxCpsFor = (lang: string) => CPS[lang] ?? (isRtl(lang) ? 15 : 17)

export const readingChars = (text: string) => text.replace(/\s+/g, '').length

const round3 = (n: number) => Math.round(n * 1000) / 1000

/**
 * Put the cue edges on speech.
 * - Start in silence (Whisper's usual "glued" segment): move it forward to the first speech onset inside the cue.
 *   Start inside speech: move it back to that speech's onset if it is at most `snap` earlier.
 * - The end mirrors that: back to the last speech offset inside the cue, or forward to the offset of the speech it
 *   ends in, if within `snap`.
 * Returns null when no speech overlaps the cue (the edges are then left alone and the cue is flagged).
 */
export function snapToSpeech(cue: { start: number; end: number }, speech: SpeechRegion[], snap = DEFAULT_TIMING.snap): { start: number; end: number } | null {
  const inside = speech.filter((r) => r.end > cue.start && r.start < cue.end)
  if (!inside.length) return null
  const first = inside[0]!
  const last = inside[inside.length - 1]!
  let start = cue.start
  if (first.start >= cue.start) start = first.start
  else if (cue.start - first.start <= snap) start = first.start
  let end = cue.end
  if (last.end <= cue.end) end = last.end
  else if (last.end - cue.end <= snap) end = last.end
  if (end - start < 0.05) return { start: cue.start, end: cue.end }
  return { start, end }
}

export interface RetimeResult<T> {
  cues: T[]
  /** flags per cue, same order (empty array = fine) */
  flags: TimingFlag[][]
}

/**
 * Snap to speech (when `speech` is given; null = no VAD, edges stay), then the subtitle rules, in time order:
 * at most `maxDuration`; at least `minDuration` and at most `maxCps`, both by extending the end into the silence
 * after the cue (never closer than `minGap` to the next cue); no overlaps, at least `minGap` between cues.
 * `prevEnd` / `nextStart` are the neighbours outside this batch (already shown, or still open), if any.
 */
export function retimeCues<T extends TimedCue>(cues: T[], speech: SpeechRegion[] | null, opts: Partial<TimingOptions> & { prevEnd?: number; nextStart?: number } = {}): RetimeResult<T> {
  const o = { ...DEFAULT_TIMING, ...opts }
  const sorted = [...cues].sort((a, b) => a.start - b.start)
  const flags: TimingFlag[][] = sorted.map(() => [])
  const times = sorted.map((c, i) => {
    if (!speech) return { start: c.start, end: c.end }
    const s = snapToSpeech(c, speech, o.snap)
    if (!s) {
      flags[i]!.push('noSpeech')
      return { start: c.start, end: c.end }
    }
    return s
  })
  // snapping can make two cues meet on the same speech: keep them in order
  for (let i = 1; i < times.length; i++) if (times[i]!.start < times[i - 1]!.start) times[i]!.start = times[i - 1]!.start
  let prevEnd = opts.prevEnd ?? -Infinity
  times.forEach((t, i) => {
    const next = i + 1 < times.length ? times[i + 1]!.start : (opts.nextStart ?? Infinity)
    // never earlier than the gap after the previous cue
    // (a cue that snapped onto the same speech as the one before, and ends before it, moves after it:
    // keeping it inside its own time would put it before or over the previous cue)
    if (t.start < prevEnd + o.minGap) {
      t.start = prevEnd + o.minGap
      if (t.end < t.start + 0.05) t.end = t.start + 0.05
    }
    const limit = next - o.minGap
    const want = Math.max(o.minDuration, readingChars(sorted[i]!.text) / o.maxCps)
    let end = Math.min(t.end, t.start + o.maxDuration)
    if (end - t.start < want) end = Math.min(t.start + Math.min(want, o.maxDuration), Math.max(end, limit))
    if (end > limit) end = Math.max(t.start + 0.05, limit)
    const dur = end - t.start
    if (dur < o.minDuration - 1e-6) flags[i]!.push('tooShort')
    else if (readingChars(sorted[i]!.text) / dur > o.maxCps + 1e-6) flags[i]!.push('tooFast')
    t.end = end
    prevEnd = end
  })
  return {
    cues: sorted.map((c, i) => ({ ...c, start: round3(times[i]!.start), end: round3(times[i]!.end) })),
    flags,
  }
}

/** Speech regions from frame probabilities (Silero VAD: one probability per `frame` seconds). */
export interface VadOptions {
  /** a frame counts as speech from this probability… */
  threshold: number
  /** …and stays speech until it falls under this one (hysteresis) */
  negThreshold: number
  /** silences shorter than this do not split speech, seconds */
  minSilence: number
  /** speech shorter than this is dropped (clicks, a cough), seconds */
  minSpeech: number
  /** added before and after every region, seconds */
  pad: number
}

export const DEFAULT_VAD: VadOptions = { threshold: 0.5, negThreshold: 0.35, minSilence: 0.3, minSpeech: 0.25, pad: 0.1 }

export function speechRegions(probs: ArrayLike<number>, frame: number, offset = 0, opts: Partial<VadOptions> = {}): SpeechRegion[] {
  const o = { ...DEFAULT_VAD, ...opts }
  const raw: SpeechRegion[] = []
  let on = false
  let from = 0
  let silentSince = -1
  for (let i = 0; i < probs.length; i++) {
    const p = probs[i]!
    const t = i * frame
    if (!on) {
      if (p >= o.threshold) {
        on = true
        from = t
        silentSince = -1
      }
      continue
    }
    if (p < o.negThreshold) {
      if (silentSince < 0) silentSince = t
      if (t + frame - silentSince >= o.minSilence) {
        raw.push({ start: from, end: silentSince })
        on = false
        silentSince = -1
      }
    } else if (p >= o.threshold) silentSince = -1
  }
  if (on) raw.push({ start: from, end: silentSince >= 0 ? silentSince : probs.length * frame })
  const total = probs.length * frame
  const out: SpeechRegion[] = []
  for (const r of raw) {
    if (r.end - r.start < o.minSpeech) continue
    const s = Math.max(0, r.start - o.pad)
    const e = Math.min(total, r.end + o.pad)
    const prev = out[out.length - 1]
    if (prev && s <= prev.end) prev.end = Math.max(prev.end, e)
    else out.push({ start: s, end: e })
  }
  return out.map((r) => ({ start: round3(r.start + offset), end: round3(r.end + offset) }))
}

/** Join region lists (e.g. from overlapping windows) into one sorted list without overlaps. */
export function mergeRegions(regions: SpeechRegion[]): SpeechRegion[] {
  const sorted = [...regions].sort((a, b) => a.start - b.start)
  const out: SpeechRegion[] = []
  for (const r of sorted) {
    const prev = out[out.length - 1]
    if (prev && r.start <= prev.end) prev.end = Math.max(prev.end, r.end)
    else out.push({ ...r })
  }
  return out
}
