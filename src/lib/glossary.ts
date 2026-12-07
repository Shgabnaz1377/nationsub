/**
 * A small glossary for Persian, applied BEFORE translating. Food names and forms of address
 * that machine translation mangles (kubide -> "cowboy", barg -> "leaves") are replaced by their
 * usual Latin spelling, which translators copy through unchanged.
 * Add entries here; keep them to words that should stay as transliterations.
 */
export interface GlossaryEntry {
  /** Persian-script form(s), matched as whole words */
  match: RegExp
  /** how it should appear in the translation */
  keep: string
  /** only apply if the whole text also matches this (for ambiguous words) */
  needs?: RegExp
}

// Persian/Arabic LETTERS (not punctuation such as the Persian comma U+060C)
const PERSIAN = '\\u0620-\\u064A\\u066E-\\u06D3\\u06D5'
/** whole word in Persian script; a following ZWNJ + «ها» (plural) is absorbed and becomes "s" */
const word = (alts: string) => new RegExp(`(?<![${PERSIAN}])(?:${alts})(?:(\\u200c?ها)|(?![${PERSIAN}]))`, 'g')

export const GLOSSARY: GlossaryEntry[] = [
  { match: word('کباب\\s+کوبیده'), keep: 'kabab kubideh' },
  { match: word('کوبیده|کوبیدە|کوبیدہ|کوبید'), keep: 'kubideh' },
  { match: word('کباب\\s+برگ'), keep: 'kabab barg' },
  // "برگ" alone means "leaf"; it is a dish only next to kabab
  { match: word('برگ'), keep: 'barg', needs: /کباب|چلو/ },
  { match: word('قیمه'), keep: 'gheymeh' },
  { match: word('قرمه\\s*[\\u200c]?\\s*سبزی'), keep: 'ghormeh sabzi' },
  { match: word('دوغ'), keep: 'doogh' },
  { match: word('ته\\s*[\\u200c]?\\s*دیگ'), keep: 'tahdig' },
  { match: word('چلو\\s*کباب'), keep: 'chelo kabab' },
  { match: word('قربانت\\s+برم|قربونت\\s+برم|قربانت\\s+بشم|قربونت\\s+بشم'), keep: 'ghorbanet beram' },
  { match: word('دستت\\s+درد\\s+نکنه'), keep: 'dastet dard nakoneh' },
  { match: word('نوش\\s+جان'), keep: 'noosh-e jan' },
  { match: word('جون'), keep: 'joon' },
  // "جان" after a name ("Ali jan"); not the word for "life", and not inside «نوش جان»
  { match: /(?<=[؀-ۿ]\s)(?<!نوش\s)جان(?![؀-ۿ])/g, keep: 'jan' },
  { match: word('خانم'), keep: 'khanum' },
  { match: word('آقا'), keep: 'agha' },
]

/** Replace glossary terms in Persian text; other languages are returned unchanged. */
export function applyGlossary(text: string, fromLang: string): string {
  if (fromLang !== 'fa') return text
  let out = text
  for (const e of GLOSSARY) {
    if (e.needs && !e.needs.test(text)) continue
    out = out.replace(e.match, (...args) => {
      // word(): group 1 is the plural suffix when present
      const plural = typeof args[1] === 'string' && args[1].length > 0
      return e.keep + (plural ? 's' : '')
    })
  }
  return out
}

/** The Latin words the glossary can produce, so tests/UI can check they survived translation. */
export const glossaryKeeps = () => GLOSSARY.map((g) => g.keep)
