import type { AssemblerState } from './assembler'
import type { Quality, Translator } from './config'
import type { Cue } from './segments'

export interface ResumeRecord {
  key: string
  savedAt: number
  /** first window that has NOT been done yet */
  nextWindow: number
  windowCount: number
  duration: number
  spoken: string
  original: Cue[]
  translated: Cue[] | null
  asmOriginal: AssemblerState
  asmTranslated: AssemblerState | null
  complete: boolean
  /** the From/To range this run covers (null = whole film) */
  range?: { from: number; to: number } | null
  /** AI translation: the story summary and names found so far (v1.4.1) */
  aiState?: { summary: string; names: Array<{ source: string; target: string }> } | null
}

export interface KeyParts {
  name: string
  size: number
  duration: number
  target: string
  quality: Quality
  /** only part of the key when it differs from the default, so v1.1 saves stay valid */
  /** 'ai' = the opt-in AI translation (its lines differ from the on-device ones, so it is saved apart) */
  translator?: Translator | 'ai'
  range?: { from: number; to: number } | null
}

/** file name + size + duration + subtitle language + quality, as the brief asks. */
export function resumeKey(p: KeyParts): string {
  const parts: (string | number)[] = [p.name, p.size, Math.round(p.duration), p.target, p.quality]
  if (p.translator && p.translator !== 'standard') parts.push(`t:${p.translator}`)
  if (p.range) parts.push(`r:${Math.round(p.range.from)}-${Math.round(p.range.to)}`)
  return parts.join('|')
}

const DB = 'nationsub'
const STORE = 'jobs'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode)
      const r = fn(t.objectStore(STORE))
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
  } finally {
    db.close()
  }
}

/** saves kept: the most recent ones (one per film, range and language); older ones are removed once per visit */
export const KEEP = 40
/** when the storage is full, only this many are kept */
const KEEP_WHEN_FULL = 5
let pruned = false

/**
 * Remove all but the `keep` most recently saved records, never `spare` (the one being saved). Resolves true when
 * something was removed. Without this, every film ever opened stayed in the browser until its storage ran out.
 */
export async function prune(keep: number, spare?: string): Promise<boolean> {
  try {
    const all = ((await tx('readonly', (s) => s.getAll())) as ResumeRecord[]).filter((r) => r.key !== spare)
    all.sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0))
    const old = all.slice(Math.max(0, keep - (spare ? 1 : 0)))
    for (const r of old) await tx('readwrite', (s) => s.delete(r.key))
    return old.length > 0
  } catch {
    return false
  }
}

/** All functions swallow storage failures (private mode, blocked storage): resume is a bonus. */
export const resumeStore = {
  async get(key: string): Promise<ResumeRecord | null> {
    try {
      return ((await tx('readonly', (s) => s.get(key))) as ResumeRecord | undefined) ?? null
    } catch {
      return null
    }
  },
  async put(rec: ResumeRecord): Promise<boolean> {
    // copy NOW: the caller's arrays keep changing while we wait for the database to open
    const data = JSON.parse(JSON.stringify(rec)) as ResumeRecord
    try {
      await tx('readwrite', (s) => s.put(data))
    } catch {
      // the browser's storage for this site is full: make room from the oldest saves (never this one) and try once more
      if (!(await prune(KEEP_WHEN_FULL, data.key))) return false
      try {
        await tx('readwrite', (s) => s.put(data))
      } catch {
        return false
      }
    }
    if (!pruned) {
      pruned = true
      void prune(KEEP, data.key)
    }
    return true
  },
  async delete(key: string): Promise<void> {
    try {
      await tx('readwrite', (s) => s.delete(key))
    } catch {
      /* ignore */
    }
  },
  async clear(): Promise<void> {
    try {
      await tx('readwrite', (s) => s.clear())
    } catch {
      /* ignore */
    }
  },
}
