import { describe, expect, it } from 'vitest'
import { translatorPlan, translatorChoice, type DeviceCaps } from '../src/lib/config'
import { TranslatorUnavailableError, choiceLabel, loadFirstWorking } from '../src/lib/translatorChain'

const GPU: DeviceCaps = { webgpu: true, f16: true }
const NO_GPU: DeviceCaps = { webgpu: false, f16: false }
const BAD_ALLOC = "Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc"

describe('translator plan', () => {
  it('Best: Gemma, then NLLB 4-bit on WebGPU, then NLLB int8 on WASM', () => {
    expect(translatorPlan('best', GPU).map((c) => `${c.kind}/${c.device}`)).toEqual(['gemma/webgpu', 'nllb/webgpu', 'nllb/wasm'])
  })
  it('Standard: NLLB 4-bit on WebGPU, then int8 on WASM', () => {
    expect(translatorPlan('standard', GPU).map((c) => `${c.kind}/${c.device}`)).toEqual(['nllb/webgpu', 'nllb/wasm'])
  })
  it('without WebGPU there is only the WASM one, whatever is asked', () => {
    expect(translatorPlan('standard', NO_GPU).map((c) => c.device)).toEqual(['wasm'])
    expect(translatorPlan('best', NO_GPU).map((c) => c.device)).toEqual(['wasm'])
  })
  it('skips what failed before (remembered), but the WASM one is always last and always there', () => {
    expect(translatorPlan('best', GPU, { gemma: true }).map((c) => `${c.kind}/${c.device}`)).toEqual(['nllb/webgpu', 'nllb/wasm'])
    expect(translatorPlan('best', GPU, { gemma: true, nllbWebgpu: true }).map((c) => `${c.kind}/${c.device}`)).toEqual(['nllb/wasm'])
    expect(translatorChoice('standard', GPU, { nllbWebgpu: true }).device).toBe('wasm')
  })
  it('lists sizes the dialog can show', () => {
    expect(translatorChoice('standard', GPU).approxMB).toBeGreaterThan(1000)
    expect(translatorChoice('standard', NO_GPU).approxMB).toBeLessThan(1000)
  })
})

describe('loadFirstWorking: a translator that cannot start falls back, and the reason is never lost', () => {
  const plan = translatorPlan('best', GPU)
  const make = (failLoad: string[], failSmoke: string[] = []) => {
    const log: string[] = []
    return {
      log,
      hooks: {
        async load(c: (typeof plan)[number]) {
          log.push(`load ${choiceLabel(c)}`)
          if (failLoad.includes(c.kind + '/' + c.device)) throw new Error(BAD_ALLOC)
          return { id: choiceLabel(c) }
        },
        async smoke(t: { id: string }, c: (typeof plan)[number]) {
          log.push(`smoke ${t.id}`)
          if (failSmoke.includes(c.kind + '/' + c.device)) throw new Error('out of memory while translating')
        },
        dispose(t: { id: string }) {
          log.push(`dispose ${t.id}`)
        },
        onFallback(i: { from: (typeof plan)[number]; to: (typeof plan)[number] | null; reason: string }) {
          log.push(`fallback ${choiceLabel(i.from)} -> ${i.to ? choiceLabel(i.to) : 'nothing'}: ${i.reason}`)
        },
      },
    }
  }
  it('uses the first one when it works', async () => {
    const m = make([])
    const r = await loadFirstWorking(plan, m.hooks)
    expect(r.choice.kind).toBe('gemma')
    expect(m.log.filter((l) => l.startsWith('load'))).toHaveLength(1)
  })
  it('session creation fails (bad_alloc) on WebGPU: the WASM int8 NLLB is used', async () => {
    const m = make(['gemma/webgpu', 'nllb/webgpu'])
    const r = await loadFirstWorking(plan, m.hooks)
    expect(r.choice).toMatchObject({ kind: 'nllb', device: 'wasm' })
    expect(m.log.filter((l) => l.startsWith('fallback'))).toHaveLength(2)
    expect(m.log.join('\n')).toContain('std::bad_alloc') // the real reason is reported
  })
  it('a session that loads but cannot run is disposed and replaced', async () => {
    const m = make([], ['gemma/webgpu', 'nllb/webgpu'])
    const r = await loadFirstWorking(plan, m.hooks)
    expect(r.choice.device).toBe('wasm')
    expect(m.log.filter((l) => l.startsWith('dispose'))).toHaveLength(2)
  })
  it('when nothing starts, the error lists every reason', async () => {
    const m = make(['gemma/webgpu', 'nllb/webgpu', 'nllb/wasm'])
    const err = await loadFirstWorking(plan, m.hooks).catch((e) => e)
    expect(err).toBeInstanceOf(TranslatorUnavailableError)
    expect(err.reasons).toHaveLength(3)
    expect(err.message).toContain('TranslateGemma')
    expect(err.message).toContain('bad_alloc')
  })
})
