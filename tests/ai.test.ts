import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseAnswer, systemPrompt, tidy, userPrompt } from '../src/lib/ai/prompt'
import { AI_BATCH, AiFatal, AiRateLimited, AiSubtitler, type LlmClient } from '../src/lib/ai/subtitler'
import { GeminiClient, geminiError, parseRetryDelay } from '../src/lib/ai/gemini'
import { SubtitleJob, type Tracks } from '../src/lib/job'
import type { Engine } from '../src/lib/engine'
import type { AudioSource } from '../src/lib/source'
import { SAMPLE_RATE_16K, keepRange } from '../src/lib/windows'
import { resumeStore } from '../src/lib/resumeStore'

interface Line { id: number; fa: string; en: string }
const fixture = JSON.parse(readFileSync(new URL('./fixtures/fa-colloquial.json', import.meta.url), 'utf8')) as { scenes: Array<{ lines: Line[] }> }
const lines = fixture.scenes.flatMap((s) => s.lines)
const REF = new Map(lines.map((l) => [l.id, l.en]))

/** the ids and texts the prompt asks to translate */
function asked(user: string): Array<{ id: number; text: string }> {
  const at = user.indexOf('\n', user.indexOf('Translate these')) + 1
  return JSON.parse(user.slice(at).split('\n')[0]!)
}
/** A fake provider: answers with the fixture's reference English, records what it was sent. */
function mockClient(answer?: (ids: Array<{ id: number; text: string }>, n: number, user: string) => string): LlmClient & { sent: Array<{ system: string; user: string }> } {
  const sent: Array<{ system: string; user: string }> = []
  return {
    label: 'mock',
    sent,
    async complete({ system, user }) {
      sent.push({ system, user })
      const ids = asked(user)
      if (answer) return answer(ids, sent.length, user)
      return JSON.stringify({ lines: ids.map((l) => ({ id: l.id, text: REF.get(l.id) ?? `EN ${l.id}`, fixed: '' })), summary: `summary after ${sent.length}`, names: [{ source: 'علی', target: 'Ali' }] })
    },
  }
}
const noSleep = async () => undefined

describe('subtitler prompt', () => {
  it('asks for natural spoken subtitles, ta’arof as meaning, no censoring, ids kept, short lines, JSON', () => {
    const s = systemPrompt('fa', 'en')
    expect(s).toMatch(/never word by word/)
    expect(s).toMatch(/«دمت گرم» = "Thanks, man"/)
    expect(s).toMatch(/Do not censor/)
    expect(s).toMatch(/42 characters per line and at most 2 lines/)
    expect(s).toMatch(/Every input id gets exactly one output line/)
    expect(s).toMatch(/"fixed"/)
  })
  it('puts context first: notes, story so far, glossary, previous lines; then the lines as JSON with ids', () => {
    const u = userPrompt({ from: 'fa', to: 'en', lines: [{ id: 7, text: 'سلام\nخوبی' }], previous: [{ id: 6, source: 'الف', target: 'A' }], summary: 'Two sisters.', names: [{ source: 'علی', target: 'Ali' }], notes: 'family drama' })
    expect(u.indexOf('family drama')).toBeLessThan(u.indexOf('Two sisters.'))
    expect(u).toContain('علی = Ali')
    expect(u).toContain('[6] الف => A')
    expect(asked(u)).toEqual([{ id: 7, text: 'سلام خوبی' }])
  })
})

