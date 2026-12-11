/**
 * Quality harness: runs the REAL app (real Whisper, real translator; not the mock engine) headless on every clip in a
 * folder and scores the subtitles against human ones.
 *
 *   npm run eval -- <folder> [options]
 *
 * <folder> holds one sub-folder per clip (or is itself one clip):
 *   my-clips/
 *     yal-s01e01-0412/
 *       clip.mp4        the video or audio (mp4, mkv, mov, webm, m4a, mp3, wav, ogg, opus, flac)
 *       ref.fa.srt      human Persian transcript with human timing (gold)
 *       ref.en.srt      optional: human English subtitles
 *
 * Writes <clip>/report.json + report.md, and <folder>/report.json + report.md for all clips together. Nothing is
 * written into the repository: keep copyrighted clips, frames and transcripts in a private folder.
 *
 * Options:
 *   --quality better|fast        (default better)
 *   --spoken fa|auto|en|it       (default fa)
 *   --target en|it|fa            (default en; same as --spoken = transcript only)
 *   --translator standard|best   (default standard = NLLB; best = TranslateGemma, WebGPU only)
 *   --label <text>               name of this run in the report (default: the git commit)
 *   --out <name>                 report file name without extension (default report)
 *   --no-warmup                  do not pre-load the models on the first 60 s of the first clip first
 *   --no-build                   reuse dist-eval/ from an earlier run
 *   --headed                     show the browser window
 *   --chrome                     use the installed Google Chrome (best for WebGPU) instead of Playwright's Chromium
 *   --device auto|wasm           auto (default): WebGPU when the browser has it; wasm: hide WebGPU (CPU path)
 * Environment:
 *   NATIONSUB_MODELS=<folder>      serve model files from this folder (Hub layout <id>/<file>, or the
 *                                  `npm run mirror:restore` layout <id>/resolve/<revision>/<file>); nothing is
 *                                  downloaded then, a missing file fails
 *   NATIONSUB_EVAL_PROFILE=<dir>   browser profile (models stay cached there between runs; default ~/.cache/nationsub-eval)
 *   NATIONSUB_CHROME=<path>        browser executable
 *
 * WebGPU is used when the browser offers it (Chrome on a laptop with a GPU, usually also headless); otherwise the
 * app itself falls back to WASM, and the report says which one ran.
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { chromium, type Page } from '@playwright/test'
import { parseSrt, textScore, timingScore, translationScore, type SrtCue } from './metrics.ts'
import { toJson, toMarkdown, totals, type ClipReport, type RunReport } from './report.ts'

const MEDIA = /^clip\.(mp4|mkv|mov|webm|m4a|mp3|wav|ogg|opus|flac|aac)$/i

function parseArgs(argv: string[]) {
  const o: Record<string, string | boolean> = {}
  const pos: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (!a.startsWith('--')) pos.push(a)
    else if (['--no-warmup', '--no-build', '--headed', '--chrome'].includes(a)) o[a.slice(2)] = true
    else o[a.slice(2)] = argv[++i] ?? ''
  }
  return { folder: pos[0], o }
}

const { folder, o } = parseArgs(process.argv.slice(2))
if (!folder) {
  console.error('usage: npm run eval -- <folder with clips> [--quality better|fast] [--spoken fa] [--target en] [--translator standard|best]')
  process.exit(2)
}
const root = resolve(folder)
const settings = {
  device: String(o.device ?? 'auto'),
  quality: String(o.quality ?? 'better'),
  spoken: String(o.spoken ?? 'fa'),
  target: String(o.target ?? 'en'),
  translator: String(o.translator ?? 'standard'),
}

interface Clip { name: string; dir: string; media: string; refFa: SrtCue[] | null; refEn: SrtCue[] | null }
function findClips(dir: string): Clip[] {
  const one = (d: string): Clip | null => {
    const media = readdirSync(d).find((f) => MEDIA.test(f))
    if (!media) return null
    const read = (f: string) => (existsSync(join(d, f)) ? parseSrt(readFileSync(join(d, f), 'utf8')) : null)
    return { name: basename(d), dir: d, media: join(d, media), refFa: read('ref.fa.srt'), refEn: read('ref.en.srt') }
  }
  const self = one(dir)
  if (self) return [self]
  return readdirSync(dir)
    .filter((f) => statSync(join(dir, f)).isDirectory())
    .sort()
    .map((f) => one(join(dir, f)))
    .filter((c): c is Clip => !!c)
}

const clips = findClips(root)
if (!clips.length) {
  console.error(`No clips in ${root}: each clip is a folder with clip.<mp4|mkv|wav|...> and ref.fa.srt`)
  process.exit(2)
}

const commit = (() => {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
})()
const app = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version as string

// ---- the real app (no VITE_MOCK_WORKER) ----
const PORT = 4174
const BASE = `http://localhost:${PORT}/nationsub/`
if (!o['no-build']) execFileSync('npx', ['vite', 'build', '--outDir', 'dist-eval'], { stdio: 'inherit' })
// its own process group, so stopping it also stops the vite process that npx started
const server = spawn('npx', ['vite', 'preview', '--outDir', 'dist-eval', '--port', String(PORT), '--strictPort'], { stdio: 'ignore', detached: true })
const stopServer = () => {
  try {
    process.kill(-server.pid!)
  } catch {
    /* already gone */
  }
}
process.on('SIGINT', () => process.exit(130))
process.on('exit', stopServer)
for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(BASE)).ok) break
  } catch {
    /* not up yet */
  }
  await new Promise((r) => setTimeout(r, 1000))
}

