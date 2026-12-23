/**
 * Reads a subtitle file's bytes as text, whatever its encoding.
 * Old Persian and Arabic .srt files are often Windows-1256, Russian ones Windows-1251,
 * Chinese GBK, Japanese Shift_JIS: opened as UTF-8 they turn into question marks and boxes.
 */
/**
 * Legacy encodings tried when the bytes are not valid UTF-8, each with the most common letters of the
 * languages written in it. A wrong guess still decodes (Cyrillic bytes read as Windows-1256 give Arabic
 * letters), but in the wrong proportions, so the share of these letters tells the right one apart.
 */
const LEGACY: { enc: string; common: string; multibyte?: boolean }[] = [
  { enc: 'windows-1256', common: 'اینيمرودهلتبک' }, // Persian, Arabic, Urdu
  { enc: 'windows-1251', common: 'оеаинтсрвлкм' }, // Russian, Ukrainian, Tajik
  { enc: 'windows-1253', common: 'αοιετνσρπκμλ' }, // Greek
  { enc: 'windows-1255', common: 'יוהאלמרבנתשע' }, // Hebrew
  { enc: 'gbk', common: '的一是不了人我在有他这你们来说', multibyte: true }, // Chinese
  { enc: 'shift_jis', common: 'のにはをたがでてとしいかなる', multibyte: true }, // Japanese
  { enc: 'euc-kr', common: '이다는의에가을를하고지서한은요있니습로게그나어아해일사', multibyte: true }, // Korean
]

export interface Decoded {
  text: string
  /** the encoding that was used, as the WHATWG name */
  encoding: string
}

function tryDecode(bytes: Uint8Array, enc: string, fatal: boolean): string | null {
  try {
    return new TextDecoder(enc, { fatal }).decode(bytes)
  } catch {
    return null
  }
}

/** letters only: digits, timestamps and punctuation say nothing about the encoding */
function letters(s: string): string {
  return s.replace(/[^\p{L}]/gu, '')
}

export function decodeText(bytes: Uint8Array): Decoded {
  // a byte order mark says it outright
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' }
  const utf8 = tryDecode(bytes, 'utf-8', true)
  if (utf8 !== null) return { text: utf8.replace(/^\ufeff/, ''), encoding: 'utf-8' }
  const sample = bytes.subarray(0, 64 * 1024)
  // Italian, French, Spanish… in Windows-1252: a few accented letters among plain ones.
  // Any other language read as Windows-1252 turns almost every letter into an accented one.
  const western = letters(new TextDecoder('windows-1252').decode(sample))
  const accented = western.replace(/[A-Za-z]/g, '').length
  if (western.length && accented / western.length < 0.25) return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' }
  // otherwise pick the legacy encoding that gives the most common letters of its languages
  let best: { enc: string; share: number } | null = null
  for (const { enc, common, multibyte } of LEGACY) {
    const s = tryDecode(sample, enc, true)
    if (s === null) continue
    // Latin letters (names, "WEBVTT") read the same in all of them: count only the others
    const l = letters(s).replace(/[A-Za-z]/g, '')
    if (l.length < 4) continue
    let hits = 0
    for (const ch of l) if (common.includes(ch.toLowerCase())) hits++
    // two bytes a character: half as many characters, and each common one weighs more
    const share = (hits / [...l].length) * (multibyte ? 1.5 : 1)
    if (!best || share > best.share) best = { enc, share }
  }
  if (best && best.share >= 0.15) return { text: new TextDecoder(best.enc).decode(bytes), encoding: best.enc }
  // nothing fits well: Windows-1252 at least keeps the Latin letters and digits
  return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' }
}
