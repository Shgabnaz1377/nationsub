import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Engine } from '../src/lib/engine'
import { SubtitleJob, type Progress, type Tracks } from '../src/lib/job'
import { TranslatorUnavailableError } from '../src/lib/translatorChain'
import type { WindowRequest } from '../src/lib/protocol'
import { resumeStore } from '../src/lib/resumeStore'
import type { AudioSource } from '../src/lib/source'
import { SAMPLE_RATE_16K, keepRange } from '../src/lib/windows'
import { rangeWindows } from '../src/lib/range'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const tracks = (): Tracks => ({ original: [], tailOriginal: [] })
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
      // like the speech worker: a window with no speech never reaches the speech model
      if (req.audio.every((x) => x === 0)) return { index: req.index, spoken: 'fa', original: [], speech: [], noSpeech: true }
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
    releaseSpeech() {
      f.log.push('speech released')
    },
    restartTranslator() {
      f.log.push('translator restarted')
    },
    cancel() {
      dead = true
    },
  }
  return f
}

const make = (f: Fake, t: Tracks, extra: Partial<ConstructorParameters<typeof SubtitleJob>[0]> = {}, duration = 260, onWindow?: (k: number) => void) =>
  new SubtitleJob({ file, target: 'en', spoken: 'fa', quality: 'better', engine: f.engine, tracks: t, onProgress: () => undefined, onEvent: () => undefined, settleMs: 0, openSource: async () => fakeSource(duration, onWindow), ...extra })

beforeEach(async () => { await resumeStore.clear() })

