import { describe, expect, it } from 'vitest'
import { maxCpsFor, mergeRegions, readingChars, retimeCues, snapToSpeech, speechRegions, type SpeechRegion } from '../src/lib/timing'

const sp = (start: number, end: number): SpeechRegion => ({ start, end })
const cue = (start: number, end: number, text = 'hello there') => ({ start, end, text })

describe('snapToSpeech', () => {
  it('a glued segment that starts in silence moves to the speech onset, and its end to the last offset', () => {
    expect(snapToSpeech(cue(0, 5.1), [sp(1.9, 4.95)])).toEqual({ start: 1.9, end: 4.95 })
  })
  it('a start inside speech moves back to its onset only within 0.5 s', () => {
    expect(snapToSpeech(cue(2.3, 4), [sp(2, 4.5)])).toEqual({ start: 2, end: 4.5 })
    expect(snapToSpeech(cue(3, 4), [sp(2, 4.2)])).toEqual({ start: 3, end: 4.2 })
  })
  it('an end inside speech moves forward to its offset only within 0.5 s', () => {
    expect(snapToSpeech(cue(1, 3), [sp(1, 3.4)])!.end).toBe(3.4)
    expect(snapToSpeech(cue(1, 3), [sp(1, 5)])!.end).toBe(3)
  })
  it('several regions: first onset and last offset inside the cue', () => {
    expect(snapToSpeech(cue(0, 10), [sp(1, 2), sp(3, 4), sp(9, 9.5)])).toEqual({ start: 1, end: 9.5 })
  })
  it('no speech under the cue: null', () => {
    expect(snapToSpeech(cue(5, 6), [sp(1, 2), sp(7, 8)])).toBeNull()
  })
})

describe('retimeCues', () => {
  it('snaps, then extends a short cue into the silence after it for the minimum time', () => {
    const r = retimeCues([cue(0, 2.5, 'Hi'), cue(2.5, 6, 'How are you today?')], [sp(1.9, 2.3), sp(3, 5.5)])
    expect(r.cues.map((c) => [c.start, c.end])).toEqual([[1.9, 2.9], [3, 5.5]])
    expect(r.flags).toEqual([[], []])
  })
  it('never overlaps and keeps a 2-frame gap; flags a cue that cannot get its minimum time', () => {
    const r = retimeCues([cue(1, 1.4, 'Hi'), cue(1.5, 3, 'there you are')], null)
    expect(r.cues[0]!.end).toBeCloseTo(1.5 - 0.083, 3)
    expect(r.flags[0]).toEqual(['tooShort'])
    expect(r.cues[1]!.start).toBe(1.5)
  })
  it('respects the next cue outside the batch and the previous end', () => {
    const r = retimeCues([cue(5, 5.3, 'Yes')], null, { prevEnd: 4.95, nextStart: 5.8 })
    expect(r.cues[0]!.start).toBeCloseTo(5.033, 3)
    expect(r.cues[0]!.end).toBeCloseTo(5.717, 3)
  })
  it('extends for reading speed (Persian 15 cps) when there is silence, else flags tooFast', () => {
    const text = 'این یک جمله نسبتاً بلند است که خواندنش وقت می‌برد' // 40+ letters
    const n = readingChars(text)
    const roomy = retimeCues([{ ...cue(0, 1.5), text }], null, { maxCps: maxCpsFor('fa') })
    expect(roomy.cues[0]!.end).toBeCloseTo(n / 15, 2)
    expect(roomy.flags[0]).toEqual([])
    const tight = retimeCues([{ ...cue(0, 1.5), text }], null, { maxCps: 15, nextStart: 1.7 })
    expect(tight.flags[0]).toEqual(['tooFast'])
    expect(maxCpsFor('en')).toBe(17)
  })
  it('caps a cue at 7 s', () => {
    expect(retimeCues([cue(0, 12)], null).cues[0]!.end).toBe(7)
  })
  it('flags a cue with no speech under it and leaves it where it was', () => {
    const r = retimeCues([cue(10, 12, 'Thank you for watching')], [sp(1, 3)])
    expect(r.flags[0]).toEqual(['noSpeech'])
    expect(r.cues[0]).toMatchObject({ start: 10, end: 12 })
  })
  it('two cues snapped onto the same speech stay in order and apart', () => {
    const r = retimeCues([cue(0, 2, 'one two'), cue(2, 4, 'three four')], [sp(1, 4)])
    expect(r.cues[0]!.start).toBe(1)
    expect(r.cues[1]!.start).toBeGreaterThanOrEqual(r.cues[0]!.end + 0.083 - 1e-9)
  })
  it('keeps extra fields of the cues', () => {
    expect(retimeCues([{ ...cue(0, 2), id: 7 }], null).cues[0]!.id).toBe(7)
  })
})

