/**
 * Language registry. Nothing else in the app hard-codes the three v1 languages:
 * add an entry here (and a UI string set in i18n.ts) to support another one.
 */
export interface Language {
  /** ISO 639-1 code, used everywhere in the app */
  code: string
  /** Name in its own language, shown in pickers */
  native: string
  /** Whisper language name (transformers.js accepts names or codes) */
  whisper: string
  /** NLLB-200 language code */
  nllb: string
  rtl: boolean
  /** name in English (for the AI prompt) */
  english: string
}

export const LANGUAGES: Language[] = [
  // the first three are the app's own (interface languages, Persian-specific help); the rest follow by English name
  { code: 'en', native: 'English', whisper: 'english', nllb: 'eng_Latn', rtl: false, english: 'English' },
  { code: 'it', native: 'Italiano', whisper: 'italian', nllb: 'ita_Latn', rtl: false, english: 'Italian' },
  { code: 'fa', native: 'فارسی', whisper: 'persian', nllb: 'pes_Arab', rtl: true, english: 'Persian (Farsi)' },
  { code: 'ar', native: 'العربية', whisper: 'arabic', nllb: 'arb_Arab', rtl: true, english: 'Arabic' },
  { code: 'hy', native: 'Հայերեն', whisper: 'armenian', nllb: 'hye_Armn', rtl: false, english: 'Armenian' },
  { code: 'az', native: 'Azərbaycanca', whisper: 'azerbaijani', nllb: 'azj_Latn', rtl: false, english: 'Azerbaijani' },
  { code: 'zh', native: '中文', whisper: 'chinese', nllb: 'zho_Hans', rtl: false, english: 'Chinese (Simplified)' },
  { code: 'bn', native: 'বাংলা', whisper: 'bengali', nllb: 'ben_Beng', rtl: false, english: 'Bengali' },
  { code: 'nl', native: 'Nederlands', whisper: 'dutch', nllb: 'nld_Latn', rtl: false, english: 'Dutch' },
  { code: 'fr', native: 'Français', whisper: 'french', nllb: 'fra_Latn', rtl: false, english: 'French' },
  { code: 'de', native: 'Deutsch', whisper: 'german', nllb: 'deu_Latn', rtl: false, english: 'German' },
  { code: 'el', native: 'Ελληνικά', whisper: 'greek', nllb: 'ell_Grek', rtl: false, english: 'Greek' },
  { code: 'he', native: 'עברית', whisper: 'hebrew', nllb: 'heb_Hebr', rtl: true, english: 'Hebrew' },
  { code: 'hi', native: 'हिन्दी', whisper: 'hindi', nllb: 'hin_Deva', rtl: false, english: 'Hindi' },
  { code: 'id', native: 'Bahasa Indonesia', whisper: 'indonesian', nllb: 'ind_Latn', rtl: false, english: 'Indonesian' },
  { code: 'ja', native: '日本語', whisper: 'japanese', nllb: 'jpn_Jpan', rtl: false, english: 'Japanese' },
  { code: 'ko', native: '한국어', whisper: 'korean', nllb: 'kor_Hang', rtl: false, english: 'Korean' },
  { code: 'ps', native: 'پښتو', whisper: 'pashto', nllb: 'pbt_Arab', rtl: true, english: 'Pashto' },
  { code: 'pl', native: 'Polski', whisper: 'polish', nllb: 'pol_Latn', rtl: false, english: 'Polish' },
  { code: 'pt', native: 'Português', whisper: 'portuguese', nllb: 'por_Latn', rtl: false, english: 'Portuguese' },
  { code: 'ro', native: 'Română', whisper: 'romanian', nllb: 'ron_Latn', rtl: false, english: 'Romanian' },
  { code: 'ru', native: 'Русский', whisper: 'russian', nllb: 'rus_Cyrl', rtl: false, english: 'Russian' },
  { code: 'es', native: 'Español', whisper: 'spanish', nllb: 'spa_Latn', rtl: false, english: 'Spanish' },
  { code: 'sv', native: 'Svenska', whisper: 'swedish', nllb: 'swe_Latn', rtl: false, english: 'Swedish' },
  { code: 'tg', native: 'Тоҷикӣ', whisper: 'tajik', nllb: 'tgk_Cyrl', rtl: false, english: 'Tajik' },
  { code: 'tr', native: 'Türkçe', whisper: 'turkish', nllb: 'tur_Latn', rtl: false, english: 'Turkish' },
  { code: 'uk', native: 'Українська', whisper: 'ukrainian', nllb: 'ukr_Cyrl', rtl: false, english: 'Ukrainian' },
  { code: 'ur', native: 'اردو', whisper: 'urdu', nllb: 'urd_Arab', rtl: true, english: 'Urdu' },
  { code: 'vi', native: 'Tiếng Việt', whisper: 'vietnamese', nllb: 'vie_Latn', rtl: false, english: 'Vietnamese' },
]

