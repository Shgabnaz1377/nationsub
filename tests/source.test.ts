import { describe, expect, it, vi } from 'vitest'
import { SAMPLE_RATE_16K, audioStart } from '../src/lib/windows'

/**
 * A fake Mediabunny whose files cannot be seeked: asking for samples from t > 0 returns nothing (or only samples
 * with wrong, tiny timestamps). The reader must then fall back to reading from the start and skipping ahead.
 * The audio is a ramp (value = sample index at 16 kHz), so the content of a window tells exactly where it came from.
 */
const RATE = 16000
let mode: 'seekable' | 'empty-seek' | 'wrong-timestamps' = 'seekable'
const DURATION = 400

vi.mock('mediabunny', () => {
  class FakeSample {
    numberOfChannels = 1
    constructor(public timestamp: number, public numberOfFrames: number) {}
    copyTo(dest: Float32Array) {
      for (let i = 0; i < this.numberOfFrames; i++) dest[i] = Math.round(this.timestamp * RATE) + i
    }
    close() {}
  }
  return {
    ALL_FORMATS: [],
    BlobSource: class {},
    Input: class {
      async getPrimaryAudioTrack() {
        return { sampleRate: RATE, canDecode: async () => true }
      }
      async getDurationFromMetadata() {
        return DURATION
      }
      async computeDuration() {
        return DURATION
      }
      dispose() {}
    },
    AudioSampleSink: class {
      async *samples(from: number) {
        if (from > 0 && mode === 'empty-seek') return
        if (from > 0 && mode === 'wrong-timestamps') {
          for (let t = 0; t < 5; t++) yield new FakeSample(t, RATE) // all before the requested start
          return
        }
        for (let t = Math.floor(from); t < DURATION; t++) yield new FakeSample(t, RATE)
      }
    },
  }
})

const { openAudioSource } = await import('../src/lib/source')

async function windowsFrom(start: number, end?: number) {
  const src = await openAudioSource(new File([], 'x.mp4'))
  const out = []
  for await (const w of src.windows(start, undefined, end)) out.push({ index: w.index, first: w.audio[0], len: w.audio.length, from: w.audioFrom })
  return out
}

describe('reading from the middle of a file', () => {
  it.each(['seekable', 'empty-seek', 'wrong-timestamps'] as const)('gives the right audio when seeking is %s', async (m) => {
    mode = m
    const ws = await windowsFrom(6, 8)
    expect(ws.map((w) => w.index)).toEqual([6, 7, 8])
    // window 6 must start exactly at 154 s of the film: the ramp value there is 154 * 16000
    expect(ws[0]!.first).toBe(Math.round(audioStart(6) * SAMPLE_RATE_16K))
    expect(ws[0]!.from).toBe(154)
    expect(ws[0]!.len).toBe(30 * SAMPLE_RATE_16K)
    expect(ws[2]!.first).toBe(Math.round(audioStart(8) * SAMPLE_RATE_16K))
  })
  it('the whole file from the start is unaffected', async () => {
    mode = 'empty-seek'
    const ws = await windowsFrom(0, 1)
    expect(ws.map((w) => w.first)).toEqual([0, Math.round(24 * SAMPLE_RATE_16K)])
  })
  it('stops after the last window of the range (nothing beyond it is read)', async () => {
    mode = 'seekable'
    expect((await windowsFrom(2, 3)).map((w) => w.index)).toEqual([2, 3])
  })
})
