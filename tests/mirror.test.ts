import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bestTranslatorAvailable, translatorPlan, whisperChoice, type DeviceCaps, type Quality, type Translator } from '../src/lib/config'
import { MIRROR_MODELS, revisionOf } from '../src/lib/mirror'
import { VAD_MODEL } from '../src/lib/vad'
// @ts-expect-error plain ESM helper without types (also used by the Action scripts)
import { MAX_ASSET_BYTES, alreadyMirrored, assetName, downloadVerified, hubUrl, pathOfAsset, releaseNotes, selectTags } from '../scripts/lib/mirror-lib.mjs'
import { createHash } from 'node:crypto'

const SUFFIX: Record<string, string> = { fp32: '', fp16: '_fp16', q8: '_quantized', int8: '_int8', uint8: '_uint8', q4: '_q4', bnb4: '_bnb4', q4f16: '_q4f16' }
const CAPS: DeviceCaps[] = [
  { webgpu: false, f16: false },
  { webgpu: true, f16: false },
  { webgpu: true, f16: true },
]

/** every model the app can possibly load, with the dtype it asks for */
function appRequests() {
  const out: { id: string; dtype: string | Record<string, string>; label: string }[] = []
  for (const caps of CAPS) {
    for (const q of ['fast', 'better'] as Quality[]) {
      const w = whisperChoice(q, caps)
      out.push({ id: w.id, dtype: w.dtype, label: `${q} ${JSON.stringify(caps)}` })
    }
    for (const t of ['standard', 'best'] as Translator[]) {
      if (t === 'best' && !bestTranslatorAvailable(caps)) continue
      // every candidate the app may fall back to, next to the speech model and alone
      for (const x of [...translatorPlan(t, caps, {}, true), ...translatorPlan(t, caps, {}, false)]) out.push({ id: x.id, dtype: x.dtype, label: `${t} ${JSON.stringify(caps)}` })
    }
  }
  return out
}
/** the speech detector, loaded with every run */
const isVad = (id: string) => id === VAD_MODEL.id
const bases = (id: string) => (id.includes('translategemma') ? ['model'] : ['encoder_model', 'decoder_model_merged'])

describe('mirror manifest matches what the app requests', () => {
  it('has every model the app can load, and nothing else', () => {
    const ids = new Set([...appRequests().map((r) => r.id), VAD_MODEL.id])
    expect(new Set(MIRROR_MODELS.map((m) => m.id))).toEqual(ids)
  })
  it('pins the speech detector: exactly the one ONNX file the worker loads (no config/tokenizer: the app passes the config)', () => {
    const v = MIRROR_MODELS.find((m) => isVad(m.id))!
    expect(v.files.map((f) => f.path)).toEqual([VAD_MODEL.file])
    expect(v.totalBytes / 1e6).toBeCloseTo(VAD_MODEL.approxMB, 0)
  })
  it('contains every ONNX file for every dtype/device combination (regenerate with `npm run mirror:manifest` if config.ts changed)', () => {
    for (const r of appRequests()) {
      const model = MIRROR_MODELS.find((m) => m.id === r.id)!
      const paths = new Set(model.files.map((f) => f.path))
      for (const base of bases(r.id)) {
        const dtype = typeof r.dtype === 'string' ? r.dtype : (r.dtype[base] ?? 'fp32')
        const file = `onnx/${base}${SUFFIX[dtype]}.onnx`
        expect(paths.has(file), `${r.label}: ${file} missing from the mirror manifest`).toBe(true)
      }
      for (const f of ['config.json', 'generation_config.json', 'tokenizer.json', 'tokenizer_config.json']) expect(paths.has(f), `${r.id} ${f}`).toBe(true)
      if (r.id.includes('whisper')) expect(paths.has('preprocessor_config.json')).toBe(true)
    }
  })
  it('includes the external weight files of the big TranslateGemma model', () => {
    const g = MIRROR_MODELS.find((m) => m.id.includes('translategemma'))!
    expect(g.files.map((f) => f.path)).toEqual(expect.arrayContaining(['onnx/model_q4f16.onnx_data', 'onnx/model_q4f16.onnx_data_1', 'onnx/model_q4.onnx_data', 'onnx/model_q4.onnx_data_1']))
  })
  it('does not mirror files the app never requests', () => {
    // every file is used by at least one app configuration
    for (const m of MIRROR_MODELS) for (const f of m.files) expect(f.usedBy.length, `${m.id}/${f.path}`).toBeGreaterThan(0)
  })
})

