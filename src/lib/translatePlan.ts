import { units } from './units'
import { collapseRepeats } from './cleanup'
import { applyGlossary } from './glossary'
import { splitSentences } from './sentences'

export interface TranslationPlan {
  /** flat list of short pieces to translate (the glossary is already applied) */
  segments: string[]
  /** for each input text, the indexes of its segments in `segments` */
  groups: number[][]
}

/** Split every cue text into sentences and apply the glossary. */
export function planTranslation(texts: string[], fromLang: string): TranslationPlan {
  const segments: string[] = []
  const groups = texts.map((t) => {
    const parts = splitSentences(applyGlossary(collapseRepeats(t), fromLang))
    return parts.map((p) => segments.push(p) - 1)
  })
  return { segments, groups }
}

/**
 * Translators sometimes run away: a counting scene "one two three..." turns into a long
 * enumeration, or a phrase loops. The output of one piece may never be much longer than its
 * source, and loops are collapsed. Words (characters in Chinese and Japanese), not tokens, so it works for every language pair.
 */
export function sanitizeTranslation(source: string, output: string): string {
  const text = collapseRepeats(output.trim())
  const words = text.split(/\s+/).filter(Boolean)
  // Chinese and Japanese have no spaces: count their characters, or a whole line counts as one word
  const srcWords = units(source).length
  const limit = Math.ceil(srcWords * 2.5) + 3
  return words.length > limit ? words.slice(0, limit).join(' ') : text
}

/** Put the translated pieces back together, one string per input text. */
export function joinTranslation(plan: TranslationPlan, translated: string[]): string[] {
  return plan.groups.map((g) =>
    g
      .map((i) => sanitizeTranslation(plan.segments[i] ?? '', translated[i] ?? ''))
      .filter(Boolean)
      .join(' '),
  )
}
