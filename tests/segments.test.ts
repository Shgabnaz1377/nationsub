import { describe, expect, it } from 'vitest'
import { buildCues, resolveOverlaps, wrapText, type RawChunk } from '../src/lib/segments'

const ch = (text: string, s: number, e: number | null): RawChunk => ({ text, timestamp: [s, e] })

function assertRules(cues: ReturnType<typeof buildCues>) {
  cues.forEach((c, i) => {
    const lines = c.text.split('\n')
    expect(lines.length).toBeLessThanOrEqual(2)
    lines.forEach((l) => expect(l.length).toBeLessThanOrEqual(42))
    expect(c.end - c.start).toBeLessThanOrEqual(7.001)
    if (cues[i + 1]) expect(c.end).toBeLessThanOrEqual(cues[i + 1]!.start + 1e-6)
  })
}

describe('wrapText', () => {
  it('keeps short text on one line', () => expect(wrapText('Hello world')).toBe('Hello world'))
  it('balances two lines', () => {
    const out = wrapText('The quick brown fox jumps over the lazy dog today')
    expect(out.split('\n')).toHaveLength(2)
    out.split('\n').forEach((l) => expect(l.length).toBeLessThanOrEqual(42))
  })
})

describe('buildCues', () => {
  it('splits a long chunk by text and time', () => {
    const text = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ')
    const cues = buildCues([ch(text, 0, 20)])
    expect(cues.length).toBeGreaterThan(1)
    assertRules(cues)
    expect(cues[0]!.start).toBe(0)
    expect(cues.at(-1)!.end).toBeCloseTo(20, 1)
  })
  it('merges very short neighbours', () => {
    const cues = buildCues([ch('Hi.', 0, 0.4), ch('How are you?', 0.5, 1.2)])
    expect(cues).toHaveLength(1)
    expect(cues[0]!.text).toContain('Hi.')
  })
  it('does not merge across a long silence', () => {
    const cues = buildCues([ch('Hi.', 0, 0.4), ch('Later.', 10, 10.4)])
    expect(cues).toHaveLength(2)
  })
  it('extends short cues to one second without overlapping the next', () => {
    const cues = buildCues([ch('Short one.', 0, 0.3), ch('Next cue far away.', 5, 7)])
    expect(cues[0]!.end - cues[0]!.start).toBeGreaterThanOrEqual(1)
    assertRules(cues)
  })
  it('removes overlaps from the input and handles null ends', () => {
    const cues = buildCues([ch('One', 0, 3), ch('Two', 2, 5), ch('Three', 6, null)])
    assertRules(cues)
    expect(cues.every((c) => c.end > c.start)).toBe(true)
  })
  it('drops empty chunks and numbers cues from 1', () => {
    const cues = buildCues([ch('  ', 0, 1), ch('Real text here', 1, 3)])
    expect(cues).toHaveLength(1)
    expect(cues[0]!.id).toBe(1)
  })
  it('splits a chunk longer than 7 seconds even when the text is short', () => {
    const cues = buildCues([ch('A slow sentence that lasts forever and ever', 0, 15)])
    expect(cues.length).toBeGreaterThanOrEqual(3)
    assertRules(cues)
  })
})

describe('resolveOverlaps', () => {
  it('trims a cue that runs into the next one', () => {
    const out = resolveOverlaps([
      { id: 1, start: 0, end: 5, text: 'a' },
      { id: 2, start: 3, end: 6, text: 'b' },
    ])
    expect(out[0]!.end).toBe(3)
  })
})

describe('Chinese and Japanese (no spaces)', () => {
  it('wraps by characters at about 16 per line', () => {
    const zh = '我们明天早上八点在火车站见面然后一起去北京看长城'
    const w = wrapText(zh)
    const lines = w.split('\n')
    expect(lines).toHaveLength(2)
    expect(lines.join('')).toBe(zh)
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(16)
  })
  it('splits a long CJK chunk into several cues without spaces', () => {
    const text = '我们明天早上八点在火车站见面然后一起去北京看长城晚上再回来吃饭好不好'
    const cues = buildCues([{ text, timestamp: [0, 6] }])
    expect(cues.length).toBeGreaterThan(1)
    expect(cues.map((c) => c.text.replace(/\n/g, '')).join('')).toBe(text)
  })
  it('spaced scripts are unchanged', () => {
    expect(wrapText('one two three')).toBe('one two three')
  })
})
