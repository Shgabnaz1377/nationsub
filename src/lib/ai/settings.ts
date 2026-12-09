/**
 * The AI translation settings, kept in THIS browser only (localStorage). The key is never logged, never sent
 * anywhere except to the provider the user picked, and can be removed with "Forget key".
 */
import { ClaudeClient, CLAUDE_MODELS, DEFAULT_CLAUDE_MODEL } from './claude'
import { DEFAULT_GEMINI_MODEL, GEMINI_MODELS, GeminiClient } from './gemini'
import type { LlmClient } from './subtitler'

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

/** The provider client; under the smoke-test build a fake one that never touches the network. */
export function aiClient(provider: AiProvider, key: string, model: string): LlmClient {
  if (import.meta.env.VITE_MOCK_WORKER) return mockClient(provider)
  return provider === 'claude' ? new ClaudeClient(key, model) : new GeminiClient(key, model)
}

declare global {
  interface Window {
    /** mock-only: the requests the fake AI received (text only) */
    __mockAiRequests?: string[]
  }
}

/** Fake AI for the Playwright smoke test: answers every id with "AI: <text>". */
function mockClient(provider: AiProvider): LlmClient {
  return {
    label: `mock ${provider}`,
    async complete({ user }) {
      ;(window.__mockAiRequests ??= []).push(user)
      await new Promise((r) => setTimeout(r, 60))
      const at = user.indexOf('\n', user.indexOf('Translate these')) + 1
      const json = user.slice(at).split('\n')[0]!
      const lines = JSON.parse(json) as Array<{ id: number; text: string }>
      return JSON.stringify({ lines: lines.map((l) => ({ id: l.id, text: `AI: ${l.text}`, fixed: '' })), summary: 'A test film.', names: [] })
    },
  }
}
