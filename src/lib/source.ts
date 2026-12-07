import { ALL_FORMATS, BlobSource, AudioSampleSink, Input, type AudioSample } from 'mediabunny'
import { decodeToMono16k, AudioDecodeError } from './audio'
import { FALLBACK_MAX_BYTES, FALLBACK_MAX_MINUTES, MAX_STREAM_HOURS } from './config'
import { Resampler, SAMPLE_RATE_16K, Windower, audioStart, type AudioWindow } from './windows'

export interface AudioSource {
  mode: 'stream' | 'fallback'
  /** seconds; null only for the fallback path before decoding */
  duration: number | null
  /** Windows startWindow..endWindow (inclusive; default: to the end). Nothing past endWindow is decoded. */
  windows(startWindow: number, onStats?: (peakBuffered: number) => void, endWindow?: number): AsyncGenerator<AudioWindow>
  dispose(): void
}

/** Mix a decoded sample down to mono. For 5.1 (L R C …) the centre channel, where dialogue lives, counts double. */
function toMono(sample: AudioSample): Float32Array {
  const n = sample.numberOfFrames
  const ch = sample.numberOfChannels
  const out = new Float32Array(n)
  const tmp = new Float32Array(n)
  const use = ch >= 3 ? [0, 1, 2] : Array.from({ length: ch }, (_, i) => i)
  let total = 0
  for (const c of use) {
    sample.copyTo(tmp, { planeIndex: c, format: 'f32-planar' })
    const w = ch >= 3 && c === 2 ? 2 : 1
    for (let i = 0; i < n; i++) out[i] = out[i]! + tmp[i]! * w
    total += w
  }
  for (let i = 0; i < n; i++) out[i] = out[i]! / total
  return out
}

/** Open a file for streaming. Never reads the whole file; falls back only for formats Mediabunny can't open. */
export async function openAudioSource(file: File): Promise<AudioSource> {
  let input: Input | null = null
  try {
    input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
    const track = await input.getPrimaryAudioTrack()
    if (!track || !(await track.canDecode())) throw new Error('no decodable audio track')
    const duration = (await input.getDurationFromMetadata()) ?? (await input.computeDuration())
    if (!Number.isFinite(duration) || duration <= 0) throw new AudioDecodeError('empty', 'empty')
    if (duration > MAX_STREAM_HOURS * 3600) throw new AudioDecodeError('tooLong', 'tooLong')
    const sampleRate = track.sampleRate
    const sink = new AudioSampleSink(track)
    const inp = input
    return {
      mode: 'stream',
      duration,
      dispose: () => inp.dispose(),
      async *windows(startWindow, onStats, endWindow = Infinity) {
        const startSec = audioStart(startWindow)
        const rate = sampleRate
        /** One pass over the audio, beginning the read at `readFrom`; windows before `startSec` are skipped. */
        async function* pass(readFrom: number): AsyncGenerator<AudioWindow> {
          const windower = new Windower(startWindow)
          const rs = new Resampler(sampleRate)
          let pos = startSec // movie time of the next input frame we expect
          for await (const sample of sink.samples(readFrom)) {
            const sampleEnd = sample.timestamp + sample.numberOfFrames / rate
            // skip what lies before the requested start without decoding it further
            if (sampleEnd <= startSec) {
              sample.close()
              continue
            }
            let mono = toMono(sample)
            let ts = sample.timestamp
            sample.close()
            if (ts < startSec) {
              mono = mono.subarray(Math.round((startSec - ts) * rate))
              ts = startSec
            }
            // fill gaps with silence so the timeline never drifts
            if (ts - pos > 0.05) {
              let gap = Math.round((ts - pos) * rate)
              while (gap > 0) {
                const n = Math.min(gap, rate * 5)
                for (const w of windower.push(rs.process(new Float32Array(n)))) {
                  if (w.index > endWindow) return
                  yield w
                  if (w.index === endWindow) return
                }
                gap -= n
              }
            }
            for (const w of windower.push(rs.process(mono))) {
              if (w.index > endWindow) return
              yield w
              if (w.index === endWindow) return
            }
            pos = ts + mono.length / rate
            onStats?.(windower.peakBuffered)
          }
          for (const w of windower.flush()) {
            if (w.index > endWindow) return
            yield w
          }
        }
        // Jump straight to the start. Some files do not seek (or seek to nothing): then read from the very
        // beginning and skip ahead, which is slower but always works.
        let produced = 0
        for (const readFrom of startSec > 0 ? [startSec, 0] : [0]) {
          for await (const w of pass(readFrom)) {
            produced++
            yield w
          }
          if (produced > 0) return
        }
      },
    }
  } catch (e) {
    input?.dispose()
    if (e instanceof AudioDecodeError && e.code !== 'decode') throw e
    // Not streamable. Only small files may use the old whole-file path.
    if (file.size > FALLBACK_MAX_BYTES) throw new AudioDecodeError('bigUnsupported', 'bigUnsupported')
    return {
      mode: 'fallback',
      duration: null,
      dispose: () => undefined,
      async *windows(startWindow, _onStats, endWindow = Infinity) {
        const all = await decodeToMono16k(file) // throws decode / tooLong (30 min cap) / empty
        const windower = new Windower(startWindow)
        let from = Math.round(audioStart(startWindow) * SAMPLE_RATE_16K)
        const step = SAMPLE_RATE_16K * 5
        while (from < all.length) {
          for (const w of windower.push(all.subarray(from, from + step))) {
            if (w.index > endWindow) return
            yield w
          }
          from += step
        }
        for (const w of windower.flush()) {
          if (w.index > endWindow) return
          yield w
        }
      },
    }
  }
}

export { FALLBACK_MAX_MINUTES }
