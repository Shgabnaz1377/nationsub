/**
 * NLLB drops later sentences of a long input and does better on short ones, so each cue is
 * translated sentence by sentence. Splits after . ! ? ؟ … (and Persian ۔), and after
 * the commas , ، ؛ ; but a fragment with fewer than 2 words is never left alone: it
 * is joined to its neighbour, so "Ali, come" stays together.
 */
const WORD = /[^\s]+/g
const wordCount = (s: string) => (s.match(WORD) ?? []).length

/** Break the text after sentence-ending punctuation (and trailing quotes) followed by space or end. */
function splitAfter(text: string, re: RegExp): string[] {
  const out: string[] = []
  let start = 0
  let m: RegExpExecArray | null
  re.lastIndex = 0
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length
    out.push(text.slice(start, end))
    start = end
  }
  if (start < text.length) out.push(text.slice(start))
  return out.map((s) => s.trim()).filter(Boolean)
}

// punctuation run + optional closing quote/bracket, only when followed by whitespace or the end
// Chinese/Japanese full stops end a sentence with no space after them
const SENTENCE_END = /[.!?؟…۔]+["'»”)\]]*(?=\s|$)|[。！？]+[」』”）]*/g
const COMMA = /[,،؛;]+["'»”)\]]*(?=\s|$)/g

export function splitSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const fragments = splitAfter(clean, SENTENCE_END).flatMap((s) => splitAfter(s, COMMA))
  // merge tiny fragments into a neighbour (never across a sentence end)
  const out: string[] = []
  for (let i = 0; i < fragments.length; i++) {
    const f = fragments[i]!
    const prev = out[out.length - 1]
    const prevEndsSentence = prev !== undefined && /[.!?؟…۔]["'»”)\]]*$/.test(prev)
    if (wordCount(f) < 2 && prev !== undefined && !prevEndsSentence) out[out.length - 1] = prev + ' ' + f
    else if (wordCount(f) < 2 && i + 1 < fragments.length && !/[.!?؟…۔]["'»”)\]]*$/.test(f)) fragments[i + 1] = f + ' ' + fragments[i + 1]
    else out.push(f)
  }
  return out
}
