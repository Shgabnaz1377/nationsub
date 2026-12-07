/**
 * Long-form audio is cut into windows that are sent to the worker one at a time.
 * Window k "owns" the seconds [k*HOP, (k+1)*HOP) but its audio also carries OVERLAP
 * seconds on each side, so a word at the edge is heard whole by at least one window.
 * HOP + 2*OVERLAP = 30 s, exactly one Whisper input.
 */
import type { RawChunk } from './segments'

export const SAMPLE_RATE_16K = 16000
export const HOP_S = 26
export const OVERLAP_S = 2

export interface AudioWindow {
  index: number
  /** start of `audio` in the movie, seconds */
  audioFrom: number
  audio: Float32Array
  /** the part this window is responsible for (chunk midpoints inside it are kept) */
  keepFrom: number
  keepTo: number
}

export const windowCount = (duration: number) => Math.max(1, Math.ceil(duration / HOP_S))
export const keepRange = (k: number) => ({ from: k * HOP_S, to: (k + 1) * HOP_S })
export const audioStart = (k: number) => Math.max(0, k * HOP_S - OVERLAP_S)
const audioEnd = (k: number) => (k + 1) * HOP_S + OVERLAP_S

/** Keep only chunks whose midpoint is inside the window's own range (times are absolute). */
export function keepChunks(chunks: RawChunk[], keepFrom: number, keepTo: number): RawChunk[] {
  return chunks.filter((c) => {
    const s = c.timestamp[0]
    const e = c.timestamp[1] ?? s
    const mid = (s + e) / 2
    return mid >= keepFrom && mid < keepTo
  })
}

export function shiftChunks(chunks: RawChunk[], offset: number): RawChunk[] {
  return chunks.map((c) => ({
    text: c.text,
    timestamp: [c.timestamp[0] + offset, c.timestamp[1] === null ? null : c.timestamp[1] + offset],
  }))
}

/** True for (near-)silence: skipping it saves time and avoids Whisper hallucinating on it. */
export function isSilent(audio: Float32Array, threshold = 0.004): boolean {
  if (!audio.length) return true
  // RMS over 100 evenly spaced blocks of 160 samples (10 ms). Reading whole blocks, not
  // every n-th sample, avoids aliasing: a steady tone could otherwise hit only zero crossings.
  const block = 160
  const blocks = Math.min(100, Math.max(1, Math.floor(audio.length / block)))
  const stride = Math.max(block, Math.floor((audio.length - block) / Math.max(1, blocks - 1)))
  let sum = 0
  let n = 0
  for (let b = 0; b < blocks; b++) {
    const from = Math.min(b * stride, Math.max(0, audio.length - block))
    const to = Math.min(audio.length, from + block)
    for (let i = from; i < to; i++) {
      sum += audio[i]! * audio[i]!
      n++
    }
  }
  return Math.sqrt(sum / n) < threshold
}

/**
 * Streaming resampler to 16 kHz by area averaging (a box filter, which also
 * removes frequencies Whisper cannot use). Input arrives in arbitrary pieces.
 */
export class Resampler {
  private ratio: number
  private tail = new Float32Array(0)
  /** global index of tail[0] in the input */
  private tailStart = 0
  private nextOut = 0
  constructor(inRate: number, outRate = SAMPLE_RATE_16K) {
    this.ratio = inRate / outRate
  }

  process(x: Float32Array): Float32Array {
    if (this.ratio === 1) return x
    const buf = new Float32Array(this.tail.length + x.length)
    buf.set(this.tail)
    buf.set(x, this.tail.length)
    const end = this.tailStart + buf.length
    const out: number[] = []
    const r = this.ratio
    let j = this.nextOut
    for (; (j + 1) * r <= end + 1e-9; j++) {
      const s = j * r
      const e = s + r
      let acc = 0
      for (let i = Math.floor(s); i < Math.ceil(e - 1e-9); i++) {
        const w = Math.min(i + 1, e) - Math.max(i, s)
        acc += (buf[i - this.tailStart] ?? 0) * w
      }
      out.push(acc / r)
    }
    this.nextOut = j
    const keepFrom = Math.floor(j * r)
    this.tail = buf.slice(Math.max(0, keepFrom - this.tailStart))
    this.tailStart = Math.max(this.tailStart, keepFrom)
    return Float32Array.from(out)
  }
}

/**
 * Cuts a continuous 16 kHz stream into overlapping windows. Only the audio that
 * the next window still needs is kept, so memory stays flat for any length.
 */
export class Windower {
  private chunks: Float32Array[] = []
  /** sample index (in the movie) of chunks[0][0] */
  private base: number
  private end: number
  private next: number
  peakBuffered = 0
  constructor(startWindow = 0) {
    this.next = startWindow
    this.base = this.end = Math.round(audioStart(startWindow) * SAMPLE_RATE_16K)
  }

  push(samples: Float32Array): AudioWindow[] {
    if (samples.length) {
      this.chunks.push(samples)
      this.end += samples.length
      this.peakBuffered = Math.max(this.peakBuffered, this.end - this.base)
    }
    const out: AudioWindow[] = []
    while (this.end >= Math.round(audioEnd(this.next) * SAMPLE_RATE_16K)) {
      out.push(this.cut(this.next, Math.round(audioEnd(this.next) * SAMPLE_RATE_16K), false))
      this.next++
    }
    return out
  }

  /** The stream ended: emit what is left as the final window. */
  flush(): AudioWindow[] {
    const from = Math.round(audioStart(this.next) * SAMPLE_RATE_16K)
    const owned = this.end - Math.round(keepRange(this.next).from * SAMPLE_RATE_16K)
    // less than 0.3 s that no earlier window owns: not worth a window
    if (this.next > 0 && owned < SAMPLE_RATE_16K * 0.3) return []
    if (this.end <= from) return []
    const w = this.cut(this.next, this.end, true)
    this.next++
    return [w]
  }

  private cut(k: number, endSample: number, last: boolean): AudioWindow {
    const startSample = Math.round(audioStart(k) * SAMPLE_RATE_16K)
    const audio = new Float32Array(endSample - startSample)
    let pos = this.base
    for (const c of this.chunks) {
      const cEnd = pos + c.length
      const a = Math.max(pos, startSample)
      const b = Math.min(cEnd, endSample)
      if (b > a) audio.set(c.subarray(a - pos, b - pos), a - startSample)
      pos = cEnd
    }
    // drop everything the next window no longer needs
    const keepFrom = Math.round(audioStart(k + 1) * SAMPLE_RATE_16K)
    pos = this.base
    const kept: Float32Array[] = []
    for (const c of this.chunks) {
      const cEnd = pos + c.length
      if (cEnd > keepFrom) kept.push(pos >= keepFrom ? c : c.subarray(keepFrom - pos))
      pos = cEnd
    }
    this.chunks = kept
    this.base = Math.min(Math.max(this.base, keepFrom), this.end)
    const r = keepRange(k)
    return { index: k, audioFrom: startSample / SAMPLE_RATE_16K, audio, keepFrom: r.from, keepTo: last ? Infinity : r.to }
  }
}
