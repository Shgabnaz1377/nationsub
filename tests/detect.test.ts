import { describe, expect, it } from 'vitest'
import { pickLanguage } from '../src/lib/detect'

describe('pickLanguage', () => {
  const cands = [{ code: 'en', id: 0 }, { code: 'it', id: 1 }, { code: 'fa', id: 2 }]
  it('softmax over the supported languages only', () => {
    const r = pickLanguage([0, 0, 5, 99], cands)
    expect(r.lang).toBe('fa')
    expect(r.confident).toBe(true)
    expect(r.ranked.map((x) => x.code)).toEqual(['fa', 'en', 'it'])
    expect(r.ranked.reduce((a, b) => a + b.p, 0)).toBeCloseTo(1, 6)
  })
  it('not sure when two languages are close', () => {
    const r = pickLanguage([1, 1.1, -5], cands)
    expect(r.lang).toBe('it')
    expect(r.confident).toBe(false)
  })
  it('ignores tokens the model does not have', () => {
    const r = pickLanguage([0, 3], [...cands, { code: 'xx', id: undefined as unknown as number }])
    expect(r.lang).toBe('it')
  })
})
