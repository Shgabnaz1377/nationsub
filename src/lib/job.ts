import { CueAssembler, type AssemblerState } from './assembler'
import type { Quality, Translator } from './config'
import type { Engine } from './engine'
import { estimateRemaining } from './estimate'
import type { WindowResult, WorkerEvent } from './protocol'
import { rangeDone, rangeWindows, type Range } from './range'
import { resumeKey, resumeStore, type ResumeRecord } from './resumeStore'
import type { Cue, RawChunk } from './segments'
import { openAudioSource, type AudioSource } from './source'
import { joinTranslation, planTranslation } from './translatePlan'
import { HOP_S, isSilent, windowCount } from './windows'

export interface Tracks {
  /** finished cues: these are the user's to edit */
  original: Cue[]
  translated: Cue[] | null
  /** the open cue(s) at the end of each track: shown, not editable yet */
  tailOriginal: Cue[]
  tailTranslated: Cue[]
}

export interface Progress {
  /** seconds of the chosen range processed so far (transcribed AND translated) */
  done: number
  /** length of the chosen range; null while unknown (fallback path before decoding) */
  total: number | null
  eta: number | null
  /** movie seconds per second of waiting, measured this session */
  speed: number | null
}

export interface JobOptions {
  file: File
  target: string
  spoken: string
  quality: Quality
  translator?: Translator
  engine: Engine
  tracks: Tracks
  /** only this part of the film (cue times stay relative to the whole film) */
  range?: Range | null
  onProgress: (p: Progress) => void
  onEvent: (e: WorkerEvent) => void
  /** a saved run to continue from */
  resume?: ResumeRecord | null
  /** for tests */
  openSource?: (file: File) => Promise<AudioSource>
}

export type JobOutcome = 'done' | 'cancelled'

declare global {
  interface Window {
    /** mock-only numbers for the smoke test */
    __nationsubStats?: { peakBuffered: number; windows: number; maxAhead: number }
  }
}

/** Where the saved state stood when window k was fully done. */
interface Snapshot {
  nextWindow: number
  origLen: number
  asmO: AssemblerState
}

/** At most this many windows may be transcribed ahead of the translator (bounds what a resume repeats). */
const MAX_AHEAD = 2

export class SubtitleJob {
  nextWindow = 0
  spoken: string
  duration: number | null = null
  complete = false
  private asmO: CueAssembler
  private asmT: CueAssembler | null = null
  private cancelled = false
  private gen: AsyncGenerator<unknown> | null = null
  private source: AudioSource | null = null
  private snap: Snapshot | null = null
  private range: Range | null

  constructor(private o: JobOptions) {
    this.spoken = o.spoken
    this.range = o.range ?? null
    const r = o.resume
    this.asmO = new CueAssembler({}, r?.asmOriginal)
    if (r) {
      this.nextWindow = r.complete ? r.windowCount : r.nextWindow
      this.spoken = r.spoken
      this.duration = r.duration
      this.complete = r.complete
      this.range = r.range ?? null
      o.tracks.original = r.original
      o.tracks.translated = r.translated
      if (r.asmTranslated) this.asmT = new CueAssembler({}, r.asmTranslated)
      this.snap = { nextWindow: this.nextWindow, origLen: r.original.length, asmO: r.asmOriginal }
      this.refreshTails()
    }
  }

  get key(): string | null {
    return this.duration === null
      ? null
      : resumeKey({
          name: this.o.file.name,
          size: this.o.file.size,
          duration: this.duration,
          target: this.o.target,
          quality: this.o.quality,
          translator: this.o.translator,
          range: this.range,
        })
  }

  private refreshTails() {
    this.o.tracks.tailOriginal = this.complete ? [] : this.asmO.tail()
    this.o.tracks.tailTranslated = this.complete || !this.asmT ? [] : this.asmT.tail()
  }

  /**
   * Save finished cues + position (also called after the user edits a cue). The position is
   * the last window that is complete in BOTH tracks, so a resume never repeats or skips one.
   */
  async persist(): Promise<void> {
    const key = this.key
    if (!key || this.duration === null) return
    const t = this.o.tracks
    const s = this.complete ? null : this.snap
    await resumeStore.put({
      key,
      savedAt: Date.now(),
      nextWindow: s ? s.nextWindow : this.nextWindow,
      windowCount: windowCount(this.duration),
      duration: this.duration,
      spoken: this.spoken,
      original: s ? t.original.slice(0, s.origLen) : t.original,
      translated: t.translated,
      asmOriginal: s ? s.asmO : this.asmO.state(),
      asmTranslated: this.asmT?.state() ?? null,
      complete: this.complete,
      range: this.range,
    })
  }

  cancel() {
    this.cancelled = true
    this.o.engine.cancel()
    void this.gen?.return(undefined)
    this.source?.dispose()
  }

  private takeSnapshot(k: number) {
    this.snap = { nextWindow: k + 1, origLen: this.o.tracks.original.length, asmO: this.asmO.state() }
  }

  private applyOriginal(r: WindowResult) {
    this.spoken = r.spoken
    this.o.tracks.original.push(...this.asmO.add(r.original))
    this.refreshTails()
  }

  private applyTranslated(chunks: RawChunk[]) {
    const t = this.o.tracks
    this.asmT ??= new CueAssembler()
    t.translated ??= []
    t.translated.push(...this.asmT.add(chunks))
    this.refreshTails()
  }

