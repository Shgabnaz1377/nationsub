import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Engine } from '../src/lib/engine'
import { SubtitleJob, type Progress, type Tracks } from '../src/lib/job'
import type { WindowRequest } from '../src/lib/protocol'
import { resumeStore } from '../src/lib/resumeStore'
import type { AudioSource } from '../src/lib/source'
import { SAMPLE_RATE_16K, keepRange } from '../src/lib/windows'
import { rangeWindows } from '../src/lib/range'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const tracks = (): Tracks => ({ original: [], translated: null, tailOriginal: [], tailTranslated: [] })
const file = { name: 'film.mkv', size: 123456 } as File

/** A film of `duration` seconds that yields tone windows (never silent). */
function fakeSource(duration: number, onWindow?: (k: number) => void): AudioSource {
  return {
    mode: 'stream',
    duration,
    dispose: () => undefined,
    async *windows(start, _stats, end = Infinity) {
      const n = Math.ceil(duration / 26)
      for (let k = start; k < n && k <= end; k++) {
        onWindow?.(k)
        const r = keepRange(k)
        yield { index: k, audioFrom: Math.max(0, r.from - 2), audio: new Float32Array(SAMPLE_RATE_16K).fill(0.3), keepFrom: r.from, keepTo: k === n - 1 ? Infinity : r.to }
      }
    },
  }
}

interface Fake {
  engine: Engine
  log: string[]
  asrDelay: number
  trDelay: number
  translateCalls: string[][]
}
/** ASR gives one line per window ("w7"); translation gives "T:w7" after a delay. */
function fakeEngine(opts: { asrDelay?: number; trDelay?: number } = {}): Fake {
  const f: Fake = { engine: null as unknown as Engine, log: [], asrDelay: opts.asrDelay ?? 15, trDelay: opts.trDelay ?? 50, translateCalls: [] }
  let dead = false
  f.engine = {
    async start() {},
    async process(req: WindowRequest) {
      f.log.push(`asr-start ${req.index}`)
      await sleep(f.asrDelay)
      if (dead) throw new Error('cancelled')
      f.log.push(`asr-end ${req.index}`)
      return { index: req.index, spoken: 'fa', original: [{ text: `w${req.index}`, timestamp: [req.keepFrom + 0.5, req.keepFrom + 2.5] as [number, number] }] }
    },
    startTranslator() {},
    async translate(_spoken, texts) {
      f.translateCalls.push(texts)
      f.log.push(`tr-start ${texts[0]}`)
      await sleep(f.trDelay)
      if (dead) throw new Error('cancelled')
      f.log.push(`tr-end ${texts[0]}`)
      return texts.map((t) => `T:${t}`)
    },
    cancel() {
      dead = true
    },
  }
  return f
}

const make = (f: Fake, t: Tracks, extra: Partial<ConstructorParameters<typeof SubtitleJob>[0]> = {}, duration = 260, onWindow?: (k: number) => void) =>
  new SubtitleJob({ file, target: 'en', spoken: 'fa', quality: 'better', engine: f.engine, tracks: t, onProgress: () => undefined, onEvent: () => undefined, openSource: async () => fakeSource(duration, onWindow), ...extra })

beforeEach(async () => { await resumeStore.clear() })

describe('translation overlaps with transcription', () => {
  it('starts hearing window N+1 while window N is still being translated', async () => {
    const f = fakeEngine()
    const t = tracks()
    expect(await make(f, t).run()).toBe('done')
    const at = (s: string) => f.log.indexOf(s)
    expect(at('asr-start 1')).toBeGreaterThan(-1)
    expect(at('asr-start 1')).toBeLessThan(at('tr-end w0'))
    expect(at('asr-start 2')).toBeLessThan(at('tr-end w1'))
  })
  it('keeps both tracks complete, in order, with one cue per window', async () => {
    const f = fakeEngine()
    const t = tracks()
    await make(f, t).run()
    expect(t.original.map((c) => c.text)).toEqual(Array.from({ length: 10 }, (_, k) => `w${k}`))
    expect(t.translated!.map((c) => c.text)).toEqual(Array.from({ length: 10 }, (_, k) => `T:w${k}`))
    expect(t.tailOriginal).toEqual([])
    expect(t.tailTranslated).toEqual([])
  })
  it('never runs more than 2 windows ahead of the translator', async () => {
    const f = fakeEngine({ asrDelay: 1, trDelay: 40 })
    let transDone = 0
    let maxGap = 0
    const e = f.engine.translate
    f.engine.translate = async (s, x) => { const r = await e(s, x); transDone++; return r }
    const p = f.engine.process
    let started = 0
    f.engine.process = async (req) => { started++; maxGap = Math.max(maxGap, started - transDone); return p(req) }
    await make(f, tracks()).run()
    expect(maxGap).toBeLessThanOrEqual(3) // 2 in flight + the one being heard
  })
  it('translates sentence by sentence, in one batch per window', async () => {
    const f = fakeEngine()
    f.engine.process = async (req) => ({ index: req.index, spoken: 'fa', original: [{ text: 'سلام، خوش اومدید. بفرمایید منو.', timestamp: [req.keepFrom + 0.5, req.keepFrom + 3] }] })
    const t = tracks()
    await make(f, t, {}, 26).run()
    expect(f.translateCalls).toHaveLength(1)
    expect(f.translateCalls[0]).toEqual(['سلام، خوش اومدید.', 'بفرمایید منو.'])
    expect(t.translated![0]!.text).toBe('T:سلام، خوش اومدید. T:بفرمایید منو.')
  })
  it('applies the glossary before translating', async () => {
    const f = fakeEngine()
    f.engine.process = async (req) => ({ index: req.index, spoken: 'fa', original: [{ text: 'یک کوبیده و دوغ لطفاً', timestamp: [req.keepFrom + 0.5, req.keepFrom + 3] }] })
    await make(f, tracks(), {}, 26).run()
    expect(f.translateCalls[0]).toEqual(['یک kubideh و doogh لطفاً'])
  })
  it('does not translate when the subtitle language is the spoken one', async () => {
    const f = fakeEngine()
    const t = tracks()
    await make(f, t, { target: 'fa' }).run()
    expect(f.translateCalls).toHaveLength(0)
    expect(t.translated).toBeNull()
    expect(t.original).toHaveLength(10)
  })
})