describe('speechRegions', () => {
  const frame = 0.032
  const probs = (pattern: Array<[number, number]>) => pattern.flatMap(([p, secs]) => Array(Math.round(secs / frame)).fill(p) as number[])
  it('hysteresis, padding and offset', () => {
    const r = speechRegions(probs([[0.1, 1], [0.9, 1], [0.1, 1]]), frame, 100)
    expect(r.length).toBe(1)
    expect(r[0]!.start).toBeCloseTo(100 + 1 - 0.1, 1)
    expect(r[0]!.end).toBeCloseTo(100 + 2 + 0.1, 1)
  })
  it('a short pause does not split speech; a long one does', () => {
    expect(speechRegions(probs([[0.9, 1], [0.1, 0.2], [0.9, 1]]), frame).length).toBe(1)
    expect(speechRegions(probs([[0.9, 1], [0.1, 0.6], [0.9, 1]]), frame).length).toBe(2)
  })
  it('drops blips shorter than the minimum speech', () => {
    expect(speechRegions(probs([[0.1, 1], [0.9, 0.1], [0.1, 1]]), frame)).toEqual([])
  })
  it('a probability between the two thresholds keeps speech on but does not start it', () => {
    expect(speechRegions(probs([[0.4, 2]]), frame)).toEqual([])
    expect(speechRegions(probs([[0.9, 0.5], [0.4, 1.5], [0.1, 1]]), frame)[0]!.end).toBeCloseTo(2 + 0.1, 1)
  })
  it('speech running to the end of the audio is closed there', () => {
    const r = speechRegions(probs([[0.1, 1], [0.9, 1]]), frame)
    expect(r[0]!.end).toBeCloseTo(2, 1)
  })
})

describe('mergeRegions', () => {
  it('sorts and joins overlapping regions from overlapping windows', () => {
    expect(mergeRegions([sp(5, 7), sp(1, 3), sp(2.5, 4), sp(7, 8)])).toEqual([sp(1, 4), sp(5, 8)])
  })
})

describe('Silero VAD driver', () => {
  it('feeds 64 samples of context + 512 new ones, carries the state, and reads one probability per frame', async () => {
    const { vadProbabilities, detectSpeech, hasSpeechIn, VAD_FRAME } = await import('../src/lib/vad')
    const calls: Array<{ len: number; first: number; ctx0: number; state: unknown }> = []
    // fake model: probability = mean |x| of the new samples (so speech = loud), state = call count
    let n = 0
    const model = async (f: Record<string, unknown>) => {
      const x = (f.input as { data: Float32Array }).data
      calls.push({ len: x.length, first: x[64]!, ctx0: x[0]!, state: f.state })
      let s = 0
      for (let i = 64; i < x.length; i++) s += Math.abs(x[i]!)
      return { output: { data: [s / 512] }, stateN: ++n }
    }
    const tensor = (_t: string, data: Float32Array | BigInt64Array) => ({ data })
    const audio = new Float32Array(16000 * 3) // 1 s silence, 1 s "speech", 1 s silence
    audio.fill(1, 16000, 32000)
    const probs = await vadProbabilities(model, tensor, audio)
    expect(probs.length).toBe(Math.ceil(audio.length / VAD_FRAME))
    expect(calls[0]!.len).toBe(576)
    expect(calls[1]!.state).toBe(1) // the state is carried
    expect(calls[0]!.ctx0).toBe(0)
    // the context of frame k is the end of frame k-1
    const k = Math.floor(16000 / VAD_FRAME) + 2
    expect(calls[k]!.ctx0).toBe(1)
    n = 0
    calls.length = 0
    const r = await detectSpeech(model, tensor, audio, 50)
    expect(r.length).toBe(1)
    expect(r[0]!.start).toBeCloseTo(51 - 0.1, 1)
    expect(r[0]!.end).toBeCloseTo(52 + 0.1, 1)
    expect(hasSpeechIn(r, 52.5, 60)).toBe(true) // within the margin
    expect(hasSpeechIn(r, 53, 60)).toBe(false)
  })
})