describe('pinned revisions and checksums', () => {
  it('pins every model to a full commit SHA, which the app uses', () => {
    for (const m of MIRROR_MODELS) {
      expect(m.revision).toMatch(/^[0-9a-f]{40}$/)
      expect(revisionOf(m.id)).toBe(m.revision)
    }
    expect(revisionOf('nobody/nothing')).toBeUndefined()
  })
  it('has a sha256 and a real size for every file', () => {
    for (const m of MIRROR_MODELS) for (const f of m.files) {
      expect(f.sha256, `${m.id}/${f.path}`).toMatch(/^[0-9a-f]{64}$/)
      expect(f.size).toBeGreaterThan(0)
    }
  })
  it('keeps every asset under the 2 GiB Releases limit', () => {
    for (const m of MIRROR_MODELS) for (const f of m.files) expect(f.size, `${m.id}/${f.path}`).toBeLessThan(MAX_ASSET_BYTES)
  })
  it('uses unique asset names and unique release tags', () => {
    expect(new Set(MIRROR_MODELS.map((m) => m.tag)).size).toBe(MIRROR_MODELS.length)
    for (const m of MIRROR_MODELS) {
      expect(new Set(m.files.map((f) => f.asset)).size).toBe(m.files.length)
      for (const f of m.files) expect(f.asset).toBe(assetName(f.path))
    }
    expect(MIRROR_MODELS.map((m) => m.tag)).toContain('models-whisper-large-v3-turbo')
  })
  it('maps asset names back to the file path', () => {
    expect(assetName('onnx/encoder_model_fp16.onnx')).toBe('onnx__encoder_model_fp16.onnx')
    expect(pathOfAsset('onnx__encoder_model_fp16.onnx')).toBe('onnx/encoder_model_fp16.onnx')
    expect(assetName('config.json')).toBe('config.json')
    expect(hubUrl(MIRROR_MODELS[0]!, 'config.json')).toBe(`https://huggingface.co/${MIRROR_MODELS[0]!.id}/resolve/${MIRROR_MODELS[0]!.revision}/config.json`)
  })
})

describe('licences travel with the files', () => {
  const notice = (tag: string) => readFileSync(new URL(`../mirror/notices/NOTICE-${tag}.txt`, import.meta.url), 'utf8')
  it('has a NOTICE for every release naming the source, the pinned revision and every file hash', () => {
    for (const m of MIRROR_MODELS) {
      const n = notice(m.tag)
      expect(n).toContain(m.revision)
      expect(n).toContain(`https://huggingface.co/${m.upstream.repo}`)
      for (const f of m.files) expect(n).toContain(f.sha256)
    }
  })
  it('states the licences correctly: Whisper permissive, NLLB non-commercial CC BY-NC 4.0, Gemma terms', () => {
    expect(notice('models-whisper-large-v3-turbo')).toMatch(/MIT License/)
    expect(notice('models-whisper-base')).toMatch(/MIT License/)
    expect(notice('models-whisper-base')).toMatch(/Apache-2\.0/)
    expect(notice('models-nllb-200-distilled-600m')).toMatch(/CC BY-NC 4\.0/)
    expect(notice('models-nllb-200-distilled-600m')).toMatch(/NON-COMMERCIAL/)
    expect(notice('models-nllb-200-distilled-600m')).toMatch(/Meta AI/)
    expect(notice('models-translategemma-text-4b-it')).toMatch(/Gemma Terms of Use/)
  })
  it('puts the licence in the release notes', () => {
    const nllb = MIRROR_MODELS.find((m) => m.tag === 'models-nllb-200-distilled-600m')!
    expect(releaseNotes(nllb)).toContain('NON-COMMERCIAL')
  })
})

