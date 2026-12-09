import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseAnswer, systemPrompt, tidy, userPrompt } from '../src/lib/ai/prompt'
import { AiBusy, AiFatal, AiRateLimited, AiSubtitler, estimateRequests, packBatches, type AiStatus, type LlmClient } from '../src/lib/ai/subtitler'
import { GeminiClient, geminiError, geminiModelChain, GEMINI_LIMITS, GEMINI_MIN_INTERVAL_MS, parseRetryDelay } from '../src/lib/ai/gemini'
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
function mockClient(answer?: (ids: Array<{ id: number; text: string }>, n: number, user: string) => string, extra: Partial<LlmClient> = {}): LlmClient & { sent: Array<{ system: string; user: string }> } {
  const sent: Array<{ system: string; user: string }> = []
  return {
    label: 'mock',
    sent,
    ...extra,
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
    const miss = parseAnswer(ok([{ id: 1, text: 'Hi' }]), [1, 2])
    expect(miss.ok).toBe(false)
    expect(!miss.ok && miss.problem).toBe('ids 2 were missing.')
    // only missing ids: the part that came back is offered, nothing else
    expect(!miss.ok && [...miss.partial!.lines.keys()]).toEqual([1])
    // an extra id makes the whole answer unusable: no partial
    const extra = parseAnswer(ok([{ id: 1, text: 'Hi' }, { id: 3, text: 'y' }]), [1, 2])
    expect(!extra.ok && extra.partial).toBeUndefined()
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
  it('translates in balanced batches with the previous lines, the summary and the names carried forward', async () => {
    const many = Array.from({ length: 95 }, (_, i) => ({ id: 1001 + i, text: `خط ${i + 1}` }))
    const client = mockClient(undefined, { limits: { maxLines: 40, maxTokens: 1e6 } })
    const ai = new AiSubtitler(client, { from: 'fa', to: 'en', names: [{ source: 'مریم', target: 'Maryam' }], sleep: noSleep })
    const out = await ai.translate(many)
    expect(client.sent).toHaveLength(3)
    // 32 + 32 + 31, not 40 + 40 + 15: no tiny leftover request
    expect(client.sent.map((r) => asked(r.user).length)).toEqual([32, 32, 31])
    expect(asked(client.sent[0]!.user).map((l) => l.id)).toEqual(many.slice(0, 32).map((l) => l.id))
    expect(client.sent[0]!.user).toContain('(this is the beginning)')
    expect(client.sent[1]!.user).toContain('summary after 1')
    expect(client.sent[1]!.user).toContain('[1032] خط 32 => EN 1032') // previous lines as context
    expect(client.sent[1]!.user).toContain('مریم = Maryam') // the user's names
    expect(client.sent[1]!.user).toContain('علی = Ali') // names the model found
    expect(out.size).toBe(95)
    expect(ai.failedLines).toBe(0)
  })
  it('missing ids: keeps the lines that are surely right, asks again only for the rest (and the line before a gap)', async () => {
    const client = mockClient((ids, n) => {
      // the first two answers drop the last id; then everything is answered
      const keep = n <= 2 ? ids.slice(0, -1) : ids
      return JSON.stringify({ lines: keep.map((l) => ({ id: l.id, text: `T${l.id}`, fixed: '' })), summary: '', names: [] })
    })
    const ai = new AiSubtitler(client, { from: 'fa', to: 'en', sleep: noSleep })
    const out = await ai.translate([1, 2, 3, 4].map((id) => ({ id, text: `x${id}` })))
    expect(asked(client.sent[0]!.user).map((l) => l.id)).toEqual([1, 2, 3, 4])
    // 1, 2 kept; 3 (just before the missing 4) may have swallowed it, so 3 and 4 are asked again
    expect(asked(client.sent[1]!.user).map((l) => l.id)).toEqual([3, 4])
    expect(client.sent[2]!.user).toMatch(/not usable: ids 4 were missing/)
    expect(client.sent.length).toBe(3)
    expect([...out.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v.text)).toEqual(['T1', 'T2', 'T3', 'T4'])
  })
  it('strict ids: an answer with an id that was not asked (or repeated) is thrown away whole, retried, then split', async () => {
    const client = mockClient((ids, n) => {
      const lines = ids.map((l) => ({ id: l.id, text: `T${l.id}`, fixed: '' }))
      if (n <= 2) lines.push({ id: 99, text: 'shifted', fixed: '' })
      return JSON.stringify({ lines, summary: '', names: [] })
    })
    const ai = new AiSubtitler(client, { from: 'fa', to: 'en', sleep: noSleep })
    const out = await ai.translate([1, 2, 3, 4].map((id) => ({ id, text: `x${id}` })))
    expect(client.sent[1]!.user).toMatch(/not asked or repeated \(99\)/)
    expect(client.sent.length).toBe(4) // 2 tries + 2 halves
    expect([...out.values()].map((v) => v.text)).toEqual(['T1', 'T2', 'T3', 'T4'])
    expect([...out.keys()]).toEqual([1, 2, 3, 4])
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
    expect((day as AiFatal).kind).toBe('daily')
    expect((geminiError(400, { error: { message: 'bad', details: [{ reason: 'API_KEY_INVALID' }] } }) as AiFatal).kind).toBe('auth')
    expect((geminiError(404, { error: { message: 'no' } }) as AiFatal).kind).toBe('model')
    expect(geminiError(503, {})).toBeInstanceOf(AiBusy)
    expect(geminiError(500, {})).toBeInstanceOf(AiBusy)
    expect((geminiError(403, { error: { message: 'denied' } }) as AiFatal).kind).toBe('auth')
    expect((geminiError(400, { error: { message: 'models/x is not found for API version v1beta' } }) as AiFatal).kind).toBe('model')
    expect((geminiError(429, { error: { message: 'You exceeded your current quota', details: [{ violations: [{ quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests', quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } }) as AiFatal).kind).toBe('daily')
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
    expect(client.sent.length).toBe(1) // 42 lines: one request, not one per window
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
    const job = new SubtitleJob({ file: { name: 'h.mkv', size: 1 } as File, target: 'en', spoken: 'fa', quality: 'better', engine: engine(), tracks: t, onProgress: () => undefined, onEvent: () => undefined, openSource: async () => source(11), ai: new AiSubtitler(client, { from: 'fa', to: 'en', sleep: noSleep }), onAiStopped: (e) => stopped.push(e.message) })
    expect(await job.run()).toBe('done')
    expect(t.original.length).toBe(lines.length)
    expect(t.original.every((c) => c.translation === undefined)).toBe(true)
    expect(stopped).toEqual(['Gemini: this API key is not valid.'])
    expect(t.original.length).toBe(lines.length)
  })
})

// ---- v1.4.1: the real-use failures (Gemini free tier, 503 overload, daily limit, tiny batches)

/** A realistic film: n lines of colloquial Persian from the fixture, repeated. */
const film = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, text: lines[i % lines.length]!.fa }))
/** a fake model that answers every id; `fail(n)` can throw instead (n = its own call number) */
function fakeModel(model: string, fail?: (n: number) => Error | null, extra: Partial<LlmClient> = {}) {
  let n = 0
  const sent: string[] = []
  const c: LlmClient & { sent: string[]; calls: () => number } = {
    label: `fake ${model}`,
    model,
    sent,
    calls: () => n,
    ...extra,
    async complete({ user }) {
      n++
      const err = fail?.(n)
      if (err) throw err
      sent.push(user)
      return JSON.stringify({ lines: asked(user).map((l) => ({ id: l.id, text: `${model}:${l.id}`, fixed: '' })), summary: `s${n}`, names: [] })
    },
  }
  return c
}

describe('v1.4.1: Google busy (503) -> short retries -> next model', () => {
  it('retries 5 s, 15 s, 30 s on the same model, then switches and says which model is used', async () => {
    const flash = fakeModel('gemini-flash-latest', () => new AiBusy('Gemini gemini-flash-latest: HTTP 503, busy', 503))
    const lite = fakeModel('gemini-flash-lite-latest')
    const waits: number[] = []
    const status: AiStatus[] = []
    const ai = new AiSubtitler([flash, lite], { from: 'fa', to: 'en', sleep: async (ms) => { waits.push(ms) }, onStatus: (s) => status.push(s) })
    const out = await ai.translate(film(5))
    expect(waits).toEqual([5000, 15_000, 30_000])
    expect(flash.calls()).toBe(4)
    expect(lite.calls()).toBe(1)
    expect(status.filter((s) => s.type === 'busy').map((s) => s.type === 'busy' && s.status)).toEqual([503, 503, 503])
    expect(status).toContainEqual({ type: 'switch', from: 'gemini-flash-latest', to: 'gemini-flash-lite-latest', status: 503 })
    expect(ai.model).toBe('gemini-flash-lite-latest')
    expect(out.get(3)?.text).toBe('gemini-flash-lite-latest:3')
  })
  it('every model busy: stops with kind "busy" after a bounded wait (never forever), nothing translated is lost', async () => {
    const busy = () => new AiBusy('HTTP 503', 503)
    let calls = 0
    // the first batch works, then Google is overloaded everywhere
    const a = fakeModel('a', () => (++calls > 1 ? busy() : null), { limits: { maxLines: 3, maxTokens: 1e6 } })
    const b = fakeModel('b', busy)
    const waits: number[] = []
    const got = new Map<number, string>()
    const ai = new AiSubtitler([a, b], { from: 'fa', to: 'en', sleep: async (ms) => { waits.push(ms) } })
    const err = await ai.translate(film(6), (part) => part.forEach((v, k) => got.set(k, v.text))).catch((e) => e)
    expect(err).toBeInstanceOf(AiFatal)
    expect((err as AiFatal).kind).toBe('busy')
    expect(waits.reduce((x, y) => x + y, 0)).toBe(2 * (5000 + 15_000 + 30_000)) // 100 s in all, then it says so
    expect([...got.keys()]).toEqual([1, 2, 3]) // the first batch was handed back before the stop
  })
  it('a fallback model this key does not have (404) is skipped; a network error counts as busy', async () => {
    const first = fakeModel('chosen', () => new AiBusy('network error', 0))
    const missing = fakeModel('gone', () => new AiFatal('HTTP 404', 'model'))
    const ok = fakeModel('ok')
    const ai = new AiSubtitler([first, missing, ok], { from: 'fa', to: 'en', sleep: noSleep })
    await ai.translate(film(2))
    expect(ai.model).toBe('ok')
    expect(ok.calls()).toBe(1)
  })
  it('the model the user chose not existing stops at once with kind "model" (no silent switch)', async () => {
    const chosen = fakeModel('typo-model', () => new AiFatal('HTTP 404', 'model'))
    const other = fakeModel('other')
    const err = await new AiSubtitler([chosen, other], { from: 'fa', to: 'en', sleep: noSleep }).translate(film(2)).catch((e) => e)
    expect((err as AiFatal).kind).toBe('model')
    expect((err as AiFatal).model).toBe('typo-model')
    expect(other.calls()).toBe(0)
  })
  it('a request with no answer in time counts as busy (the app never hangs on one call)', async () => {
    const hang: LlmClient = { label: 'hang', model: 'hang', complete: () => new Promise<string>(() => undefined) }
    const ok = fakeModel('ok')
    const ai = new AiSubtitler([hang, ok], { from: 'fa', to: 'en', sleep: noSleep, requestTimeoutMs: 20 })
    const out = await ai.translate(film(1))
    expect(out.get(1)?.text).toBe('ok:1')
  })
  it('per-minute 429: waits the time Google asks (a few times at most), then goes on', async () => {
    const m = fakeModel('m', (n) => (n === 1 ? new AiRateLimited('HTTP 429 minute', 34_000) : null))
    const waits: number[] = []
    await new AiSubtitler(m, { from: 'fa', to: 'en', sleep: async (ms) => { waits.push(ms) } }).translate(film(2))
    expect(waits).toEqual([34_000])
    const always = fakeModel('m', () => new AiRateLimited('HTTP 429 minute', 1000))
    const err = await new AiSubtitler(always, { from: 'fa', to: 'en', sleep: noSleep }).translate(film(2)).catch((e) => e)
    expect((err as AiFatal).kind).toBe('quota')
    expect(always.calls()).toBe(4) // 1 + 3 waits, then it stops and says why
  })
  it('paces requests for the free tier (5 a minute): never two calls closer than 13 s', async () => {
    let clock = 0
    const at: number[] = []
    const m = fakeModel('m', () => { at.push(clock); return null }, { minIntervalMs: GEMINI_MIN_INTERVAL_MS, limits: { maxLines: 2, maxTokens: 1e6 } })
    const ai = new AiSubtitler(m, { from: 'fa', to: 'en', now: () => clock, sleep: async (ms) => { clock += ms } })
    await ai.translate(film(6))
    expect(at).toEqual([0, 13_000, 26_000])
  })
})

describe('v1.4.1: daily limit (429 per day) -> stop, keep, resume later without redoing lines', () => {
  it('stops after ONE refused call, keeps the batches done; "translate again" sends only the missing lines', async () => {
    await resumeStore.clear()
    let n = 0
    const day = fakeModel('gemini-flash-latest', () => (++n >= 2 ? new AiFatal('HTTP 429 daily limit', 'daily') : null), { limits: { maxLines: 10, maxTokens: 1e6 } })
    const stopped: AiFatal[] = []
    const t = tracks()
    const job = new SubtitleJob({ file: { name: 'day.mkv', size: 1 } as File, target: 'en', spoken: 'fa', quality: 'better', translator: 'ai', engine: engine(), tracks: t, onProgress: () => undefined, onEvent: () => undefined, openSource: async () => source(11), ai: new AiSubtitler(day, { from: 'fa', to: 'en', sleep: noSleep }), onAiStopped: (e) => stopped.push(e) })
    expect(await job.run()).toBe('done') // the transcript is finished all the same
    expect(stopped.map((e) => e.kind)).toEqual(['daily'])
    expect(n).toBe(2) // no retry storm on a daily limit
    const done = t.original.filter((c) => c.translation)
    expect(done.length).toBe(10)
    expect(t.original.length).toBe(lines.length)

    // saved: the finished lines survive a reload
    const saved = await resumeStore.get(job.key!)
    expect(saved!.original.filter((c) => c.translation).length).toBe(10)
    expect(saved!.aiState?.summary).toBe('s1')

    // next day (or another model): only the missing lines go out, with the earlier lines as context
    const t2 = tracks()
    const job2 = new SubtitleJob({ file: { name: 'day.mkv', size: 1 } as File, target: 'en', spoken: 'fa', quality: 'better', translator: 'ai', engine: engine(), tracks: t2, onProgress: () => undefined, onEvent: () => undefined, resume: saved })
    const lite = fakeModel('gemini-flash-lite-latest')
    const progress: Array<[number, number]> = []
    const err = await job2.translateWithAi(new AiSubtitler(lite, { from: 'fa', to: 'en', sleep: noSleep }), true, (a, b) => progress.push([a, b]))
    expect(err).toBeNull()
    const sentIds = lite.sent.flatMap((u) => asked(u).map((l) => l.id))
    const doneIds = new Set(done.map((c) => c.id))
    expect(sentIds.some((id) => doneIds.has(id))).toBe(false)
    expect(sentIds.length).toBe(lines.length - 10)
    expect(lite.sent[0]).toContain('Story so far: s1') // the story carried over the stop
    expect(lite.sent[0]).toContain('=> gemini-flash-latest:10') // earlier lines as context
    expect(t2.original.every((c) => c.translation)).toBe(true)
    expect(t2.original.find((c) => c.id === done[0]!.id)!.translation).toBe(done[0]!.translation) // kept as it was
    expect(progress.at(-1)).toEqual([lines.length - 10, lines.length - 10])
    expect((await resumeStore.get(job.key!))!.original.every((c) => c.translation)).toBe(true)
  })
  it('"translate all again" replaces every line and keeps the old text if the AI stops half-way', async () => {
    await resumeStore.clear()
    const t = tracks()
    const job = new SubtitleJob({ file: { name: 'all.mkv', size: 1 } as File, target: 'en', spoken: 'fa', quality: 'better', translator: 'ai', engine: engine(), tracks: t, onProgress: () => undefined, onEvent: () => undefined, openSource: async () => source(11), ai: new AiSubtitler(fakeModel('old'), { from: 'fa', to: 'en', sleep: noSleep }) })
    await job.run()
    let n = 0
    const half = fakeModel('new', () => (++n >= 2 ? new AiFatal('daily', 'daily') : null), { limits: { maxLines: 21, maxTokens: 1e6 } })
    const err = await job.translateWithAi(new AiSubtitler(half, { from: 'fa', to: 'en', sleep: noSleep }), false)
    expect(err?.kind).toBe('daily')
    expect(t.original.slice(0, 21).every((c) => c.translation?.startsWith('new:'))).toBe(true)
    expect(t.original.slice(21).every((c) => c.translation?.startsWith('old:'))).toBe(true)
  })
})

describe('v1.4.1: request budget for the free tier (20 requests a day)', () => {
  it('1000 cues of real colloquial Persian fit in a handful of requests (<= 20), each far under the limits', async () => {
    const m = fakeModel('gemini-flash-latest', undefined, { limits: GEMINI_LIMITS })
    const ai = new AiSubtitler(m, { from: 'fa', to: 'en', sleep: noSleep })
    const out = await ai.translate(film(1000))
    expect(out.size).toBe(1000)
    expect(m.sent.length).toBeLessThanOrEqual(6)
    expect(ai.requests).toBeLessThanOrEqual(20)
    const sizes = m.sent.map((u) => asked(u).length)
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(1000)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(GEMINI_LIMITS.maxLines)
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(150) // balanced, no tiny last request
    expect(Math.max(...m.sent.map((u) => u.length))).toBeLessThan(60_000) // characters per request: far under 250K TPM
    expect(estimateRequests(1000, GEMINI_LIMITS)).toBeLessThanOrEqual(6)
    expect(estimateRequests(1200, GEMINI_LIMITS)).toBeLessThanOrEqual(20)
  })
  it('packing never passes a hard limit, keeps film order, and skips nothing', () => {
    const f = film(1000)
    const b = packBatches(f, { maxLines: 250, maxTokens: 20_000 })
    expect(b.flat().map((l) => l.id)).toEqual(f.map((l) => l.id))
    expect(b.every((x) => x.length <= 250)).toBe(true)
    expect(packBatches([], GEMINI_LIMITS)).toEqual([])
  })
  it('while Whisper streams, the job sends only FULL requests, not one per window: 1000 cues -> <= 6 requests', async () => {
    await resumeStore.clear()
    const m = fakeModel('gemini-flash-latest', undefined, { limits: GEMINI_LIMITS })
    const t = tracks()
    // a long film: 250 windows x 4 lines
    const longEngine = engine()
    const base = longEngine.process.bind(longEngine)
    longEngine.process = (async (req: Parameters<typeof base>[0]) => {
      const r = await base({ ...req, index: req.index % 10 })
      return { ...r, index: req.index }
    }) as typeof longEngine.process
    const job = new SubtitleJob({ file: { name: 'long.mkv', size: 1 } as File, target: 'en', spoken: 'fa', quality: 'better', translator: 'ai', engine: longEngine, tracks: t, onProgress: () => undefined, onEvent: () => undefined, openSource: async () => source(250), ai: new AiSubtitler(m, { from: 'fa', to: 'en', sleep: noSleep }) })
    expect(await job.run()).toBe('done')
    expect(t.original.length).toBe(1000)
    expect(t.original.every((c) => c.translation)).toBe(true)
    expect(m.sent.length).toBeLessThanOrEqual(6)
    expect(Math.min(...m.sent.map((u) => asked(u).length))).toBeGreaterThanOrEqual(100)
  })
})

describe('v1.4.1: Gemini model chain', () => {
  it('without the key’s list: the chosen model, then Flash-Lite and the other aliases', () => {
    expect(geminiModelChain('gemini-flash-latest')[0]).toBe('gemini-flash-latest')
    expect(geminiModelChain('gemini-flash-latest')[1]).toBe('gemini-flash-lite-latest')
    expect(new Set(geminiModelChain('gemini-flash-latest')).size).toBe(geminiModelChain('gemini-flash-latest').length)
  })
  it('with the key’s list: only models it has, Flash-Lite first, newest numbered ones, no image/tts/live models', () => {
    const available = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3-flash-preview', 'gemini-2.5-flash-image', 'gemini-2.5-flash-preview-tts', 'gemini-live-2.5-flash-preview', 'gemini-2.0-flash-lite']
    const chain = geminiModelChain('gemini-flash-latest', available)
    expect(chain).toEqual(['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.5-flash-lite', 'gemini-3-flash-preview'])
    expect(chain.every((id) => !/image|tts|live/.test(id))).toBe(true)
  })
})
