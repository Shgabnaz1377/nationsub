/**
 * Model cache for the workers, used instead of transformers.js' own Cache-API wrapper.
 *
 * Why: transformers.js reads a whole model file into memory (1.2 GB for the Whisper encoder) and then puts it
 * into the browser cache in ONE piece, swallowing any failure with a console warning. When that write failed
 * (quota, a refused big blob) nothing told the user, and the next run downloaded everything again.
 *
 * This cache:
 *  - writes big files in parts (default 64 MB), index entry LAST, so a half-written file never counts;
 *  - reads the parts back to check the size, and tells the app (`onEvent`) whether each file was really kept;
 *  - never throws on a failed write (the model still loads from memory), but reports it, so the app can warn;
 *  - still reads the old `transformers-cache` entries, so nothing is downloaded again after an update.
 *
 * Keys are the model URLs (pinned revision), exactly as transformers.js builds them.
 */
export const MODEL_CACHE_NAME = 'nationsub-models-v1'
export const LEGACY_CACHE_NAME = 'transformers-cache'
export const PART_BYTES = 64 * 1024 * 1024

export type CacheEvent =
  | { kind: 'hit'; url: string; bytes: number }
  | { kind: 'stored'; url: string; bytes: number }
  | { kind: 'failed'; url: string; bytes: number; reason: string }

interface Options {
  partBytes?: number
  onEvent?: (e: CacheEvent) => void
  /** test hook: storage object, default `caches` */
  storage?: CacheStorage
}

const CHUNK_HEADER = 'x-nationsub-parts'
const part = (url: string, i: number) => `${url}${url.includes('?') ? '&' : '?'}nationsub-part=${i}`

export class ModelCache {
  private readonly partBytes: number
  private readonly onEvent: (e: CacheEvent) => void
  private readonly storage: CacheStorage
  private main: Promise<Cache> | null = null

  constructor(opts: Options = {}) {
    this.partBytes = opts.partBytes ?? PART_BYTES
    this.onEvent = opts.onEvent ?? (() => undefined)
    this.storage = opts.storage ?? caches
  }

  private open(): Promise<Cache> {
    return (this.main ??= this.storage.open(MODEL_CACHE_NAME))
  }

  async match(url: string): Promise<Response | undefined> {
    let cache: Cache | undefined
    try { cache = await this.open() } catch { return undefined }
    let res = await cache.match(url).catch(() => undefined)
    if (!res) {
      // entries written by older versions of the app
      try { res = await (await this.storage.open(LEGACY_CACHE_NAME)).match(url) } catch { res = undefined }
      if (res) this.onEvent({ kind: 'hit', url, bytes: Number(res.headers.get('content-length')) || 0 })
      return res
    }
    const parts = Number(res.headers.get(CHUNK_HEADER) ?? 0)
    if (!parts) {
      this.onEvent({ kind: 'hit', url, bytes: Number(res.headers.get('content-length')) || 0 })
      return res
    }
    const total = Number(res.headers.get('content-length')) || 0
    // check that every part is there before promising the file; a missing part means: download again
    const blobs: Blob[] = []
    for (let i = 0; i < parts; i++) {
      const p = await cache.match(part(url, i)).catch(() => undefined)
      if (!p) return undefined
      blobs.push(await p.blob())
    }
    if (blobs.reduce((s, b) => s + b.size, 0) !== total) return undefined
    this.onEvent({ kind: 'hit', url, bytes: total })
    let next = 0
    const body = new ReadableStream<Uint8Array>({
      async pull(ctrl) {
        const b = blobs[next++]
        if (!b) return ctrl.close()
        // blobs are file-backed references: nothing is held in memory until this part is read
        ctrl.enqueue(new Uint8Array(await b.arrayBuffer()))
      },
    })
    return new Response(body, { headers: { 'content-length': String(total), 'content-type': res.headers.get('x-nationsub-type') ?? 'application/octet-stream' } })
  }

  async put(url: string, response: Response): Promise<void> {
    let written = 0
    let parts = 0
    let cache: Cache | undefined
    try {
      cache = await this.open()
      const type = response.headers.get('content-type') ?? 'application/octet-stream'
      const reader = response.body?.getReader()
      if (!reader) throw new Error('empty response')
      let buf: Uint8Array[] = []
      let size = 0
      const flush = async () => {
        if (!size) return
        const blob = new Blob(buf as BlobPart[])
        await cache!.put(part(url, parts), new Response(blob, { headers: { 'content-length': String(blob.size) } }))
        parts++
        buf = []
        size = 0
      }
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        // a response made from one big buffer arrives as ONE chunk: cut it, so no part is bigger than partBytes
        for (let at = 0; at < value.byteLength; ) {
          const piece = value.subarray(at, at + (this.partBytes - size))
          at += piece.byteLength
          buf.push(piece)
          size += piece.byteLength
          written += piece.byteLength
          if (size >= this.partBytes) await flush()
        }
      }
      if (parts === 0) {
        // a small file: one plain entry, readable by anything
        const blob = new Blob(buf as BlobPart[])
        await cache.put(url, new Response(blob, { headers: { 'content-length': String(blob.size), 'content-type': type } }))
        const back = await cache.match(url)
        if (!back || (await back.blob()).size !== written) throw new Error('the browser did not keep the file')
      } else {
        await flush()
        // verify the parts, then write the index entry last
        let check = 0
        for (let i = 0; i < parts; i++) {
          const p = await cache.match(part(url, i))
          if (!p) throw new Error(`the browser did not keep part ${i + 1} of ${parts}`)
          check += (await p.blob()).size
        }
        if (check !== written) throw new Error(`the browser kept ${check} of ${written} bytes`)
        await cache.put(url, new Response('', { headers: { [CHUNK_HEADER]: String(parts), 'content-length': String(written), 'x-nationsub-type': type } }))
      }
      this.onEvent({ kind: 'stored', url, bytes: written })
    } catch (err) {
      // clean up what was half written, then report: the model still loads from memory this time
      if (cache) {
        for (let i = 0; i <= parts; i++) await cache.delete(part(url, i)).catch(() => false)
        await cache.delete(url).catch(() => false)
      }
      this.onEvent({ kind: 'failed', url, bytes: written, reason: err instanceof Error ? `${err.name}: ${err.message}` : String(err) })
    }
  }

  async delete(url: string): Promise<boolean> {
    const cache = await this.open()
    const idx = await cache.match(url)
    const parts = Number(idx?.headers.get(CHUNK_HEADER) ?? 0)
    for (let i = 0; i < parts; i++) await cache.delete(part(url, i))
    return cache.delete(url)
  }
}

/** Use this cache in transformers.js (call once at the top of a worker). */
export function installModelCache(env: { useCustomCache: boolean; customCache: unknown; useBrowserCache: boolean }, onEvent: (e: CacheEvent) => void): ModelCache {
  const cache = new ModelCache({ onEvent })
  env.useBrowserCache = false
  env.useCustomCache = true
  env.customCache = cache
  return cache
}
