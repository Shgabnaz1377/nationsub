import { describe, expect, it } from 'vitest'
import { normalizeForScoring, scoringWords } from '../src/lib/persianNormalize'

describe('normalizeForScoring', () => {
  it('unifies Arabic and Persian yeh and kaf', () => {
    expect(normalizeForScoring('علي كجاست')).toBe(normalizeForScoring('علی کجاست'))
    expect(normalizeForScoring('علي كجاست')).toBe('علی کجاست')
  })
  it('removes diacritics, tatweel and the zero-width non-joiner', () => {
    expect(normalizeForScoring('م\u064Fح\u064Eم\u064E\u0651د')).toBe('محمد')
    expect(normalizeForScoring('خي\u0640\u0640\u0640لی')).toBe('خیلی')
    expect(normalizeForScoring('می\u200Cخواهم')).toBe('میخواهم')
  })
  it('maps Persian and Arabic-Indic digits to one form', () => {
    expect(normalizeForScoring('۱۲۳ ٤٥٦ 789')).toBe('123 456 789')
  })
  it('strips punctuation (Persian and Latin) and bidi marks', () => {
    expect(normalizeForScoring('\u202Bسلام، چطوری؟\u202C')).toBe('سلام چطوری')
    expect(normalizeForScoring('«نه!» - گفت.')).toBe('نه گفت')
    expect(normalizeForScoring('Hello, World!')).toBe('hello world')
  })
  it('keeps nothing for punctuation-only text', () => {
    expect(normalizeForScoring(' ... ؟! ')).toBe('')
    expect(scoringWords('...')).toEqual([])
  })
})

describe('scoringWords', () => {
  it('treats the joined, ZWNJ and spaced spellings of a prefix or plural as one word', () => {
    const a = scoringWords('من می\u200Cخواهم کتاب\u200Cها را ببینم')
    expect(scoringWords('من میخواهم کتابها را ببینم')).toEqual(a)
    expect(scoringWords('من می خواهم کتاب ها را ببینم')).toEqual(a)
    expect(a).toEqual(['من', 'میخواهم', 'کتابها', 'را', 'ببینم'])
  })
  it('joins «نمی» too, but leaves a lone final «می» alone', () => {
    expect(scoringWords('نمی دونم')).toEqual(['نمیدونم'])
    expect(scoringWords('می')).toEqual(['می'])
  })
})
