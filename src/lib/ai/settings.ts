/**
 * The AI translation settings, kept in THIS browser only (localStorage). The key is never logged, never sent
 * anywhere except to the provider the user picked, and can be removed with "Forget key".
 */
import { ClaudeClient, CLAUDE_MODELS, DEFAULT_CLAUDE_MODEL } from './claude'
import { checkGeminiKey, DEFAULT_GEMINI_MODEL, geminiModelChain, GEMINI_MODELS, GeminiClient } from './gemini'
import { AiBusy, AiFatal, AiRateLimited, type LlmClient } from './subtitler'

export type AiProvider = 'gemini' | 'claude'

export const AI_PROVIDERS: Record<AiProvider, { name: string; models: Array<{ id: string; note: string }>; keyUrl: string }> = {
  gemini: { name: 'Google Gemini', models: GEMINI_MODELS, keyUrl: 'https://aistudio.google.com/apikey' },
  claude: { name: 'Anthropic Claude', models: CLAUDE_MODELS, keyUrl: 'https://platform.claude.com/' },
}

export interface AiSettings {
  enabled: boolean
  provider: AiProvider
  model: string
  key: string
  /** the user ticked "I understand: only the subtitle text is sent" */
  consent: boolean
  notes: string
}

const KEY = 'nationsub:ai'
const SECRET = 'nationsub:aiKey'

export function loadAiSettings(): AiSettings {
  const d: AiSettings = { enabled: false, provider: 'gemini', model: DEFAULT_GEMINI_MODEL, key: '', consent: false, notes: '' }
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<AiSettings>
    const provider: AiProvider = s.provider === 'claude' ? 'claude' : 'gemini'
    return {
      ...d,
      enabled: !!s.enabled,
      provider,
      model: typeof s.model === 'string' && s.model ? s.model : provider === 'claude' ? DEFAULT_CLAUDE_MODEL : DEFAULT_GEMINI_MODEL,
      consent: !!s.consent,
      notes: typeof s.notes === 'string' ? s.notes : '',
      key: localStorage.getItem(SECRET) ?? '',
    }
  } catch {
    return d
  }
}

export function saveAiSettings(s: AiSettings) {
  try {
    const { key, ...rest } = s
    localStorage.setItem(KEY, JSON.stringify(rest))
    if (key.trim()) localStorage.setItem(SECRET, key.trim())
    else localStorage.removeItem(SECRET)
  } catch {
    /* storage unavailable: the key lives only for this page */
  }
}

export function forgetAiKey() {
  try {
    localStorage.removeItem(SECRET)
  } catch {
    /* ignore */
  }
}

/**
 * The provider clients to use, in order: the chosen model first, then (Gemini) the fallbacks for when Google stays
 * overloaded. Under the smoke-test build, fake clients that never touch the network.
 */
export function aiClients(provider: AiProvider, key: string, model: string, available: string[] = []): LlmClient[] {
  if (import.meta.env.VITE_MOCK_WORKER) return mockClients(provider, model)
  if (provider === 'claude') return [new ClaudeClient(key, model)]
  return geminiModelChain(model, available).map((m) => new GeminiClient(key, m))
}

/** The models this Gemini key may use (only the key is sent; no subtitle text). Empty when it cannot be asked. */
export async function geminiAvailable(key: string): Promise<string[]> {
  if (import.meta.env.VITE_MOCK_WORKER) return []
  try {
    return await Promise.race([checkGeminiKey(key), new Promise<string[]>((r) => setTimeout(() => r([]), 10_000))])
  } catch {
    return []
  }
}

declare global {
  interface Window {
    /** mock-only: the requests the fake AI received (text only) */
    __mockAiRequests?: string[]
    /** mock-only: which model answered each request */
    __mockAiModels?: string[]
    /**
     * mock-only: make the fake AI fail like the real one, e.g. { 'gemini-flash-latest': 503 } (always busy) or
     * { 'gemini-flash-latest': 'daily' } (daily limit), or { '*': 'daily' }
     */
    __mockAiFail?: Record<string, number | 'daily' | 'minute' | 'auth'>
  }
}

/** Fake AI for the Playwright tests: answers every id with "AI: <text>", or fails as window.__mockAiFail says. */
function mockClients(provider: AiProvider, model: string): LlmClient[] {
  const chain = provider === 'gemini' ? geminiModelChain(model) : [model]
  return chain.map((m) => ({
    label: `mock ${provider} (${m})`,
    model: m,
    async complete({ user }) {
      await new Promise((r) => setTimeout(r, 60))
      const fail = window.__mockAiFail?.[m] ?? window.__mockAiFail?.['*']
      if (typeof fail === 'number') throw new AiBusy(`mock ${m}: HTTP ${fail}, servers busy`, fail)
      if (fail === 'daily') throw new AiFatal(`mock ${m}: HTTP 429, daily limit`, 'daily', m)
      if (fail === 'minute') throw new AiRateLimited(`mock ${m}: HTTP 429`, 5000)
      if (fail === 'auth') throw new AiFatal(`mock ${m}: HTTP 400, the API key is not valid`, 'auth', m)
      ;(window.__mockAiRequests ??= []).push(user)
      ;(window.__mockAiModels ??= []).push(m)
      const at = user.indexOf('\n', user.indexOf('Translate these')) + 1
      const json = user.slice(at).split('\n')[0]!
      const lines = JSON.parse(json) as Array<{ id: number; text: string }>
      return JSON.stringify({ lines: lines.map((l) => ({ id: l.id, text: `AI${m === model ? '' : ` (${m})`}: ${l.text}`, fixed: '' })), summary: 'A test film.', names: [] })
    },
  }))
}
