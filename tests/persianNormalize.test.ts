import { describe, expect, it } from 'vitest'
import { normalizeForScoring, persianWriting, scoringWords } from '../src/lib/persianNormalize'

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

describe('persianWriting: what the user sees', () => {
  it('Persian letters for the Arabic ي ى ك', () => {
    expect(persianWriting('علي كجا رفتي؟ حتى')).toBe('علی کجا رفتی؟ حتی')
  })
  it('Persian question mark, comma and semicolon after a Persian word', () => {
    expect(persianWriting('کجایی?')).toBe('کجایی؟')
    expect(persianWriting('چی گفتی ?')).toBe('چی گفتی؟')
    expect(persianWriting('آره, ولی نه; فردا')).toBe('آره، ولی نه؛ فردا')
  })
  it('numbers and Latin words keep their punctuation', () => {
    expect(persianWriting('قیمت 1,000 تومان')).toBe('قیمت 1,000 تومان')
    expect(persianWriting('۱,۰۰۰ تومان')).toBe('۱,۰۰۰ تومان')
    expect(persianWriting('OK? باشه')).toBe('OK? باشه')
  })
})

describe('persianWriting: the verb prefix می', () => {
  it('is joined to its verb with a half-space', () => {
    expect(persianWriting('من می خواهم بروم')).toBe('من می\u200cخواهم بروم')
    expect(persianWriting('نمی دونم')).toBe('نمی\u200cدونم')
    expect(persianWriting('«می گم» نه')).toBe('«می\u200cگم» نه')
  })
  it('a word that only ends in می, or a می before a number or Latin word, is left alone', () => {
    expect(persianWriting('قدیمی خانه')).toBe('قدیمی خانه')
    expect(persianWriting('کمی صبر کن')).toBe('کمی صبر کن')
    expect(persianWriting('می 5')).toBe('می 5')
    expect(persianWriting('می\u200cخواهم')).toBe('می\u200cخواهم')
  })
})
