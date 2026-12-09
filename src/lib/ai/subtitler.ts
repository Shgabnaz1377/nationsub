/**
 * The AI subtitler: translates a film's lines in batches with an LLM the user pays for (their own key).
 * One pass per batch: translation + obvious Whisper fixes + an updated story summary + names found.
 * Strict ids (validated), retry with the problem explained, then split the batch in half, rate limits waited out.
 */
import { parseAnswer, systemPrompt, userPrompt, type AiBatchOutput, type AiContextLine, type AiLine, type AiName } from './prompt'

/** One request to a provider: system + user text in, the model's JSON text out. */
export interface LlmClient {
  readonly label: string
  complete(req: { system: string; user: string; signal?: AbortSignal }): Promise<string>
}

/** The provider says "too many requests": wait this long (ms), then try again. */
export class AiRateLimited extends Error {
  constructor(message: string, readonly retryAfterMs: number, options?: ErrorOptions) {
    super(message, options)
  }
}
/** The key is wrong, the model id does not exist, or the daily quota is used up: retrying will not help. */
export class AiFatal extends Error {
  constructor(message: string, readonly kind: 'auth' | 'quota' | 'model' | 'other') {
    super(message)
  }
}
/** The answer was refused or cut off (safety filter, length): the batch is split and tried again. */
export class AiBadAnswer extends Error {}

export interface SubtitlerOptions {
  from: string
  to: string
  /** names/terms the user typed: always win over what the model finds */
  names?: AiName[]
  notes?: string
  /** how many previous lines go with each batch as context */
  contextLines?: number
  /** how many times one request is retried after a rate limit (with the provider's delay) */
  maxRateLimitWaits?: number
  /** wait function (tests replace it) */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** called while waiting on a rate limit */
  onWait?: (ms: number) => void
}

export const AI_BATCH = 40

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

export class AiSubtitler {
  summary = ''
  /** names found so far (the user's list is kept separately and always wins) */
  found: AiName[] = []
  private history: AiContextLine[] = []
  /** lines that could not be translated even one at a time */
  failedLines = 0
  requests = 0
  private readonly abort = new AbortController()

  constructor(
    private client: LlmClient,
    private o: SubtitlerOptions,
  ) {}

  get label() {
    return this.client.label
  }

  cancel() {
    this.abort.abort()
  }

  /** The spoken language is known only after detection: the job sets it before each batch. */
  setFrom(code: string) {
    if (code && code !== 'auto') this.o.from = code
  }

  private get names(): AiName[] {
    const user = this.o.names ?? []
    const known = new Set(user.map((n) => n.source))
    return [...user, ...this.found.filter((n) => !known.has(n.source))].slice(0, 80)
  }

  /** Translate lines (in film order). Batches of AI_BATCH; each sees the lines before it. */
  async translate(lines: AiLine[], onBatch?: (done: Map<number, TranslatedLine>) => void): Promise<Map<number, TranslatedLine>> {
    const all = new Map<number, TranslatedLine>()
    for (let i = 0; i < lines.length; i += AI_BATCH) {
      const part = await this.batch(lines.slice(i, i + AI_BATCH))
      part.forEach((v, k) => all.set(k, v))
      onBatch?.(part)
    }
    return all
  }

  /** One batch with retries: same batch once more with the problem explained, then halves, down to single lines. */
  private async batch(lines: AiLine[], depth = 0): Promise<Map<number, TranslatedLine>> {
    const out = new Map<number, TranslatedLine>()
    const real = lines.filter((l) => l.text.trim())
    lines.filter((l) => !l.text.trim()).forEach((l) => out.set(l.id, { text: '', fixed: '' }))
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
      problem = r.problem
    }
    if (real.length === 1) {
      // one line that cannot be translated: leave it empty (the editor shows it) and go on with the film
      this.failedLines++
      out.set(real[0]!.id, { text: '', fixed: '' })
      return out
    }
    const mid = Math.ceil(real.length / 2)
    for (const half of [real.slice(0, mid), real.slice(mid)]) (await this.batch(half, depth + 1)).forEach((v, k) => out.set(k, v))
    return out
  }

  private accept(lines: AiLine[], v: AiBatchOutput) {
    if (v.summary) this.summary = v.summary.slice(0, 1200)
    for (const n of v.names) if (!this.found.some((f) => f.source === n.source)) this.found.push(n)
    for (const l of lines) this.history.push({ id: l.id, source: l.text, target: v.lines.get(l.id)?.text ?? '' })
    if (this.history.length > 40) this.history.splice(0, this.history.length - 40)
  }

  /** One provider call; rate limits are waited out (the provider's own delay, else growing waits). */
  private async request(lines: AiLine[], problem?: string): Promise<string> {
    const sleep = this.o.sleep ?? defaultSleep
    const system = systemPrompt(this.o.from, this.o.to)
    const user = userPrompt({
      from: this.o.from,
      to: this.o.to,
      lines,
      previous: this.history.slice(-(this.o.contextLines ?? 8)),
      summary: this.summary,
      names: this.names,
      notes: this.o.notes,
      problem,
    })
    const maxWaits = this.o.maxRateLimitWaits ?? 8
    for (let wait = 0; ; wait++) {
      if (this.abort.signal.aborted) throw new Error('cancelled')
      try {
        this.requests++
        return await this.client.complete({ system, user, signal: this.abort.signal })
      } catch (e) {
        if (this.abort.signal.aborted) throw new Error('cancelled', { cause: e })
        if (!(e instanceof AiRateLimited) || wait >= maxWaits) throw e
        const ms = Math.min(120_000, Math.max(e.retryAfterMs, 2000 * 2 ** wait))
        this.o.onWait?.(ms)
        await sleep(ms, this.abort.signal)
      }
    }
  }
}

export type { AiLine, AiName }