/** the three languages the app started with: interface languages and the quick "set it by hand" buttons */
export const CORE_LANGUAGES = ['en', 'it', 'fa']

/** The writing system of a language, from its NLLB code (eng_Latn → Latn). */
export const scriptOf = (code: string) => getLanguage(code).nllb.split('_')[1]!

const SCRIPT_RE: Record<string, RegExp> = {
  Latn: /\p{Script=Latin}/gu,
  Arab: /\p{Script=Arabic}/gu,
  Cyrl: /\p{Script=Cyrillic}/gu,
  Grek: /\p{Script=Greek}/gu,
  Hebr: /\p{Script=Hebrew}/gu,
  Deva: /\p{Script=Devanagari}/gu,
  Armn: /\p{Script=Armenian}/gu,
  Hang: /\p{Script=Hangul}/gu,
  Hans: /\p{Script=Han}/gu,
  Jpan: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu,
  Beng: /\p{Script=Bengali}/gu,
}

/** Share of the letters of `text` written in the script of language `code` (1 when it has no letters). */
export function scriptShare(text: string, code: string): number {
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  if (!letters) return 1
  const re = SCRIPT_RE[scriptOf(code)]
  if (!re) return 1
  // count only letters in the script's range: some ranges also hold vowel signs, which are marks, not letters
  const one = new RegExp(re.source, re.flags.replace('g', ''))
  let inScript = 0
  for (const ch of text.match(/\p{L}/gu) ?? []) if (one.test(ch)) inScript++
  return inScript / letters
}

export function getLanguage(code: string): Language {
  const l = LANGUAGES.find((x) => x.code === code)
  if (!l) throw new Error(`Unsupported language: ${code}`)
  return l
}

export function isSupported(code: string): boolean {
  return LANGUAGES.some((x) => x.code === code)
}

export const toNllb = (code: string) => getLanguage(code).nllb
export const toWhisper = (code: string) => getLanguage(code).whisper
export const isRtl = (code: string) => LANGUAGES.find((x) => x.code === code)?.rtl ?? false

/** Map a BCP-47 tag like "it-IT" or "fa" to a supported code, or null. */
export function matchBrowserLanguage(tag: string | undefined | null): string | null {
  if (!tag) return null
  const base = tag.toLowerCase().split(/[-_]/)[0]!
  // Persian is also reported as "per"/"fas" in some environments
  const norm = base === 'per' || base === 'fas' ? 'fa' : base
  return isSupported(norm) ? norm : null
}

/** short, very common words: enough to tell the Latin-script languages apart in a subtitle file */
const COMMON_WORDS: Record<string, string[]> = {
  en: ['the', 'and', 'you', 'is', 'to', 'of', 'it', 'that', 'what', 'i', 'my', 'are', 'this', 'not', 'for', 'have', 'was', 'with', 'me', 'do'],
  it: ['il', 'di', 'che', 'non', 'la', 'è', 'per', 'un', 'una', 'sono', 'ho', 'mi', 'ti', 'cosa', 'lo', 'gli', 'della', 'del', 'ma', 'perché'],
  es: ['el', 'de', 'que', 'no', 'la', 'es', 'por', 'un', 'una', 'los', 'las', 'qué', 'está', 'pero', 'para', 'con', 'yo', 'muy', 'eso', 'esto'],
  fr: ['le', 'de', 'que', 'ne', 'pas', 'la', 'est', 'je', 'les', 'des', 'un', 'une', 'tu', 'vous', 'nous', 'ce', 'qui', 'mais', 'pour', 'avec'],
  de: ['der', 'die', 'das', 'und', 'ist', 'nicht', 'ich', 'du', 'ein', 'eine', 'zu', 'es', 'sie', 'wir', 'mit', 'auf', 'was', 'den', 'dem', 'bin'],
  pt: ['o', 'de', 'que', 'não', 'a', 'é', 'um', 'uma', 'os', 'para', 'com', 'eu', 'você', 'isso', 'está', 'mas', 'muito', 'do', 'da', 'se'],
  nl: ['de', 'het', 'een', 'en', 'is', 'niet', 'ik', 'je', 'van', 'dat', 'wat', 'we', 'zijn', 'met', 'op', 'maar', 'heb', 'ben', 'hij', 'dit'],
  tr: ['bir', 've', 'bu', 'ne', 'ben', 'sen', 'mi', 'değil', 'için', 'çok', 'var', 'yok', 'da', 'de', 'o', 'ama', 'gibi', 'şey', 'evet', 'hayır'],
  pl: ['nie', 'to', 'się', 'jest', 'w', 'i', 'na', 'że', 'co', 'jak', 'ja', 'ty', 'tak', 'z', 'do', 'ale', 'mi', 'mnie', 'już', 'jestem'],
  ro: ['și', 'nu', 'este', 'de', 'la', 'în', 'că', 'ce', 'eu', 'tu', 'un', 'o', 'pe', 'cu', 'mai', 'dar', 'sunt', 'ești', 'asta', 'aici'],
  sv: ['och', 'är', 'det', 'att', 'jag', 'du', 'inte', 'en', 'ett', 'på', 'med', 'vi', 'har', 'som', 'för', 'vad', 'den', 'av', 'men', 'så'],
  id: ['yang', 'dan', 'tidak', 'ini', 'itu', 'aku', 'saya', 'kamu', 'ada', 'apa', 'di', 'ke', 'dengan', 'akan', 'untuk', 'sudah', 'bisa', 'kita', 'mereka', 'ya'],
  az: ['və', 'bu', 'bir', 'mən', 'sən', 'nə', 'deyil', 'üçün', 'çox', 'var', 'yox', 'da', 'də', 'o', 'amma', 'kimi', 'bəli', 'xeyr', 'mənim', 'sənin'],
  vi: ['không', 'là', 'của', 'và', 'có', 'tôi', 'bạn', 'này', 'được', 'cho', 'với', 'một', 'những', 'anh', 'em', 'đi', 'gì', 'đã', 'sẽ', 'rồi'],
}
const LETTERS = /\p{L}/gu
const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0

