import type { RawChunk } from './segments'
import { isCjkText, joinUnits, units } from './units'

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s‌‏]+/gu, ' ')
    .trim()

/**
 * Whisper sometimes gets stuck and repeats a phrase over and over. If a phrase of
 * 1-8 words occurs 3 or more times in a row, keep it once.
 */
export function collapseRepeats(text: string): string {
  // Chinese and Japanese have no spaces: their phrases are counted in characters (units), up to 12, and a
  // single character said 3 times is left alone (哈哈哈 is laughter; 谢谢谢谢谢谢 still becomes 谢谢)
  const cjk = isCjkText(text)
  let words = cjk ? units(text) : text.trim().split(/\s+/).filter(Boolean)
  const key = (w: string[]) => w.map((x) => norm(x)).join(' ')
  for (let n = cjk ? 2 : 1; n <= (cjk ? 12 : 8); n++) {
    for (let i = 0; i + 3 * n <= words.length; ) {
      const a = key(words.slice(i, i + n))
      if (a && a === key(words.slice(i + n, i + 2 * n)) && a === key(words.slice(i + 2 * n, i + 3 * n))) {
        let j = i + n
        while (j + n <= words.length && key(words.slice(j, j + n)) === a) j += n
        words = [...words.slice(0, i + n), ...words.slice(j)]
      } else i++
    }
  }
  return cjk ? joinUnits(words) : words.join(' ')
}

/**
 * Clean a window's chunks: collapse loops inside a chunk and drop a chunk that repeats
 * the one before it (`previous` is the last chunk already accepted, if any).
 * Very short lines ("Yes.") may legitimately repeat and are kept.
 */
export function cleanChunks(chunks: RawChunk[], previous?: RawChunk): RawChunk[] {
  const out: RawChunk[] = []
  let prev = previous ? norm(previous.text) : ''
  for (const c of chunks) {
    const text = collapseRepeats(c.text)
    const n = norm(text)
    if (!n) continue
    if (n === prev && n.length >= 6) continue
    out.push({ ...c, text })
    prev = n
  }
  return out
}
