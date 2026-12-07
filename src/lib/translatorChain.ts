import type { TranslatorChoice } from './config'

/** No translator in the plan could be started (and used) on this computer. */
export class TranslatorUnavailableError extends Error {
  readonly code = 'translatorUnavailable'
  constructor(public reasons: string[]) {
    super(`The translator could not start: ${reasons.join(' | ')}`)
  }
}

export const choiceLabel = (c: TranslatorChoice) => `${c.kind === 'gemma' ? 'TranslateGemma' : 'NLLB'} ${typeof c.dtype === 'string' ? c.dtype : (c.dtype.encoder_model ?? '')} on ${c.device === 'webgpu' ? 'WebGPU' : 'WASM'}`

/**
 * The candidates of a plan, tried one at a time. Each one is tried in a FRESH worker: the memory of a WebAssembly
 * heap never shrinks, so a worker that failed to load one translator is left with a bloated heap and would fail the
 * next one too. The engine asks `fail(reason)` after each failure and gets the next candidate (or the final error).
 */
export class Ladder {
  private i = 0
  readonly reasons: string[] = []
  constructor(readonly plan: TranslatorChoice[]) {}
  get current(): TranslatorChoice | undefined {
    return this.plan[this.i]
  }
  get exhausted(): boolean {
    return this.i >= this.plan.length
  }
  /** the current candidate failed: remember why, move on. Returns what was tried and what comes next. */
  fail(reason: string): { from: TranslatorChoice; to: TranslatorChoice | null } {
    const from = this.plan[this.i]!
    this.reasons.push(`${choiceLabel(from)}: ${reason}`)
    this.i++
    return { from, to: this.plan[this.i] ?? null }
  }
  error(): TranslatorUnavailableError {
    return new TranslatorUnavailableError([...this.reasons])
  }
}
