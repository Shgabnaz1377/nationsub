// A small "is this text really in language X, and not junk?" check, for the real-model check and its tests.
// Plain JS (no dependencies). It looks for: letters that do not belong to the language, function words of OTHER
// languages, a Latin-script mix in Persian output, and a phrase that repeats.

const lc = (t) => t.toLowerCase()
export const wordsOf = (t) => lc(t).replace(/[^\p{L}\p{N}'’\s]/gu, ' ').split(/\s+/).filter(Boolean)

/** Function words that clearly belong to ONE language (words shared by several languages are left out). */
export const STOP = {
  en: ['the', 'and', 'is', 'are', 'to', 'of', 'in', 'that', 'for', 'you', 'we', 'was', 'with', 'this', 'your', 'today', 'tomorrow', 'please', 'it', 'it’s', 'it\'s', 'we\'re', 'weather', 'sky', 'welcome', 'about', 'not'],
  it: ['il', 'lo', 'gli', 'di', 'che', 'è', 'e\'', 'sono', 'del', 'della', 'per', 'con', 'non', 'oggi', 'domani', 'giornata', 'ombrello', 'ricordati', 'favore', 'benvenuto', 'benvenuti', 'cielo', 'tempo', 'tutti', 'buongiorno', 'siamo', 'parliamo', 'parleremo'],
  de: ['der', 'die', 'das', 'und', 'ist', 'nicht', 'wir', 'werden', 'über', 'heute', 'sprechen', 'ich', 'ein', 'eine', 'mit', 'wetter', 'zeit', 'bitte', 'wird'],
  es: ['el', 'los', 'las', 'es', 'para', 'con', 'por', 'hoy', 'vamos', 'hablar', 'clima', 'cosas', 'sonoros', 'día', 'soleoso', 'giorno'],
  fr: ['les', 'des', 'est', 'une', 'pour', 'nous', 'vous', 'aujourd', 'bonjour', 'pas', 'ciel'],
  pl: ['jest', 'nie', 'się', 'dzień', 'witaj', 'witam', 'cześć', 'dobry', 'dobrzy', 'pozdro', 'wieczór'],
  cs: ['je', 'ahoj', 'dobrý', 'večer', 'vítejte', 'zdravím', 'vítanám'],
  tr: ['bir', 'bu', 'lütfen', 'yarın', 'ne', 've'],
  eu: ['eta', 'eskerrik', 'asko', 'ez', 'eguzki', 'zeru', 'urdinak', 'egun'],
  eo: ['estas', 'ni', 'hodiaŭ', 'vetero', 'ĉielo', 'blua', 'parolos', 'pri'],
}

// letters allowed in a language's Latin-script text (besides a-z); anything else is a sign of another language
const ALLOWED_EXTRA = { en: 'é', it: 'àèéìíòóùú' }

const isArabicScript = (ch) => /\p{Script=Arabic}/u.test(ch)
const isLatin = (ch) => /\p{Script=Latin}/u.test(ch)

export function hasRepeatedPhrase(text, n = 3) {
  const w = wordsOf(text)
  const seen = new Set()
  for (let i = 0; i + n <= w.length; i++) {
    const g = w.slice(i, i + n).join(' ')
    if (seen.has(g)) return g
    seen.add(g)
  }
  return null
}

/** @returns {{ ok: boolean, reasons: string[] }} */
export function checkTargetLanguage(text, lang) {
  const reasons = []
  const letters = [...text].filter((c) => /\p{L}/u.test(c))
  if (!letters.length) return { ok: false, reasons: ['no text'] }
  const rep = hasRepeatedPhrase(text)
  if (rep) reasons.push(`repeats the phrase "${rep}"`)

  if (lang === 'fa') {
    const arabic = letters.filter(isArabicScript).length
    const latin = letters.filter(isLatin).length
    if (latin / letters.length > 0.1) reasons.push(`${Math.round((100 * latin) / letters.length)}% of the letters are Latin script`)
    if (arabic / letters.length < 0.85) reasons.push('not mostly Persian script')
  } else {
    const arabic = letters.filter(isArabicScript).length
    if (arabic) reasons.push('contains Arabic-script letters')
    const allowed = new Set([...'abcdefghijklmnopqrstuvwxyz', ...(ALLOWED_EXTRA[lang] ?? '')])
    const foreign = [...new Set(letters.map(lc).filter((c) => isLatin(c) && !allowed.has(c)))]
    if (foreign.length) reasons.push(`letters that do not belong to this language: ${foreign.join(' ')}`)
    const w = wordsOf(text)
    const hits = (l) => w.filter((x) => STOP[l].includes(x)).length
    const own = hits(lang)
    for (const other of Object.keys(STOP).filter((l) => l !== lang)) {
      const h = hits(other)
      if (h >= 2) reasons.push(`${h} words of another language (${other})`)
    }
    if (w.length >= 3 && own < 1) reasons.push('no word that clearly belongs to this language')
  }
  return { ok: reasons.length === 0, reasons }
}
