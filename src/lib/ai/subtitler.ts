/**
 * The AI subtitler: translates a film's lines in a few LARGE batches with an LLM the user pays for (their own key).
 * One pass per batch: translation + obvious Whisper fixes + an updated story summary + names found.
 *
 * Built for Gemini's free tier (about 5 requests a minute and 20 a DAY per model): a 70–90 min film (~800–1200
 * lines) goes out in about 4–6 requests, paced to stay under the per-minute limit. What goes wrong is told apart:
 * - the server is busy (HTTP 500/503, no answer): short retries (5 s, 15 s, 30 s), then the next model in the list;
 * - the per-minute limit (429): wait the time the provider asks for, a few times at most;
 * - the daily limit (429 per day), a bad key or a model that does not exist: stop at once, keep every line done.
 * Nothing waits forever, and no translated line is ever lost: each batch is handed back as soon as it is checked.
 * Strict ids (validated), retry with the problem explained, then split the batch in half.
 */
import { parseAnswer, systemPrompt, userPrompt, type AiBatchOutput, type AiContextLine, type AiLine, type AiName } from './prompt'

/** How much one request may carry: lines, and estimated tokens of the lines in + their answer out. */
export interface BatchLimits {
  maxLines: number
  maxTokens: number
}

/** One request to a provider: system + user text in, the model's JSON text out. */
export interface LlmClient {
  readonly label: string
  /** the model id (shown to the user: "model in use") */
  readonly model?: string
  /** batch size this provider/model handles well (default DEFAULT_LIMITS) */
  readonly limits?: BatchLimits
  /** at least this long between two requests (Gemini free tier: 5 a minute) */
  readonly minIntervalMs?: number
  complete(req: { system: string; user: string; signal?: AbortSignal }): Promise<string>
}

/** The provider says "too many requests this minute": wait this long (ms), then try again. */
export class AiRateLimited extends Error {
  constructor(message: string, readonly retryAfterMs: number, options?: ErrorOptions) {
    super(message, options)
  }
}
/** The provider's servers are busy or unreachable (HTTP 500/502/503/504/529, network error, no answer in time). */
export class AiBusy extends Error {
  constructor(message: string, readonly status: number, options?: ErrorOptions) {
    super(message, options)
  }
}
/**
 * Retrying will not help: stop the AI (the lines done so far are kept).
 * auth = key refused; daily = today's free limit used up; quota = no credit / limit kept being hit;
 * model = no such model for this key; busy = every model stayed overloaded; other = anything else.
 */
export type AiStopKind = 'auth' | 'daily' | 'quota' | 'model' | 'busy' | 'other'
export class AiFatal extends Error {
  constructor(message: string, readonly kind: AiStopKind, readonly model = '') {
    super(message)
  }
}
/** The answer was refused or cut off (safety filter, length): the batch is split and tried again. */
export class AiBadAnswer extends Error {}

/** What the subtitler is doing right now, for the progress line. */
export type AiStatus =
  | { type: 'sending'; model: string; first: number; last: number; lines: number; request: number; of: number }
  | { type: 'busy'; model: string; status: number; waitMs: number; attempt: number; of: number }
  | { type: 'switch'; from: string; to: string; status: number }
  | { type: 'rateLimit'; model: string; waitMs: number }
  | { type: 'pacing'; waitMs: number }

export interface SubtitlerOptions {
  from: string
  to: string
  /** names/terms the user typed: always win over what the model finds */
  names?: AiName[]
  notes?: string
  /** how many previous lines go with each batch as context */
  contextLines?: number
  /** waits after "server busy" before the next model is tried (default 5 s, 15 s, 30 s) */
  busyRetryMs?: number[]
  /** how many times in a row the per-minute limit is waited out before stopping (default 3) */
  maxRateLimitWaits?: number
  /** a request with no answer after this long counts as "busy" (default 5 min) */
  requestTimeoutMs?: number
  /** wait function (tests replace it) */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** clock (tests replace it) */
  now?: () => number
  /** progress / waiting / switching */
  onStatus?: (s: AiStatus) => void
}

export const DEFAULT_LIMITS: BatchLimits = { maxLines: 250, maxTokens: 20_000 }
export const BUSY_RETRY_MS = [5000, 15_000, 30_000]

