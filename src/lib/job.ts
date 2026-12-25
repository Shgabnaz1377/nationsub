import { CueAssembler } from './assembler'
import { persianWriting } from './persianNormalize'
import { translatorPlan, type Quality, type Translator, type TranslatorChoice } from './config'
import type { Engine } from './engine'
import { estimateRemaining } from './estimate'
import type { WindowResult, WorkerEvent } from './protocol'
import { rangeDone, rangeWindows, type Range } from './range'
import { resumeKey, resumeStore, type ResumeRecord } from './resumeStore'
import { wrapText, type Cue } from './segments'
import { AudioDecodeError } from './audio'
import { TranslatorUnavailableError } from './translatorChain'
import type { AudioSource } from './source'
import { translateCueBatch } from './cueTranslate'
import type { ContextLine } from './contextPlan'
import type { NameEntry } from './onDevice'
import { AiFatal, lineCost, type AiState, type AiSubtitler } from './ai/subtitler'
import { HOP_S, windowCount } from './windows'
import { maxCpsFor, mergeRegions, retimeCues, type SpeechRegion } from './timing'
import { judgeCue } from './hallucination'

export interface Tracks {
  /**
   * Finished cues: these are the user's to edit. The subtitle-language text of a cue is stored
   * ON the cue (`cue.translation`), so both languages always share ids, order and times.
   */
  original: Cue[]
  /** the open cue(s) at the end: shown, not editable yet, not translated yet */
  tailOriginal: Cue[]
}

export interface Progress {
  /** seconds of the chosen range processed so far (transcribed AND translated) */
  done: number
  /** length of the chosen range; null while unknown (fallback path before decoding) */
  total: number | null
  eta: number | null
  /** movie seconds per second of waiting, measured this session */
  speed: number | null
  /** set while the lines are being translated after the transcription (low-memory mode) */
  translating?: { done: number; total: number }
}

export interface JobOptions {
  file: File
  target: string
  spoken: string
  quality: Quality
  /** which translator (part of the resume key); 'ai' = the opt-in AI translation */
  translator?: Translator | 'ai'
  /** translators to try in order (default: the WASM one only) */
  translatorPlan?: TranslatorChoice[]
  /** the plan to use when the translator has the memory to itself (after the speech model was released) */
  translatorPlanAlone?: TranslatorChoice[]
  /** ms to wait after the speech model is released, so the browser really takes its memory back (default 1500) */
  settleMs?: number
  /** called once when no translator fits next to the speech model: translation waits until the speech model is released */
  onDefer?: (reasons: string[]) => void
  fallbackSpoken?: string
  /** names and terms of this film (typed by the user): fixed spellings for every translator */
  names?: NameEntry[]
  /**
   * Opt-in AI translation with the user's own key: replaces the on-device translator. Only the transcript TEXT is
   * sent. Lines are collected into LARGE batches (as many as one request holds) while the speech model keeps
   * listening; what is left is packed into as few requests as possible at the end.
   */
  ai?: AiSubtitler | null
  /** the AI translation stopped (bad key, daily limit, busy, ...): transcription goes on, the rest stays untranslated */
  onAiStopped?: (error: AiFatal) => void
  /** lines translated by the AI so far */
  onAiProgress?: (done: number) => void
  engine: Engine
  tracks: Tracks
  /** only this part of the film (cue times stay relative to the whole film) */
  range?: Range | null
  onProgress: (p: Progress) => void
  onEvent: (e: WorkerEvent) => void
  /** a saved run to continue from */
  resume?: ResumeRecord | null
  /** a fixed save key (an opened subtitle file: its edits are found again whatever the subtitle language) */
  keyOverride?: string
  /** for tests */
  openSource?: (file: File) => Promise<AudioSource>
  /** saving the progress failed (browser storage full, private window…): called once, the work goes on */
  onSaveError?: (e: unknown) => void
}

export type JobOutcome = 'done' | 'cancelled'

/** What happened to each piece of the film, so "no speech" can say WHY. */
export interface JobStats {
  /** pieces of audio read from the file */
  read: number
  /** skipped because the sound there is silent (or lies outside the chosen range) */
  silent: number
  /** sent to the speech model, which returned no text */
  empty: number
  /** sent to the speech model, which returned text */
  withText: number
}

declare global {
  interface Window {
    /** mock-only numbers for the smoke test */
    __nationsubStats?: { peakBuffered: number; windows: number; maxAhead: number }
  }
}

