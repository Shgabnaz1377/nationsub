/**
 * Anthropic Claude from the browser with the user's own API key (official SDK, loaded only when used).
 * Structured output (JSON schema) keeps the answer to {lines:[{id,text,fixed}], summary, names}.
 */
import type Anthropic from '@anthropic-ai/sdk'
import { RESPONSE_JSON_SCHEMA } from './prompt'
import { AiBadAnswer, AiFatal, AiRateLimited, type LlmClient } from './subtitler'

export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-5', note: 'best quality (about $4 / $20 per million tokens in / out)' },
  { id: 'claude-sonnet-5-5', note: 'very good, cheaper ($2 / $10)' },
  { id: 'claude-haiku-5-5', note: 'fast and cheapest ($0.10 / $0.50)' },
]
export const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5'

/** Models that take the server-side refusal fallback (a declined batch is re-run on a fallback model in the same call). */
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5'])

export class ClaudeClient implements LlmClient {
  readonly label: string
  private client: Promise<Anthropic>
  constructor(
    key: string,
    readonly model: string = DEFAULT_CLAUDE_MODEL,
    make?: () => Promise<Anthropic>,
  ) {
    this.label = `Claude (${model})`
    this.client =
      make?.() ??
      import('@anthropic-ai/sdk').then(
        // the key is the user's own and stays in their browser: direct browser access is what they chose
        ({ default: A }) => new A({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 0 }),
      )
  }

  async complete({ system, user, signal }: { system: string; user: string; signal?: AbortSignal }): Promise<string> {
    const client = await this.client
    const { default: A } = await import('@anthropic-ai/sdk')
    let msg: Anthropic.Beta.BetaMessage
    try {
      msg = await client.beta.messages.create(
        {
          model: this.model,
          max_tokens: 16000,
          system,
          messages: [{ role: 'user', content: user }],
          output_config: { effort: 'medium', format: { type: 'json_schema', schema: RESPONSE_JSON_SCHEMA as unknown as Record<string, unknown> } },
          ...(FALLBACK_MODELS.has(this.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        },
        { signal },
      )
    } catch (e) {
      if (signal?.aborted) throw new Error('cancelled', { cause: e })
      if (e instanceof A.RateLimitError) {
        const after = Number(e.headers?.get?.('retry-after'))
        throw new AiRateLimited(`Claude: too many requests (${e.message})`, Number.isFinite(after) && after > 0 ? after * 1000 : 20_000)
      }
      if (e instanceof A.AuthenticationError || e instanceof A.PermissionDeniedError) throw new AiFatal(`Claude: the key was refused (${e.message}).`, 'auth')
      if (e instanceof A.NotFoundError) throw new AiFatal(`Claude: no model with this id (${e.message}).`, 'model')
      if (e instanceof A.InternalServerError || e instanceof A.APIConnectionError) throw new AiRateLimited(`Claude: ${e.message}`, 10_000)
      if (e instanceof A.APIError) {
        if (e.status === 529) throw new AiRateLimited(`Claude: overloaded (${e.message})`, 15_000)
        if (e.status === 402 || /credit balance/i.test(e.message)) throw new AiFatal(`Claude: ${e.message}`, 'quota')
        throw new AiFatal(`Claude: ${e.message}`, 'other')
      }
      throw e
    }
    if (msg.stop_reason === 'refusal') throw new AiBadAnswer('the model declined this batch.')
    if (msg.stop_reason === 'max_tokens') throw new AiBadAnswer('the answer was cut off (too long).')
    const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
    if (!text.trim()) throw new AiBadAnswer('the answer had no text.')
    return text
  }
}