/** Rough token count: Latin text ~4 characters a token, Persian/Arabic/other scripts ~2.5 (on the safe side). */
export function estimateTokens(text: string): number {
  let ascii = 0
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 128) ascii++
  return Math.ceil(ascii / 4 + (text.length - ascii) / 2.5)
}

/** What one line costs in a request: its text in, about as much back, plus the JSON around both. */
export function lineCost(text: string): number {
  return 2 * estimateTokens(text) + 24
}

/**
 * Pack lines (in film order) into as FEW requests as the limits allow, of about equal size (so the last one is
 * not a tiny leftover). Empty lines cost nothing and are not sent.
 */
export function packBatches<T extends AiLine>(lines: T[], limits: BatchLimits = DEFAULT_LIMITS): T[][] {
  if (!lines.length) return []
  const cost = lines.map((l) => lineCost(l.text))
  const total = cost.reduce((a, b) => a + b, 0)
  const n = Math.max(1, Math.ceil(lines.length / limits.maxLines), Math.ceil(total / limits.maxTokens))
  const targetLines = Math.ceil(lines.length / n)
  const targetTokens = total / n
  const out: T[][] = []
  let cur: T[] = []
  let curCost = 0
  lines.forEach((l, i) => {
    const c = cost[i]!
    // a hard limit is never passed; otherwise a batch closes when it has its share, except the last one
    const over = cur.length > 0 && (cur.length + 1 > limits.maxLines || curCost + c > limits.maxTokens)
    const share = cur.length > 0 && out.length < n - 1 && (cur.length >= targetLines || curCost + c / 2 > targetTokens)
    if (over || share) {
      out.push(cur)
      cur = []
      curCost = 0
    }
    cur.push(l)
    curCost += c
  })
  if (cur.length) out.push(cur)
  return out
}

/** "About N requests" for a film before it is transcribed (lines guessed from its length). */
export function estimateRequests(lineCount: number, limits: BatchLimits = DEFAULT_LIMITS, avgChars = 38): number {
  if (lineCount <= 0) return 0
  const perLine = lineCost('ا'.repeat(avgChars))
  return Math.max(Math.ceil(lineCount / limits.maxLines), Math.ceil((lineCount * perLine) / limits.maxTokens))
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('cancelled'))
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(t)
      reject(new Error('cancelled'))
    })
  })

export interface TranslatedLine {
  text: string
  /** the corrected source line, when the model found an obvious mis-hearing */
  fixed: string
}

/** What is kept between runs (saved with the film), so a resumed translation still knows the story. */
export interface AiState {
  summary: string
  names: AiName[]
}

export class AiSubtitler {
  summary = ''
  /** names found so far (the user's list is kept separately and always wins) */
  found: AiName[] = []
  private history: AiContextLine[] = []
  /** lines that could not be translated even one at a time */
  failedLines = 0
  /** provider calls made (each attempt counts) */
  requests = 0
  private readonly clients: LlmClient[]
  private at = 0
  private lastRequestAt = -Infinity
  private planned = 0
  private known: AiContextLine[] = []
  private abort = new AbortController()

  constructor(
    client: LlmClient | LlmClient[],
    private o: SubtitlerOptions,
  ) {
    this.clients = Array.isArray(client) ? client : [client]
    if (!this.clients.length) throw new Error('no AI client')
  }

  private get client(): LlmClient {
    return this.clients[this.at]!
  }
  get label() {
    return this.client.label
  }
  /** the model in use right now (it changes when a busy model is replaced by the next one) */
  get model() {
    return this.client.model ?? this.client.label
  }
  get models(): string[] {
    return this.clients.map((c) => c.model ?? c.label)
  }
  get limits(): BatchLimits {
    return this.client.limits ?? DEFAULT_LIMITS
  }

  cancel() {
    this.abort.abort()
  }
  /** Usable again after cancel() (a run continued after Cancel). */
  resume() {
    if (this.abort.signal.aborted) this.abort = new AbortController()
  }
  get cancelled() {
    return this.abort.signal.aborted
  }

  /** The spoken language is known only after detection: the job sets it before each batch. */
  setFrom(code: string) {
    if (code && code !== 'auto') this.o.from = code
  }

  state(): AiState {
    return { summary: this.summary, names: [...this.found] }
  }
  restore(s: AiState | null | undefined) {
    if (!s) return
    if (typeof s.summary === 'string' && !this.summary) this.summary = s.summary
    for (const n of s.names ?? []) if (n?.source && n?.target && !this.found.some((f) => f.source === n.source)) this.found.push(n)
  }

