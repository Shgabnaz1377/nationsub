/**
 * Chinese and Japanese are written without spaces, so "words" cannot be found by splitting at spaces. Everywhere a
 * line is wrapped, a cue is split or a translation is cut, the text is cut into UNITS instead: each Han, Hiragana or
 * Katakana character is a unit (with the punctuation right after it), and runs of other text are words as usual.
 * Joining puts a space only where one was (between words of a spaced script), never between two CJK units.
 */
const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆]/u
const CJK_ALL = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆]/gu
const CLOSING = /[、。，．！？：；」』）】〕》〉”’!?.,:;)\]"']/u

export const isCjkChar = (ch: string) => CJK_CHAR.test(ch)

/** Mostly Chinese/Japanese characters (more than 30% of the letters). */
export function isCjkText(text: string): boolean {
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  return letters > 0 && (text.match(CJK_ALL)?.length ?? 0) / letters > 0.3
}

/** Units of a text (see above). Whitespace is not kept; `joinUnits` puts the right separators back. */
export function units(text: string): string[] {
  const out: string[] = []
  for (const word of text.replace(/\s+/g, ' ').trim().split(' ')) {
    if (!word) continue
    if (!CJK_CHAR.test(word)) { out.push(word); continue }
    let cur = ''
    for (const ch of word) {
      if (CJK_CHAR.test(ch)) {
        if (cur) out.push(cur)
        cur = ch
      } else if (CLOSING.test(ch) && cur) {
        cur += ch // punctuation stays with the character before it
      } else {
        // Latin letters or digits inside a CJK run ("iPhone", "2024年"): a non-CJK run is one unit
        if (cur && !CJK_CHAR.test(cur[cur.length - 1]!) && !CLOSING.test(cur[cur.length - 1]!)) cur += ch
        else { if (cur) out.push(cur); cur = ch }
      }
    }
    if (cur) out.push(cur)
  }
  return out
}

const cjkEdge = (s: string, end: boolean) => {
  const chars = [...s]
  // skip trailing/leading punctuation to find the real character at the edge
  const seq = end ? chars.reverse() : chars
  for (const c of seq) if (!CLOSING.test(c)) return CJK_CHAR.test(c)
  return CJK_CHAR.test(seq[0] ?? '')
}

/** Join two pieces of text: no space between Chinese/Japanese characters, one space otherwise. */
export function joinPair(a: string, b: string): string {
  if (!a) return b
  if (!b) return a
  return cjkEdge(a, true) || cjkEdge(b, false) ? a + b : a + ' ' + b
}

export function joinUnits(list: string[]): string {
  return list.reduce((acc, u) => joinPair(acc, u), '')
}
