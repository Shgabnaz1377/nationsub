/**
 * Google Gemini (AI Studio key) from the browser: REST generateContent with a JSON response schema.
 * The key goes in the x-goog-api-key header to generativelanguage.googleapis.com and nowhere else.
 */
import { RESPONSE_GEMINI_SCHEMA } from './prompt'
import { AiBadAnswer, AiBusy, AiFatal, AiRateLimited, type LlmClient } from './subtitler'

export const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta'

/**
 * Model ids offered in the settings (any other id can be typed in). The "-latest" aliases follow Google's current
 * Flash / Flash-Lite / Pro, so the app does not break when a version is retired. Each model has its OWN free
 * daily limit (third-party reports for autumn 2026: Flash about 5 a minute / 20 a day, Flash-Lite about 15 a
 * minute / 500 a day; Google publishes the real numbers per project on the AI Studio rate-limit page).
 */
export const GEMINI_MODELS = [
  { id: 'gemini-flash-latest', note: 'recommended: good quality, free tier (about 20 requests a day)' },
  { id: 'gemini-flash-lite-latest', note: 'faster, higher free limits (about 500 a day), a little weaker' },
  { id: 'gemini-pro-latest', note: 'best quality, usually paid only' },
]
export const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest'

/**
 * Tried in this order after the chosen model when Google stays overloaded (HTTP 503). A model the key cannot
 * use (404) is skipped. When the key's model list is known (Check key / start of a run), numbered models from it
 * are used too; ids here that do not exist for a key are simply skipped.
 */
export const GEMINI_FALLBACKS = ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite']

/** Batch size for Gemini: up to 250 lines and ~20k tokens of lines in+out a request (far under its limits). */
export const GEMINI_LIMITS = { maxLines: 250, maxTokens: 20_000 }
/** Free tier: 5 requests a minute on Flash. One request every 13 s stays under it. */
export const GEMINI_MIN_INTERVAL_MS = 13_000

const version = (id: string) => {
  const m = /gemini-(\d+(?:\.\d+)?)/.exec(id)
  return m ? Number(m[1]) : 0
}
/** A plain text-generation Flash model (not image, audio, TTS, live, embedding, or a dated experiment). */
const isTextFlash = (id: string) => /^gemini-[\d.]*-?flash(-lite)?(-latest|-preview(-\d\d-\d{4})?)?$/.test(id) || /^gemini-flash(-lite)?-latest$/.test(id)

/**
 * The models to try, in order: the one the user chose, then other Flash models (Flash-Lite first: it is a
 * different server pool with a much bigger free daily limit). `available` = the key's own model list, if known.
 */
export function geminiModelChain(chosen: string, available: string[] = [], max = 4): string[] {
  const out = [chosen]
  const add = (id: string) => {
    if (id && !out.includes(id) && out.length < max) out.push(id)
  }
  if (available.length) {
    const ok = new Set(available)
    const listed = available.filter(isTextFlash).filter((id) => !/preview/.test(id) || !available.some((x) => x === id.replace(/-preview.*$/, '')))
    const lite = listed.filter((id) => /lite/.test(id)).sort((a, b) => version(b) - version(a))
    const flash = listed.filter((id) => !/lite/.test(id)).sort((a, b) => version(b) - version(a))
    // aliases first (they follow Google's current models), then the newest numbered ones
    if (ok.has('gemini-flash-lite-latest')) add('gemini-flash-lite-latest')
    add(lite.find((id) => !/latest/.test(id)) ?? '')
    if (ok.has('gemini-flash-latest')) add('gemini-flash-latest')
    add(flash.find((id) => !/latest/.test(id)) ?? '')
    return out
  }
  GEMINI_FALLBACKS.forEach(add)
  return out
}

type Fetch = typeof fetch

/** "34s" / "1.5s" (google.rpc.RetryInfo.retryDelay) -> ms */
export function parseRetryDelay(s: unknown): number | null {
  if (typeof s !== 'string') return null
  const m = /^(\d+(?:\.\d+)?)s$/.exec(s.trim())
  return m ? Math.round(Number(m[1]) * 1000) : null
}

interface GeminiError {
  error?: {
    code?: number
    message?: string
    status?: string
    details?: Array<{ '@type'?: string; retryDelay?: string; violations?: Array<{ quotaId?: string; quotaMetric?: string }>; reason?: string }>
  }
}

/**
 * Turn an HTTP error from Gemini into the right kind of error:
 * 500/502/503/504 = Google is busy (retry a little, then another model); 429 per minute = wait;
 * 429 per day = stop until tomorrow; 400 bad key / 401 / 403 = key refused; 404 or "model not found" = no such model.
 */
