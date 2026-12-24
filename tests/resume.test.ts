import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { resumeKey, resumeStore, type ResumeRecord } from '../src/lib/resumeStore'
import { estimateRemaining, formatClock, guessSeconds } from '../src/lib/estimate'
import { NLLB_MODEL, defaultQuality, needsNllb, whisperChoice } from '../src/lib/config'

const base = { name: 'film.mkv', size: 3_500_000_000, duration: 10930.4, target: 'en', quality: 'better' as const }
const rec = (over: Partial<ResumeRecord> = {}): ResumeRecord => ({
  key: resumeKey(base), savedAt: 1, nextWindow: 167, windowCount: 421, duration: 10930.4, spoken: 'fa',
  original: [{ id: 1, start: 1, end: 3, text: 'سلام' }], translated: [{ id: 1, start: 1, end: 3, text: 'Hello' }],
  asmOriginal: { pending: [{ text: 'تمام', timestamp: [4, 5] }], nextId: 2 }, asmTranslated: null, complete: false, ...over,
})

describe('resume key', () => {
  it('is file name + size + duration + language + quality', () => {
    expect(resumeKey(base)).toBe('film.mkv|3500000000|10930|en|better')
  })
  it('differs when any part differs', () => {
    const k = resumeKey(base)
    expect(resumeKey({ ...base, target: 'fa' })).not.toBe(k)
    expect(resumeKey({ ...base, quality: 'fast' })).not.toBe(k)
    expect(resumeKey({ ...base, size: base.size + 1 })).not.toBe(k)
    expect(resumeKey({ ...base, name: 'other.mkv' })).not.toBe(k)
    expect(resumeKey({ ...base, duration: 9000 })).not.toBe(k)
  })
})

describe('resume store (IndexedDB)', () => {
  beforeEach(async () => { await resumeStore.clear() })
  it('saves and loads the cues and the position', async () => {
    expect(await resumeStore.put(rec())).toBe(true)
    const got = await resumeStore.get(resumeKey(base))
    expect(got?.nextWindow).toBe(167)
    expect(got?.original[0]!.text).toBe('سلام')
    expect(got?.asmOriginal.pending[0]!.text).toBe('تمام')
  })
  it('returns null for a different file / language / quality', async () => {
    await resumeStore.put(rec())
    expect(await resumeStore.get(resumeKey({ ...base, target: 'it' }))).toBeNull()
    expect(await resumeStore.get(resumeKey({ ...base, quality: 'fast' }))).toBeNull()
  })
  it('saves the state at the moment of the call, even if the caller keeps changing its data', async () => {
    const r = rec()
    const pending = resumeStore.put(r)
    r.original.push({ id: 2, start: 5, end: 6, text: 'added after the call' })
    r.nextWindow = 999
    await pending
    const got = await resumeStore.get(resumeKey(base))
    expect(got?.original).toHaveLength(1)
    expect(got?.nextWindow).toBe(167)
  })
  it('overwrites on later saves (progress moves forward) and can delete', async () => {
    await resumeStore.put(rec())
    await resumeStore.put(rec({ nextWindow: 200 }))
    expect((await resumeStore.get(resumeKey(base)))?.nextWindow).toBe(200)
    await resumeStore.delete(resumeKey(base))
    expect(await resumeStore.get(resumeKey(base))).toBeNull()
  })
})

describe('time estimates', () => {
  it('formats clock times', () => {
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(75)).toBe('1:15')
    expect(formatClock(4350)).toBe('1:12:30')
  })
  it('estimates remaining time from the measured speed', () => {
    // 600 s of movie in 300 s of waiting = 2x real time; 3000 s left -> 1500 s
    expect(estimateRemaining(600, 3600, 300)).toBe(1500)
    expect(estimateRemaining(0, 3600, 10)).toBeNull()
    expect(estimateRemaining(10, 3600, 0.1)).toBeNull()
    expect(estimateRemaining(3600, 3600, 100)).toBe(0)
  })
  it('guesses are far longer on WASM than on WebGPU, and translation adds time', () => {
    const gpu = guessSeconds(10800, 'webgpu', 'fast', false)
    const wasm = guessSeconds(10800, 'wasm', 'better', false)
    expect(wasm).toBeGreaterThan(gpu * 10)
    expect(guessSeconds(10800, 'webgpu', 'fast', true)).toBeGreaterThan(gpu)
  })
})

describe('default quality', () => {
  it('is Better for Persian and for auto-detect, Fast for English and Italian', () => {
    expect(defaultQuality('auto')).toBe('better')
    expect(defaultQuality('fa')).toBe('better')
    expect(defaultQuality('en')).toBe('fast')
    expect(defaultQuality('it')).toBe('fast')
    expect(defaultQuality('ru')).toBe('fast') // measured: Fast 21% WER
    expect(defaultQuality('fr')).toBe('better') // measured: Fast 37% against Better 18%
    expect(defaultQuality('nl')).toBe('better')
  })
})

describe('model choice', () => {
  it('"Better" is large-v3-turbo on WebGPU with fp16 shaders', () => {
    const c = whisperChoice('better', { webgpu: true, f16: true })
    expect(c.id).toBe('onnx-community/whisper-large-v3-turbo')
    expect(c.device).toBe('webgpu')
    expect(c.approxMB).toBeGreaterThan(1500)
  })
  it('falls back to whisper-small without WebGPU or without fp16', () => {
    expect(whisperChoice('better', { webgpu: false, f16: false })).toMatchObject({ id: 'onnx-community/whisper-small', device: 'wasm' })
    expect(whisperChoice('better', { webgpu: true, f16: false })).toMatchObject({ id: 'onnx-community/whisper-small', device: 'webgpu' })
  })
  it('"Fast" stays whisper-base', () => {
    expect(whisperChoice('fast', { webgpu: true, f16: true }).id).toBe('onnx-community/whisper-base')
    // Tajik: small was measured far better than turbo, so Better keeps small even with WebGPU
    expect(whisperChoice('better', { webgpu: true, f16: true }, 'tg')).toMatchObject({ id: 'onnx-community/whisper-small', device: 'webgpu' })
    expect(whisperChoice('better', { webgpu: true, f16: true }, 'fa').id).toBe('onnx-community/whisper-large-v3-turbo')
  })
  it('Whisper translate is never used: every translation, English too, goes through NLLB', () => {
    expect(needsNllb('fa', 'en')).toBe(true)
    expect(needsNllb('auto', 'en')).toBe(true)
    expect(needsNllb('en', 'en')).toBe(false)
    expect(NLLB_MODEL.id).toContain('nllb')
  })
})
