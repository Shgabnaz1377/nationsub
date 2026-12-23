import { describe, expect, it } from 'vitest'
import { burnedName, cueIndexAt, fitLines } from '../src/lib/burn'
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