describe('answers are checked against the ids that were asked (timing can never drift)', () => {
  const ok = (lines: unknown[]) => JSON.stringify({ lines, summary: 's', names: [] })
  it('accepts exactly the asked ids', () => {
    const r = parseAnswer(ok([{ id: 1, text: 'Hi', fixed: '' }, { id: 2, text: 'Bye', fixed: 'خداحافظ' }]), [1, 2])
    expect(r.ok && [...r.value.lines.entries()]).toEqual([[1, { text: 'Hi', fixed: '' }], [2, { text: 'Bye', fixed: 'خداحافظ' }]])
  })
  it('rejects missing, extra, repeated ids and non-JSON, saying what was wrong', () => {
    expect(parseAnswer(ok([{ id: 1, text: 'Hi' }]), [1, 2])).toEqual({ ok: false, problem: 'ids 2 were missing.' })
    expect(parseAnswer(ok([{ id: 1, text: 'Hi' }, { id: 2, text: 'x' }, { id: 3, text: 'y' }]), [1, 2]).ok).toBe(false)
    expect(parseAnswer(ok([{ id: 1, text: 'Hi' }, { id: 1, text: 'Hi again' }, { id: 2, text: 'x' }]), [1, 2]).ok).toBe(false)
    expect(parseAnswer('Sure! Here are your subtitles', [1])).toEqual({ ok: false, problem: 'it was not valid JSON.' })
  })
  it('accepts a fenced JSON block and string ids', () => {
    expect(parseAnswer('```json\n' + ok([{ id: '1', text: 'Hi' }]) + '\n```', [1]).ok).toBe(true)
  })
  it('tidies a subtitle: literal \\n, quotes, spaces', () => {
    expect(tidy('"Hello\\nthere  "')).toBe('Hello there')
  })
})

describe('AiSubtitler (mock provider, no keys)', () => {
  it('translates in batches of 40 with the previous lines, the summary and the names carried forward', async () => {
    const many = Array.from({ length: 95 }, (_, i) => ({ id: 1001 + i, text: `خط ${i + 1}` }))
    const client = mockClient()
    const ai = new AiSubtitler(client, { from: 'fa', to: 'en', names: [{ source: 'مریم', target: 'Maryam' }], sleep: noSleep })
    const out = await ai.translate(many)
    expect(client.sent).toHaveLength(Math.ceil(95 / AI_BATCH))
    expect(asked(client.sent[0]!.user).map((l) => l.id)).toEqual(many.slice(0, 40).map((l) => l.id))
    expect(client.sent[0]!.user).toContain('(this is the beginning)')
    expect(client.sent[1]!.user).toContain('summary after 1')
    expect(client.sent[1]!.user).toContain('[1040] خط 40 => EN 1040') // previous lines as context
    expect(client.sent[1]!.user).toContain('مریم = Maryam') // the user's names
    expect(client.sent[1]!.user).toContain('علی = Ali') // names the model found
    expect(out.size).toBe(95)
    expect(ai.failedLines).toBe(0)
  })
  it('retries with the problem explained, then splits a batch that keeps failing, down to single lines', async () => {
    const client = mockClient((ids, n) => {
      // first two answers drop the last id; halves are answered correctly
      const keep = n <= 2 ? ids.slice(0, -1) : ids
      return JSON.stringify({ lines: keep.map((l) => ({ id: l.id, text: `T${l.id}`, fixed: '' })), summary: '', names: [] })
    })
    const ai = new AiSubtitler(client, { from: 'fa', to: 'en', sleep: noSleep })
    const out = await ai.translate([1, 2, 3, 4].map((id) => ({ id, text: `x${id}` })))
    expect(client.sent[1]!.user).toMatch(/not usable: ids 4 were missing/)
    expect(client.sent.length).toBe(4) // 2 tries + 2 halves
    expect([...out.values()].map((v) => v.text)).toEqual(['T1', 'T2', 'T3', 'T4'])
  })
  it('a single line that never comes back is left empty and counted, the rest goes on', async () => {
    const client = mockClient((ids) => JSON.stringify({ lines: ids.filter((l) => l.id !== 2).map((l) => ({ id: l.id, text: `T${l.id}`, fixed: '' })), summary: '', names: [] }))
    const ai = new AiSubtitler(client, { from: 'fa', to: 'en', sleep: noSleep })
    const out = await ai.translate([1, 2, 3].map((id) => ({ id, text: `x${id}` })))
    expect(out.get(1)?.text).toBe('T1')
    expect(out.get(2)?.text).toBe('')
    expect(out.get(3)?.text).toBe('T3')
    expect(ai.failedLines).toBe(1)
  })
  it('waits out rate limits with the delay the provider gives, then goes on', async () => {
    let calls = 0
    const waits: number[] = []
    const base = mockClient()
    const client: LlmClient = {
      label: 'x',
      complete: async (r) => {
        calls++
        if (calls <= 2) throw new AiRateLimited('slow down', 7000)
        return base.complete(r)
      },
    }
    const ai = new AiSubtitler(client, { from: 'fa', to: 'en', sleep: async (ms) => { waits.push(ms) } })
    const out = await ai.translate([{ id: 1, text: 'سلام' }])
    expect(waits).toEqual([7000, 7000])
    expect(out.get(1)?.text).toBe(REF.get(1))
  })
  it('a bad key stops at once with a plain message (no retry storm)', async () => {
    let calls = 0
    const client: LlmClient = { label: 'x', complete: async () => { calls++; throw new AiFatal('Gemini: this API key is not valid.', 'auth') } }
    const ai = new AiSubtitler(client, { from: 'fa', to: 'en', sleep: noSleep })
    await expect(ai.translate([{ id: 1, text: 'سلام' }])).rejects.toThrow(/not valid/)
    expect(calls).toBe(1)
  })
  it('only text is ever sent: the requests hold the lines and nothing else', async () => {
    const client = mockClient()
    await new AiSubtitler(client, { from: 'fa', to: 'en', sleep: noSleep }).translate([{ id: 1, text: 'سلام' }])
    const all = JSON.stringify(client.sent)
    expect(all).not.toMatch(/data:|base64|audio|blob:/i)
  })
})

