/**
 * Translating finished cues with an on-device translator, the way a subtitler would:
 * whole sentences (also when Whisper cut one over two cues), the film's names fixed, the previous lines as
 * context, and each sentence's translation split back over its own cues (same ids, same times).
 */
import { buildUnits, recentContext, splitTranslation, type ContextLine, type PlanCue } from './contextPlan'
import { prepareSource, type NameEntry } from './onDevice'
import { sanitizeTranslation } from './translatePlan'

/** How many earlier lines are handed to the translator as context. */
export const CONTEXT_LINES = 3

export interface CueTranslateOptions {
  spoken: string
  names?: NameEntry[]
  /** the lines translated just before (most recent last); new lines are appended */
  history: ContextLine[]
  /** the translator: pieces in order, plus the context before the first piece */
  translate: (texts: string[], context: ContextLine[]) => Promise<string[]>
}

/** Returns the translation of every cue (by id). Cues of one sentence share its translation, split by length. */
export async function translateCueBatch(cues: PlanCue[], o: CueTranslateOptions): Promise<Map<number, string>> {
  const result = new Map<number, string>()
  if (!cues.length) return result
  const units = buildUnits(cues, o.spoken)
  const sources = units.map((u) => prepareSource(u.text, o.spoken, o.names))
  const context = recentContext(o.history, CONTEXT_LINES)
  let outs = await o.translate(sources, context)
  if (outs.length !== sources.length) {
    // A batch that comes back with the wrong number of pieces cannot be trusted piece by piece:
    // translate the pieces one at a time instead (each with the lines before it as context).
    outs = []
    const h = [...o.history]
    for (const s of sources) {
      const r = (await o.translate([s], recentContext(h, CONTEXT_LINES)))[0] ?? ''
      outs.push(r)
      h.push({ source: s, target: r })
    }
  }
  units.forEach((u, i) => {
    const out = sanitizeTranslation(sources[i] ?? '', outs[i] ?? '')
    const parts = splitTranslation(out, u.weights)
    u.cueIds.forEach((id, k) => result.set(id, parts[k] ?? ''))
    o.history.push({ source: sources[i] ?? '', target: out })
  })
  if (o.history.length > 20) o.history.splice(0, o.history.length - 20)
  return result
}
