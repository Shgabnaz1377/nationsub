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
}

export const LANGUAGES: Language[] = [
  { code: 'en', native: 'English', whisper: 'english', nllb: 'eng_Latn', rtl: false },
  { code: 'it', native: 'Italiano', whisper: 'italian', nllb: 'ita_Latn', rtl: false },
  { code: 'fa', native: 'فارسی', whisper: 'persian', nllb: 'pes_Arab', rtl: true },
]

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

/** short, very common words: enough to tell the supported Latin-script languages apart in a subtitle file */
const COMMON_WORDS: Record<string, string[]> = {
  en: ['the', 'and', 'you', 'is', 'to', 'of', 'it', 'that', 'what', 'i', 'my', 'are', 'this', 'not', 'for', 'have', 'was', 'with', 'me', 'do'],
  it: ['il', 'di', 'che', 'non', 'la', 'è', 'per', 'un', 'una', 'sono', 'ho', 'mi', 'ti', 'cosa', 'lo', 'gli', 'della', 'del', 'ma', 'perché'],
}
const RTL_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g
const LETTERS = /\p{L}/gu

/**
 * Which supported language a subtitle file is in, from its text: Arabic script means Persian (the only
 * right-to-left language here); otherwise the language whose common words appear most. null when there is
 * too little text to tell.
 */
export function guessTextLanguage(texts: string[]): string | null {
  const all = texts.join(' ')
  const letters = all.match(LETTERS)?.length ?? 0
  if (letters < 20) return null
  const rtl = all.match(RTL_SCRIPT)?.length ?? 0
  if (rtl / letters > 0.5) return LANGUAGES.find((l) => l.rtl)?.code ?? null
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