/**
 * Which supported language a subtitle file is in, from its text: the writing system first (and, for the
 * Arabic and Cyrillic scripts, the letters only some languages use), then, for Latin script, the language
 * whose common words appear most. null when there is too little text to tell.
 */
export function guessTextLanguage(texts: string[]): string | null {
  const all = texts.join(' ')
  const letters = count(all, LETTERS)
  if (letters < 12) return null
  const share = (re: RegExp) => count(all, re) / letters
  const pick = (code: string) => (isSupported(code) ? code : null)
  if (share(/\p{Script=Arabic}/gu) > 0.5) {
    // Pashto and Urdu have letters of their own; Arabic has ة and ي/ك where Persian writes ی/ک and پ چ ژ گ
    if (count(all, /[ټډړښږځڅګ]/g) >= 2) return pick('ps')
    if (count(all, /[ٹڈڑںےھ]/g) >= 2) return pick('ur')
    const fa = count(all, /[پچژگیک]/g)
    const ar = count(all, /[ةيكى]/g)
    return pick(ar > fa ? 'ar' : 'fa')
  }
  if (share(/\p{Script=Cyrillic}/gu) > 0.5) {
    if (count(all, /[ӣӯҳқҷғ]/gi) >= 2) return pick('tg')
    if (count(all, /[іїєґ]/gi) >= 2) return pick('uk')
    return pick('ru')
  }
  if (share(/\p{Script=Hebrew}/gu) > 0.5) return pick('he')
  if (share(/\p{Script=Greek}/gu) > 0.5) return pick('el')
  if (share(/\p{Script=Devanagari}/gu) > 0.5) return pick('hi')
  if (share(/\p{Script=Armenian}/gu) > 0.5) return pick('hy')
  if (share(/\p{Script=Hangul}/gu) > 0.5) return pick('ko')
  // Japanese mixes kana with Chinese characters; Chinese has no kana
  if (share(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) > 0.5) return pick(share(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) > 0.05 ? 'ja' : 'zh')
  if (share(/\p{Script=Bengali}/gu) > 0.5) return pick('bn')
  const words = all.toLowerCase().split(/[^\p{L}']+/u).filter(Boolean)
  let best: string | null = null
  let bestScore = 0
  for (const [code, list] of Object.entries(COMMON_WORDS)) {
    if (!isSupported(code)) continue
    const set = new Set(list)
    const score = words.filter((w) => set.has(w)).length
    if (score > bestScore) { best = code; bestScore = score }
  }
  return bestScore >= 3 ? best : null
}

/**
 * The language of an opened subtitle file: the one chosen in "Spoken language" when the file is written
 * in that language's alphabet, else the one its letters show (a Persian file opened while English is
 * still chosen from the last film is Persian), else the chosen one, the last one used, or English.
 */
export function importLanguage(texts: string[], chosen: string, last?: string | null): string {
  const all = texts.join(' ')
  if (chosen !== 'auto' && scriptShare(all, chosen) >= 0.5) return chosen
  return guessTextLanguage(texts) ?? (chosen !== 'auto' ? chosen : (last ?? 'en'))
}