  private get names(): AiName[] {
    const user = this.o.names ?? []
    const known = new Set(user.map((n) => n.source))
    return [...user, ...this.found.filter((n) => !known.has(n.source))].slice(0, 80)
  }

  /** How many requests these lines need (no retries counted). */
  plan(lines: AiLine[]): AiLine[][] {
    return packBatches(
      lines.filter((l) => l.text.trim()),
      this.limits,
    )
  }

  /**
   * Translate lines (in film order) in as few requests as possible; each batch sees the lines before it.
   * `known`: lines translated earlier (a previous run), used only as context. Each checked batch is handed to
   * `onBatch` at once, so a stop later on never loses it.
   */
  async translate(lines: AiLine[], onBatch?: (done: Map<number, TranslatedLine>) => void, known: AiContextLine[] = []): Promise<Map<number, TranslatedLine>> {
    const all = new Map<number, TranslatedLine>()
    const empty = new Map<number, TranslatedLine>()
    lines.filter((l) => !l.text.trim()).forEach((l) => empty.set(l.id, { text: '', fixed: '' }))
    if (empty.size) {
      empty.forEach((v, k) => all.set(k, v))
      onBatch?.(empty)
    }
    this.known = known
    const batches = this.plan(lines)
    this.planned = this.requests + batches.length
    for (const b of batches) {
      const part = await this.batch(b)
      part.forEach((v, k) => all.set(k, v))
      onBatch?.(part)
    }
    return all
  }

  /**
   * One batch: same batch once more with the problem explained, then halves, down to single lines.
   * When the answer only MISSES some ids, the lines that are certainly right are kept and only the rest is
   * asked again: a line just before a missing one may have swallowed it, so it is asked again too.
   */
  private async batch(real: AiLine[]): Promise<Map<number, TranslatedLine>> {
    const out = new Map<number, TranslatedLine>()
    if (!real.length) return out
    let problem: string | undefined
    for (let attempt = 0; attempt < 2; attempt++) {
      let raw: string
      try {
        raw = await this.request(real, problem)
      } catch (e) {
        if (!(e instanceof AiBadAnswer)) throw e
        break // refused / cut off: asking again the same way rarely helps; split instead
      }
      const r = parseAnswer(raw, real.map((l) => l.id))
      if (r.ok) {
        this.accept(real, r.value)
        r.value.lines.forEach((v, id) => out.set(id, v))
        return out
      }
      if (r.partial) {
        const missing = new Set(real.filter((l) => !r.partial!.lines.has(l.id)).map((l) => l.id))
        const keep = real.filter((l, i) => !missing.has(l.id) && !(i + 1 < real.length && missing.has(real[i + 1]!.id)))
        if (keep.length) {
          const kept = { ...r.partial, lines: new Map(keep.map((l) => [l.id, r.partial!.lines.get(l.id)!])) }
          this.accept(keep, kept)
          kept.lines.forEach((v, id) => out.set(id, v))
          const keepIds = new Set(keep.map((l) => l.id))
          ;(await this.batch(real.filter((l) => !keepIds.has(l.id)))).forEach((v, k) => out.set(k, v))
          return out
        }
      }
      problem = r.problem
    }
    if (real.length === 1) {
      // one line that cannot be translated: leave it empty (the editor shows it) and go on with the film
      this.failedLines++
      out.set(real[0]!.id, { text: '', fixed: '' })
      return out
    }
    this.planned += 2
    const mid = Math.ceil(real.length / 2)
    for (const half of [real.slice(0, mid), real.slice(mid)]) (await this.batch(half)).forEach((v, k) => out.set(k, v))
    return out
  }

  private accept(lines: AiLine[], v: AiBatchOutput) {
    if (v.summary) this.summary = v.summary.slice(0, 1200)
    for (const n of v.names) if (!this.found.some((f) => f.source === n.source)) this.found.push(n)
    for (const l of lines) this.history.push({ id: l.id, source: l.text, target: v.lines.get(l.id)?.text ?? '' })
    this.history.sort((a, b) => a.id - b.id)
    if (this.history.length > 60) this.history.splice(0, this.history.length - 60)
  }