/** At most this many windows may be transcribed ahead of the translator (bounds what a resume repeats). */
const MAX_AHEAD = 2

export class SubtitleJob {
  nextWindow = 0
  spoken: string
  duration: number | null = null
  complete = false
  private asmO: CueAssembler
  private cancelled = false
  private persistChain: Promise<void> = Promise.resolve()
  private saveErrorShown = false
  stats: JobStats = { read: 0, silent: 0, empty: 0, withText: 0 }
  /** no translator fits next to the speech model: transcribe first, then free it and translate */
  deferred = false
  private lastProgress: Progress = { done: 0, total: null, eta: null, speed: null }
  private gen: AsyncGenerator<unknown> | null = null
  private source: AudioSource | null = null
  private range: Range | null
  /** the last lines translated (source + translation): context for the next ones */
  private history: ContextLine[] = []
  /** AI path: finished cues waiting for a full batch, and the chain the batches run on */
  private aiPending: Cue[] = []
  private aiChain: Promise<void> = Promise.resolve()
  private aiError: unknown = null
  private aiStopped = false
  private aiDone = 0
  /** speech regions the VAD found in the windows of this session (pruned behind the last finished cue) */
  private speech: SpeechRegion[] = []
  /** film time from which this session has VAD results (cues before it, e.g. from a resumed run, are not snapped) */
  private vadFrom: number | null = null
  /** the VAD failed: cue times stay Whisper's */
  private vadOff = false
  /** the story summary and names the AI found, kept with the film so a later run goes on with them */
  private aiState: AiState | null = null
  /** the AI run of "Translate again with AI", so Cancel can stop it */
  private aiRun: AiSubtitler | null = null
  /** lines the AI could not translate even one by one (left empty) */
  get aiFailedLines() {
    return this.o.ai?.failedLines ?? 0
  }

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
      this.aiState = r.aiState ?? null
      o.ai?.restore(r.aiState)
      o.tracks.original = r.original
      this.refreshTails()
    }
  }

  get key(): string | null {
    if (this.o.keyOverride) return this.o.keyOverride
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
  }

  /**
   * Save finished cues (with whatever translations exist) and the position. Cues still without a
   * translation are simply translated again after a resume, so nothing is lost or repeated.
   */
  persist(): Promise<void> {
    // One save at a time, each writing the state as it is WHEN IT RUNS: an older save can never land last.
    this.persistChain = this.persistChain.then(() => this.writeRecord()).catch((e) => {
      // the run itself goes on; the person is told once that closing the tab would lose the work
      if (!this.saveErrorShown) { this.saveErrorShown = true; this.o.onSaveError?.(e) }
    })
    return this.persistChain
  }

  private async writeRecord(): Promise<void> {
    const key = this.key
    if (!key || this.duration === null) return
    await resumeStore.put({
      key,
      savedAt: Date.now(),
      nextWindow: this.nextWindow,
      windowCount: windowCount(this.duration),
      duration: this.duration,
      spoken: this.spoken,
      original: this.o.tracks.original,
      translated: null,
      asmOriginal: this.asmO.state(),
      asmTranslated: null,
      complete: this.complete,
      range: this.range,
      aiState: this.o.ai?.state() ?? this.aiState,
    })
  }

  /** Cancelled: save exactly where we stopped, so the saved position equals the one on screen. */
  private async stop(): Promise<JobOutcome> {
    await this.persist()
    return 'cancelled'
  }

  cancel() {
    this.cancelled = true
    this.o.ai?.cancel()
    this.aiRun?.cancel()
    this.o.engine.cancel()
    void this.gen?.return(undefined)
    this.source?.dispose()
  }

  /** Stop only "Translate again with AI" (the lines done so far are kept). */
  stopAi() {
    this.aiRun?.cancel()
  }

  /** Add cues the assembler just finished to the editor; returns the (reactive) cue objects. */
  private commit(cues: Cue[]): Cue[] {
    const t = this.o.tracks
    const start = t.original.length
    t.original.push(...cues)
    return t.original.slice(start)
  }

  private applyOriginal(r: WindowResult, audioFrom: number): Cue[] {
    this.spoken = r.spoken
    if (r.speech) {
      this.vadFrom ??= audioFrom
      this.speech = mergeRegions([...this.speech, ...r.speech])
    } else if (r.speech === null) this.vadOff = true
    // Persian with Persian letters (Whisper sometimes writes the Arabic ي and ك)
    const chunks = r.spoken === 'fa' ? r.original.map((c) => ({ ...c, text: persianWriting(c.text) })) : r.original
    const added = this.commit(this.retime(this.asmO.add(chunks)))
    this.refreshTails()
    return added
  }

  /**
   * Finished cues get their final times: edges on the speech the VAD heard, then the subtitle rules (min/max time,
   * reading speed, a 2-frame gap, no overlaps). The open cue after them is the limit for the last one.
   * Cues from before this session's first VAD result (a resumed run) are only checked against the rules.
   */
  private retime(cues: Cue[]): Cue[] {
    if (!cues.length) return cues
    const prev = this.o.tracks.original[this.o.tracks.original.length - 1]
    const next = this.asmO.tail()[0]
    const useVad = !this.vadOff && this.vadFrom !== null
    const covered = cues.filter((c) => useVad && c.start >= this.vadFrom!)
    const rest = cues.filter((c) => !covered.includes(c))
    const opts = { maxCps: maxCpsFor(this.spoken), nextStart: next?.start }
    const a = retimeCues(rest, null, { ...opts, prevEnd: prev?.end, nextStart: covered[0]?.start ?? next?.start })
    const b = retimeCues(covered, this.speech, { ...opts, prevEnd: a.cues.at(-1)?.end ?? prev?.end })
    const timed = [...a.cues, ...b.cues]
    const flags = [...a.flags, ...b.flags]
    const vadCovered = new Set(b.cues)
    const out: Cue[] = []
    timed.forEach((c, i) => {
      const f: NonNullable<Cue['flags']> = [...flags[i]!]
      // Whisper's stock hallucinations: a credit/outro line over no speech is dropped, elsewhere flagged (hallucination.ts)
      const v = judgeCue(c.text, vadCovered.has(c) ? !f.includes('noSpeech') : null)
      if (v.action === 'drop') return
      if (v.action === 'flag') f.push(v.reason)
      if (f.length) c.flags = f
      out.push(c)
    })
    // what is behind the last finished cue is no longer needed (keeps memory flat for long films)
    const last = timed[timed.length - 1]!.end
    this.speech = this.speech.filter((r) => r.end > last - 30)
    return out
  }

  private finish(): Cue[] {
    const added = this.commit(this.retime(this.asmO.flush()))
    this.complete = true
    this.refreshTails()
    return added
  }

  private get translating() {
    return this.spoken !== 'auto' && this.spoken !== this.o.target
  }

  /**
   * On-device: translate whole sentences (a sentence cut over two cues is translated once and split back over
   * the same cues), with the previous lines as context and the film's names fixed. The result is stored ON each
   * cue (same id, same times), so the two languages can never drift apart.
   */
  private async translateCues(cues: Cue[]): Promise<void> {
    const todo = cues.filter((c) => c.translation === undefined)
    if (!todo.length) return
    const { engine } = this.o
    const res = await translateCueBatch(todo, {
      spoken: this.spoken,
      names: this.o.names,
      history: this.history,
      translate: (texts, context) => engine.translate(this.spoken, texts, context),
    })
    if (this.cancelled) return // a late answer after Cancel is dropped; the cue is translated again on resume
    todo.forEach((c) => {
      c.translation = wrapText(this.inTarget(res.get(c.id) ?? ''))
    })
  }

  /** a translation into Persian with Persian letters (a translator may write the Arabic ي and ك) */
  private inTarget(text: string): string {
    return this.o.target === 'fa' ? persianWriting(text) : text
  }

  /** Lines already translated, as context for the AI (a resumed run, or "Translate again" on part of a film). */
  private aiKnown() {
    return this.o.tracks.original.filter((c) => c.translation).map((c) => ({ id: c.id, source: c.text.replace(/\s*\n\s*/g, ' '), target: c.translation!.replace(/\s*\n\s*/g, ' ') }))
  }

  /** AI path: translate these cues now (one or more batches), storing text on each cue. Failures stop the AI only. */
  private async aiTranslate(cues: Cue[], ai = this.o.ai, force = false): Promise<void> {
    const todo = force ? cues : cues.filter((c) => c.translation === undefined)
    if (!ai || this.aiStopped || !todo.length) return
    ai.setFrom(this.spoken)
    try {
      await ai.translate(
        todo.map((c) => ({ id: c.id, text: c.text.replace(/\s*\n\s*/g, ' ') })),
        (part) => {
          if (this.cancelled || ai.cancelled) return
          for (const c of todo) {
            const r = part.get(c.id)
            if (!r) continue
            c.translation = wrapText(this.inTarget(r.text))
            // an obvious mis-hearing the model corrected: the Persian line is fixed too (the user can still edit it)
            if (r.fixed && r.fixed.replace(/\s+/g, ' ') !== c.text.replace(/\s+/g, ' ')) {
              c.text = wrapText(this.spoken === 'fa' ? persianWriting(r.fixed) : r.fixed)
              c.flags = [...new Set([...(c.flags ?? []), 'aiFixed' as const])] // shown in "cues to check"
            }
            this.aiDone++
          }
          this.o.onAiProgress?.(this.aiDone)
          void this.persist()
        },
        this.aiKnown(),
      )
    } catch (e) {
      if (this.cancelled || ai.cancelled || (e instanceof Error && e.message === 'cancelled')) return
      if (e instanceof AiFatal) {
        this.aiStopped = true
        void this.persist()
        this.o.onAiStopped?.(e)
        return
      }
      throw e
    }
  }

  /** AI path: queue finished cues; a batch goes out when one request is full (or at the end with `flush`). */
  private aiQueue(cues: Cue[], flush = false) {
    const ai = this.o.ai
    if (!ai) return
    this.aiPending.push(...cues)
    const send = (batch: Cue[]) => {
      this.aiChain = this.aiChain.then(() => this.aiTranslate(batch)).catch((e) => {
        this.aiError ??= e
      })
    }
    // while Whisper listens: only FULL requests go out (the free tier counts requests, not lines)
    const { maxLines, maxTokens } = ai.limits
    for (;;) {
      let n = 0
      let cost = 0
      while (n < this.aiPending.length && n < maxLines && cost + lineCost(this.aiPending[n]!.text) <= maxTokens) cost += lineCost(this.aiPending[n++]!.text)
      if (n === this.aiPending.length) break // not full yet
      send(this.aiPending.splice(0, Math.max(1, n)))
    }
    // at the end: everything left, packed by the subtitler into as few requests as possible
    if (flush && this.aiPending.length) send(this.aiPending.splice(0))
  }

  /**
   * "Translate again with AI" on a transcript that exists (finished or stopped): no Whisper. `onlyMissing` keeps
   * the lines that already have a translation; otherwise every line is translated again (the old text stays on
   * screen until its new one arrives). Returns the error that stopped the AI, if any: the lines done are kept.
   */
  async translateWithAi(ai: AiSubtitler, onlyMissing: boolean, onProgress?: (done: number, total: number) => void): Promise<AiFatal | null> {
    const todo = this.o.tracks.original.filter((c) => c.text.trim() && (!onlyMissing || !c.translation))
    ai.restore(this.aiState)
    let stopped: AiFatal | null = null
    const prev = { stopped: this.o.onAiStopped, progress: this.o.onAiProgress }
    const start = this.aiDone
    this.o.onAiStopped = (e) => (stopped = e)
    this.o.onAiProgress = (n) => onProgress?.(n - start, todo.length)
    this.aiStopped = false
    this.cancelled = false // only called while no run is going (finished or paused)
    this.aiRun = ai
    onProgress?.(0, todo.length)
    try {
      await this.aiTranslate(todo, ai, true)
    } finally {
      this.o.onAiStopped = prev.stopped
      this.o.onAiProgress = prev.progress
      this.aiRun = null
      this.aiState = ai.state()
      await this.persist()
    }
    return stopped
  }

  /** The subtitle language changed after the fact (an opened subtitle file): later translations go there. */
  retarget(target: string) {
    this.o.target = target
  }

  /**
   * Translate the lines that exist with the on-device translator, without Whisper (an opened subtitle file, or a
   * finished transcript). `onlyMissing` keeps lines that already have a translation; otherwise each line's old
   * translation stays on screen until its new one arrives. The translator has the memory to itself, so the plan
   * for that case is used. Lines without text get an empty translation. Cancel keeps what is done.
   */
  async translateExisting(onlyMissing: boolean, onProgress?: (done: number, total: number) => void): Promise<JobOutcome> {
    this.cancelled = false
    const { engine } = this.o
    const lines = this.o.tracks.original
    for (const c of lines) if (!c.text.trim() && c.translation === undefined) c.translation = ''
    const todo = lines.filter((c) => c.text.trim() && (!onlyMissing || c.translation === undefined))
    this.history = []
    engine.startTranslator({ type: 'tstart', plan: this.o.translatorPlanAlone ?? this.o.translatorPlan ?? translatorPlan('standard', { webgpu: false, f16: false }), target: this.o.target }, this.o.onEvent)
    this.o.onEvent({ type: 'stage', stage: 'translating' })
    onProgress?.(0, todo.length)
    try {
      for (let i = 0; i < todo.length; i += 6) {
        if (this.cancelled) return this.stop()
        const batch = todo.slice(i, i + 6)
        const old = new Map(batch.map((c) => [c.id, c.translation]))
        if (!onlyMissing) batch.forEach((c) => (c.translation = undefined))
        try {
          await this.translateCues(batch)
        } catch (e) {
          batch.forEach((c) => { if (c.translation === undefined && old.get(c.id) !== undefined) c.translation = old.get(c.id) })
          throw e
        }
        if (this.cancelled) {
          batch.forEach((c) => { if (c.translation === undefined && old.get(c.id) !== undefined) c.translation = old.get(c.id) })
          return this.stop()
        }
        onProgress?.(Math.min(todo.length, i + 6), todo.length)
        await this.persist()
      }
      return 'done'
    } catch (e) {
      if (this.cancelled || (e instanceof Error && e.message === 'cancelled')) return this.stop()
      await this.persist()
      throw e
    } finally {
      engine.cancel() // frees the translator's memory; the next run starts it again
    }
  }

  /**
   * Translate now; if no translator can start next to the speech model (out of memory), remember that and
   * carry on transcribing: the lines are translated after the speech model has been released.
   */
  private async translateOrDefer(cues: Cue[]): Promise<void> {
    if (this.o.ai) return this.aiQueue(cues)
    if (this.deferred) return
    try {
      await this.translateCues(cues)
    } catch (e) {
      if (!(e instanceof TranslatorUnavailableError)) throw e
      this.deferred = true
      this.o.onDefer?.(e.reasons)
    }
  }

  /** After the transcription: free the speech model if it was in the way, then translate what is still missing. */
  private async translateRemaining(missing: Cue[]): Promise<void> {
    const { engine } = this.o
    if (this.o.ai) {
      this.aiQueue(missing.filter((c) => !this.aiPending.includes(c)), true)
      const total = missing.length
      const before = this.aiDone
      const tick = setInterval(() => this.o.onProgress({ ...this.lastProgress, translating: { done: Math.min(total, this.aiDone - before), total } }), 500)
      try {
        await this.aiChain
      } finally {
        clearInterval(tick)
      }
      if (this.aiError) throw this.aiError
      return
    }
    if (this.deferred) {
      engine.releaseSpeech()
      await new Promise((r) => setTimeout(r, this.o.settleMs ?? 1500))
      engine.restartTranslator(this.o.translatorPlanAlone)
      this.o.onEvent({ type: 'stage', stage: 'translating' })
      this.deferred = false
    }
    const total = missing.length
    for (let i = 0; i < total; i += 6) {
      if (this.cancelled) return
      // a failure here is real (no translator starts even with the memory free): it propagates with its reasons
      await this.translateCues(missing.slice(i, i + 6))
      this.o.onProgress({ ...this.lastProgress, translating: { done: Math.min(total, i + 6), total } })
      await this.persist()
    }
  }

  /** Runs (or continues) until the end of the range, or until cancel(). */
  async run(): Promise<JobOutcome> {
    this.cancelled = false
    // a run continued after Cancel or after the AI stopped (e.g. the next day): the AI gets a fresh chance
    this.o.ai?.resume()
    this.aiStopped = false
    this.aiError = null
    const { file, engine } = this.o
    const stats = import.meta.env.VITE_MOCK_WORKER ? (window.__nationsubStats = { peakBuffered: 0, windows: 0, maxAhead: 0 }) : null
    // the file reader (Mediabunny) is loaded only when a film is opened: the first page load stays small
    const open = this.o.openSource ?? (await import('./source')).openAudioSource
    const source = (this.source = await open(file)) // throws AudioDecodeError
    if (this.cancelled) return this.stop()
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
    this.stats = { read: 0, silent: 0, empty: 0, withText: 0 }
    const startDone = rangeDone(startWindow - 1, from, to)
    const wallStart = Date.now()
    const rangeLength = Number.isFinite(to) ? to - from : null
    if (!Number.isFinite(to)) from = 0

    let inflight = 0
    let queue: Promise<void> = Promise.resolve()
    let queueError: unknown = null
    const waiters: Array<() => void> = []
    const wake = () => waiters.splice(0).forEach((f) => f())

    const complete = async (k: number) => {
      const done = rangeLength === null ? k * HOP_S : rangeDone(k, from, to)
      const elapsed = (Date.now() - wallStart) / 1000
      this.lastProgress = {
        done,
        total: rangeLength,
        eta: rangeLength === null ? null : estimateRemaining(done - startDone, rangeLength - startDone, elapsed),
        speed: done - startDone > 0 && elapsed > 0.5 ? (done - startDone) / elapsed : null,
      }
      this.o.onProgress(this.lastProgress)
      await this.persist()
    }

    try {
      engine.startTranslator({ type: 'tstart', plan: this.o.translatorPlan ?? translatorPlan('standard', { webgpu: false, f16: false }), target: this.o.target }, this.o.onEvent)
      await engine.start({ type: 'start', quality: this.o.quality, spoken: this.spoken, fallbackSpoken: this.o.fallbackSpoken }, this.o.onEvent)
      // cues saved without a translation (a stopped run) are translated first
      if (this.translating) {
        const missing = this.o.tracks.original.filter((c) => c.translation === undefined)
        if (missing.length) {
          inflight++
          queue = queue.then(() => this.translateOrDefer(missing)).catch((e) => { queueError ??= e }).finally(() => { inflight--; wake() })
        }
      }
      const gen = source.windows(startWindow, (p) => stats && (stats.peakBuffered = Math.max(stats.peakBuffered, p)), lastWindow)
      this.gen = gen
      for await (const w of gen) {
        if (this.cancelled) return this.stop()
        if (queueError) throw queueError
        if (source.duration !== null) this.duration = source.duration
        // do not run far ahead of the translator: bounds memory and what a resume would repeat
        while (inflight >= MAX_AHEAD) await new Promise<void>((r) => waiters.push(r))
        if (queueError) throw queueError
        const keepFrom = Math.max(w.keepFrom, from)
        const keepTo = Math.min(w.keepTo, to)
        this.stats.read++
        // outside the chosen range: nothing to do. Whether anyone speaks is decided by the speech worker (VAD).
        const skip = keepTo <= keepFrom
        const audioFrom = w.audioFrom
        const result: WindowResult = skip
          ? { index: w.index, spoken: this.spoken, original: [] }
          : await engine.process({ type: 'window', index: w.index, audioFrom: w.audioFrom, audio: w.audio, keepFrom, keepTo })
        if (this.cancelled) return this.stop()
        if (skip || result.noSpeech) this.stats.silent++
        else if (result.original.length) this.stats.withText++
        else this.stats.empty++
        const added = this.applyOriginal(result, audioFrom)
        this.nextWindow = w.index + 1
        if (stats) {
          stats.windows++
          stats.maxAhead = Math.max(stats.maxAhead, inflight + 1)
        }
        const needsTranslation = added.length > 0 && this.translating
        inflight++
        // Translation of this window runs in the translator worker while Whisper starts the next window.
        queue = queue
          .then(async () => {
            if (this.cancelled) return
            if (needsTranslation) await this.translateOrDefer(added)
            if (this.cancelled) return
            await complete(w.index)
          })
          .catch((e) => {
            queueError ??= e
          })
          .finally(() => {
            inflight--
            wake()
          })
      }
      if (this.cancelled) return this.stop()
      // The audio could not be read at all (nothing came out of the file): that is an error, not "no speech".
      if (this.stats.read === 0 && this.nextWindow <= lastWindow) throw new AudioDecodeError('noAudio', 'noAudio')
      await queue // let the translator catch up
      if (queueError) throw queueError
      if (this.cancelled) return this.stop()
      await this.aiChain // AI batches still on their way
      if (this.aiError) throw this.aiError
      if (this.cancelled) return this.stop()
      this.finish()
      if (this.translating) {
        const missing = this.o.tracks.original.filter((c) => c.translation === undefined)
        if (missing.length) await this.translateRemaining(missing)
      }
      if (this.cancelled) return this.stop()
      const end = rangeLength ?? this.nextWindow * HOP_S
      this.o.onProgress({ done: end, total: rangeLength, eta: 0, speed: null })
      await this.persist()
      return 'done'
    } catch (e) {
      if (this.cancelled || (e instanceof Error && e.message === 'cancelled')) return this.stop()
      await this.persist() // whatever was transcribed is kept, so nothing is lost when something goes wrong
      throw e
    } finally {
      source.dispose()
      this.source = null
      this.gen = null
    }
  }
}
