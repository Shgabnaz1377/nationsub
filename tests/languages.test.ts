import { describe, expect, it } from 'vitest'
import { LANGUAGES, getLanguage, isRtl, matchBrowserLanguage, toNllb, toWhisper } from '../src/lib/languages'

describe('language codes', () => {
  it('maps to NLLB codes', () => {
    expect(toNllb('en')).toBe('eng_Latn')
    expect(toNllb('it')).toBe('ita_Latn')
    expect(toNllb('fa')).toBe('pes_Arab')
  })
  it('maps to Whisper names', () => {
    expect(toWhisper('fa')).toBe('persian')
    expect(toWhisper('it')).toBe('italian')
  })
  it('flags only Persian as RTL', () => {
    expect(LANGUAGES.filter((l) => l.rtl).map((l) => l.code)).toEqual(['fa'])
    expect(isRtl('fa')).toBe(true)
    expect(isRtl('en')).toBe(false)
    expect(isRtl('zz')).toBe(false)
  })
  it('throws for unsupported codes', () => expect(() => getLanguage('zz')).toThrow())
  it('matches browser language tags', () => {
    expect(matchBrowserLanguage('it-IT')).toBe('it')
    expect(matchBrowserLanguage('fa_IR')).toBe('fa')
    expect(matchBrowserLanguage('en-GB')).toBe('en')
    expect(matchBrowserLanguage('de-DE')).toBeNull()
    expect(matchBrowserLanguage(undefined)).toBeNull()
  })
})