const profile = process.env.NATIONSUB_EVAL_PROFILE ?? join(homedir(), '.cache', 'nationsub-eval')
mkdirSync(profile, { recursive: true })
// --device wasm hides WebGPU from the page (the app then uses its WASM path); auto lets the app choose.
const deviceOpt = String(o.device ?? 'auto')
const context = await chromium.launchPersistentContext(profile, {
  headless: !o.headed,
  channel: o.chrome ? 'chrome' : undefined,
  executablePath: process.env.NATIONSUB_CHROME || undefined,
  args: [...(deviceOpt === 'wasm' ? [] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist']), '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  viewport: { width: 1280, height: 900 },
  acceptDownloads: true,
})

if (deviceOpt === 'wasm') await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true }))

// ---- local model files instead of the network ----
let downloads = 0
const LOCAL = process.env.NATIONSUB_MODELS ? resolve(process.env.NATIONSUB_MODELS) : null
await context.route(/^https:\/\/huggingface\.co\/.+\/resolve\//, async (route) => {
  const url = new URL(route.request().url())
  const m = url.pathname.match(/^\/(.+?\/.+?)\/resolve\/([^/]+)\/(.+)$/)
  // a real download, not the 1-byte size probe transformers.js sends (Range: bytes=0-0)
  const probe = /bytes=0-0/.test(route.request().headers()['range'] ?? '')
  if (!LOCAL || !m) {
    if (!probe) downloads++
    return route.continue()
  }
  const [, id, rev, file] = m
  const candidates = [join(LOCAL, id!, 'resolve', rev!, file!), join(LOCAL, id!, file!)]
  const path = candidates.find((p) => existsSync(p))
  if (!path) return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: `not in NATIONSUB_MODELS: ${id}/${file}` })
  return route.fulfill({ status: 200, path, headers: { 'access-control-allow-origin': '*', 'content-length': String(statSync(path).size) } })
})

const T = (page: Page, id: string) => page.locator(`[data-test=${id}]`)

async function saveSrt(page: Page, view: 'original' | 'translated'): Promise<string> {
  if (await T(page, `view-${view}`).count()) await T(page, `view-${view}`).click()
  const [dl] = await Promise.all([page.waitForEvent('download'), T(page, 'dl-srt').click()])
  return readFileSync((await dl.path())!, 'utf8')
}

interface RunOut { seconds: number; device: string; models: string[]; original: SrtCue[]; translated: SrtCue[] | null; srt: { fa: string; en: string | null }; duration: number; includesDownload: boolean }

