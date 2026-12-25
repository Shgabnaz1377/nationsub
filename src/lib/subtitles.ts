import type { Cue } from './segments'

/** Right-to-left embedding / pop directional formatting, and right-to-left mark. */
export const RLE = '‫'
export const PDF = '‬'
export const RLM = '‏'

export function pad(n: number, w = 2): string {
  return String(n).padStart(w, '0')
}

export function formatTimestamp(seconds: number, sep: ',' | '.'): string {
  const total = Math.max(0, Math.round(seconds * 1000))
  const ms = total % 1000
  const s = Math.floor(total / 1000) % 60
  const m = Math.floor(total / 60000) % 60
  const h = Math.floor(total / 3600000)
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms, 3)}`
}

/** Wrap every line in RLE…PDF so punctuation and numbers land on the correct side. */
export function rtlLines(text: string): string {
  return text
    .split('\n')
    .map((l) => (l.trim() ? RLE + l + PDF : l))
    .join('\n')
}

/** a line written in a right-to-left script (Arabic, Persian, Hebrew…) */
export const RTL_CHARS = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/

/** 'auto': only the lines in a right-to-left script are wrapped (both languages in one cue). */
export type RtlMode = boolean | 'auto'

/**
 * The text as it may stand in a cue block: a blank line would end the cue there (players drop the rest,
 * and a re-opened file loses it), and "-->" would be read as a new timing line, so blank lines go and
 * the arrow becomes "→".
 */
export function cueText(text: string): string {
  return text
    .split('\n')
    .map((l) => l.replace(/-->/g, '→').trimEnd())
    .filter((l) => l.trim())
    .join('\n')
}

/** WebVTT cue text is markup: "&" and "<" must be written as entities, or "I <3 you" shows as "I " in players */
const vttEscape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const VTT_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f', quot: '"', apos: "'" }
/** the entities a WebVTT file may use, back to characters */
export const vttUnescape = (t: string) =>
  t.replace(/&(amp|lt|gt|nbsp|lrm|rlm|quot|apos);|&#(\d+);|&#x([0-9a-f]+);/gi, (m, name?: string, dec?: string, hex?: string) =>
    name ? VTT_ENTITIES[name.toLowerCase()]! : String.fromCodePoint(dec ? Number(dec) : parseInt(hex!, 16)))

function body(cue: Cue, rtl: RtlMode, vtt = false): string {
  const plain = cueText(cue.text)
  const text = vtt ? vttEscape(plain) : plain
  if (rtl === 'auto') return text.split('\n').map((l) => (RTL_CHARS.test(l) ? rtlLines(l) : l)).join('\n')
  return rtl ? rtlLines(text) : text
}

/** cues with nothing to show are left out of a file: an empty cue only confuses players and editors */
const shown = (cues: Cue[]) => cues.filter((c) => cueText(c.text))

export function toSrt(cues: Cue[], rtl: RtlMode = false): string {
  return (
    shown(cues)
      .map(
        (c, i) =>
          `${i + 1}\n${formatTimestamp(c.start, ',')} --> ${formatTimestamp(c.end, ',')}\n${body(c, rtl)}\n`,
      )
      .join('\n') 
  )
}

/** `note`: a WebVTT NOTE block after the header (e.g. "machine-generated, not reviewed"); players do not show it. */
export function toVtt(cues: Cue[], rtl: RtlMode = false, note = ''): string {
  const blocks = shown(cues).map(
    (c, i) =>
      `${i + 1}\n${formatTimestamp(c.start, '.')} --> ${formatTimestamp(c.end, '.')}\n${body(c, rtl, true)}\n`,
  )
  // a NOTE ends at the first blank line and may not contain "-->": keep it on one line, arrows removed
  const n = note.replace(/\s+/g, ' ').replace(/-->/g, '-').trim()
  return `WEBVTT\n\n${n ? `NOTE ${n}\n\n` : ''}${blocks.join('\n')}`
}

/** ISO 639-2 codes that subtitle sites put in file names, for the languages NationSub has */
const LANG3 = new Set(['eng', 'ita', 'per', 'fas', 'ara', 'arm', 'hye', 'aze', 'ben', 'chi', 'zho', 'dut', 'nld', 'fre', 'fra', 'ger', 'deu', 'gre', 'ell', 'heb', 'hin', 'ind', 'jpn', 'kor', 'pus', 'pol', 'por', 'rum', 'ron', 'rus', 'spa', 'swe', 'tgk', 'tur', 'ukr', 'urd', 'vie'])

/**
 * The film's name from an opened subtitle file's name: "Film.fa.srt", "Film.eng.srt", "Film.pt-BR.vtt" → "Film".
 * Only a language tag is taken off, so "Film.WEB.srt" stays "Film.WEB".
 */
export function subtitleBaseName(name: string, isLang: (code: string) => boolean): string {
  const base = name.replace(/\.(srt|vtt|ass|ssa|sbv)$/i, '')
  const m = /\.([a-z]{2,3})(?:[-_][a-z]{2,4})?$/i.exec(base)
  if (m && (isLang(m[1]!.toLowerCase()) || LANG3.has(m[1]!.toLowerCase()))) return base.slice(0, m.index)
  return base
}

/** "My Video.mp4" + "fa" + "srt" → "My Video.fa.srt" */
export function downloadName(videoName: string, lang: string, ext: 'srt' | 'vtt' | 'txt'): string {
  const base = videoName.replace(/\.[^./\\]+$/, '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'subtitles'
  return `${base}.${lang}.${ext}`
}

/** "01:02:03,456", "01:02:03.456", "02:03.456" or "1:02:03.4" → seconds; null when it is not a time */
export function parseTimestamp(s: string): number | null {
  // some tools write the milliseconds after a colon ("00:00:01:500")
  const m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:(?:[.,]|:(?=\d{3}\s*$))(\d{1,3}))?\s*$/.exec(s)
  if (!m) return null
  const h = m[1] ? Number(m[1]) : 0
  const min = Number(m[2])
  const sec = Number(m[3])
  if (min > 59 || sec > 59) return null
  const frac = m[4] ? Number(m[4].padEnd(3, '0')) / 1000 : 0
  // whole milliseconds: 2.389 must read back as 2.389, not 2.3890000000000002
  return Math.round((h * 3600 + min * 60 + sec + frac) * 1000) / 1000
}

/** direction marks that NationSub (and other tools) put around lines, and VTT/SRT markup */
const MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g
const TAGS = /<\/?(?:[a-z][a-z0-9.]*|\d[\d:.]*)(?:\s[^>]*)?>|\{\\[^}]*\}/gi

/**
 * Read an .srt or .vtt file into cues (numbers, NOTE/STYLE/REGION blocks, cue settings, markup such
 * as <i> or {\an8} and direction marks are dropped; line breaks are kept). Cues come out in time order
 * with ids 1, 2, 3… Blocks that have no valid "start --> end" line are skipped and counted.
 */
/**
 * Advanced SubStation (.ass / .ssa, common from fansub sites): the Dialogue lines of [Events].
 * Style overrides ({\\i1}, {\\pos(…)}, drawings) are dropped, \\N becomes a line break.
 */
function parseAss(text: string): { cues: Cue[]; skipped: number } {
  const cues: Cue[] = []
  let skipped = 0
  let fields = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text']
  let inEvents = false
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (/^\[.*\]$/.test(line)) { inEvents = /^\[events\]$/i.test(line); continue }
    if (!inEvents) continue
    const m = /^(Format|Dialogue)\s*:\s*(.*)$/i.exec(line)
    if (!m) continue
    if (m[1]!.toLowerCase() === 'format') { fields = m[2]!.split(',').map((f) => f.trim().toLowerCase()); continue }
    // the text is the last field and may itself contain commas
    const parts = m[2]!.split(',')
    const head = parts.slice(0, fields.length - 1)
    const body = parts.slice(fields.length - 1).join(',')
    const at = (name: string) => head[fields.indexOf(name)] ?? ''
    const start = parseTimestamp(at('start'))
    const end = parseTimestamp(at('end'))
    if (start === null || end === null || end <= start) { skipped++; continue }
    // a drawing ({\\p1}…) is a shape, not words
    if (/\{[^}]*\\p[1-9]/.test(body)) continue
    const clean = body
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\[Nn]/g, '\n')
      .replace(/\\h/g, ' ')
      .split('\n')
      .map((l) => l.replace(TAGS, '').replace(MARKS, '').trim())
      .filter(Boolean)
      .join('\n')
    if (!clean) continue
    cues.push({ id: 0, start, end, text: clean })
  }
  // the same line twice at the same time (one style for the outline, one for the text) is one cue
  cues.sort((x, y) => x.start - y.start || x.end - y.end)
  const out = cues.filter((c, i) => !(i && cues[i - 1]!.start === c.start && cues[i - 1]!.end === c.end && cues[i - 1]!.text === c.text))
  out.forEach((c, i) => (c.id = i + 1))
  return { cues: out, skipped }
}

export function parseSubtitles(input: string): { cues: Cue[]; skipped: number; repaired?: number } {
  const text = input.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n')
  // YouTube's .sbv: "0:00:01.000,0:00:03.500" as the timing line; read as SRT by writing the arrow in
  if (/^\s*\d+:\d{2}:\d{2}\.\d{3},\d+:\d{2}:\d{2}\.\d{3}\s*$/m.test(text) && !text.includes('-->'))
    return parseSubtitles(text.replace(/^(\s*\d+:\d{2}:\d{2}\.\d{3}),(\d+:\d{2}:\d{2}\.\d{3})\s*$/gm, '$1 --> $2'))
  if (/^\s*\[script info\]/i.test(text) || /^\[events\]\s*$/im.test(text)) return parseAss(text)
  const vtt = /^\s*WEBVTT/.test(text)
  const blocks = text.split(/\n[ \t]*\n+/)
  const cues: Cue[] = []
  let skipped = 0
  // cues whose end is not after their start (a typo, or a tool that wrote 0-length cues): their words are kept
  const repair = new Set<Cue>()
  for (const raw of blocks) {
    const lines = raw.split('\n').filter((l, i, a) => i < a.length - 1 || l.trim())
    if (!lines.length || !lines.some((l) => l.trim())) continue
    const first = lines.findIndex((l) => l.includes('-->'))
    if (first < 0) {
      // WEBVTT header, NOTE, STYLE and REGION blocks carry no cue; anything else is a broken block
      if (!/^(WEBVTT|NOTE|STYLE|REGION)\b/.test(lines[0]!.trim()) && !/^\d+$/.test(lines.join('').trim())) skipped++
      continue
    }
    // Files saved without the blank line between cues ("Hello\n2\n00:00:03,000 --> …") would put the next cue's
    // number and times into this cue's text: every valid "start --> end" line starts a cue of its own, and a bare
    // number just before it is that cue's number.
    const timing = (l: string) => {
      if (!l.includes('-->')) return null
      const [a, rest] = l.split('-->')
      const start = parseTimestamp(a ?? '')
      const end = parseTimestamp((rest ?? '').trim().split(/\s+/)[0] ?? '')
      return start === null || end === null ? null : { start, end }
    }
    const starts = lines.map((l, i) => (i === first || timing(l) ? i : -1)).filter((i) => i >= 0)
    starts.forEach((at, k) => {
      const next = starts[k + 1] ?? lines.length
      const t = timing(lines[at]!)
      if (!t) { skipped++; return }
      let bodyLines = lines.slice(at + 1, next)
      if (next < lines.length && bodyLines.length && /^\s*\d+\s*$/.test(bodyLines[bodyLines.length - 1]!)) bodyLines = bodyLines.slice(0, -1)
      const body = bodyLines
        .map((l) => { const x = l.replace(TAGS, ''); return (vtt ? vttUnescape(x) : x).replace(MARKS, '').trim() })
        .filter(Boolean)
        .join('\n')
      if (t.end > t.start) { cues.push({ id: 0, start: t.start, end: t.end, text: body }); return }
      if (!body) { skipped++; return }
      const c = { id: 0, start: t.start, end: t.start, text: body }
      repair.add(c)
      cues.push(c)
    })
  }
  cues.sort((x, y) => x.start - y.start)
  // a repaired cue lasts its reading time (1 to 4 s), and not past the start of the next cue that starts later
  cues.forEach((c, i) => {
    if (!repair.has(c)) return
    const next = cues.slice(i + 1).find((n) => n.start > c.start)
    const want = Math.min(4, Math.max(1, c.text.length / 17))
    c.end = Math.round((next ? Math.min(c.start + want, Math.max(next.start, c.start + 0.5)) : c.start + want) * 1000) / 1000
  })
  cues.forEach((c, i) => (c.id = i + 1))
  return repair.size ? { cues, skipped, repaired: repair.size } : { cues, skipped }
}

/**
 * A time as people read it in the editor: "0:04.5", "12:03.25", "1:14:57" (minutes:seconds under an hour,
 * hours:minutes:seconds after; up to 3 decimals, trailing zeros dropped). A long film's 4497.5 is "1:14:57.5".
 */
export function cueClock(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor(ms / 60_000) % 60
  const s = Math.floor(ms / 1000) % 60
  const frac = ms % 1000 ? '.' + String(ms % 1000).padStart(3, '0').replace(/0+$/, '') : ''
  const ss = String(s).padStart(2, '0') + frac
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/**
 * What a person types in a time box, back to seconds: "1:14:57.5", "74:57,5", "4497.5" (plain seconds) or the same
 * with Persian or Arabic digits. null when it is not a time. Whole milliseconds.
 */
export function parseClock(text: string): number | null {
  const s = text
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u066b\u060c]/g, '.') // Arabic decimal separator and comma
    .trim()
  if (/^\d+(?:[.,]\d+)?$/.test(s)) return Math.round(Number(s.replace(',', '.')) * 1000) / 1000
  const m = /^(?:(\d+):)?(\d+):(\d{1,2})(?:[.,](\d+))?$/.exec(s)
  if (!m) return null
  const h = m[1] ? Number(m[1]) : 0
  const min = Number(m[2])
  const sec = Number(m[3])
  // minutes may run past 59 only when no hours are written ("74:57")
  if (sec > 59 || (m[1] && min > 59)) return null
  const frac = m[4] ? Number('0.' + m[4]) : 0
  return Math.round((h * 3600 + min * 60 + sec + frac) * 1000) / 1000
}
