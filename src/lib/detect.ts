/**
 * Spoken-language detection from Whisper's first decoder step: the scores of the language tokens of the languages
 * the app supports, turned into probabilities over those languages only. Shared by the speech worker and the
 * detection lab (scripts/lab/detect-lab.ts), so the lab measures exactly what the app decides.
 */
export interface LangCandidate {
  code: string
  /** the token id of <|code|> in Whisper's vocabulary */
  id: number
}
export interface LangPick {
  lang: string
  /** the chosen language's probability is at least `threshold` */
  confident: boolean
  p: number
  ranked: Array<{ code: string; p: number }>
}

export const CONFIDENT_AT = 0.6

export function pickLanguage(logits: ArrayLike<number>, candidates: LangCandidate[], threshold = CONFIDENT_AT): LangPick {
  const scores = candidates.map((c) => (Number.isInteger(c.id) && c.id >= 0 ? (logits[c.id] ?? -Infinity) : -Infinity))
  const max = Math.max(...scores)
  const exps = scores.map((v) => (Number.isFinite(v) ? Math.exp(v - max) : 0))
  const sum = exps.reduce((a, b) => a + b, 0) || 1
  const ranked = candidates.map((c, i) => ({ code: c.code, p: exps[i]! / sum })).sort((a, b) => b.p - a.p)
  const top = ranked[0] ?? { code: candidates[0]?.code ?? 'en', p: 0 }
  return { lang: top.code, confident: top.p >= threshold, p: top.p, ranked }
}
