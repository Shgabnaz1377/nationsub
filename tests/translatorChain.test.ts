import { describe, expect, it } from 'vitest'
import { translatorPlan, translatorChoice, type DeviceCaps } from '../src/lib/config'
import { Ladder, TranslatorUnavailableError } from '../src/lib/translatorChain'
import { createEngine } from '../src/lib/engine'
import type { WorkerEvent } from '../src/lib/protocol'

const GPU: DeviceCaps = { webgpu: true, f16: true }
const NO_GPU: DeviceCaps = { webgpu: false, f16: false }
const lbl = (c: { kind: string; device: string; dtype: string | Record<string, string> }) => `${c.kind}/${c.device}/${typeof c.dtype === 'string' ? c.dtype : c.dtype.encoder_model}`
const BAD_ALLOC = "Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc"

describe('translator plan', () => {
  it('next to the speech model: NLLB int8 on the CPU only (the v1.1 setup that always worked), exactly as in v1.1', () => {
    const p = translatorPlan('standard', GPU, {}, true)
    expect(p.map((c) => `${c.kind}/${c.device}`)).toEqual(['nllb/wasm'])
    expect(p[0]!.dtype).toBe('q8') // the same string v1.1 passed to pipeline()
  })
  it('Best next to the speech model: TranslateGemma only, q4 (fp32 maths) then q4f16; if neither fits, the job translates after the transcript', () => {
    expect(translatorPlan('best', GPU, {}, true).map(lbl)).toEqual(['gemma/webgpu/q4', 'gemma/webgpu/q4f16'])
  })
  it('alone (speech model released): NLLB 4-bit on WebGPU first, then the CPU one', () => {
    expect(translatorPlan('standard', GPU).map((c) => `${c.kind}/${c.device}`)).toEqual(['nllb/webgpu', 'nllb/wasm'])
    expect(translatorPlan('best', GPU).map(lbl)).toEqual(['gemma/webgpu/q4', 'gemma/webgpu/q4f16', 'nllb/webgpu/q4f16', 'nllb/wasm/q8'])
  })
  it('TranslateGemma q4 needs WebGPU but no fp16 shaders; q4f16 only with them', () => {
    expect(translatorPlan('best', { webgpu: true, f16: false }, {}, true).map(lbl)).toEqual(['gemma/webgpu/q4'])
  })
  it('a v1.3 "TranslateGemma failed" memory only skips the q4f16 build (the one that answered nothing)', () => {
    expect(translatorPlan('best', GPU, { gemma: true }, true).map(lbl)).toEqual(['gemma/webgpu/q4'])
    // both builds known bad: the CPU NLLB, as with Standard
    expect(translatorPlan('best', GPU, { gemmaQ4: true, gemma: true }, true).map(lbl)).toEqual(['nllb/wasm/q8'])
  })
  it('without WebGPU there is only the WASM one, whatever is asked', () => {
    expect(translatorPlan('standard', NO_GPU).map((c) => c.device)).toEqual(['wasm'])
    expect(translatorPlan('best', NO_GPU).map((c) => c.device)).toEqual(['wasm'])
  })
  it('skips what failed before (remembered), but the WASM one is always last and always there', () => {
    expect(translatorPlan('best', GPU, { gemmaQ4: true, gemmaQ4f16: true }).map((c) => `${c.kind}/${c.device}`)).toEqual(['nllb/webgpu', 'nllb/wasm'])
    expect(translatorPlan('best', GPU, { gemmaQ4: true, gemma: true, nllbWebgpu: true }).map((c) => `${c.kind}/${c.device}`)).toEqual(['nllb/wasm'])
    expect(translatorChoice('standard', GPU, { nllbWebgpu: true }).device).toBe('wasm')
  })
  it('lists sizes the dialog can show', () => {
    expect(translatorChoice('standard', GPU).approxMB).toBeLessThan(1000) // what starts first next to the speech model
    expect(translatorPlan('standard', GPU)[0]!.approxMB).toBeGreaterThan(1000)
  })
})

describe('Ladder: one candidate at a time, the real reasons kept', () => {
  it('walks the plan and reports every reason when nothing works', () => {
    const l = new Ladder(translatorPlan('best', GPU))
    expect(l.current?.kind).toBe('gemma')
    expect(l.fail(BAD_ALLOC).to?.device).toBe('webgpu')
    l.fail(BAD_ALLOC)
    l.fail(BAD_ALLOC)
    expect(l.exhausted).toBe(false)
    expect(l.fail(BAD_ALLOC).to).toBeNull()
    expect(l.exhausted).toBe(true)
    const err = l.error()
    expect(err).toBeInstanceOf(TranslatorUnavailableError)
    expect(err.reasons).toHaveLength(4)
    expect(err.message).toContain('std::bad_alloc')
  })
})

