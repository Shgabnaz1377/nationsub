import { CueAssembler } from './assembler'
import type { Quality } from './config'
import type { Engine } from './engine'
import { estimateRemaining } from './estimate'
import type { WindowResult, WorkerEvent } from './protocol'
import { resumeKey, resumeStore, type ResumeRecord } from './resumeStore'
import type { Cue } from './segments'
import { openAudioSource, type AudioSource } from './source'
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
  /** seconds of movie processed so far */
  done: number
  /** null while unknown (fallback path before decoding) */
  total: number | null
  eta: number | null
}

export interface JobOptions {
  file: File
  target: string
  spoken: string
  quality: Quality
  engine: Engine
  tracks: Tracks
  onProgress: (p: Progress) => void
  onEvent: (e: WorkerEvent) => void
  /** a saved run to continue from */
  resume?: ResumeRecord | null
}

export type JobOutcome = 'done' | 'cancelled'

declare global {
  interface Window {
    /** mock-only numbers for the smoke test */
    __nationsubStats?: { peakBuffered: number; windows: number }
  }
}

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

  constructor(private o: JobOptions) {
    this.spoken = o.spoken
    const r = o.resume
    this.asmO = new CueAssembler({}, r?.asmOriginal)
    if (r) {
      this.nextWindow = r.complete ? r.windowCount : r.nextWindow
      this.spoken = r.spoken
      this.duration = r.duration
      this.complete = r.complete
      o.tracks.original = r.original
      o.tracks.translated = r.translated
      if (r.asmTranslated) this.asmT = new CueAssembler({}, r.asmTranslated)
      this.refreshTails()
    }
  }

  get key(): string | null {
    return this.duration === null
      ? null
      : resumeKey({ name: this.o.file.name, size: this.o.file.size, duration: this.duration, target: this.o.target, quality: this.o.quality })
  }

  private refreshTails() {
    this.o.tracks.tailOriginal = this.complete ? [] : this.asmO.tail()
    this.o.tracks.tailTranslated = this.complete || !this.asmT ? [] : this.asmT.tail()
  }

  /** Save finished cues + position (also called after the user edits a cue). */
  async persist(): Promise<void> {
    const key = this.key
    if (!key || this.duration === null) return
    const t = this.o.tracks
    await resumeStore.put({
      key,
      savedAt: Date.now(),
      nextWindow: this.nextWindow,
      windowCount: windowCount(this.duration),
      duration: this.duration,
      spoken: this.spoken,
      original: t.original,
      translated: t.translated,
      asmOriginal: this.asmO.state(),
      asmTranslated: this.asmT?.state() ?? null,
      complete: this.complete,
    })
  }

  cancel() {
    this.cancelled = true
    this.o.engine.cancel()
    void this.gen?.return(undefined)
    this.source?.dispose()
  }

  private apply(r: WindowResult) {
    const t = this.o.tracks
    this.spoken = r.spoken
    t.original.push(...this.asmO.add(r.original))
    if (r.translated) {
      this.asmT ??= new CueAssembler()
      t.translated ??= []
      t.translated.push(...this.asmT.add(r.translated))
    }
    this.refreshTails()
  }

  private finish() {
    const t = this.o.tracks
    t.original.push(...this.asmO.flush())
    if (this.asmT) (t.translated ??= []).push(...this.asmT.flush())
    this.complete = true
    this.refreshTails()
  }

  /** Runs (or continues) until the end of the file, or until cancel(). */
  async run(): Promise<JobOutcome> {
    this.cancelled = false
    const { file, engine } = this.o
    const stats = import.meta.env.VITE_MOCK_WORKER ? (window.__nationsubStats = { peakBuffered: 0, windows: 0 }) : null
    const source = (this.source = await openAudioSource(file)) // throws AudioDecodeError
    if (this.cancelled) return 'cancelled'
    if (source.duration !== null) this.duration = source.duration
    const startWindow = this.nextWindow
    const startDone = startWindow * HOP_S
    const wallStart = Date.now()
    try {
      await engine.start({ type: 'start', quality: this.o.quality, spoken: this.spoken, target: this.o.target }, this.o.onEvent)
      const gen = source.windows(startWindow, (p) => stats && (stats.peakBuffered = Math.max(stats.peakBuffered, p)))
      this.gen = gen
      for await (const w of gen) {
        if (this.cancelled) return 'cancelled'
        if (source.duration !== null) this.duration = source.duration
        const result: WindowResult = isSilent(w.audio)
          ? { index: w.index, spoken: this.spoken, original: [], translated: null }
          : await engine.process({ type: 'window', index: w.index, audioFrom: w.audioFrom, audio: w.audio, keepFrom: w.keepFrom, keepTo: w.keepTo })
        if (this.cancelled) return 'cancelled'
        this.apply(result)
        this.nextWindow = w.index + 1
        if (stats) stats.windows++
        const total = this.duration
        const done = Math.min(total ?? Infinity, this.nextWindow * HOP_S)
        this.o.onProgress({
          done,
          total,
          eta: total === null ? null : estimateRemaining(done - startDone, total - startDone, (Date.now() - wallStart) / 1000),
        })
        await this.persist()
      }
      if (this.cancelled) return 'cancelled'
      this.finish()
      const total = this.duration ?? this.nextWindow * HOP_S
      this.o.onProgress({ done: total, total, eta: 0 })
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
