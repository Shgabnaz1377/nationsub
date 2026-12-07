import { describe, expect, it } from 'vitest'
import { CueAssembler } from '../src/lib/assembler'
import { collapseRepeats, cleanChunks } from '../src/lib/cleanup'
import type { RawChunk } from '../src/lib/segments'
import { keepChunks } from '../src/lib/windows'

const ch = (text: string, s: number, e: number): RawChunk => ({ text, timestamp: [s, e] })

describe('CueAssembler across windows', () => {
  it('commits finished cues and keeps the newest open', () => {
    const a = new CueAssembler()
    const c1 = a.add([ch('Hello there.', 0, 2), ch('How are you today?', 3, 5)])
    expect(c1.map((c) => c.text)).toEqual(['Hello there.'])
    expect(a.tail().map((c) => c.text)).toEqual(['How are you today?'])
    expect(a.tail()[0]!.pending).toBe(true)
    const c2 = a.add([ch('Fine, thanks.', 30, 32)])
    expect(c2.map((c) => c.text)).toEqual(['How are you today?'])
    expect(a.flush().map((c) => c.text)).toEqual(['Fine, thanks.'])
  })
  it('numbers cues continuously and never overlaps them', () => {
    const a = new CueAssembler()
    const all = [...a.add([ch('One one one.', 0, 2), ch('Two two two.', 3, 5)]), ...a.add([ch('Three three.', 30, 32), ch('Four four.', 33, 35)]), ...a.flush()]
    expect(all.map((c) => c.id)).toEqual([1, 2, 3, 4])
    all.forEach((c, i) => i && expect(c.start).toBeGreaterThanOrEqual(all[i - 1]!.end))
  })
  it('merges a short cue at the end of one window with the start of the next', () => {
    const a = new CueAssembler()
    a.add([ch('Well,', 25, 25.5)])
    const out = [...a.add([ch('that is right.', 26, 28)]), ...a.flush()]
    expect(out).toHaveLength(1)
    expect(out[0]!.text).toContain('Well,')
    expect(out[0]!.text).toContain('that is right.')
  })
  it('does not duplicate a line heard by two overlapping windows', () => {
    // the same chunk (midpoint 27) appears in both windows; each window keeps only its own range
    const seen = ch('Heard twice.', 25, 29)
    const w0 = keepChunks([ch('Before.', 20, 22), seen], 0, 26)
    const w1 = keepChunks([seen, ch('After.', 40, 42)], 26, 52)
    const a = new CueAssembler()
    const out = [...a.add(w0), ...a.add(w1), ...a.flush()].map((c) => c.text)
    expect(out).toEqual(['Before.', 'Heard twice.', 'After.'])
  })
  it('can be saved and restored mid-run without changing the result', () => {
    const windows = [[ch('Alpha beta gamma.', 0, 2), ch('Delta.', 4, 6)], [ch('Epsilon zeta.', 30, 32)], [ch('Eta theta.', 60, 62)]]
    const straight = new CueAssembler()
    const expected = [...windows.flatMap((w) => straight.add(w)), ...straight.flush()]
    const first = new CueAssembler()
    const got = [...first.add(windows[0]!)]
    const restored = new CueAssembler({}, JSON.parse(JSON.stringify(first.state())))
    got.push(...restored.add(windows[1]!), ...restored.add(windows[2]!), ...restored.flush())
    expect(got).toEqual(expected)
  })
})

describe('repetition guard', () => {
  it('collapses a phrase repeated 3+ times to one', () => {
    expect(collapseRepeats("What's your name? No, I'm a man. ".repeat(5).trim())).toBe("What's your name? No, I'm a man.")
    expect(collapseRepeats('no no no no no')).toBe('no')
  })
  it('keeps normal repetition (twice) and normal text', () => {
    expect(collapseRepeats('very very good')).toBe('very very good')
    expect(collapseRepeats('بله بله، درسته')).toBe('بله بله، درسته')
  })
  it('works on Persian loops', () => {
    expect(collapseRepeats('من کار می‌کنم من کار می‌کنم من کار می‌کنم من کار می‌کنم')).toBe('من کار می‌کنم')
  })
  it('drops a chunk that repeats the previous one, even from the previous window', () => {
    const prev = ch('I am working for a long time.', 0, 2)
    expect(cleanChunks([ch('I am working for a long time', 3, 5), ch('Something else.', 6, 8)], prev).map((c) => c.text)).toEqual(['Something else.'])
  })
  it('keeps short repeated lines such as "Yes."', () => {
    expect(cleanChunks([ch('Yes.', 3, 4)], ch('Yes.', 0, 1))).toHaveLength(1)
  })
  it('end to end: a looped window gives a single cue', () => {
    const a = new CueAssembler()
    const out = [...a.add([ch('I am working for a long time.', 0, 3), ch('I am working for a long time.', 3, 6)]), ...a.flush()]
    expect(out.map((c) => c.text)).toEqual(['I am working for a long time.'])
  })
})