describe('Gemini client (fake fetch)', () => {
  it('sends the key only in the x-goog-api-key header, asks for JSON with a schema, and turns off the safety filters', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = []
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen.push({ url, init })
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"lines":[]}' }] }, finishReason: 'STOP' }] }), { status: 200 })
    }) as unknown as typeof fetch
    const c = new GeminiClient('KEY123', 'gemini-flash-latest', fetchFn)
    expect(await c.complete({ system: 'S', user: 'U' })).toBe('{"lines":[]}')
    expect(seen[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent')
    expect(seen[0]!.url).not.toContain('KEY123')
    expect((seen[0]!.init.headers as Record<string, string>)['x-goog-api-key']).toBe('KEY123')
    const body = JSON.parse(String(seen[0]!.init.body))
    expect(body.generationConfig.responseMimeType).toBe('application/json')
    expect(body.generationConfig.responseSchema.properties.lines.items.properties.id.type).toBe('INTEGER')
    expect(body.safetySettings.every((s: { threshold: string }) => s.threshold === 'BLOCK_NONE')).toBe(true)
    expect(body.systemInstruction.parts[0].text).toBe('S')
  })
  it('maps errors: per-minute limit = wait, per-day limit / bad key / unknown model = stop', () => {
    const rl = geminiError(429, { error: { message: 'quota', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '34s' }] } })
    expect(rl).toBeInstanceOf(AiRateLimited)
    expect((rl as AiRateLimited).retryAfterMs).toBe(34000)
    const day = geminiError(429, { error: { message: 'quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } })
    expect(day).toBeInstanceOf(AiFatal)
    expect((day as AiFatal).kind).toBe('quota')
    expect((geminiError(400, { error: { message: 'bad', details: [{ reason: 'API_KEY_INVALID' }] } }) as AiFatal).kind).toBe('auth')
    expect((geminiError(404, { error: { message: 'no' } }) as AiFatal).kind).toBe('model')
    expect(geminiError(503, {})).toBeInstanceOf(AiRateLimited)
    expect(parseRetryDelay('1.5s')).toBe(1500)
    expect(parseRetryDelay('soon')).toBeNull()
  })
})

