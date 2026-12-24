/**
 * Character error rates of "Better" measured on real read speech (Google FLEURS, 10 clips per language,
 * docs/eval/accuracy.md): whisper-small, what a browser without WebGPU gets, and whisper-large-v3-turbo,
 * what Better uses with WebGPU. Both with the app's own decoding settings. Percent, rounded.
 */
export const BETTER_CER_SMALL: Record<string, number> = {
  es: 1, it: 2, ru: 2, en: 3, de: 4, pt: 4, id: 5, ko: 5, uk: 5, pl: 6, tr: 6, fr: 8, nl: 8, ar: 10, ro: 12, sv: 12, az: 13, he: 14, ur: 14, vi: 14, ja: 15, el: 16, fa: 19, zh: 20, tg: 26, hy: 31, ps: 61, hi: 66, bn: 141,
}
export const BETTER_CER_TURBO: Record<string, number> = {
  it: 1, es: 1, en: 3, ru: 0, uk: 2, de: 3, id: 3, pt: 2, ko: 4, pl: 2, nl: 2, tr: 2, ar: 7, fr: 4, sv: 8,
  el: 5, ro: 4, az: 8, he: 8, ur: 9, vi: 5, ja: 7, fa: 7, zh: 9, hy: 17, hi: 14, ps: 58, tg: 101, bn: 67,
}

/**
 * When Better runs without WebGPU: is the WebGPU model so much better for this language that the person
 * should know? Only where the result here is not already good (more than 6% of the letters wrong), the WebGPU model
 * makes at most half the errors, and is itself usable (≤ 15%).
 */
export function webgpuGain(lang: string): { here: number; webgpu: number } | null {
  const here = BETTER_CER_SMALL[lang]
  const webgpu = BETTER_CER_TURBO[lang]
  if (here === undefined || webgpu === undefined) return null
  return here > 6 && webgpu <= 15 && webgpu * 2 <= here ? { here, webgpu } : null
}