  /** The lines just before `firstId` that already have a translation (this run first, then earlier runs). */
  private previous(firstId: number): AiContextLine[] {
    const byId = new Map<number, AiContextLine>()
    for (const k of this.known) if (k.id < firstId && k.target.trim()) byId.set(k.id, k)
    for (const h of this.history) if (h.id < firstId && h.target.trim()) byId.set(h.id, h)
    return [...byId.values()].sort((a, b) => a.id - b.id).slice(-(this.o.contextLines ?? 8))
  }

  private async sleep(ms: number) {
    await (this.o.sleep ?? defaultSleep)(ms, this.abort.signal)
  }
  private now() {
    return (this.o.now ?? Date.now)()
  }

  /** Keep the provider's per-minute limit: never two requests closer than minIntervalMs. */
  private async pace() {
    const gap = this.client.minIntervalMs ?? 0
    const wait = this.lastRequestAt + gap - this.now()
    if (wait > 0) {
      this.o.onStatus?.({ type: 'pacing', waitMs: wait })
      await this.sleep(wait)
    }
  }

  /** One provider call with the right reaction to each kind of failure (see the top of this file). */
  private async request(lines: AiLine[], problem?: string): Promise<string> {
    const system = systemPrompt(this.o.from, this.o.to)
    const user = userPrompt({
      from: this.o.from,
      to: this.o.to,
      lines,
      previous: this.previous(lines[0]!.id),
      summary: this.summary,
      names: this.names,
      notes: this.o.notes,
      problem,
    })
    const busyWaits = this.o.busyRetryMs ?? BUSY_RETRY_MS
    const maxRate = this.o.maxRateLimitWaits ?? 3
    let busy = 0
    let rate = 0
    for (;;) {
      if (this.abort.signal.aborted) throw new Error('cancelled')
      await this.pace()
      const client = this.client
      const model = this.model
      try {
        this.requests++
        this.o.onStatus?.({ type: 'sending', model, first: lines[0]!.id, last: lines[lines.length - 1]!.id, lines: lines.length, request: this.requests, of: Math.max(this.planned, this.requests) })
        this.lastRequestAt = this.now()
        return await this.call(client, system, user)
      } catch (e) {
        if (this.abort.signal.aborted) throw new Error('cancelled', { cause: e })
        if (e instanceof AiBusy) {
          if (busy < busyWaits.length) {
            const waitMs = busyWaits[busy++]!
            this.o.onStatus?.({ type: 'busy', model, status: e.status, waitMs, attempt: busy, of: busyWaits.length })
            await this.sleep(waitMs)
            continue
          }
          if (this.at + 1 < this.clients.length) {
            this.at++
            busy = 0
            rate = 0
            this.o.onStatus?.({ type: 'switch', from: model, to: this.model, status: e.status })
            continue
          }
          throw new AiFatal(`${e.message} Tried: ${this.models.join(', ')}.`, 'busy', model)
        }
        if (e instanceof AiRateLimited) {
          if (rate < maxRate) {
            rate++
            const waitMs = Math.min(65_000, Math.max(5000, e.retryAfterMs))
            this.o.onStatus?.({ type: 'rateLimit', model, waitMs })
            await this.sleep(waitMs)
            continue
          }
          throw new AiFatal(`${e.message} (still after ${maxRate} waits)`, 'quota', model)
        }
        // a fallback model this key cannot use: skip it (the model the user chose still stops with a message)
        if (e instanceof AiFatal && e.kind === 'model' && this.at > 0 && this.at + 1 < this.clients.length) {
          this.at++
          busy = 0
          rate = 0
          this.o.onStatus?.({ type: 'switch', from: model, to: this.model, status: 404 })
          continue
        }
        if (e instanceof AiFatal && !e.model) throw new AiFatal(e.message, e.kind, model)
        throw e
      }
    }
  }

  /** The call itself, with a time limit: no answer in time = busy (never wait forever). */
  private async call(client: LlmClient, system: string, user: string): Promise<string> {
    const ms = this.o.requestTimeoutMs ?? 300_000
    const ctl = new AbortController()
    const onAbort = () => ctl.abort()
    this.abort.signal.addEventListener('abort', onAbort)
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ctl.abort()
        reject(new AiBusy(`no answer after ${Math.round(ms / 60000)} min.`, 0))
      }, ms)
    })
    try {
      return await Promise.race([client.complete({ system, user, signal: ctl.signal }), timeout])
    } finally {
      clearTimeout(timer)
      this.abort.signal.removeEventListener('abort', onAbort)
    }
  }
}

export type { AiLine, AiName, AiContextLine }
