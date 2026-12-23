import { describe, expect, it } from 'vitest'
import { UI_STRINGS } from '../src/i18n'

describe('interface strings', () => {
  const en = Object.keys(UI_STRINGS.en!)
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
