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

/** Put the translated pieces back together, one string per input text. */
export function joinTranslation(plan: TranslationPlan, translated: string[]): string[] {
  return plan.groups.map((g) =>
    g
      .map((i) => (translated[i] ?? '').trim())
      .filter(Boolean)
      .join(' '),
  )
}