export function geminiError(status: number, body: GeminiError, model = ''): Error {
  const e = body.error ?? {}
  const msg = (e.message ?? '').slice(0, 300) || `HTTP ${status}`
  const details = e.details ?? []
  const where = model ? `Gemini ${model}` : 'Gemini'
  if (status === 429) {
    const ids = details.flatMap((d) => d.violations ?? []).map((v) => `${v.quotaId ?? ''} ${v.quotaMetric ?? ''}`)
    const perDay = ids.some((q) => /PerDay/i.test(q)) || /per day|daily/i.test(msg)
    if (perDay) return new AiFatal(`${where}: HTTP 429, daily limit (${msg})`, 'daily', model)
    const retry = details.map((d) => parseRetryDelay(d.retryDelay)).find((x) => x !== null)
    return new AiRateLimited(`${where}: HTTP 429, too many requests this minute (${msg})`, retry ?? 30_000)
  }
  if (status >= 500) return new AiBusy(`${where}: HTTP ${status}, Google's servers are busy (${msg})`, status)
  if (status === 400 && details.some((d) => d.reason === 'API_KEY_INVALID')) return new AiFatal(`${where}: HTTP 400, the API key is not valid (${msg})`, 'auth', model)
  if (status === 401 || status === 403) return new AiFatal(`${where}: HTTP ${status}, the key was refused (${msg})`, 'auth', model)
  if (status === 404 || (status === 400 && /model.*(not found|not supported|is not)/i.test(msg))) return new AiFatal(`${where}: HTTP ${status}, no such model for this key (${msg})`, 'model', model)
  return new AiFatal(`${where}: HTTP ${status} (${msg})`, 'other', model)
}

export class GeminiClient implements LlmClient {
  readonly label: string
  readonly limits = GEMINI_LIMITS
  readonly minIntervalMs = GEMINI_MIN_INTERVAL_MS
  constructor(
    private key: string,
    readonly model: string = DEFAULT_GEMINI_MODEL,
    private fetchFn: Fetch = (...a) => fetch(...a),
  ) {
    this.label = `Gemini (${model})`
  }

  async complete({ system, user, signal }: { system: string; user: string; signal?: AbortSignal }): Promise<string> {
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: RESPONSE_GEMINI_SCHEMA },
      // films swear, fight and flirt: the subtitler must not be stopped by the default filters
      safetySettings: ['HARM_CATEGORY_HARASSMENT', 'HARM_CATEGORY_HATE_SPEECH', 'HARM_CATEGORY_SEXUALLY_EXPLICIT', 'HARM_CATEGORY_DANGEROUS_CONTENT'].map((category) => ({ category, threshold: 'BLOCK_NONE' })),
    }
    let r: Response
    try {
      r = await this.fetchFn(`${GEMINI_API}/models/${encodeURIComponent(this.model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': this.key },
        body: JSON.stringify(body),
        signal,
      })
    } catch (e) {
      if (signal?.aborted) throw new Error('cancelled', { cause: e })
      throw new AiBusy(`Gemini ${this.model}: network error (${e instanceof Error ? e.message : String(e)})`, 0, { cause: e })
    }
    const data = (await r.json().catch(() => ({}))) as GeminiError & {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string }>
      promptFeedback?: { blockReason?: string }
    }
    if (!r.ok) throw geminiError(r.status, data, this.model)
    if (data.promptFeedback?.blockReason) throw new AiBadAnswer(`Gemini blocked the request (${data.promptFeedback.blockReason}).`)
    const c = data.candidates?.[0]
    const text = (c?.content?.parts ?? []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('')
    if (!text) throw new AiBadAnswer(`Gemini returned no text (finish reason ${c?.finishReason ?? 'unknown'}).`)
    if (c?.finishReason === 'MAX_TOKENS') throw new AiBadAnswer('the answer was cut off (too long).')
    return text
  }
}

/** Check a key (and list the models it may use for text generation). Sends only the key, no content. */
export async function checkGeminiKey(key: string, fetchFn: Fetch = (...a) => fetch(...a)): Promise<string[]> {
  const r = await fetchFn(`${GEMINI_API}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } })
  const data = (await r.json().catch(() => ({}))) as GeminiError & { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> }
  if (!r.ok) throw geminiError(r.status, data)
  return (data.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent') && /gemini/.test(m.name ?? ''))
    .map((m) => String(m.name).replace(/^models\//, ''))
}
