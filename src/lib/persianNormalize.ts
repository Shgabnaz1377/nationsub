/**
 * Text normalisation for scoring Persian transcripts (WER / CER). Two transcripts of the same speech often differ
 * only in how they are typed: Arabic ي/ك vs Persian ی/ک, short-vowel marks, the zero-width non-joiner in «می\u200Cخواهم»,
 * Persian, Arabic or Latin digits, punctuation. None of that is a recognition error, so it is removed first.
 *
 * Used by the quality harness (scripts/eval). Not used to change what the user sees.
 */

/** Arabic letter forms that Persian writes differently, and letters with hamza/madda that typists vary. */
const LETTERS: Record<string, string> = {
  'ي': 'ی', // Arabic yeh
  'ى': 'ی', // alef maksura
  'ئ': 'ی', // yeh with hamza (typed both ways in colloquial text)
  'ك': 'ک', // Arabic kaf
  'ة': 'ه', // teh marbuta
  'ۀ': 'ه', // heh with yeh above
  'ؤ': 'و',
  'أ': 'ا',
  'إ': 'ا',
  'ٱ': 'ا',
}

/** Harakat, tanwin, shadda, sukun, superscript alef, Quranic marks; also the hamza above/below sign. */
const DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g
const TATWEEL = /\u0640/g
/** ZWNJ, ZWJ, LRM/RLM, the bidi embeddings and isolates (RLE…PDF wraps every Persian subtitle line), BOM */
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g
/** Persian ۰-۹ (U+06F0) and Arabic-Indic ٠-٩ (U+0660) → 0-9 */
const DIGITS = /[\u06F0-\u06F9\u0660-\u0669]/g
/** anything that is not a letter, a mark or a digit is punctuation/symbol for scoring purposes */
const PUNCT = /[^\p{L}\p{M}\p{N}\s]/gu

export function normalizeForScoring(text: string): string {
  return (
    text
      .normalize('NFC')
      // a ZWNJ separates the parts of one word («می\u200Cخواهم»), and people also type it as a space or nothing; joining
      // the parts keeps «می\u200Cخواهم», «میخواهم» and «می خواهم» apart from «می» + «خواهم» only when they wrote a space
      .replace(/\u200C/g, '')
      .replace(INVISIBLE, '')
      .replace(DIACRITICS, '')
      .replace(TATWEEL, '')
      .replace(/[يىئكةۀؤأإٱ]/g, (c) => LETTERS[c] ?? c)
      .replace(DIGITS, (d) => String(d.charCodeAt(0) - (d.charCodeAt(0) >= 0x06f0 ? 0x06f0 : 0x0660)))
      .toLowerCase()
      .replace(PUNCT, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

/**
 * Normalised words. Persian writes the verb prefix «می/نمی» and the plural «ها/های» joined, with a ZWNJ, or with a
 * space; the three spellings are one word here, so spacing alone never counts as an error.
 */
export function scoringWords(text: string): string[] {
  const n = normalizeForScoring(text)
  if (!n) return []
  const out: string[] = []
  const words = n.split(' ')
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!
    if ((w === 'می' || w === 'نمی') && i + 1 < words.length) {
      words[i + 1] = w + words[i + 1]
      continue
    }
    if ((w === 'ها' || w === 'های' || w === 'هایی') && out.length) {
      out[out.length - 1] += w
      continue
    }
    out.push(w)
  }
  return out
}

/**
 * For what the user sees: Persian written with Persian letters and punctuation. Whisper (it learned from Arabic text too), Arabic
 * keyboards and Windows-1256 files write Arabic ي ى ك, which look alike but break search, spell checkers and fonts'
 * Persian shapes. Only these letters change; diacritics, digits and spacing stay as written.
 */
export function persianWriting(text: string): string {
  return text
    .replace(/[\u064A\u0649]/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    // and Persian punctuation after a Persian word: «کجایی?» → «کجایی؟», «آره, ولی» → «آره، ولی» (Whisper writes the
    // Latin ones). After a digit or a Latin word they stay, so «1,000» and «OK?» are untouched.
    // the verb prefix می / نمی is joined to its verb with a half-space: «می خواهم» → «می‌خواهم» (Persian spelling;
    // Whisper writes a space). Only before a Persian letter, and only the whole word «می» or «نمی».
    .replace(/(^|[\s\u00AB(«"'])(ن?می) (?=[\u0620-\u064A\u066E-\u06D3\u06D5\u06FA-\u06FF])/g, '$1$2\u200c')
    .replace(/([\u0620-\u064A\u066E-\u06D3\u06D5\u06FA-\u06FF][\u064B-\u065F\u0670]*)\s*([?,;])/g, (_, a: string, p: string) => a + ({ '?': '؟', ',': '،', ';': '؛' } as Record<string, string>)[p]!)
}