describe('mirror script helpers', () => {
  it('selects tags: all, a list, and rejects unknown names', () => {
    const manifest = { models: MIRROR_MODELS }
    expect(selectTags(manifest, 'all')).toEqual(MIRROR_MODELS.map((m) => m.tag))
    expect(selectTags(manifest, '')).toEqual(MIRROR_MODELS.map((m) => m.tag))
    expect(selectTags(manifest, 'models-whisper-base, models-whisper-small')).toEqual(['models-whisper-base', 'models-whisper-small'])
    expect(() => selectTags(manifest, 'models-nope')).toThrow(/Unknown model tag/)
  })
  it('skips assets that are already in the release with the same size', () => {
    const m = MIRROR_MODELS[0]!
    const have = [{ name: m.files[0]!.asset, size: m.files[0]!.size }, { name: m.files[1]!.asset, size: 1 }]
    const skip = alreadyMirrored(m, have)
    expect(skip.has(m.files[0]!.asset)).toBe(true)
    expect(skip.has(m.files[1]!.asset)).toBe(false)
  })
  it('downloads a file, verifies size and sha256, and refuses a corrupted one', async () => {
    const body = Buffer.from('pretend this is an ONNX file '.repeat(1000))
    const good = { size: body.length, sha256: createHash('sha256').update(body).digest('hex') }
    const server = createServer((_, res) => res.end(body)).listen(0)
    const port = (server.address() as { port: number }).port
    const dir = mkdtempSync(join(tmpdir(), 'mirror-'))
    try {
      const url = `http://127.0.0.1:${port}/f`
      const ok = await downloadVerified(url, join(dir, 'ok.bin'), good)
      expect(ok.bytes).toBe(body.length)
      expect(readFileSync(join(dir, 'ok.bin')).equals(body)).toBe(true)
      await expect(downloadVerified(url, join(dir, 'bad1.bin'), { ...good, sha256: '0'.repeat(64) })).rejects.toThrow(/sha256 mismatch/)
      await expect(downloadVerified(url, join(dir, 'bad2.bin'), { ...good, size: good.size + 1 })).rejects.toThrow(/expected/)
      writeFileSync(join(dir, 'x'), '') // dir is writable; a failed download leaves no final file
      await expect(downloadVerified(`http://127.0.0.1:${port}/f`, join(dir, 'bad3.bin'), { ...good, sha256: 'f'.repeat(64) })).rejects.toThrow()
      expect(() => readFileSync(join(dir, 'bad3.bin'))).toThrow()
    } finally {
      server.close()
    }
  })
})

