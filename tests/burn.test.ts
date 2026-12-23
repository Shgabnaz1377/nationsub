import { describe, expect, it } from 'vitest'
import { burnedName, cueIndexAt, drawCue, fitLines } from '../src/lib/burn'
import type { Cue } from '../src/lib/segments'

const cues: Cue[] = [
  { id: 1, start: 1, end: 2, text: 'a' },
  { id: 2, start: 2.5, end: 4, text: 'b' },
  { id: 3, start: 10, end: 12, text: 'c' },
]

describe('cueIndexAt', () => {
  it('finds the cue on screen, or -1 in gaps, with or without a good hint', () => {
    expect(cueIndexAt(cues, 0.5)).toBe(-1)
    expect(cueIndexAt(cues, 1)).toBe(0)
    expect(cueIndexAt(cues, 1.99)).toBe(0)
    expect(cueIndexAt(cues, 2)).toBe(-1) // end is exclusive
    expect(cueIndexAt(cues, 3, 0)).toBe(1)
    expect(cueIndexAt(cues, 11, 0)).toBe(2)
    expect(cueIndexAt(cues, 1.5, 2)).toBe(0) // after a seek backwards
    expect(cueIndexAt(cues, 20, 2)).toBe(-1)
    expect(cueIndexAt([], 1)).toBe(-1)
  })
})

describe('fitLines', () => {
  const measure = (s: string) => s.length
  it('keeps lines that fit and the cue\'s own breaks', () => {
    expect(fitLines('one two\nthree', 10, measure)).toEqual(['one two', 'three'])
  })
  it('wraps a line that is too wide at spaces, never cutting a word', () => {
    expect(fitLines('one two three four', 9, measure)).toEqual(['one two', 'three', 'four'])
    expect(fitLines('incomprehensibilities', 5, measure)).toEqual(['incomprehensibilities'])
  })
  it('drops empty lines', () => {
    expect(fitLines(' \n x \n', 10, measure)).toEqual(['x'])
  })
})

describe('burnedName', () => {
  it('names the copy after the film and the language', () => {
    expect(burnedName('My Film.mkv', 'fa', 'mp4')).toBe('My Film.fa-subtitled.mp4')
    expect(burnedName('a:b.mov', 'en', 'webm')).toBe('a_b.en-subtitled.webm')
  })
})

describe('drawCue', () => {
  /** a canvas that only records where text is written */
  function fakeCtx() {
    const ys: number[] = []
    const ctx = {
      font: '', textAlign: '', textBaseline: '', direction: '', lineJoin: '', lineWidth: 0, strokeStyle: '', fillStyle: '',
      measureText: (s: string) => ({ width: s.length * 10 }),
      strokeText: () => {},
      fillRect: () => {},
      fillText: (_: string, __: number, y: number) => ys.push(y),
    }
    return { ctx: ctx as unknown as CanvasRenderingContext2D, ys }
  }
  it('puts the text near the bottom, or near the top when asked', () => {
    const bottom = fakeCtx()
    drawCue(bottom.ctx, 'one\ntwo', 1280, 720, { size: 'medium', box: false })
    expect(bottom.ys).toHaveLength(2)
    expect(bottom.ys[1]).toBe(720 - Math.round(720 * 0.06))
    expect(bottom.ys[0]).toBeLessThan(bottom.ys[1]!)
    const top = fakeCtx()
    drawCue(top.ctx, 'one\ntwo', 1280, 720, { size: 'medium', box: false, top: true })
    const px = Math.round(720 * 0.055)
    expect(top.ys[0]).toBe(Math.round(720 * 0.06) + px) // the first line's letters start 6% from the top
    expect(top.ys[1]).toBeGreaterThan(top.ys[0]!)
    expect(top.ys[1]).toBeLessThan(720 / 3)
  })
})
