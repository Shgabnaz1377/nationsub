import { describe, expect, it } from 'vitest'
import { UI_STRINGS, translate } from '../src/i18n'

describe('interface strings', () => {
  // a singular (key_one) is optional: Persian, for one, has no plural after a number
  const en = Object.keys(UI_STRINGS.en!).filter((k) => !k.endsWith('_one'))
  for (const lang of Object.keys(UI_STRINGS).filter((l) => l !== 'en')) {
    it(`${lang} has every English string, with the same {placeholders}`, () => {
      const d = UI_STRINGS[lang]!
      const missing = en.filter((k) => !(k in d))
      expect(missing).toEqual([])
      const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
      const differ = en.filter((k) => vars(UI_STRINGS.en![k]!) !== vars(d[k]!))
      expect(differ).toEqual([])
    })
  }
})

describe('one, not ones', () => {
  it('n = 1 uses the singular where the language has one; other counts and Persian are unchanged', () => {
    expect(translate('en', 'importDone', { n: 1, l: 'English' })).toBe('1 subtitle opened, in English (change it below if that is wrong).')
    expect(translate('en', 'importDone', { n: 2, l: 'English' })).toContain('2 subtitles opened')
    expect(translate('en', 'fixTimingDone', { n: 1 })).toBe('1 cue retimed.')
    expect(translate('it', 'fixTimingDone', { n: 1 })).toBe('1 sottotitolo ritemporizzato.')
    expect(translate('it', 'fixTimingDone', { n: 0 })).toBe('0 sottotitoli ritemporizzati.')
    expect(translate('fa', 'fixTimingDone', { n: 1 })).toBe('زمان‌بندی 1 زیرنویس درست شد.')
  })
  it('every singular has its plural in the same language, with the same placeholders', () => {
    for (const [lang, strings] of Object.entries(UI_STRINGS)) {
      for (const [k, v] of Object.entries(strings)) {
        if (!k.endsWith('_one')) continue
        const base = strings[k.slice(0, -4)]
        expect(base, `${lang}.${k}`).toBeDefined()
        const ph = (x: string) => [...x.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((p) => p !== 'n').sort()
        expect(ph(v), `${lang}.${k}`).toEqual(ph(base!))
      }
    }
  })
})
