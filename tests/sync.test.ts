import { describe, expect, it } from 'vitest'
import { applyMap, scaleOf, shiftCues, syncLine } from '../src/lib/sync'
import { resolveOverlaps } from '../src/lib/segments'

const cues = () => [
  { id: 1, start: 0.2, end: 1.5 },
  { id: 2, start: 10, end: 12 },
  { id: 3, start: 100, end: 103.5 },
]

describe('shiftCues', () => {
  it('shifts every cue, never below 0', () => {
    const c = cues()
    shiftCues(c, -500)
    expect(c).toEqual([{ id: 1, start: 0, end: 1 }, { id: 2, start: 9.5, end: 11.5 }, { id: 3, start: 99.5, end: 103 }])
  })
  it('a cue pushed wholly before 0:00 keeps its length instead of shrinking to nothing', () => {
    const c = [{ id: 1, start: 1, end: 2.5 }, { id: 2, start: 3, end: 4 }]
    shiftCues(c, -5000)
    expect(c).toEqual([{ id: 1, start: 0, end: 1.5 }, { id: 2, start: 0, end: 1 }])
    // and after the overlap repair the app runs next, both are shown, in their order, one after the other
    const fixed = resolveOverlaps(c.map((x) => ({ ...x, text: String(x.id) })))
    expect(fixed.map((x) => [x.text, x.start, x.end])).toEqual([['1', 0, 1.5], ['2', 1.5, 2.5]])
  })
  it('shifts only from the chosen cue onward', () => {
    const c = cues()
    shiftCues(c, 1250, 2)
    expect(c.map((x) => x.start)).toEqual([0.2, 11.25, 101.25])
    expect(c[1]!.end).toBe(13.25)
  })
  it('an unknown cue id changes nothing', () => {
    const c = cues()
    shiftCues(c, 1000, 99)
    expect(c).toEqual(cues())
  })
})

describe('two-point sync', () => {
  it('fixes 25 → 23.976 fps drift: two corrections re-time every cue on a straight line', () => {
    // subtitles timed for a 25 fps copy shown on a 23.976 fps copy run early and drift: t_real = t * 25/23.976
    const k = 25 / 23.976
    const a = { was: 60, now: 60 * k }
    const b = { was: 3000, now: 3000 * k }
    const f = syncLine(a, b)!
    const c = [{ id: 1, start: 1200, end: 1203 }]
    applyMap(c, f)
    expect(c[0]!.start).toBeCloseTo(1200 * k, 2)
    expect(c[0]!.end).toBeCloseTo(1203 * k, 2)
    expect(scaleOf(a, b)).toBeCloseTo(k, 6)
  })
  it('a pure offset is a scale of 1', () => {
    const f = syncLine({ was: 10, now: 12 }, { was: 500, now: 502 })!
    expect(f(100)).toBeCloseTo(102, 9)
  })
  it('refuses points too close together or a nonsensical scale', () => {
    expect(syncLine({ was: 10, now: 12 }, { was: 10.5, now: 13 })).toBeNull()
    expect(syncLine({ was: 10, now: 500 }, { was: 500, now: 10 })).toBeNull()
    expect(scaleOf({ was: 1, now: 1 }, { was: 1.2, now: 2 })).toBeNull()
  })
  it('applyMap never goes below 0 and keeps start < end', () => {
    const c = [{ id: 1, start: 0.5, end: 1 }]
    applyMap(c, (t) => t - 2)
    expect(c[0]!.start).toBe(0)
    expect(c[0]!.end).toBeGreaterThan(0)
  })
})
