import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { hostedFetch, manifestFile } from '../src/lib/hosts'
import { MIRROR_MODELS } from '../src/lib/mirror'
import { modelHosts } from '../src/lib/config'
import { Sha256 } from '../src/lib/sha256'

const HF = 'https://huggingface.co/'
const MIRROR = 'https://models.example.org/m/'
const vad = MIRROR_MODELS.find((m) => m.id === 'onnx-community/silero-vad')!
const path = `${vad.id}/resolve/${vad.revision}/${vad.files[0]!.path}`

/** fake bytes whose sha256 we put into a fake manifest entry */
const body = new TextEncoder().encode('pretend this is an onnx file')
const sha = createHash('sha256').update(body).digest('hex')
const models = [{ id: 'a/b', revision: 'r1', files: [{ path: 'onnx/m.onnx', sha256: sha, size: body.length, asset: '', usedBy: [] }] }]

describe('Sha256', () => {
  it('matches Node for any split of the input', () => {
    for (const n of [0, 3, 55, 56, 64, 65, 129, 5000]) {
      const d = Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255)
      const s = new Sha256()
      for (let i = 0; i < n; i += 17) s.update(d.subarray(i, i + 17))
      expect(s.hex()).toBe(createHash('sha256').update(d).digest('hex'))
    }
  })
})

describe('manifestFile', () => {
  it('finds a pinned file on any host, and nothing for other URLs', () => {
    expect(manifestFile(HF + path, [HF, MIRROR])).toMatchObject({ host: HF, rest: path, sha256: vad.files[0]!.sha256 })
    expect(manifestFile(MIRROR + path, [HF, MIRROR])).toMatchObject({ host: MIRROR })
    expect(manifestFile(`${HF}${vad.id}/resolve/main/onnx/model.onnx`, [HF])).toBeNull() // unpinned revision
    expect(manifestFile('https://example.org/x.json', [HF])).toBeNull()
  })
})

/** a fetch that answers per host: 'net' = network/CORS error (TypeError), a number = that HTTP status, 'ok' = the body */
function fakeFetch(plan: Record<string, 'net' | number | 'ok' | 'bad'>) {
  const calls: string[] = []
  const f = async (u: string) => {
    calls.push(u)
    const host = Object.keys(plan).find((h) => u.startsWith(h))!
    const a = plan[host]
    if (a === 'net') throw new TypeError('Failed to fetch')
    if (typeof a === 'number') return new Response('no', { status: a })
    return new Response(a === 'bad' ? new TextEncoder().encode('tampered file!!') : body, { status: 200 })
  }
  return { f, calls }
}
const text = async (r: Response) => new TextDecoder().decode(await r.arrayBuffer())

describe('hostedFetch', () => {
  // hostedFetch looks files up in the real manifest; use the VAD file and a body with ITS hash would need the real
  // file, so these tests use a tiny manifest through manifestFile's default by patching MIRROR_MODELS
  const withFake = async <T>(fn: () => Promise<T>) => {
    MIRROR_MODELS.push(models[0] as never)
    try {
      return await fn()
    } finally {
      MIRROR_MODELS.pop()
    }
  }
  const url = (h: string) => `${h}a/b/resolve/r1/onnx/m.onnx`

  it('mirror down (network or CORS error): the next host is used, and the dead host is skipped afterwards', () =>
    withFake(async () => {
      const { f, calls } = fakeFetch({ [MIRROR]: 'net', [HF]: 'ok' })
      const seen: string[] = []
      const hf = hostedFetch(f, [MIRROR, HF], (e) => seen.push(`${e.host} after ${e.failed.map((x) => x.reason).join(',')}`))
      expect(await text(await hf(url(MIRROR)))).toBe('pretend this is an onnx file')
      expect(calls).toEqual([url(MIRROR), url(HF)])
      expect(seen).toEqual([`${HF} after Failed to fetch`])
      await hf(url(MIRROR))
      expect(calls.slice(2)).toEqual([url(HF)]) // the mirror is not tried again
    }))
  it('a server error moves on; a 404 moves on but does not mark the host dead', () =>
    withFake(async () => {
      const a = fakeFetch({ [MIRROR]: 503, [HF]: 'ok' })
      expect((await hostedFetch(a.f, [MIRROR, HF])(url(MIRROR))).status).toBe(200)
      const b = fakeFetch({ [MIRROR]: 404, [HF]: 'ok' })
      const hb = hostedFetch(b.f, [MIRROR, HF])
      await hb(url(MIRROR))
      await hb(url(MIRROR))
      expect(b.calls).toEqual([url(MIRROR), url(HF), url(MIRROR), url(HF)])
    }))
  it('every host failing gives the last error', () =>
    withFake(async () => {
      const { f } = fakeFetch({ [MIRROR]: 'net', [HF]: 500 })
      await expect(hostedFetch(f, [MIRROR, HF])(url(MIRROR))).rejects.toThrow('HTTP 500')
    }))
  it('a file that does not match its sha256 is an error when read, never silently used', () =>
    withFake(async () => {
      const { f } = fakeFetch({ [HF]: 'bad' })
      const res = await hostedFetch(f, [HF])(url(HF))
      await expect(res.arrayBuffer()).rejects.toThrow(/does not match its checksum/)
    }))
  it('other URLs and the 1-byte size probe pass straight through', () =>
    withFake(async () => {
      const calls: string[] = []
      const f = async (u: string) => {
        calls.push(u)
        return new Response('x', { status: 206 })
      }
      const hf = hostedFetch(f, [HF])
      expect((await hf('https://example.org/a')).status).toBe(206)
      expect(await text(await hf(url(HF)))).toBe('x') // 206: not hashed
      expect(calls).toEqual(['https://example.org/a', url(HF)])
    }))
})

describe('modelHosts', () => {
  it('Hugging Face only without a mirror; mirror first by default; the order can be turned round', () => {
    expect(modelHosts(HF, '')).toEqual([HF])
    expect(modelHosts(HF, 'https://m.example.org')).toEqual(['https://m.example.org/', HF])
    expect(modelHosts(HF, 'https://m.example.org/', false)).toEqual([HF, 'https://m.example.org/'])
  })
})
