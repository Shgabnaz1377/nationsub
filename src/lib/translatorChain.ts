import type { TranslatorChoice } from './config'

/** No translator in the plan could be started (and used) on this computer. */
export class TranslatorUnavailableError extends Error {
  readonly code = 'translatorUnavailable'
  constructor(public reasons: string[]) {
    super(`The translator could not start: ${reasons.join(' | ')}`)
  }
}

export const choiceLabel = (c: TranslatorChoice) => `${c.kind === 'gemma' ? 'TranslateGemma' : 'NLLB'} ${typeof c.dtype === 'string' ? c.dtype : (c.dtype.encoder_model ?? '')} on ${c.device === 'webgpu' ? 'WebGPU' : 'WASM'}`

export interface ChainHooks<T> {
  /** create the model/session (this is where "Can't create a session ... bad_alloc" happens) */
  load(choice: TranslatorChoice): Promise<T>
  /** translate one tiny sentence: a session that is created but cannot run is as bad as none */
  smoke(translator: T, choice: TranslatorChoice): Promise<void>
  /** free what a failed candidate holds, so the next one has room */
  dispose(translator: T): Promise<void> | void
  onFallback(info: { from: TranslatorChoice; to: TranslatorChoice | null; reason: string }): void
}

/**
 * Try each translator of the plan in order and return the first that loads AND runs.
 * Every failure is reported (so the real reason is shown, never swallowed) and the next one is tried.
 */
export async function loadFirstWorking<T>(plan: TranslatorChoice[], hooks: ChainHooks<T>): Promise<{ translator: T; choice: TranslatorChoice }> {
  const reasons: string[] = []
  for (let i = 0; i < plan.length; i++) {
    const choice = plan[i]!
    let loaded: T | undefined
    try {
      loaded = await hooks.load(choice)
      await hooks.smoke(loaded, choice)
      return { translator: loaded, choice }
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e)
      reasons.push(`${choiceLabel(choice)}: ${reason}`)
      if (loaded !== undefined) {
        try {
          await hooks.dispose(loaded)
        } catch {
          /* nothing more to do */
        }
      }
      hooks.onFallback({ from: choice, to: plan[i + 1] ?? null, reason })
    }
  }
  throw new TranslatorUnavailableError(reasons)
}
