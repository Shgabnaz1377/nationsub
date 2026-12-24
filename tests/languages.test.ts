import { describe, expect, it } from 'vitest'
import { LANGUAGES, getLanguage, guessTextLanguage, isRtl, matchBrowserLanguage, scriptShare, toNllb, toWhisper, importLanguage } from '../src/lib/languages'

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
  it('flags the right-to-left scripts as RTL', () => {
    expect(LANGUAGES.filter((l) => l.rtl).map((l) => l.code).sort()).toEqual(['ar', 'fa', 'he', 'ps', 'ur'])
    expect(isRtl('fa')).toBe(true)
    expect(isRtl('en')).toBe(false)
    expect(isRtl('zz')).toBe(false)
  })
  it('throws for unsupported codes', () => expect(() => getLanguage('zz')).toThrow())
  it('matches browser language tags', () => {
    expect(matchBrowserLanguage('it-IT')).toBe('it')
    expect(matchBrowserLanguage('fa_IR')).toBe('fa')
    expect(matchBrowserLanguage('en-GB')).toBe('en')
    expect(matchBrowserLanguage('de-DE')).toBe('de')
    expect(matchBrowserLanguage('sw-KE')).toBeNull()
    expect(matchBrowserLanguage(undefined)).toBeNull()
  })
})

describe('guessTextLanguage', () => {
  it('tells the three languages apart from subtitle text', () => {
    expect(guessTextLanguage(['سلام، حالت چطوره؟', 'خیلی ممنون، خوبم. تو چطوری؟'])).toBe('fa')
    expect(guessTextLanguage(['What are you doing here?', 'I told you that this is not my car.'])).toBe('en')
    expect(guessTextLanguage(['Che cosa fai qui?', 'Ti ho detto che non è la mia macchina.'])).toBe('it')
  })
  it('says nothing when there is too little to go on', () => {
    expect(guessTextLanguage(['OK', '...'])).toBeNull()
    expect(guessTextLanguage(['Xyzzy plugh frobozz quux wibble wobble'])).toBeNull()
  })
})

describe('more languages (v1.9)', () => {
  it('every language has a unique code, a Whisper name, an NLLB code with a script and an English name', () => {
    expect(new Set(LANGUAGES.map((l) => l.code)).size).toBe(LANGUAGES.length)
    for (const l of LANGUAGES) {
      expect(l.code).toMatch(/^[a-z]{2}$/)
      expect(l.nllb).toMatch(/^[a-z]{3}_[A-Z][a-z]{3}$/)
      expect(l.whisper).toMatch(/^[a-z]+$/)
      expect(l.english).toBeTruthy()
    }
    expect(LANGUAGES.slice(0, 3).map((l) => l.code)).toEqual(['en', 'it', 'fa'])
  })
  it('script shares', () => {
    expect(scriptShare('Привет, как дела?', 'ru')).toBe(1)
    expect(scriptShare('سلام', 'en')).toBe(0)
    expect(scriptShare('कुछ आड़ूमे आज़िस्टर', 'hi')).toBe(1) // vowel signs are marks, not letters: never above 1
    expect(scriptShare('कुछ abc', 'hi')).toBeCloseTo(2 / 5)
    expect(scriptShare('...', 'fa')).toBe(1)
  })
  it('guesses the language of a subtitle file from its script and common words', () => {
    expect(guessTextLanguage(['مرحبا، كيف حالك؟', 'أنا بخير، شكرا لك. هل تريد القهوة؟'])).toBe('ar')
    expect(guessTextLanguage(['آپ کیسے ہیں؟', 'میں ٹھیک ہوں، شکریہ۔ یہ بہت اچھا ہے'])).toBe('ur')
    expect(guessTextLanguage(['ستاسو نوم څه دی؟', 'زه ښه یم، مننه. ډېر ښه'])).toBe('ps')
    expect(guessTextLanguage(['Привет, как дела у тебя сегодня?', 'Всё хорошо, спасибо большое.'])).toBe('ru')
    expect(guessTextLanguage(['Привіт, як твої справи сьогодні?', 'Усе добре, дякую. Їжа є.'])).toBe('uk')
    expect(guessTextLanguage(['Салом, шумо чӣ ҳол доред?', 'Ман хуб ҳастам, раҳмат. Ҷои хуб.'])).toBe('tg')
    expect(guessTextLanguage(['¿Qué estás haciendo aquí?', 'Te dije que no es mi coche, pero no me escuchas.'])).toBe('es')
    expect(guessTextLanguage(['Qu’est-ce que tu fais ici ?', 'Je ne sais pas, mais je vous dis que ce n’est pas la voiture.'])).toBe('fr')
    expect(guessTextLanguage(['Was machst du hier?', 'Ich bin nicht sicher, aber das ist nicht mein Auto und es ist kaputt.'])).toBe('de')
    expect(guessTextLanguage(['Γεια σου, τι κάνεις σήμερα;', 'Είμαι καλά, ευχαριστώ πολύ.'])).toBe('el')
    expect(guessTextLanguage(['שלום, מה שלומך היום?', 'אני בסדר, תודה רבה לך.'])).toBe('he')
    expect(guessTextLanguage(['你好，你今天怎么样？', '我很好，谢谢你。我们走吧。'])).toBe('zh')
    expect(guessTextLanguage(['こんにちは、今日は元気ですか？', 'はい、ありがとうございます。行きましょう。'])).toBe('ja')
    expect(guessTextLanguage(['안녕하세요, 오늘 어떻게 지내세요?', '저는 잘 지내요, 감사합니다.'])).toBe('ko')
    expect(guessTextLanguage(['Bạn đang làm gì ở đây vậy?', 'Tôi đã nói với bạn rồi, đây không phải là xe của tôi.'])).toBe('vi')
    expect(guessTextLanguage(['আপনি কেমন আছেন আজকে?', 'আমি ভালো আছি, ধন্যবাদ।'])).toBe('bn')
  })
})

describe('importLanguage', () => {
  const fa = ['سلام، حال شما چطور است؟', 'امروز هوا خیلی خوب است.']
  const en = ['Hello, how are you today?', 'The weather is very nice.']
  it('keeps the chosen language when the file is in its alphabet', () => {
    expect(importLanguage(en, 'it', null)).toBe('it')
    expect(importLanguage(fa, 'ur', null)).toBe('ur')
  })
  it('a Persian file opened while English is still chosen is Persian', () => {
    expect(importLanguage(fa, 'en', null)).toBe('fa')
  })
  it('auto-detect: the letters, then the last language, then English', () => {
    expect(importLanguage(fa, 'auto', 'en')).toBe('fa')
    expect(importLanguage(['ok'], 'auto', 'it')).toBe('it')
    expect(importLanguage(['ok'], 'auto', null)).toBe('en')
    expect(importLanguage(['ok'], 'de', null)).toBe('de')
  })
})
