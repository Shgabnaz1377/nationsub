import { cleanChunks } from './cleanup'
import { buildCues, type Cue, type RawChunk, type SegmentOptions } from './segments'

export interface AssemblerState {
  pending: RawChunk[]
  nextId: number
}

/**
 * Builds cues incrementally from the chunks of successive windows. Every cue except
 * the newest is final ("committed") and never changes again, so the user can edit
 * it. The newest one stays open because the next window may still extend or merge it.
 */
export class CueAssembler {
  private pending: RawChunk[]
  private nextId: number
  constructor(
    private options: Partial<SegmentOptions> = {},
    state?: AssemblerState,
  ) {
    this.pending = state?.pending ?? []
    this.nextId = state?.nextId ?? 1
  }

  add(chunks: RawChunk[]): Cue[] {
    this.pending = [...this.pending, ...cleanChunks(chunks, this.pending[this.pending.length - 1])]
    const cues = buildCues(this.pending, this.options)
    if (cues.length < 2) return []
    const last = cues[cues.length - 1]!
    const committed = cues.slice(0, -1).map((c) => ({ ...c, id: this.nextId++ }))
    this.pending = [{ text: last.text.replace(/\n/g, ' '), timestamp: [last.start, last.end] }]
    return committed
  }

  /** The open cue(s), for display only. */
  tail(): Cue[] {
    return buildCues(this.pending, this.options).map((c, i) => ({ ...c, id: this.nextId + i, pending: true }))
  }

  /** End of input: close the open cue(s). */
  flush(): Cue[] {
    const cues = buildCues(this.pending, this.options).map((c) => ({ ...c, id: this.nextId++ }))
    this.pending = []
    return cues
  }

  state(): AssemblerState {
    return { pending: this.pending.map((c) => ({ ...c, timestamp: [...c.timestamp] as [number, number | null] })), nextId: this.nextId }
  }
}
