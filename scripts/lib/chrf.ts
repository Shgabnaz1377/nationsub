/**
 * chrF (Popović 2015): character n-gram F-score, n = 1..6, beta = 2, whitespace ignored, case-insensitive.
 * The usual automatic score for translation quality; 0-100, higher = closer to the reference.
 */
function grams(s: string, n: number): Map<string, number> {
  const t = s.toLowerCase().replace(/\s+/g, '')
  const m = new Map<string, number>()
  for (let i = 0; i + n <= t.length; i++) {
    const g = t.slice(i, i + n)
    m.set(g, (m.get(g) ?? 0) + 1)
  }
  return m
}

export function chrf(hyp: string, ref: string, maxN = 6, beta = 2): number {
  let p = 0
  let r = 0
  let count = 0
  for (let n = 1; n <= maxN; n++) {
    const h = grams(hyp, n)
    const g = grams(ref, n)
    const ht = [...h.values()].reduce((a, b) => a + b, 0)
    const gt = [...g.values()].reduce((a, b) => a + b, 0)
    if (!ht || !gt) continue
    let match = 0
    for (const [k, v] of h) match += Math.min(v, g.get(k) ?? 0)
    p += match / ht
    r += match / gt
    count++
  }
  if (!count) return 0
  p /= count
  r /= count
  if (p + r === 0) return 0
  return (100 * (1 + beta * beta) * p * r) / (beta * beta * p + r)
}

/** corpus chrF: the statistics of all lines pooled (more stable than averaging line scores). */
export function corpusChrf(hyps: string[], refs: string[]): number {
  return chrf(hyps.join(' \n '), refs.join(' \n '))
}
