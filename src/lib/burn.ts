import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, ConversionCanceledError, getFirstEncodableVideoCodec, Input, Mp4OutputFormat, Output, StreamTarget, WebMOutputFormat, type StreamTargetChunk, type VideoCodec, type VideoSample } from 'mediabunny'
import type { Cue } from './segments'
import { RTL_CHARS } from './subtitles'
import { joinPair, units } from './units'

/**
 * "Burn" subtitles into a copy of the video: every frame is decoded, the cue on screen at that time is drawn
 * on it, and the frame is encoded again (WebCodecs, through Mediabunny). The sound is copied as it is when
 * the new file can hold it, otherwise re-encoded. Everything runs on this computer; the video is never sent
 * anywhere. The new file goes straight to disk when the browser can write files (Chrome, Edge), so a
 * multi-GB film does not have to fit in memory.
 */

export type BurnSize = 'small' | 'medium' | 'large'
export interface BurnStyle {
  size: BurnSize
  /** a dark box behind the text (easier to read on bright scenes) instead of only an outline */
  box: boolean
  /** at the top of the picture, for films that already have text at the bottom */
  top?: boolean
}
export const DEFAULT_STYLE: BurnStyle = { size: 'medium', box: false, top: false }
/** text height as a share of the frame height */
const SIZE_SHARE: Record<BurnSize, number> = { small: 0.045, medium: 0.055, large: 0.068 }

export class BurnError extends Error {
  constructor(public code: 'noVideo' | 'noEncoder' | 'cannotRead' | 'cancelled', message: string = code) {
    super(message)
  }
}

/** The cue on screen at `t` (cues sorted by start, no overlaps), or null. `hint` = the index found last time. */
export function cueIndexAt(cues: Cue[], t: number, hint = 0): number {
  const ok = (i: number) => i >= 0 && i < cues.length && cues[i]!.start <= t && t < cues[i]!.end
  if (ok(hint)) return hint
  if (ok(hint + 1)) return hint + 1
  let lo = 0
  let hi = cues.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const c = cues[mid]!
    if (t < c.start) hi = mid - 1
    else if (t >= c.end) lo = mid + 1
    else return mid
  }
  return -1
}

/** Lines of a cue that fit in `maxWidth`, wrapped at spaces (a cue's own line breaks are kept). */
export function fitLines(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const out: string[] = []
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (measure(line) <= maxWidth) { out.push(line); continue }
    let cur = ''
    for (const w of units(line)) { // words, or characters for Chinese/Japanese
      const next = joinPair(cur, w)
      if (cur && measure(next) > maxWidth) { out.push(cur); cur = w } else cur = next
    }
    if (cur) out.push(cur)
  }
  return out
}

type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** Draw one cue at the bottom (or the top) of a `w`×`h` frame. */
const FONT = 'Vazirmatn, "Noto Sans", Arial, sans-serif'

/**
 * The page loads a font's letters only when the page shows them (bold Persian, for one, is often not on screen).
 * A canvas does not wait: the first frames would be drawn in a fallback font. Load what the cues need first
 * (at most a few seconds; without it the fallback font is used, as before).
 */
export async function loadBurnFont(cues: { text: string }[], wait = 4000): Promise<void> {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined
  if (!fonts?.load) return
  const chars = [...new Set(cues.map((c) => c.text).join(''))].filter((ch) => ch.trim()).join('')
  if (!chars) return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    fonts.load(`700 32px ${FONT}`, chars).catch(() => []),
    new Promise((r) => { timer = setTimeout(r, wait) }),
  ])
  clearTimeout(timer)
}

