import { describe, expect, it } from 'vitest'
import { LEGACY_CACHE_NAME, MODEL_CACHE_NAME, ModelCache, type CacheEvent } from '../src/lib/modelCache'

/** An in-memory stand-in for the browser's Cache API (keys are full URLs, search string counts). */
class FakeCache {
  map = new Map<string, Blob>()
  headers = new Map<string, Headers>()
  failPutWhen: ((url: string, n: number) => boolean) | null = null
  puts = 0
  async match(url: string) {
    const b = this.map.get(url)
    return b ? new Response(b, { headers: this.headers.get(url) }) : undefined
  }
  async put(url: string, res: Response) {
    if (this.failPutWhen?.(url, this.puts++)) throw new DOMException('Quota exceeded', 'QuotaExceededError')
    this.map.set(url, await res.blob())
    this.headers.set(url, new Headers(res.headers))
  }
  async delete(url: string) { this.headers.delete(url); return this.map.delete(url) }
  async keys() { return [...this.map.keys()].map((u) => new Request(u)) }
}
class FakeStorage {
  caches = new Map<string, FakeCache>()
  async open(n: string) { if (!this.caches.has(n)) this.caches.set(n, new FakeCache()); return this.caches.get(n)! }
  get(n: string) { return this.caches.get(n)! }
}
const URL1 = 'https://huggingface.co/onnx-community/whisper-large-v3-turbo/resolve/abc123/onnx/encoder_model_fp16.onnx'
const bytes = (n: number) => { const a = new Uint8Array(n); for (let i = 0; i < n; i++) a[i] = (i * 31 + 7) & 255; return a }
const setup = (partBytes = 1000) => {
  const storage = new FakeStorage()
  const events: CacheEvent[] = []
  const cache = new ModelCache({ partBytes, storage: storage as unknown as CacheStorage, onEvent: (e) => events.push(e) })
  return { storage, events, cache }
}

describe('model cache', () => {
  it('a big file is stored in parts and comes back identical on the next run (no download)', async () => {
    const { cache, events, storage } = setup(1000)
    const data = bytes(4321)
    await cache.put(URL1, new Response(data))
    expect(events.map((e) => e.kind)).toEqual(['stored'])
    expect(storage.get(MODEL_CACHE_NAME).map.size).toBe(6) // 5 parts (4 x 1000 + 321) + the index entry
    // a brand new instance = a new page load
    const second = new ModelCache({ partBytes: 1000, storage: storage as unknown as CacheStorage, onEvent: (e) => events.push(e) })
    const back = await second.match(URL1)
    expect(back).toBeDefined()
    expect(new Uint8Array(await back!.arrayBuffer())).toEqual(data)
    expect(events.at(-1)?.kind).toBe('hit')
  })

  it('a small file is one plain entry', async () => {
    const { cache, storage } = setup(1000)
    await cache.put('https://huggingface.co/x/y/resolve/r/config.json', new Response('{"a":1}', { headers: { 'content-type': 'application/json' } }))
    expect(storage.get(MODEL_CACHE_NAME).map.size).toBe(1)
    const back = await cache.match('https://huggingface.co/x/y/resolve/r/config.json')
    expect(await back!.text()).toBe('{"a":1}')
  })

  it('a refused write (quota) does not throw, is reported with the reason, and leaves nothing half-written', async () => {
    const { cache, events, storage } = setup(1000)
    const fc = await storage.open(MODEL_CACHE_NAME)
    fc.failPutWhen = (_u, n) => n === 2 // the third part is refused
    await expect(cache.put(URL1, new Response(bytes(4321)))).resolves.toBeUndefined()
    const ev = events.at(-1)!
    expect(ev.kind).toBe('failed')
    expect(ev.kind === 'failed' && ev.reason).toMatch(/QuotaExceededError/)
    expect(fc.map.size).toBe(0)
    expect(await cache.match(URL1)).toBeUndefined() // so the next run downloads again, honestly
  })

  it('a browser that "accepts" a write but does not keep it is caught', async () => {
    const { cache, events, storage } = setup(1000)
    const fc = await storage.open(MODEL_CACHE_NAME)
    const realPut = fc.put.bind(fc)
    fc.put = async (u: string, r: Response) => { await realPut(u, r); if (u.includes('nationsub-part=1')) fc.map.delete(u) }
    await cache.put(URL1, new Response(bytes(3500)))
    expect(events.at(-1)?.kind).toBe('failed')
    expect(await cache.match(URL1)).toBeUndefined()
  })

  it('a missing part later (browser cleaned up) means "not cached", never a truncated model', async () => {
    const { cache, storage } = setup(1000)
    await cache.put(URL1, new Response(bytes(2500)))
    const fc = storage.get(MODEL_CACHE_NAME)
    fc.map.delete([...fc.map.keys()].find((k) => k.includes('nationsub-part=2'))!)
    expect(await cache.match(URL1)).toBeUndefined()
  })

  it('files written by the previous version of the app are still found', async () => {
    const { cache, storage, events } = setup()
    const legacy = await storage.open(LEGACY_CACHE_NAME)
    await legacy.put(URL1, new Response(bytes(50), { headers: { 'content-length': '50' } }))
    const back = await cache.match(URL1)
    expect((await back!.arrayBuffer()).byteLength).toBe(50)
    expect(events.at(-1)).toMatchObject({ kind: 'hit', bytes: 50 })
  })

  it('delete removes the parts too', async () => {
    const { cache, storage } = setup(1000)
    await cache.put(URL1, new Response(bytes(2500)))
    await cache.delete(URL1)
    expect(storage.get(MODEL_CACHE_NAME).map.size).toBe(0)
  })
})