describe('resume with a translator that lags behind', () => {
  it('after a cancel, a resumed run has no duplicate and no missing cues', async () => {
    const f1 = fakeEngine({ asrDelay: 5, trDelay: 30 })
    const t1 = tracks()
    const job1 = make(f1, t1, {}, 520)
    const run1 = job1.run()
    await sleep(250) // mid-film, with transcription ahead of translation
    job1.cancel()
    expect(await run1).toBe('cancelled')
    const key = job1.key!
    const rec = await resumeStore.get(key)
    expect(rec).not.toBeNull()
    expect(rec!.nextWindow).toBeGreaterThan(0)
    expect(rec!.nextWindow).toBeLessThan(20)
    // the saved original track never runs ahead of the saved position
    expect(rec!.original.length + rec!.asmOriginal.pending.length).toBeLessThanOrEqual(rec!.nextWindow)

    const f2 = fakeEngine({ asrDelay: 5, trDelay: 30 })
    const t2 = tracks()
    const started: number[] = []
    const job2 = make(f2, t2, { resume: rec }, 520, (k) => started.push(k))
    expect(await job2.run()).toBe('done')
    expect(started[0]).toBe(rec!.nextWindow)
    expect(t2.original.map((c) => c.text)).toEqual(Array.from({ length: 20 }, (_, k) => `w${k}`))
    expect(t2.translated!.map((c) => c.text)).toEqual(Array.from({ length: 20 }, (_, k) => `T:w${k}`))
  })
  it('saves finished work so reopening needs no run', async () => {
    const f = fakeEngine()
    const job = make(f, tracks())
    await job.run()
    const rec = await resumeStore.get(job.key!)
    expect(rec?.complete).toBe(true)
    expect(rec?.original).toHaveLength(10)
  })
})

describe('From / To range', () => {
  it('only processes the windows that own the range, and only keeps cues inside it', async () => {
    const f = fakeEngine()
    const t = tracks()
    const started: number[] = []
    const progress: Progress[] = []
    const range = { from: 60, to: 140 }
    const job = make(f, t, { range, onProgress: (p) => progress.push(p) }, 520, (k) => started.push(k))
    expect(await job.run()).toBe('done')
    const { first, last } = rangeWindows(60, 140)
    expect(started).toEqual(Array.from({ length: last - first + 1 }, (_, i) => first + i))
    // cue times are those of the whole film, all inside the range
    for (const c of t.original) {
      expect(c.start).toBeGreaterThanOrEqual(60)
      expect(c.end).toBeLessThanOrEqual(140 + 3)
    }
    expect(t.original[0]!.start).toBeGreaterThanOrEqual(60)
    // progress is counted inside the range only
    expect(progress.every((p) => p.total === 80)).toBe(true)
    expect(progress.at(-1)!.done).toBe(80)
    expect(Math.max(...progress.map((p) => p.done))).toBeLessThanOrEqual(80)
  })
  it('resumes inside the range and keeps range and whole-film saves apart', async () => {
    const f1 = fakeEngine({ asrDelay: 5, trDelay: 20 })
    const job1 = make(f1, tracks(), { range: { from: 26, to: 520 } }, 520)
    const run = job1.run()
    await sleep(150)
    job1.cancel()
    await run
    const rec = await resumeStore.get(job1.key!)
    expect(rec!.range).toEqual({ from: 26, to: 520 })
    expect(rec!.nextWindow).toBeGreaterThanOrEqual(1)
    const whole = make(fakeEngine(), tracks(), {}, 520)
    expect(whole.key).not.toBe(job1.key)
    expect(await resumeStore.get(whole.key!)).toBeNull()
    const started: number[] = []
    const t2 = tracks()
    const job2 = make(fakeEngine({ asrDelay: 5, trDelay: 20 }), t2, { resume: rec, range: { from: 26, to: 520 } }, 520, (k) => started.push(k))
    await job2.run()
    expect(started[0]).toBe(rec!.nextWindow)
    expect(t2.original.map((c) => c.text)).toEqual(Array.from({ length: 19 }, (_, i) => `w${i + 1}`))
  })
})