// ---- the job with AI translation on
const tracks = (): Tracks => ({ original: [], tailOriginal: [] })
function source(n: number): AudioSource {
  return {
    mode: 'stream',
    duration: n * 26,
    dispose: () => undefined,
    async *windows(start, _s, end = Infinity) {
      for (let k = start; k < n && k <= end; k++) {
        const r = keepRange(k)
        yield { index: k, audioFrom: Math.max(0, r.from - 2), audio: new Float32Array(SAMPLE_RATE_16K).fill(0.3), keepFrom: r.from, keepTo: k === n - 1 ? Infinity : r.to }
      }
    },
  }
}
/** speech gives 4 fixture lines per window; the on-device translator must never be asked */
function engine(): Engine & { onDevice: number } {
  const e = {
    onDevice: 0,
    async start() {},
    async process(req: { index: number; keepFrom: number }) {
      const chunk = lines.slice(req.index * 4, req.index * 4 + 4)
      return { index: req.index, spoken: 'fa', original: chunk.map((l, i) => ({ text: l.fa, timestamp: [req.keepFrom + i * 6 + 0.5, req.keepFrom + i * 6 + 3] as [number, number] })) }
    },
    startTranslator() {},
    async translate() {
      e.onDevice++
      return []
    },
    releaseSpeech() {},
    restartTranslator() {},
    cancel() {},
  }
  return e as unknown as Engine & { onDevice: number }
}

describe('SubtitleJob with AI translation', () => {
  it('every cue gets the AI translation on its own id; the on-device translator is never used', async () => {
    await resumeStore.clear()
    const client = mockClient()
    const e = engine()
    const t = tracks()
    const job = new SubtitleJob({ file: { name: 'f.mkv', size: 1 } as File, target: 'en', spoken: 'fa', quality: 'better', engine: e, tracks: t, onProgress: () => undefined, onEvent: () => undefined, openSource: async () => source(11), ai: new AiSubtitler(client, { from: 'fa', to: 'en', sleep: noSleep }) })
    expect(await job.run()).toBe('done')
    expect(e.onDevice).toBe(0)
    expect(t.original.length).toBe(lines.length)
    for (const c of t.original) {
      const l = lines.find((x) => x.fa === c.text.replace(/\n/g, ' '))!
      expect(c.translation?.replace(/\n/g, ' ')).toBe(l.en)
    }
    expect(client.sent.length).toBe(Math.ceil(lines.length / AI_BATCH))
  })
  it('the AI corrects an obvious mis-hearing: the Persian line is fixed too', async () => {
    await resumeStore.clear()
    const client = mockClient((ids) => JSON.stringify({ lines: ids.map((l) => ({ id: l.id, text: 'Hi.', fixed: l.id === 1 ? 'سلام خاله جون' : '' })), summary: '', names: [] }))
    const t = tracks()
    const job = new SubtitleJob({ file: { name: 'g.mkv', size: 1 } as File, target: 'en', spoken: 'fa', quality: 'better', engine: engine(), tracks: t, onProgress: () => undefined, onEvent: () => undefined, openSource: async () => source(1), ai: new AiSubtitler(client, { from: 'fa', to: 'en', sleep: noSleep }) })
    await job.run()
    expect(t.original[0]!.text).toBe('سلام خاله جون')
    expect(t.original[1]!.text).toBe(lines[1]!.fa)
  })
  it('a bad key stops only the AI: the transcript is finished, lines stay untranslated, the reason is shown', async () => {
    await resumeStore.clear()
    const stopped: string[] = []
    const client: LlmClient = { label: 'x', complete: async () => { throw new AiFatal('Gemini: this API key is not valid.', 'auth') } }
    const t = tracks()
    const job = new SubtitleJob({ file: { name: 'h.mkv', size: 1 } as File, target: 'en', spoken: 'fa', quality: 'better', engine: engine(), tracks: t, onProgress: () => undefined, onEvent: () => undefined, openSource: async () => source(11), ai: new AiSubtitler(client, { from: 'fa', to: 'en', sleep: noSleep }), onAiStopped: (m) => stopped.push(m) })
    expect(await job.run()).toBe('done')
    expect(t.original.length).toBe(lines.length)
    expect(t.original.every((c) => c.translation === undefined)).toBe(true)
    expect(stopped).toEqual(['Gemini: this API key is not valid.'])
  })
})