export function drawCue(ctx: Ctx, text: string, w: number, h: number, style: BurnStyle) {
  const px = Math.max(12, Math.round(h * SIZE_SHARE[style.size]))
  ctx.font = `700 ${px}px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  const lines = fitLines(text, w * 0.9, (s) => ctx.measureText(s).width)
  if (!lines.length) return
  const lineH = Math.round(px * 1.3)
  const margin = Math.round(h * 0.06)
  // baseline of the last line: 6% from the bottom, or the first line's letters 6% from the top
  const bottom = style.top ? margin + px + (lines.length - 1) * lineH : h - margin
  const x = w / 2
  lines.forEach((line, i) => {
    const y = bottom - (lines.length - 1 - i) * lineH
    ctx.direction = RTL_CHARS.test(line) ? 'rtl' : 'ltr'
    if (style.box) {
      const tw = ctx.measureText(line).width
      const pad = px * 0.3
      ctx.fillStyle = 'rgba(0,0,0,0.72)'
      ctx.fillRect(x - tw / 2 - pad, y - px * 1.02, tw + pad * 2, lineH)
    } else {
      ctx.lineJoin = 'round'
      ctx.lineWidth = Math.max(2, px * 0.16)
      ctx.strokeStyle = 'rgba(0,0,0,0.9)'
      ctx.strokeText(line, x, y)
    }
    ctx.fillStyle = '#fff'
    ctx.fillText(line, x, y)
  })
}

export interface BurnOptions {
  file: File
  /** the cues as shown (sorted, in the language to burn) */
  cues: Cue[]
  style?: BurnStyle
  /** where the new file goes; without it the file is built in memory and returned as a Blob */
  writable?: WritableStream<StreamTargetChunk>
  onProgress?: (fraction: number, seconds: number) => void
  /** what happened to the sound */
  onAudio?: (audio: 'kept' | 'dropped' | 'none') => void
  /** for tests: the codecs to try, in order */
  codecs?: VideoCodec[]
}

export interface BurnJob {
  /** the file type of the result */
  ext: 'mp4' | 'webm'
  mime: string
  run(): Promise<Blob | null>
  cancel(): Promise<void>
}

export interface BurnPlan {
  ext: 'mp4' | 'webm'
  mime: string
  codec: VideoCodec
  width: number
  height: number
}

/**
 * What the new file will be: reads the file's header, checks the picture can be decoded and picks a container and
 * a video codec the browser can encode (H.264 in mp4 first, then VP9/AV1 in mp4, then VP9/VP8 in WebM).
 */
export async function planBurn(file: File, codecs?: VideoCodec[]): Promise<BurnPlan> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => null)
    if (!track) throw new BurnError('noVideo')
    if (!(await track.canDecode())) throw new BurnError('cannotRead', `the browser cannot decode ${track.codec ?? 'this'} video`)
    const width = track.displayWidth
    const height = track.displayHeight
    const tryOrder: Array<{ fmt: 'mp4' | 'webm'; codecs: VideoCodec[] }> = codecs
      ? [{ fmt: codecs[0] === 'vp8' ? 'webm' : 'mp4', codecs }]
      : [{ fmt: 'mp4', codecs: ['avc', 'vp9', 'av1'] }, { fmt: 'webm', codecs: ['vp9', 'vp8', 'av1'] }]
    for (const t of tryOrder) {
      const codec = await getFirstEncodableVideoCodec(t.codecs, { width, height })
      if (codec) return { ext: t.fmt, mime: t.fmt === 'mp4' ? 'video/mp4' : 'video/webm', codec, width, height }
    }
    throw new BurnError('noEncoder')
  } finally {
    input.dispose()
  }
}

/** Prepare the burn with a plan from planBurn(); run() makes the file. */
export async function prepareBurn(o: BurnOptions, plan?: BurnPlan): Promise<BurnJob> {
  const p = plan ?? (await planBurn(o.file, o.codecs))
  const input = new Input({ source: new BlobSource(o.file), formats: ALL_FORMATS })
  const pick = { fmt: p.ext, codec: p.codec }
  const w = p.width
  const h = p.height
  const style = o.style ?? DEFAULT_STYLE
  const cues = o.cues.filter((c) => c.text.trim()).sort((a, b) => a.start - b.start)
  await loadBurnFont(cues)
  const format = pick.fmt === 'mp4' ? new Mp4OutputFormat() : new WebMOutputFormat()
  const target = o.writable ? new StreamTarget(o.writable, { chunked: true }) : new BufferTarget()
  const output = new Output({ format, target })
  let canvas: OffscreenCanvas | null = null
  let ctx: OffscreenCanvasRenderingContext2D | null = null
  let hint = 0
  const process = (sample: VideoSample) => {
    const sw = sample.displayWidth
    const sh = sample.displayHeight
    if (!canvas || canvas.width !== sw || canvas.height !== sh) {
      canvas = new OffscreenCanvas(sw, sh)
      ctx = canvas.getContext('2d', { alpha: false })!
    }
    sample.draw(ctx!, 0, 0, sw, sh)
    const i = cueIndexAt(cues, sample.timestamp, hint)
    if (i >= 0) { hint = i; drawCue(ctx!, cues[i]!.text, sw, sh, style) }
    return canvas
  }
  const conversion = await Conversion.init({
    input,
    output,
    tracks: 'primary',
    video: { codec: pick.codec, forceTranscode: true, process, processedWidth: w, processedHeight: h },
    audio: {},
    showWarnings: false,
  })
  const videoLost = conversion.discardedTracks.find((d) => d.track.type === 'video')
  if (!conversion.isValid || videoLost) {
    input.dispose()
    throw new BurnError(videoLost?.reason === 'no_encodable_target_codec' ? 'noEncoder' : 'cannotRead', videoLost?.reason ?? 'invalid')
  }
  const audioTracks = await input.getAudioTracks().catch(() => [])
  const audioLost = conversion.discardedTracks.some((d) => d.track.type === 'audio')
  const audioUsed = conversion.utilizedTracks.find((t) => t.type === 'audio')
  o.onAudio?.(!audioTracks.length ? 'none' : audioUsed ? 'kept' : audioLost ? 'dropped' : 'none')
  conversion.onProgress = (p, s) => o.onProgress?.(p, s)
  const mime = p.mime
  return {
    ext: pick.fmt,
    mime,
    async run() {
      try {
        await conversion.execute()
      } catch (e) {
        if (e instanceof ConversionCanceledError) throw new BurnError('cancelled')
        throw e
      } finally {
        input.dispose()
      }
      if (target instanceof BufferTarget) return target.buffer ? new Blob([target.buffer], { type: mime }) : null
      return null
    },
    async cancel() {
      await conversion.cancel()
      input.dispose()
    },
  }
}

/** "My Film.mp4" + "fa" + "mp4" → "My Film.fa-subtitled.mp4" */
export function burnedName(videoName: string, lang: string, ext: string): string {
  const base = videoName.replace(/\.[^./\\]+$/, '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'video'
  return `${base}.${lang}-subtitled.${ext}`
}