/** A fake Worker that records what it is sent; the test plays the part of translate.worker.ts. */
class FakeWorker {
  static all: FakeWorker[] = []
  sent: Array<Record<string, unknown>> = []
  terminated = false
  onmessage: ((e: MessageEvent<WorkerEvent>) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  constructor() { FakeWorker.all.push(this) }
  postMessage(m: Record<string, unknown>) { this.sent.push(m) }
  terminate() { this.terminated = true }
  emit(ev: WorkerEvent) { this.onmessage?.({ data: ev } as MessageEvent<WorkerEvent>) }
}

describe('engine: every translator candidate gets a fresh worker (a wasm heap never shrinks)', () => {
  const setup = () => {
    FakeWorker.all = []
    ;(globalThis as unknown as { Worker: unknown }).Worker = FakeWorker
    const engine = createEngine()
    const events: WorkerEvent[] = []
    engine.startTranslator({ type: 'tstart', plan: translatorPlan('standard', GPU), target: 'en' }, (e) => events.push(e))
    return { engine, events }
  }
  it('a candidate that cannot start: its worker is thrown away, the next one starts in a NEW worker, and the waiting pieces are re-sent', async () => {
    const { engine, events } = setup()
    const p = engine.translate('fa', ['salam'])
    const w1 = FakeWorker.all[0]!
    expect((w1.sent[0]!.plan as unknown[]).length).toBe(1) // one candidate per worker
    expect((w1.sent[0]!.plan as { device: string }[])[0]!.device).toBe('webgpu')
    w1.emit({ type: 'error', message: BAD_ALLOC, code: 'translatorLoadFailed', reasons: [BAD_ALLOC] })
    expect(w1.terminated).toBe(true)
    const w2 = FakeWorker.all[1]!
    expect(w2).toBeDefined()
    expect((w2.sent[0]!.plan as { device: string }[])[0]!.device).toBe('wasm')
    expect(w2.sent[1]).toMatchObject({ type: 'translate', texts: ['salam'] })
    w1.emit({ type: 'error', message: BAD_ALLOC, code: 'translatorLoadFailed', reasons: [BAD_ALLOC] }) // late echo from the dead worker: ignored
    expect(FakeWorker.all).toHaveLength(2)
    w2.emit({ type: 'translated', id: w2.sent[1]!.id as number, texts: ['hello'] })
    await expect(p).resolves.toEqual(['hello'])
    expect(events.find((e) => e.type === 'translatorFallback')).toMatchObject({ fromDevice: 'webgpu', to: expect.stringContaining('WASM') })
  })
  it('no candidate starts: the real reasons of all of them come back, and later requests fail at once', async () => {
    const { engine } = setup()
    const p = engine.translate('fa', ['salam'])
    FakeWorker.all[0]!.emit({ type: 'error', message: 'x', code: 'translatorLoadFailed', reasons: [BAD_ALLOC] })
    FakeWorker.all[1]!.emit({ type: 'error', message: 'x', code: 'translatorLoadFailed', reasons: [BAD_ALLOC] })
    const err = await p.catch((e) => e)
    expect(err).toBeInstanceOf(TranslatorUnavailableError)
    expect(err.reasons).toHaveLength(2)
    expect(err.message).toContain('std::bad_alloc')
    await expect(engine.translate('fa', ['again'])).rejects.toBeInstanceOf(TranslatorUnavailableError)
    expect(FakeWorker.all).toHaveLength(2)
  })
  it('restartTranslator with a plan starts over with that plan in a clean worker', async () => {
    const { engine } = setup()
    void engine.translate('fa', ['a']).catch(() => undefined)
    FakeWorker.all[0]!.emit({ type: 'error', message: 'x', code: 'translatorLoadFailed', reasons: [BAD_ALLOC] })
    FakeWorker.all[1]!.emit({ type: 'error', message: 'x', code: 'translatorLoadFailed', reasons: [BAD_ALLOC] })
    engine.restartTranslator(translatorPlan('standard', GPU))
    void engine.translate('fa', ['b']).catch(() => undefined)
    const fresh = FakeWorker.all[2]!
    expect((fresh.sent[0]!.plan as { device: string }[])[0]!.device).toBe('webgpu')
  })
})
