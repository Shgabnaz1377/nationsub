/**
 * Manual timing fixes in the editor. Pure; unit-tested in tests/sync.test.ts.
 *  - shift every cue (or every cue from one onward) by ±N ms: subtitles that are all early or all late;
 *  - two-point sync: the user puts one early and one late cue right, every cue is moved on the straight line through
 *    those two corrections. That also fixes drift, e.g. subtitles made for a 25 fps copy on a 23.976 fps copy.
 */
export interface Timed {
  id: number
  start: number
  end: number
}

const r3 = (n: number) => Math.round(n * 1000) / 1000

/** Shift by `ms` (negative = earlier). With `fromId`, only that cue and the ones after it. Times never go below 0. */
export function shiftCues<T extends Timed>(cues: T[], ms: number, fromId?: number): void {
  const d = ms / 1000
  const from = fromId === undefined ? 0 : cues.findIndex((c) => c.id === fromId)
  if (from < 0) return
  for (const c of cues.slice(from)) {
    const len = c.end - c.start
    // a cue pushed wholly before 0:00 starts at 0:00 and keeps its length (it used to shrink to 1 ms and
    // vanish); the caller then moves the ones that now overlap one after the other
    c.start = r3(Math.max(0, c.start + d))
    const end = c.end + d
    c.end = r3(end > c.start + 0.001 ? end : c.start + len)
  }
}

/** A correction: the cue that was shown at `was` should be shown at `now`. */
export interface SyncPoint {
  was: number
  now: number
}

/** The straight line through two corrections, or null if they are too close together to say anything. */
export function syncLine(a: SyncPoint, b: SyncPoint): ((t: number) => number) | null {
  if (Math.abs(b.was - a.was) < 1) return null
  const scale = (b.now - a.now) / (b.was - a.was)
  // a scale far from 1 is a mistake (e.g. the two points swapped), not a frame-rate difference
  if (!(scale > 0.5 && scale < 2)) return null
  return (t) => a.now + (t - a.was) * scale
}

/** Re-time every cue with `map` (start and end), never below 0; a cue mapped before 0:00 keeps its length. */
export function applyMap<T extends Timed>(cues: T[], map: (t: number) => number): void {
  for (const c of cues) {
    const s = r3(Math.max(0, map(c.start)))
    const e = map(c.end)
    // mapped wholly before 0:00: keep the mapped length instead of 1 ms (see shiftCues)
    c.end = r3(e > s + 0.001 ? e : s + Math.max(0.001, e - map(c.start)))
    c.start = s
  }
}

/** The video's frame rate ratio a two-point sync amounts to, for showing ("≈ 25 → 23.976 fps"). */
export function scaleOf(a: SyncPoint, b: SyncPoint): number | null {
  if (Math.abs(b.was - a.was) < 1) return null
  return (b.now - a.now) / (b.was - a.was)
}
