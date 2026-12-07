import { HOP_S } from './windows'

export type ParsedClock = { ok: true; seconds: number | null } | { ok: false }

/** "", "90", "1:30", "75:00", "1:02:03" or "1:02:03.5"; digits only (phone keypad): 1500 = 15:00. Empty means "not set". */
export function parseClock(input: string): ParsedClock {
  const s = input.trim()
  if (!s) return { ok: true, seconds: null }
  // Phone number pads have no colon: digits only are read like a timer. 1500 = 15:00, 13000 = 1:30:00.
  // (one or two digits stay plain seconds)
  if (/^\d{7,}$/.test(s)) return { ok: false }
  const digits = /^\d{3,6}$/.test(s) ? s : null
  const parts = digits
    ? digits.length <= 4
      ? [digits.slice(0, -2), digits.slice(-2)]
      : [digits.slice(0, -4), digits.slice(-4, -2), digits.slice(-2)]
    : s.split(':')
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return { ok: false }
  const nums = parts.map(Number)
  if (parts.slice(0, -1).some((p) => p.includes('.'))) return { ok: false }
  if (parts.length >= 2 && nums[nums.length - 1]! >= 60) return { ok: false }
  if (parts.length === 3 && nums[1]! >= 60) return { ok: false }
  return { ok: true, seconds: nums.reduce((a, b) => a * 60 + b, 0) }
}

export interface Range {
  from: number
  to: number
}

export type RangeResult = { ok: true; range: Range | null } | { ok: false; error: 'format' | 'order' | 'beyond' }

/**
 * Turn the From/To boxes into a range inside the film. Both empty = whole film (null).
 * `duration` may be unknown (null): then only the order is checked.
 */
export function resolveRange(fromText: string, toText: string, duration: number | null): RangeResult {
  const a = parseClock(fromText)
  const b = parseClock(toText)
  if (!a.ok || !b.ok) return { ok: false, error: 'format' }
  if (a.seconds === null && b.seconds === null) return { ok: true, range: null }
  const from = a.seconds ?? 0
  let to = b.seconds ?? duration ?? Infinity
  if (duration !== null && from >= duration) return { ok: false, error: 'beyond' }
  if (duration !== null) to = Math.min(to, duration)
  if (!(to > from)) return { ok: false, error: 'order' }
  if (from === 0 && duration !== null && to >= duration) return { ok: true, range: null }
  return { ok: true, range: { from, to } }
}

/** First and last window (inclusive) that own any second of [from, to). */
export function rangeWindows(from: number, to: number): { first: number; last: number } {
  const first = Math.floor(from / HOP_S)
  const last = Math.max(first, Math.ceil(to / HOP_S) - 1)
  return { first, last }
}

/** Seconds of the range finished once windows up to and including `k` are done. */
export function rangeDone(k: number, from: number, to: number): number {
  return Math.max(0, Math.min((k + 1) * HOP_S, to) - from)
}
