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

function body(cue: Cue, rtl: boolean): string {
  return rtl ? rtlLines(cue.text) : cue.text
}

export function toSrt(cues: Cue[], rtl = false): string {
  return (
    cues
      .map(
        (c, i) =>
          `${i + 1}\n${formatTimestamp(c.start, ',')} --> ${formatTimestamp(c.end, ',')}\n${body(c, rtl)}\n`,
      )
      .join('\n') 
  )
}

/** `note`: a WebVTT NOTE block after the header (e.g. "machine-generated, not reviewed"); players do not show it. */
export function toVtt(cues: Cue[], rtl = false, note = ''): string {
  const blocks = cues.map(
    (c, i) =>
      `${i + 1}\n${formatTimestamp(c.start, '.')} --> ${formatTimestamp(c.end, '.')}\n${body(c, rtl)}\n`,
  )
  // a NOTE ends at the first blank line and may not contain "-->": keep it on one line, arrows removed
  const n = note.replace(/\s+/g, ' ').replace(/-->/g, '-').trim()
  return `WEBVTT\n\n${n ? `NOTE ${n}\n\n` : ''}${blocks.join('\n')}`
}

/** "My Video.mp4" + "fa" + "srt" → "My Video.fa.srt" */
export function downloadName(videoName: string, lang: string, ext: 'srt' | 'vtt'): string {
  const base = videoName.replace(/\.[^./\\]+$/, '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'subtitles'
  return `${base}.${lang}.${ext}`
}
