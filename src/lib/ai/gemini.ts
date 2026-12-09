/**
 * Google Gemini (AI Studio key) from the browser: REST generateContent with a JSON response schema.
 * The key goes in the x-goog-api-key header to generativelanguage.googleapis.com and nowhere else.
 */
import { RESPONSE_GEMINI_SCHEMA } from './prompt'
import { AiBadAnswer, AiFatal, AiRateLimited, type LlmClient } from './subtitler'

export const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta'

/**
 * Model ids offered in the settings. The "-latest" aliases follow Google's current Flash / Flash-Lite / Pro, so
 * the app does not break when a version is retired. Any other id can be typed in.
 */
export const GEMINI_MODELS = [
  { id: 'gemini-flash-latest', note: 'recommended: good quality, free tier' },
  { id: 'gemini-flash-lite-latest', note: 'faster, higher free limits, a little weaker' },
  { id: 'gemini-pro-latest', note: 'best quality, usually paid only' },
]
export const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest'

type Fetch = typeof fetch

/** "34s" / "1.5s" (google.rpc.RetryInfo.retryDelay) -> ms */
export function parseRetryDelay(s: unknown): number | null {
  if (typeof s !== 'string') return null
  const m = /^(\d+(?:\.\d+)?)s$/.exec(s.trim())
  return m ? Math.round(Number(m[1]) * 1000) : null
}

interface GeminiError {
  error?: { code?: number; message?: string; status?: string; details?: Array<{ '@type'?: string; retryDelay?: string; violations?: Array<{ quotaId?: string }>; reason?: string }> }
}

/** Turn an HTTP error from Gemini into the right kind of error (wait and retry, or stop with a plain message). */
export function geminiError(status: number, body: GeminiError): Error {
  const e = body.error ?? {}
  const msg = e.message ?? `HTTP ${status}`
  const details = e.details ?? []
  if (status === 429) {
    const perDay = details.some((d) => d.violations?.some((v) => /PerDay/i.test(v.quotaId ?? '')))
    if (perDay) return new AiFatal(`Gemini: today's free limit for this model is used up (${msg}). The lines done so far are kept; run again tomorrow, or pick another model.`, 'quota')
    const retry = details.map((d) => parseRetryDelay(d.retryDelay)).find((x) => x !== null)
    return new AiRateLimited(`Gemini: too many requests (${msg})`, retry ?? 20_000)
  }
  if (status === 400 && details.some((d) => d.reason === 'API_KEY_INVALID')) return new AiFatal('Gemini: this API key is not valid. Copy it again from AI Studio.', 'auth')
  if (status === 401 || status === 403) return new AiFatal(`Gemini: the key was refused (${msg}).`, 'auth')
  if (status === 404) return new AiFatal(`Gemini: no model with this id (${msg}). Pick another model.`, 'model')
  if (status >= 500) return new AiRateLimited(`Gemini: server busy (${msg})`, 10_000)
  return new AiFatal(`Gemini: ${msg}`, 'other')
}

export class GeminiClient implements LlmClient {
  readonly label: string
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
      throw new AiRateLimited(`Gemini: network error (${e instanceof Error ? e.message : String(e)})`, 5000, { cause: e })
    }
    const data = (await r.json().catch(() => ({}))) as GeminiError & {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> }; finishReason?: string }>
      promptFeedback?: { blockReason?: string }
    }
    if (!r.ok) throw geminiError(r.status, data)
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