  private finish() {
    const t = this.o.tracks
    t.original.push(...this.asmO.flush())
    if (this.asmT) (t.translated ??= []).push(...this.asmT.flush())
    this.complete = true
    this.refreshTails()
  }

  /** Sentence-split + glossary, translate in a batch, join back: one translated chunk per original chunk. */
  private async translateChunks(chunks: RawChunk[]): Promise<RawChunk[]> {
    const plan = planTranslation(chunks.map((c) => c.text), this.spoken)
    const outs = plan.segments.length ? await this.o.engine.translate(this.spoken, plan.segments) : []
    const joined = joinTranslation(plan, outs)
    return chunks.map((c, i) => ({ text: joined[i] ?? '', timestamp: c.timestamp }))
  }

  /** Runs (or continues) until the end of the range, or until cancel(). */
  async run(): Promise<JobOutcome> {
    this.cancelled = false
    const { file, engine } = this.o
    const stats = import.meta.env.VITE_MOCK_WORKER ? (window.__nationsubStats = { peakBuffered: 0, windows: 0, maxAhead: 0 }) : null
    const source = (this.source = await (this.o.openSource ?? openAudioSource)(file)) // throws AudioDecodeError
    if (this.cancelled) return 'cancelled'
    if (source.duration !== null) this.duration = source.duration

    // the part of the film to do, and the windows that own it
    const total = source.duration
    let from = this.range?.from ?? 0
    let to = this.range?.to ?? total ?? Infinity
    if (total !== null) to = Math.min(to, total)
    const { first, last } = rangeWindows(from, Number.isFinite(to) ? to : 1e9)
    const lastWindow = Number.isFinite(to) ? last : Infinity
    if (this.nextWindow < first) this.nextWindow = first
    const startWindow = this.nextWindow
    const startDone = rangeDone(startWindow - 1, from, to)
    const wallStart = Date.now()
    const rangeLength = Number.isFinite(to) ? to - from : null
    if (!Number.isFinite(to)) from = 0

    let inflight = 0
    let queue: Promise<void> = Promise.resolve()
    let queueError: unknown = null
    const waiters: Array<() => void> = []
    const wake = () => waiters.splice(0).forEach((f) => f())

    const complete = async (k: number, snap: Snapshot) => {
      this.snap = snap
      this.nextWindow = k + 1
      const done = rangeLength === null ? k * HOP_S : rangeDone(k, from, to)
      const elapsed = (Date.now() - wallStart) / 1000
      this.o.onProgress({
        done,
        total: rangeLength,
        eta: rangeLength === null ? null : estimateRemaining(done - startDone, rangeLength - startDone, elapsed),
        speed: done - startDone > 0 && elapsed > 0.5 ? (done - startDone) / elapsed : null,
      })
      await this.persist()
    }

    try {
      engine.startTranslator({ type: 'tstart', translator: this.o.translator ?? 'standard', target: this.o.target }, this.o.onEvent)
      await engine.start({ type: 'start', quality: this.o.quality, spoken: this.spoken }, this.o.onEvent)
      const gen = source.windows(startWindow, (p) => stats && (stats.peakBuffered = Math.max(stats.peakBuffered, p)), lastWindow)
      this.gen = gen
      for await (const w of gen) {
        if (this.cancelled) return 'cancelled'
        if (queueError) throw queueError
        if (source.duration !== null) this.duration = source.duration
        // do not run far ahead of the translator: bounds memory and what a resume would repeat
        while (inflight >= MAX_AHEAD) await new Promise<void>((r) => waiters.push(r))
        if (queueError) throw queueError
        const keepFrom = Math.max(w.keepFrom, from)
        const keepTo = Math.min(w.keepTo, to)
        const result: WindowResult = isSilent(w.audio) || keepTo <= keepFrom
          ? { index: w.index, spoken: this.spoken, original: [] }
          : await engine.process({ type: 'window', index: w.index, audioFrom: w.audioFrom, audio: w.audio, keepFrom, keepTo })
        if (this.cancelled) return 'cancelled'
        this.applyOriginal(result)
        this.takeSnapshot(w.index)
        const snap = this.snap!
        if (stats) {
          stats.windows++
          stats.maxAhead = Math.max(stats.maxAhead, inflight + 1)
        }
        const needsTranslation = result.original.length > 0 && this.spoken !== 'auto' && this.spoken !== this.o.target
        inflight++
        // Translation of this window runs in the translator worker while Whisper starts the next window.
        queue = queue
          .then(async () => {
            if (this.cancelled) return
            if (needsTranslation) this.applyTranslated(await this.translateChunks(result.original))
            await complete(w.index, snap)
          })
          .catch((e) => {
            queueError ??= e
          })
          .finally(() => {
            inflight--
            wake()
          })
      }
      if (this.cancelled) return 'cancelled'
      await queue // let the translator catch up
      if (queueError) throw queueError
      if (this.cancelled) return 'cancelled'
      this.finish()
      const end = rangeLength ?? this.nextWindow * HOP_S
      this.o.onProgress({ done: end, total: rangeLength, eta: 0, speed: null })
      await this.persist()
      return 'done'
    } catch (e) {
      if (this.cancelled || (e instanceof Error && e.message === 'cancelled')) return 'cancelled'
      throw e
    } finally {
      source.dispose()
      this.source = null
      this.gen = null
    }
  }
}
