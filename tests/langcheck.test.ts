import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM helper without types
import { checkTargetLanguage, hasRepeatedPhrase } from '../scripts/lib/langcheck.mjs'

/**
 * Every string below is a REAL output of NLLB, copied from the real-model runs (batched calls = junk,
 * one piece per call = clean). The check must reject the junk and accept the clean text.
 */
const check = (t: string, l: string) => checkTargetLanguage(t, l) as { ok: boolean; reasons: string[] }

describe('rejects real junk (batched NLLB output)', () => {
  const junk: [string, string][] = [
    ['it', 'Ciao e benvenuto. - Ciao. Pozdro. Witaj. Witam. Cześć. Dobrzy wieczór. Dzień'],
    ['it', 'Oggi parleremo del tempo. Wir werden über die Zeit sprechen. Oggi, parleremo del clima. Oggi parliamo del tempo. - Wir sprechen über das Wetter.'],
    ['it', 'Per favore, ricordati di portare il tuo ombrello domani. Bitte. Lütfen. Yarın. - Ne?'],
    ['it', 'Salve e benvenuto. - Ciao. Hej. Ahoj. Dobrý večer. Zdravím. Vítejte.'],
    ['en', 'Hello, welcome to the house. - -Eskerrik asko. -Ez. Ez.'],
    ['en', 'It\'s sunny today. It is sunny. Estas la vetero.'],
    ['en', 'The sky is blue.. La ĉielo estas blua.'],
    ['en', 'Hodiaŭ. Ni parolos pri la vetero. And the sun is shining and the sky is blue. Eta... Eta eguzki-egun eta zeru urdinak From the cities, You\'re supposed to bring the umbrella.'],
    ['en', 'One day for all. One Day for all of us. One more day Today we\'re talking about the weather.'],
    ['fa', 'سلام و خوش آمدید - - سلام - - سلام - Ahoj a welcome. - Vítanám.'],
    ['fa', 'امروز ما درباره آب و هوا صحبت خواهیم کرد. Heute werden wir über das Wetter sprechen. Heute sprechen wir über das Wetter.'],
  ]
  for (const [lang, text] of junk) it(`${lang}: ${text.slice(0, 50)}…`, () => expect(check(text, lang).ok, text).toBe(false))
})

describe('accepts the clean output (one piece per call)', () => {
  const clean: [string, string][] = [
    ['it', 'Salve e benvenuto. Oggi parleremo del tempo. E\' una giornata di sole e il cielo è blu. Per favore, ricordati di portare il tuo ombrello domani.'],
    ['it', 'Ciao e benvenuto.'],
    ['fa', 'سلام و خوش آمدید امروز ما در مورد آب و هوا صحبت خواهیم کرد. لطفاً فردا چترت رو به خودت بیاور'],
    ['en', 'Hello, welcome to the house. It\'s sunny today. The sky is blue. Please bring your umbrella tomorrow. I want a kubideh and a doogh.'],
    ['en', 'Good morning to you all. Today we\'re talking about the weather. It\'s a sunny day and the sky is blue.'],
  ]
  for (const [lang, text] of clean) it(`${lang}: ${text.slice(0, 50)}…`, () => expect(check(text, lang), text).toEqual({ ok: true, reasons: [] }))
})

describe('details', () => {
  it('explains why', () => {
    const r = check('Hello and welcome. Wir werden über die Zeit sprechen.', 'en')
    expect(r.ok).toBe(false)
    expect(r.reasons.join(' ')).toMatch(/de/)
    expect(r.reasons.join(' ')).toMatch(/ü/)
  })
  it('finds a repeated 3-word phrase, ignoring case and punctuation', () => {
    expect(hasRepeatedPhrase('One day for all. One Day for all of us.')).toBe('one day for')
    expect(hasRepeatedPhrase('A short text with no repeats.')).toBeNull()
  })
  it('rejects empty output', () => expect(check('   ', 'en').ok).toBe(false))
})