describe('putting the archive back online (restore layout)', () => {
  it('lays the files out as <model>/resolve/<revision>/<path>, verified, with CORS headers', async () => {
    // @ts-expect-error plain ESM helper without types
    const { restoreLayout } = await import('../scripts/lib/restore-lib.mjs')
    const { mkdirSync, existsSync } = await import('node:fs')
    const dir = mkdtempSync(join(tmpdir(), 'restore-'))
    const body = Buffer.from('tiny model')
    const sha = createHash('sha256').update(body).digest('hex')
    const manifest = { models: [{ id: 'acme/whisper-x', tag: 'models-whisper-x', revision: 'a'.repeat(40), files: [{ path: 'onnx/enc.onnx', asset: 'onnx__enc.onnx', size: body.length, sha256: sha }] }] }
    // assets as downloaded per release: downloads/<tag>/<asset>
    mkdirSync(join(dir, 'in', 'models-whisper-x'), { recursive: true })
    writeFileSync(join(dir, 'in', 'models-whisper-x', 'onnx__enc.onnx'), body)
    const r = await restoreLayout(manifest, join(dir, 'in'), join(dir, 'out'))
    expect(r.problems).toEqual([])
    expect(r.copied).toBe(1)
    expect(readFileSync(join(dir, 'out', 'acme/whisper-x', 'resolve', 'a'.repeat(40), 'onnx/enc.onnx')).equals(body)).toBe(true)
    expect(readFileSync(join(dir, 'out', '_headers'), 'utf8')).toContain('Access-Control-Allow-Origin: *')
    expect(existsSync(join(dir, 'out', '_headers'))).toBe(true)
  })
  it('reports missing, truncated and corrupted files instead of copying them', async () => {
    // @ts-expect-error plain ESM helper without types
    const { restoreLayout } = await import('../scripts/lib/restore-lib.mjs')
    const { mkdirSync } = await import('node:fs')
    const dir = mkdtempSync(join(tmpdir(), 'restore-'))
    const body = Buffer.from('tiny model')
    const sha = createHash('sha256').update(body).digest('hex')
    const f = (asset: string, over = {}) => ({ path: asset, asset, size: body.length, sha256: sha, ...over })
    const manifest = { models: [{ id: 'a/b', tag: 't', revision: 'b'.repeat(40), files: [f('missing.bin'), f('short.bin'), f('bad.bin')] }] }
    mkdirSync(join(dir, 'in'), { recursive: true })
    writeFileSync(join(dir, 'in', 'short.bin'), 'x')
    writeFileSync(join(dir, 'in', 'bad.bin'), Buffer.from('tiny modeX'))
    const r = await restoreLayout(manifest, join(dir, 'in'), join(dir, 'out'))
    expect(r.copied).toBe(0)
    expect(r.problems.join('\n')).toMatch(/missing\.bin not found/)
    expect(r.problems.join('\n')).toMatch(/short\.bin is 1 bytes/)
    expect(r.problems.join('\n')).toMatch(/bad\.bin sha256 mismatch/)
  })
})

describe('pinned revisions on every request', () => {
  const models = [{ id: 'onnx-community/whisper-base', revision: 'abc123' }]
  it('rewrites resolve/main to the pinned commit for a model in the manifest', async () => {
    const { pinRevisionUrl } = await import('../src/lib/mirror')
    expect(pinRevisionUrl('https://huggingface.co/onnx-community/whisper-base/resolve/main/config.json', models)).toBe('https://huggingface.co/onnx-community/whisper-base/resolve/abc123/config.json')
    expect(pinRevisionUrl('https://mirror.example.org/m/onnx-community/whisper-base/resolve/main/onnx/x.onnx', models)).toBe('https://mirror.example.org/m/onnx-community/whisper-base/resolve/abc123/onnx/x.onnx')
  })
  it('leaves other models, other revisions and other URLs alone', async () => {
    const { pinRevisionUrl } = await import('../src/lib/mirror')
    for (const u of ['https://huggingface.co/someone/else/resolve/main/config.json', 'https://huggingface.co/onnx-community/whisper-base/resolve/abc123/config.json', 'https://example.org/a.json'])
      expect(pinRevisionUrl(u, models)).toBe(u)
  })
  it('every manifest model resolves to its own revision, and the fetch wrapper passes the rewritten URL on', async () => {
    const { pinnedFetch, pinRevisionUrl } = await import('../src/lib/mirror')
    for (const m of MIRROR_MODELS) expect(pinRevisionUrl(`https://huggingface.co/${m.id}/resolve/main/config.json`)).toBe(`https://huggingface.co/${m.id}/resolve/${m.revision}/config.json`)
    const seen: string[] = []
    const f = pinnedFetch((async (u: RequestInfo | URL) => { seen.push(String(u)); return new Response('') }) as typeof fetch)
    const m = MIRROR_MODELS[0]!
    await f(`https://huggingface.co/${m.id}/resolve/main/config.json`)
    await f(new URL(`https://huggingface.co/${m.id}/resolve/main/tokenizer.json`))
    expect(seen).toEqual([`https://huggingface.co/${m.id}/resolve/${m.revision}/config.json`, `https://huggingface.co/${m.id}/resolve/${m.revision}/tokenizer.json`])
  })
})
