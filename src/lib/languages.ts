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