async function runClip(clip: Clip, range?: [string, string]): Promise<RunOut> {
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.goto(BASE)
    await T(page, 'file').setInputFiles(clip.media)
    await T(page, 'duration').waitFor({ timeout: 120_000 })
    await T(page, 'spoken').selectOption(settings.spoken)
    await T(page, 'target').selectOption(settings.target)
    await T(page, 'quality').selectOption(settings.quality)
    if (settings.translator === 'best') {
      const box = T(page, 'best-translation')
      if (await box.count()) await box.check()
      else console.warn('  "best translation" is not offered here (no WebGPU): the standard translator runs')
    }
    if (range) {
      await T(page, 'range-from').fill(range[0])
      await T(page, 'range-to').fill(range[1])
    }
    const before = downloads
    const t0 = Date.now()
    await T(page, 'make').click()
    if (await T(page, 'confirm-go').isVisible({ timeout: 5000 }).catch(() => false)) await T(page, 'confirm-go').click()
    let device = ''
    const watch = setInterval(() => {
      T(page, 'device-used').getAttribute('data-device', { timeout: 500 }).then((d) => (device = d || device), () => undefined)
    }, 2000)
    const outcome = await Promise.race([
      T(page, 'new-file').waitFor({ timeout: 6 * 3600_000 }).then(() => 'done'),
      T(page, 'error').waitFor({ timeout: 6 * 3600_000 }).then(() => 'error'),
    ]).finally(() => clearInterval(watch))
    const seconds = (Date.now() - t0) / 1000
    if (outcome === 'error') throw new Error((await T(page, 'error').innerText()).replace(/\s+/g, ' '))
    const models = await page.evaluate(() => [document.documentElement.dataset.speechModel, document.documentElement.dataset.translatorModel, document.documentElement.dataset.vad && `VAD: ${document.documentElement.dataset.vad}`, document.documentElement.dataset.modelHost && `host: ${document.documentElement.dataset.modelHost}`].filter((x): x is string => !!x))
    const duration = await T(page, 'video').evaluate((v) => (v as HTMLVideoElement).duration).catch(() => NaN)
    const translating = settings.target !== settings.spoken
    const fa = await saveSrt(page, 'original')
    const en = translating ? await saveSrt(page, 'translated') : null
    if (errors.length) throw new Error('page errors: ' + errors.join(' | '))
    return { seconds, device, models, original: parseSrt(fa), translated: en === null ? null : parseSrt(en), srt: { fa, en }, duration, includesDownload: downloads > before }
  } finally {
    await page.close()
  }
}

function probeDuration(media: string): number {
  try {
    return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', media], { encoding: 'utf8' }).trim())
  } catch {
    return NaN
  }
}

if (!o['no-warmup']) {
  console.log(`warm-up: loading the models on the first minute of ${clips[0]!.name} (not scored)`)
  await runClip(clips[0]!, ['0:00', '1:00']).catch((e) => console.warn('  warm-up failed:', e instanceof Error ? e.message : e))
}

const reports: ClipReport[] = []
for (const clip of clips) {
  console.log(`clip ${clip.name}…`)
  let r: ClipReport
  try {
    const out = await runClip(clip)
    let duration = out.duration
    if (!Number.isFinite(duration) || duration <= 0) duration = probeDuration(clip.media)
    if (!Number.isFinite(duration) || duration <= 0) duration = clip.refFa?.at(-1)?.end ?? 0
    r = {
      clip: clip.name,
      duration,
      seconds: out.seconds,
      includesDownload: out.includesDownload,
      device: out.device || 'unknown',
      models: out.models,
      cues: out.original.length,
      text: clip.refFa ? textScore(clip.refFa, out.original) : null,
      timing: clip.refFa ? timingScore(clip.refFa, out.original) : null,
      translation: clip.refEn && out.translated ? translationScore(clip.refEn, out.translated, out.original) : null,
    }
    // what the app made, next to the reference, for reading the differences by eye
    writeFileSync(join(clip.dir, `${String(o.out ?? 'report')}.out.${settings.spoken === 'auto' ? 'orig' : settings.spoken}.srt`), out.srt.fa)
    if (out.srt.en !== null) writeFileSync(join(clip.dir, `${String(o.out ?? 'report')}.out.${settings.target}.srt`), out.srt.en)
  } catch (e) {
    r = { clip: clip.name, duration: probeDuration(clip.media), seconds: 0, includesDownload: false, device: '', models: [], cues: 0, text: null, timing: null, translation: null, error: e instanceof Error ? e.message.split('\n')[0] : String(e) }
  }
  reports.push(r)
  const one: RunReport = { label: String(o.label ?? commit), date: new Date().toISOString(), app, settings, clips: [r], total: totals([r]) }
  const name = String(o.out ?? 'report')
  writeFileSync(join(clip.dir, `${name}.json`), toJson(one))
  writeFileSync(join(clip.dir, `${name}.md`), toMarkdown(one))
  console.log(r.error ? `  FAILED: ${r.error}` : `  WER ${((r.text?.wer ?? NaN) * 100).toFixed(1)}%, starts ≤ 500 ms ${((r.timing?.within500 ?? NaN) * 100).toFixed(1)}%, ${(r.duration / r.seconds).toFixed(2)}× real time on ${r.device}`)
}

const run: RunReport = { label: String(o.label ?? commit), date: new Date().toISOString(), app, settings, clips: reports, total: totals(reports) }
const name = String(o.out ?? 'report')
writeFileSync(join(root, `${name}.json`), toJson(run))
writeFileSync(join(root, `${name}.md`), toMarkdown(run))
console.log('\n' + toMarkdown(run))
console.log(`written: ${join(root, name + '.md')} and .json`)
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, toMarkdown(run) + '\n', { flag: 'a' })
await context.close()
stopServer()
process.exit(reports.some((r) => r.error) ? 1 : 0)