describe('translation overlaps with transcription', () => {
  it('starts hearing window N+1 while window N is still being translated', async () => {
    const f = fakeEngine()
    const t = tracks()
    expect(await make(f, t).run()).toBe('done')
    const at = (s: string) => f.log.indexOf(s)
    expect(at('asr-start 1')).toBeGreaterThan(-1)
    expect(at('asr-start 1')).toBeLessThan(at('tr-end w0'))
    expect(at('asr-start 3')).toBeLessThan(at('tr-end w1')) // window 3 is heard while window 1's cue is still being translated
  })
  it('keeps both tracks complete, in order, with one cue per window', async () => {
    const f = fakeEngine()
    const t = tracks()
    await make(f, t).run()
    expect(t.original.map((c) => c.text)).toEqual(Array.from({ length: 10 }, (_, k) => `w${k}`))
    expect(t.original.map((c) => c.translation)).toEqual(Array.from({ length: 10 }, (_, k) => `T:w${k}`))
    expect(t.tailOriginal).toEqual([])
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
    expect(maxGap).toBeLessThanOrEqual(4) // 2 in flight + the open cue + the one being heard
  })
  it('sends whole sentences, one batch per window (the NLLB worker splits them itself, TranslateGemma does not)', async () => {
    const f = fakeEngine()
    f.engine.process = async (req) => ({ index: req.index, spoken: 'fa', original: [{ text: 'سلام، خوش اومدید. بفرمایید منو.', timestamp: [req.keepFrom + 0.5, req.keepFrom + 3] }] })
    const t = tracks()
    await make(f, t, {}, 26).run()
    expect(f.translateCalls).toHaveLength(1)
    expect(f.translateCalls[0]).toEqual(['سلام، خوش اومدید. بفرمایید منو.'])
    expect(t.original[0]!.translation).toBe('T:سلام، خوش اومدید. بفرمایید منو.')
  })
  it("puts the film's names in their subtitle spelling before translating", async () => {
    const f = fakeEngine()
    f.engine.process = async (req) => ({ index: req.index, spoken: 'fa', original: [{ text: 'علی بیا اینجا', timestamp: [req.keepFrom + 0.5, req.keepFrom + 3] }] })
    await make(f, tracks(), { names: [{ from: 'علی', to: 'Ali' }] }, 26).run()
    expect(f.translateCalls[0]).toEqual(['Ali بیا اینجا'])
  })
  it('Persian is written with Persian letters: the Arabic ي and ك Whisper sometimes writes become ی and ک', async () => {
    const f = fakeEngine()
    f.engine.process = async (req) => ({ index: req.index, spoken: 'fa', original: [{ text: 'علي كجا رفتي؟ حتى نگفتي', timestamp: [req.keepFrom + 0.5, req.keepFrom + 3] }] })
    const t = tracks()
    await make(f, t, {}, 26).run()
    expect(t.original[0]!.text).toBe('علی کجا رفتی؟ حتی نگفتی')
    expect(f.translateCalls[0]).toEqual(['علی کجا رفتی؟ حتی نگفتی'])
  })
  it('an Arabic transcript keeps its own letters', async () => {
    const f = fakeEngine()
    f.engine.process = async (req) => ({ index: req.index, spoken: 'ar', original: [{ text: 'في البيت كتاب', timestamp: [req.keepFrom + 0.5, req.keepFrom + 3] }] })
    const t = tracks()
    await make(f, t, { spoken: 'ar' }, 26).run()
    expect(t.original[0]!.text).toBe('في البيت كتاب')
  })
  it('a translation into Persian is written with Persian letters too', async () => {
    const f = fakeEngine()
    f.engine.process = async (req) => ({ index: req.index, spoken: 'en', original: [{ text: 'Where did you go', timestamp: [req.keepFrom + 0.5, req.keepFrom + 3] }] })
    f.engine.translate = async (_s, x) => x.map(() => 'كجا رفتي')
    const t = tracks()
    await make(f, t, { spoken: 'en', target: 'fa' }, 26).run()
    expect(t.original[0]!.translation).toBe('کجا رفتی')
  })
  it('does not translate when the subtitle language is the spoken one', async () => {
    const f = fakeEngine()
    const t = tracks()
    await make(f, t, { target: 'fa' }).run()
    expect(f.translateCalls).toHaveLength(0)
    expect(t.original.every((c) => c.translation === undefined)).toBe(true)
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
    expect(t2.original.map((c) => c.translation)).toEqual(Array.from({ length: 20 }, (_, k) => `T:w${k}`))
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

/** An engine whose ASR returns exactly these cue texts (one per window) and whose translator is scripted. */
function scripted(texts: string[], translate: (segments: string[]) => string[]) {
  const f = fakeEngine({ asrDelay: 1, trDelay: 1 })
  f.engine.process = async (req) => ({ index: req.index, spoken: 'fa', original: [{ text: texts[req.index]!, timestamp: [req.keepFrom + 0.5, req.keepFrom + 2.5] as [number, number] }] })
  f.engine.translate = async (_s, segs) => translate(segs)
  return f
}

describe('every cue keeps its own translation (no drift between the two languages)', () => {
  it('N cues in -> N translations out, same ids, same order, even when one translation runs away', async () => {
    const texts = Array.from({ length: 12 }, (_, k) => `cue ${k}`)
    texts[4] = 'yek do se chahar panj'
    texts[5] = 'shish haft'
    const runaway = Array.from({ length: 80 }, (_, i) => (i % 9 === 8 ? 'seven' : ['One', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][i % 8])).join(', ')
    const f = scripted(texts, (segs) => segs.map((x) => (x === 'yek do se chahar panj' ? runaway : `T:${x}`)))
    const t = tracks()
    await make(f, t, {}, 12 * 26).run()
    expect(t.original).toHaveLength(12)
    expect(t.original.map((c) => c.id)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1))
    expect(t.original.map((c) => c.text)).toEqual(texts)
    t.original.forEach((c, i) => {
      expect(c.translation).toBeDefined()
      if (i === 4) return
      // every other cue holds exactly ITS translation: nothing shifted by the runaway next to it
      expect(c.translation).toBe(`T:${texts[i]}`)
    })
    // the runaway is capped relative to its 5-word source and starts like the translation it was
    const run = t.original[4]!.translation!
    expect(run.split(/\s+/).length).toBeLessThanOrEqual(Math.ceil(5 * 2.5) + 3)
    expect(run.startsWith('One, two')).toBe(true)
    expect(t.original[5]!.translation).toBe('T:shish haft')
  })
  it('a translation stays whole on its cue: "I\'m going to go." is never split across cues', async () => {
    const texts = ['میخوام برم', 'نگاه کنم؟', 'لقب اسم دومه']
    const f = scripted(texts, (segs) => segs.map((x) => ({ 'میخوام برم': "I'm going to go.", 'نگاه کنم؟': 'Should I look?', 'لقب اسم دومه': 'Title is the second name.' })[x] ?? ''))
    const t = tracks()
    await make(f, t, {}, 3 * 26).run()
    expect(t.original.map((c) => c.translation)).toEqual(["I'm going to go.", 'Should I look?', 'Title is the second name.'])
    expect(t.original.map((c) => c.id)).toEqual([1, 2, 3])
  })
  it('a repeating translation is collapsed on its own cue', async () => {
    const f = scripted(['الف', 'ب'], (segs) => segs.map((x) => (x === 'الف' ? 'No no no no no no no no' : 'Fine.')))
    const t = tracks()
    await make(f, t, {}, 2 * 26).run()
    expect(t.original.map((c) => c.translation)).toEqual(['No', 'Fine.'])
  })
  it('a batch that returns the wrong number of pieces is redone piece by piece, still aligned', async () => {
    const texts = ['یک. دو.', 'سه', 'چهار. پنج']
    const f = scripted(texts, (segs) => (segs.length > 1 ? segs.slice(0, 1).map((x) => `T:${x}`) : segs.map((x) => `T:${x}`)))
    const t = tracks()
    await make(f, t, {}, 3 * 26).run()
    expect(t.original.map((c) => c.translation)).toEqual(['T:یک. دو.', 'T:سه', 'T:چهار. پنج'])
  })
  it('after a stopped run, cues that were still waiting for a translation get it on resume', async () => {
    const f1 = scripted(['a a', 'b b', 'c c', 'd d'], (segs) => segs.map((x) => `T:${x}`))
    f1.engine.translate = async () => {
      await sleep(500)
      return ['never']
    }
    const t1 = tracks()
    const job1 = make(f1, t1, {}, 4 * 26)
    const run1 = job1.run()
    await sleep(120)
    job1.cancel()
    await run1
    await job1.persist() // what a closed tab would have left: cues committed, translation not done
    const rec = await resumeStore.get(job1.key!)
    expect(rec!.original.length).toBeGreaterThan(0)
    expect(rec!.original.some((c) => c.translation === undefined)).toBe(true)
    const f2 = scripted(['a a', 'b b', 'c c', 'd d'], (segs) => segs.map((x) => `T:${x}`))
    const t2 = tracks()
    await make(f2, t2, { resume: rec }, 4 * 26).run()
    expect(t2.original.map((c) => c.translation)).toEqual(['T:a a', 'T:b b', 'T:c c', 'T:d d'])
  })
})

describe('Cancel saves exactly where the run stopped', () => {
  it('the saved position equals the position shown on screen, at any moment of cancelling', async () => {
    // The screen shows job.nextWindow ("Continue from ..."); a reload must offer the very same place.
    for (const at of [20, 45, 70, 95, 130, 170, 230, 300]) {
      await resumeStore.clear()
      const t = tracks()
      const job = make(fakeEngine({ asrDelay: 3, trDelay: 25 }), t, {}, 40 * 26)
      const run = job.run()
      await sleep(at)
      job.cancel()
      expect(await run).toBe('cancelled')
      const shown = job.nextWindow
      const rec = await resumeStore.get(job.key!)
      if (shown === 0) continue
      expect(rec, `cancelled at ${at} ms`).not.toBeNull()
      expect(rec!.nextWindow, `cancelled at ${at} ms`).toBe(shown)
      // and nothing older is written afterwards by a save that was still in flight
      await sleep(120)
      expect((await resumeStore.get(job.key!))!.nextWindow, `after settling, cancelled at ${at} ms`).toBe(shown)
    }
  })
  it('an older save can never overwrite a newer one', async () => {
    const job = make(fakeEngine(), tracks())
    await job.run()
    const key = job.key!
    // many saves in a row: the last one wins and the record is whole
    await Promise.all([job.persist(), job.persist(), job.persist()])
    const rec = await resumeStore.get(key)
    expect(rec!.complete).toBe(true)
    expect(rec!.nextWindow).toBe(10)
  })
})

describe('language fallback is passed to the speech worker', () => {
  it('sends the user\'s last choice with the start request', async () => {
    const f = fakeEngine()
    const seen: unknown[] = []
    const start = f.engine.start
    f.engine.start = async (req, onEvent) => { seen.push(req); return start(req, onEvent) }
    await make(f, tracks(), { spoken: 'auto', fallbackSpoken: 'fa' }, 26).run()
    expect(seen[0]).toMatchObject({ type: 'start', spoken: 'auto', fallbackSpoken: 'fa' })
  })
})

describe('"no speech" says why, and an unreadable file is an error', () => {
  const silentSource = (n: number): AudioSource => ({
    mode: 'stream',
    duration: n * 26,
    dispose: () => undefined,
    async *windows(start) {
      for (let k = start; k < n; k++) {
        const r = keepRange(k)
        yield { index: k, audioFrom: Math.max(0, r.from - 2), audio: new Float32Array(SAMPLE_RATE_16K * 30), keepFrom: r.from, keepTo: r.to }
      }
    },
  })
  it('counts silent pieces', async () => {
    const f = fakeEngine()
    const job = make(f, tracks(), {}, 5 * 26)
    ;(job as unknown as { o: { openSource: unknown } }).o.openSource = async () => silentSource(5)
    expect(await job.run()).toBe('done')
    expect(job.stats).toEqual({ read: 5, silent: 5, empty: 0, withText: 0 })
    expect(f.log.filter((l) => l.startsWith('asr-start'))).toHaveLength(0) // silence never reaches the speech model
  })
  it('counts pieces where the speech model returned no text', async () => {
    const f = fakeEngine({ asrDelay: 1 })
    f.engine.process = async (req) => ({ index: req.index, spoken: 'fa', original: [] })
    const job = make(f, tracks(), {}, 6 * 26)
    expect(await job.run()).toBe('done')
    expect(job.stats.empty).toBe(6)
    expect(job.stats.withText).toBe(0)
  })
  it('counts pieces with text', async () => {
    const job = make(fakeEngine(), tracks(), {}, 4 * 26)
    await job.run()
    expect(job.stats).toMatchObject({ read: 4, silent: 0, empty: 0, withText: 4 })
  })
  it('a file that yields no audio at all is an ERROR, not "no speech"', async () => {
    const job = make(fakeEngine(), tracks(), {}, 5 * 26)
    ;(job as unknown as { o: { openSource: unknown } }).o.openSource = async () => ({ mode: 'stream', duration: 130, dispose: () => undefined, async *windows() { /* nothing comes out */ } })
    await expect(job.run()).rejects.toMatchObject({ code: 'noAudio' })
  })
})

const BAD_ALLOC = "NLLB q4f16 on WebGPU: Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc"

describe('the translator session cannot be created next to the speech model (the field failure: std::bad_alloc)', () => {
  /** translate() refuses while the speech model is loaded; it works once the engine has released it */
  function memoryTight(opts: { stillFailsAfterRelease?: boolean } = {}) {
    const f = fakeEngine({ asrDelay: 2, trDelay: 2 })
    let speechLoaded = true
    f.engine.releaseSpeech = () => { speechLoaded = false; f.log.push('speech released') }
    const base = f.engine.translate
    f.engine.translate = async (spoken, texts) => {
      if (speechLoaded || opts.stillFailsAfterRelease) {
        f.log.push('translate refused')
        throw new TranslatorUnavailableError([BAD_ALLOC])
      }
      return base(spoken, texts)
    }
    return { f, loaded: () => speechLoaded }
  }

  it('every cue still gets its English: transcribe first, release the speech model, then translate', async () => {
    const { f } = memoryTight()
    const t = tracks()
    let deferred = 0
    const job = make(f, t, { onDefer: () => deferred++ }, 8 * 26)
    expect(await job.run()).toBe('done')
    expect(deferred).toBe(1)
    expect(t.original).toHaveLength(8)
    expect(t.original.map((c) => c.translation)).toEqual(Array.from({ length: 8 }, (_, k) => `T:w${k}`)) // none empty
    // the order that matters: all transcription done, THEN the speech model is released, THEN translation
    const rel = f.log.indexOf('speech released')
    expect(rel).toBeGreaterThan(-1)
    expect(f.log.slice(0, rel).filter((l) => l.startsWith('asr-end'))).toHaveLength(8)
    expect(f.log.slice(rel).filter((l) => l.startsWith('asr-start'))).toHaveLength(0) // Whisper is not used after release
    expect(f.log.indexOf('tr-start w0')).toBeGreaterThan(rel)
  })

  it('stops asking a translator that said no: one refusal, not one per window', async () => {
    const { f } = memoryTight()
    await make(f, tracks(), {}, 8 * 26).run()
    expect(f.log.filter((l) => l === 'translate refused')).toHaveLength(1)
  })

  it('reports progress of the translation phase', async () => {
    const { f } = memoryTight()
    const seen: number[] = []
    await make(f, tracks(), { onProgress: (p) => p.translating && seen.push(p.translating.done) }, 8 * 26).run()
    expect(seen.at(-1)).toBe(8)
  })

  it('if no translator starts even with the memory free, the REAL error is thrown (never "no speech") and the transcript is kept', async () => {
    const { f } = memoryTight({ stillFailsAfterRelease: true })
    const t = tracks()
    const job = make(f, t, {}, 5 * 26)
    const err = await job.run().catch((e) => e)
    expect(err).toBeInstanceOf(TranslatorUnavailableError)
    expect(err.message).toContain('std::bad_alloc')
    expect(t.original).toHaveLength(5) // the Persian is still there
    const rec = await resumeStore.get(job.key!)
    expect(rec!.original).toHaveLength(5) // and saved: a later run translates the missing lines
  })

  it('a later run translates only the lines that are still missing', async () => {
    const { f } = memoryTight({ stillFailsAfterRelease: true })
    const job1 = make(f, tracks(), {}, 5 * 26)
    await job1.run().catch(() => undefined)
    const rec = await resumeStore.get(job1.key!)
    const f2 = fakeEngine({ asrDelay: 1, trDelay: 1 })
    const t2 = tracks()
    await make(f2, t2, { resume: rec }, 5 * 26).run()
    expect(t2.original.map((c) => c.translation)).toEqual(Array.from({ length: 5 }, (_, k) => `T:w${k}`))
  })

  it('a worker that is fine is untouched: no deferral, speech model never released', async () => {
    const f = fakeEngine()
    let deferred = 0
    await make(f, tracks(), { onDefer: () => deferred++ }, 4 * 26).run()
    expect(deferred).toBe(0)
    expect(f.log).not.toContain('speech released')
  })
})

describe('cue timing on the speech the VAD heard', () => {
  it('finished cues start at the speech onset, not at Whisper\'s glued segment start; the rules apply', async () => {
    const f = fakeEngine({ asrDelay: 1, trDelay: 1 })
    // Whisper glues: every line starts where the previous one ended; the VAD hears speech 1 s later
    f.engine.process = async (req) => ({
      index: req.index,
      spoken: 'fa',
      original: [0, 6, 12, 18].map((o) => ({ text: `line ${req.index}.${o}`, timestamp: [req.keepFrom + o, req.keepFrom + o + 6] as [number, number] })),
      speech: [0, 6, 12, 18].map((o) => ({ start: req.keepFrom + o + 1, end: req.keepFrom + o + 4 })),
    })
    const t = tracks()
    await make(f, t, {}, 3 * 26).run()
    const c = t.original.find((x) => x.text === 'line 0.6')!
    expect(c.start).toBe(7)
    expect(c.end).toBe(10)
    for (let i = 1; i < t.original.length; i++) expect(t.original[i]!.start).toBeGreaterThanOrEqual(t.original[i - 1]!.end + 0.083 - 1e-9)
  })
  it('a cue over no speech is flagged; without a VAD (speech: null) times stay and nothing is flagged', async () => {
    const f = fakeEngine({ asrDelay: 1, trDelay: 1 })
    f.engine.process = async (req) => ({
      index: req.index,
      spoken: 'fa',
      original: [{ text: `a ${req.index}`, timestamp: [req.keepFrom + 1, req.keepFrom + 3] }, { text: `b ${req.index}`, timestamp: [req.keepFrom + 10, req.keepFrom + 12] }],
      speech: [{ start: req.keepFrom + 1, end: req.keepFrom + 3 }],
    })
    const t = tracks()
    await make(f, t, {}, 2 * 26).run()
    expect(t.original.find((c) => c.text === 'b 0')!.flags).toEqual(['noSpeech'])
    expect(t.original.find((c) => c.text === 'a 0')!.flags).toBeUndefined()
    const g = fakeEngine({ asrDelay: 1, trDelay: 1 })
    g.engine.process = async (req) => ({ index: req.index, spoken: 'fa', original: [{ text: `b ${req.index}`, timestamp: [req.keepFrom + 10, req.keepFrom + 12] }], speech: null })
    const u = tracks()
    await make(g, u, {}, 2 * 26).run()
    expect(u.original[0]).toMatchObject({ start: 10, end: 12 })
    expect(u.original.every((c) => !c.flags)).toBe(true)
  })
  it('silent windows (no speech) count as silent and give no cues', async () => {
    const f = fakeEngine({ asrDelay: 1, trDelay: 1 })
    f.engine.process = async (req) => ({ index: req.index, spoken: 'fa', original: [], speech: [], noSpeech: true })
    const job = make(f, tracks(), {}, 3 * 26)
    await job.run()
    expect(job.stats).toEqual({ read: 3, silent: 3, empty: 0, withText: 0 })
  })
})

describe('Whisper hallucinations', () => {
  it('a credit line over no speech is dropped; over speech it is kept and flagged', async () => {
    const f = fakeEngine({ asrDelay: 1, trDelay: 1 })
    f.engine.process = async (req) => ({
      index: req.index,
      spoken: 'fa',
      original: [
        { text: `سلام ${req.index}`, timestamp: [req.keepFrom + 1, req.keepFrom + 3] },
        { text: 'زیرنویس توسط امیر', timestamp: [req.keepFrom + 10, req.keepFrom + 12] },
        { text: 'ممنون که تماشا کردید', timestamp: [req.keepFrom + 18, req.keepFrom + 20] },
      ],
      speech: [{ start: req.keepFrom + 1, end: req.keepFrom + 3 }, { start: req.keepFrom + 18, end: req.keepFrom + 20 }],
    })
    const t = tracks()
    await make(f, t, {}, 2 * 26).run()
    expect(t.original.some((c) => c.text.includes('زیرنویس'))).toBe(false)
    const outro = t.original.find((c) => c.text.includes('تماشا'))!
    expect(outro.flags).toEqual(['filler'])
  })
})

describe('when the browser will not store the progress', () => {
  it('the run still finishes, and the person is told once', async () => {
    const put = vi.spyOn(resumeStore, 'put').mockRejectedValue(new DOMException('full', 'QuotaExceededError'))
    const errors: unknown[] = []
    const t = tracks()
    try {
      expect(await make(fakeEngine(), t, { onSaveError: (e) => errors.push(e) }).run()).toBe('done')
    } finally {
      put.mockRestore()
    }
    expect(t.original).toHaveLength(10)
    expect(errors).toHaveLength(1)
  })
})
