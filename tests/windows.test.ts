import { describe, expect, it } from 'vitest'
import { HOP_S, OVERLAP_S, Resampler, SAMPLE_RATE_16K as SR, Windower, audioStart, isSilent, keepChunks, keepRange, shiftChunks, windowCount } from '../src/lib/windows'

/** a ramp: sample i has value i, so any slice tells us exactly which samples it holds */
const ramp = (from: number, to: number) => Float32Array.from({ length: to - from }, (_, i) => from + i)

function feed(w: Windower, totalSeconds: number, startSample = 0, piece = 1000) {
  const out = []
  const end = Math.round(totalSeconds * SR)
  for (let p = startSample; p < end; p += piece) out.push(...w.push(ramp(p, Math.min(end, p + piece))))
  out.push(...w.flush())
  return out
}

describe('window geometry', () => {
  it('is 30 s of audio per window: 26 s own + 2 s overlap each side', () => {
    expect(HOP_S + 2 * OVERLAP_S).toBe(30)
    expect(keepRange(2)).toEqual({ from: 52, to: 78 })
    expect(audioStart(0)).toBe(0)
    expect(audioStart(2)).toBe(50)
  })
  it('counts windows', () => {
    expect(windowCount(1)).toBe(1)
    expect(windowCount(26)).toBe(1)
    expect(windowCount(26.1)).toBe(2)
    expect(windowCount(3 * 3600)).toBe(Math.ceil(10800 / 26))
  })
})

describe('Windower', () => {
  it('cuts overlapping windows with the right samples', () => {
    const ws = feed(new Windower(), 100)
    expect(ws.map((w) => w.index)).toEqual([0, 1, 2, 3])
    const w1 = ws[1]!
    expect(w1.audioFrom).toBe(24) // 26 - 2 s overlap
    expect(w1.audio.length).toBe(30 * SR)
    expect(w1.audio[0]).toBe(24 * SR)
    expect(w1.audio[w1.audio.length - 1]).toBe(54 * SR - 1)
    // consecutive windows share 4 s of audio (2 s from each side of the boundary)
    const w0 = ws[0]!
    expect(w0.audio[28 * SR - 1]).toBe(28 * SR - 1)
    expect(w1.audio[4 * SR - 1]).toBe(28 * SR - 1)
  })
  it('first window has no lead-in; the last one is flushed with keepTo = Infinity', () => {
    const ws = feed(new Windower(), 60)
    expect(ws[0]!.audioFrom).toBe(0)
    expect(ws[0]!.audio.length).toBe(28 * SR)
    expect(ws.at(-1)!.keepTo).toBe(Infinity)
    expect(ws.at(-1)!.keepFrom).toBe(52)
  })
  it('window keep ranges tile the movie exactly once', () => {
    const ws = feed(new Windower(), 200)
    for (let i = 1; i < ws.length; i++) expect(ws[i]!.keepFrom).toBe(ws[i - 1]!.keepTo)
    expect(ws[0]!.keepFrom).toBe(0)
  })
  it('stays flat in memory however long the stream is', () => {
    const w = new Windower()
    const feedLong = 4 * 3600 // 4 hours of 16 kHz is 230 M samples: only the pieces are ever alive
    let count = 0
    const piece = new Float32Array(SR) // 1 s of silence, reused
    for (let s = 0; s < feedLong; s++) count += w.push(piece).length
    expect(count).toBe(Math.floor((feedLong - OVERLAP_S) / HOP_S))
    expect(w.peakBuffered).toBeLessThanOrEqual((HOP_S + 2 * OVERLAP_S + 1) * SR + SR)
  })
  it('can resume in the middle: starts at the right sample', () => {
    const start = audioStart(5) // 128 s
    const ws = feed(new Windower(5), 200, Math.round(start * SR))
    expect(ws[0]!.index).toBe(5)
    expect(ws[0]!.audio[0]).toBe(Math.round(start * SR))
    expect(ws[0]!.audioFrom).toBe(start)
  })
  it('gives the tail of the stream to a final window, so the last seconds are never lost', () => {
    // windows 0 and 1 complete at 28 s and 54 s; the 2.1 s beyond the 52 s boundary belong to window 2
    const ws = feed(new Windower(), 54.1)
    expect(ws.map((w) => w.index)).toEqual([0, 1, 2])
    expect(ws[2]!.keepTo).toBe(Infinity)
    expect(ws[2]!.audio.length).toBe(Math.round(4.1 * SR))
  })
})

describe('chunk helpers', () => {
  const c = (s: number, e: number | null) => ({ text: 'x', timestamp: [s, e] as [number, number | null] })
  it('keeps a chunk by its midpoint, so a boundary chunk is owned by exactly one window', () => {
    const chunk = c(25, 29) // straddles the 26 s boundary, midpoint 27
    expect(keepChunks([chunk], 0, 26)).toHaveLength(0)
    expect(keepChunks([chunk], 26, 52)).toHaveLength(1)
  })
  it('shifts window-relative times to movie time and keeps null ends', () => {
    expect(shiftChunks([c(1, 2), c(3, null)], 24).map((x) => x.timestamp)).toEqual([[25, 26], [27, null]])
  })
})

describe('isSilent', () => {
  it('detects silence and sound', () => {
    expect(isSilent(new Float32Array(16000))).toBe(true)
    expect(isSilent(Float32Array.from({ length: 16000 }, (_, i) => Math.sin(i / 10) * 0.2))).toBe(false)
    expect(isSilent(new Float32Array(0))).toBe(true)
  })
  it('does not mistake a steady tone for silence (no aliasing at any length)', () => {
    // 400 Hz at 16 kHz has a period of 40 samples; sampling every 20th sample would only see zeros
    for (const seconds of [26, 30, 28.5]) {
      const tone = Float32Array.from({ length: Math.round(seconds * 16000) }, (_, i) => Math.sin((2 * Math.PI * 400 * i) / 16000) * 0.4)
      expect(isSilent(tone)).toBe(false)
    }
  })
  it('sees speech that is only in part of the window', () => {
    const a = new Float32Array(30 * 16000)
    for (let i = 10 * 16000; i < 22 * 16000; i++) a[i] = Math.sin(i / 5) * 0.3
    expect(isSilent(a)).toBe(false)
  })
})

describe('Resampler', () => {
  it('passes 16 kHz through', () => {
    const x = Float32Array.of(1, 2, 3)
    expect(Array.from(new Resampler(16000).process(x))).toEqual([1, 2, 3])
  })
  it('averages 48 kHz down to 16 kHz', () => {
    const out = new Resampler(48000).process(Float32Array.from([3, 3, 3, 6, 6, 6, 9, 9, 9]))
    expect(Array.from(out)).toEqual([3, 6, 9])
  })
  it('gives the same result however the input is cut into pieces', () => {
    const x = Float32Array.from({ length: 4410 }, (_, i) => Math.sin(i / 7))
    const whole = new Resampler(44100).process(x)
    const r = new Resampler(44100)
    const parts: number[] = []
    for (let p = 0; p < x.length; p += 333) parts.push(...r.process(x.subarray(p, p + 333)))
    expect(parts.length).toBe(whole.length)
    parts.forEach((v, i) => expect(v).toBeCloseTo(whole[i]!, 5))
    expect(whole.length).toBe(1600)
  })
})
