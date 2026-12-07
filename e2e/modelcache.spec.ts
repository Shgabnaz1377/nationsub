import { expect, test } from '@playwright/test'
import { build } from 'vite'

/**
 * The real Cache API of the real browser, with a big file, across a page reload (a "second run in the same profile").
 * The page does what the model loader does: look in the cache first, download only on a miss. Network = fetch().
 */
let bundle = ''
test.beforeAll(async () => {
  const out = (await build({
    configFile: false, logLevel: 'silent',
    build: { write: false, lib: { entry: 'src/lib/modelCache.ts', name: 'MC', formats: ['iife'] } },
  })) as { output: { code?: string }[] }[] | { output: { code?: string }[] }
  const r = Array.isArray(out) ? out[0]! : out
  bundle = r.output[0]!.code!
})

const MB = 1024 * 1024
const URL_BIG = 'https://huggingface.co/onnx-community/whisper-large-v3-turbo/resolve/pinned/onnx/encoder_model_fp16.onnx'

/** like a download: a stream of MB-sized blocks with a known pattern */
const runCode = `
async function loadModel(url, mb, partMb) {
  const events = []
  const cache = new MC.ModelCache({ partBytes: partMb * 1048576, onEvent: (e) => events.push(e.kind) })
  let net = 0
  let res = await cache.match(url)
  let from = 'cache'
  if (!res) {
    from = 'network'; net++
    let i = 0
    const body = new ReadableStream({ pull(c) { if (i >= mb) return c.close(); const b = new Uint8Array(1048576); b.fill(i % 251); i++; c.enqueue(b) } })
    res = new Response(body, { headers: { 'content-length': String(mb * 1048576) } })
    // transformers.js reads the whole file into memory, then hands a Response of that buffer to the cache
    const buf = new Uint8Array(await res.arrayBuffer())
    await cache.put(url, new Response(buf, { headers: { 'content-length': String(buf.byteLength) } }))
    return { from, net, events, size: buf.byteLength, ok: true }
  }
  const buf = new Uint8Array(await res.arrayBuffer())
  let ok = buf.byteLength === mb * 1048576
  for (let i = 0; ok && i < mb; i += 7) ok = buf[i * 1048576] === i % 251 && buf[(i + 1) * 1048576 - 1] === i % 251
  return { from, net, events, size: buf.byteLength, ok }
}`

test('a big model file is downloaded once; the second run (page reload) makes no download and gets the same bytes', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/')
  await page.evaluate(() => caches.delete('nationsub-models-v1'))
  await page.addScriptTag({ content: bundle + runCode })
  const first = await page.evaluate(([u]) => (window as any).loadModel(u, 300, 64), [URL_BIG]) // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(first).toMatchObject({ from: 'network', net: 1, size: 300 * MB, ok: true })
  expect(first.events).toContain('stored')
  expect(first.events).not.toContain('failed')

  await page.reload() // new page, same profile
  await page.addScriptTag({ content: bundle + runCode })
  const second = await page.evaluate(([u]) => (window as any).loadModel(u, 300, 64), [URL_BIG]) // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(second).toMatchObject({ from: 'cache', net: 0, size: 300 * MB, ok: true })
  await page.evaluate(() => caches.delete('nationsub-models-v1'))
})

test('when the browser refuses the write, the app is told (and the file is not pretended to be cached)', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => caches.delete('nationsub-models-v1'))
  await page.addScriptTag({ content: bundle + runCode })
  await page.evaluate(() => {
    const real = Cache.prototype.put
    let n = 0
    Cache.prototype.put = function (...a: Parameters<Cache['put']>) { if (++n === 2) return Promise.reject(new DOMException('Quota exceeded', 'QuotaExceededError')); return real.apply(this, a) }
  })
  const r = await page.evaluate(([u]) => (window as any).loadModel(u, 150, 32), [URL_BIG]) // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(r.events).toContain('failed')
  expect(r.events).not.toContain('stored')
  await page.reload()
  await page.addScriptTag({ content: bundle + runCode })
  const again = await page.evaluate(([u]) => (window as any).loadModel(u, 150, 32), [URL_BIG]) // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(again.from).toBe('network') // honest: nothing was kept, nothing half-kept
  await page.evaluate(() => caches.delete('nationsub-models-v1'))
})

/* ---- the app: a refused cache write is shown, and the model is not claimed to be downloaded ---- */
function tinyWav(): Buffer {
  const rate = 16000, n = rate * 2
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), 44 + i * 2)
  return b
}
const clip = { name: 'Clip.wav', mimeType: 'audio/wav', buffer: tinyWav() }

async function runOnce(page: import('@playwright/test').Page) {
  await page.getByTestId('file').setInputFiles(clip)
  await page.getByTestId('duration').waitFor()
  await page.getByTestId('make').click()
  const confirm = await page.getByTestId('confirm-go').isVisible({ timeout: 3000 }).catch(() => false)
  if (confirm) await page.getByTestId('confirm-go').click()
  await page.getByTestId('new-file').waitFor({ timeout: 30_000 })
  return confirm
}

test('app: browser refuses to store the model -> warning, and the next run asks to download again (flag not trusted)', async ({ page }) => {
  await page.addInitScript(() => { window.__mockCacheRefused = true })
  await page.goto('/')
  expect(await runOnce(page)).toBe(true) // first run: download dialog
  await expect(page.getByTestId('cache-warning')).toContainText('refused to keep')
  await expect(page.getByTestId('cache-warning')).toContainText('1215 MB')
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('nationsub:downloaded:')))).toEqual([])
  await page.reload()
  await page.addInitScript(() => { window.__mockCacheRefused = true })
  expect(await runOnce(page)).toBe(true) // asked again, because nothing was kept
})

test('app: when the cache works there is no warning and the second run does not ask to download', async ({ page }) => {
  await page.goto('/')
  expect(await runOnce(page)).toBe(true)
  await expect(page.getByTestId('cache-warning')).toHaveCount(0)
  await page.reload()
  expect(await runOnce(page)).toBe(false)
})
