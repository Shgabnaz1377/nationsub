// Runs the REAL app (no mock) in headless Chromium on the Action runner, with real model downloads from Hugging Face,
// on speech generated with espeak-ng in English, Italian and Persian. Checks language auto-detection, transcript
// and translation against known sentences. Informational numbers go to the job summary.
// (Headless Chromium has no WebGPU, so this exercises the WASM path; the WebGPU path needs a real GPU.)
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const WORK = join(process.env.RUNNER_TEMP ?? '/tmp', 'real-check')
mkdirSync(WORK, { recursive: true })
const BASE = 'http://localhost:4173/nationsub/'

const CLIPS = {
  en: { voice: 'en-us', speed: 130, text: 'Hello and welcome. Today we are going to talk about the weather. It is a sunny day and the sky is blue. Please remember to bring your umbrella tomorrow.' },
  it: { voice: 'it', speed: 130, text: 'Buongiorno a tutti. Oggi parliamo del tempo. È una giornata di sole e il cielo è azzurro. Ricordatevi di portare l’ombrello domani.' },
  fa: { voice: 'fa', speed: 120, text: 'سلام و خوش آمدید. امروز هوا آفتابی است. آسمان آبی است. لطفاً فردا چتر خود را بیاورید.' },
}
for (const [k, c] of Object.entries(CLIPS)) execFileSync('espeak-ng', ['-v', c.voice, '-s', String(c.speed), '-w', join(WORK, `${k}.wav`), c.text])

const words = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean)
const overlap = (expected, got) => {
  const g = new Set(words(got))
  const e = words(expected)
  return e.length ? e.filter((w) => g.has(w)).length / e.length : 0
}
const hits = (keywords, got) => keywords.filter((k) => got.toLowerCase().includes(k)).length

const CASES = [
  { name: 'English, auto-detect, Fast -> English', clip: 'en', spoken: 'auto', target: 'en', quality: 'fast', detected: 'English', transcript: { ref: CLIPS.en.text, min: 0.6 } },
  { name: 'English -> Italian', clip: 'en', spoken: 'en', target: 'it', quality: 'fast', translation: { keywords: ['buongiorno', 'benvenut', 'tempo', 'oggi', 'sole', 'cielo', 'ombrell', 'domani', 'giornata', 'ciao'], min: 2 } },
  { name: 'English -> Persian', clip: 'en', spoken: 'en', target: 'fa', quality: 'fast', translation: { keywords: ['سلام', 'خوش', 'هوا', 'آفتاب', 'آسمان', 'آبی', 'چتر', 'فردا', 'امروز', 'روز'], min: 2 } },
  { name: 'Italian, auto-detect, Fast -> Italian', clip: 'it', spoken: 'auto', target: 'it', quality: 'fast', detected: 'Italiano', transcript: { ref: CLIPS.it.text, min: 0.5 } },
  { name: 'Italian -> English', clip: 'it', spoken: 'it', target: 'en', quality: 'fast', translation: { keywords: ['hello', 'good', 'morning', 'today', 'weather', 'sun', 'sky', 'blue', 'umbrella', 'tomorrow', 'day', 'remember'], min: 2 } },
  { name: 'Persian, auto-detect, Better -> Persian', clip: 'fa', spoken: 'auto', target: 'fa', quality: 'better', detected: 'فارسی', transcript: { ref: CLIPS.fa.text, min: 0.3 } },
  { name: 'Persian -> English', clip: 'fa', spoken: 'fa', target: 'en', quality: 'better', translation: { keywords: ['hello', 'welcome', 'today', 'weather', 'sun', 'sky', 'blue', 'umbrella', 'tomorrow', 'please', 'day'], min: 2 } },
]

const server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
for (let i = 0; i < 60; i++) {
  try {
    if ((await fetch(BASE)).ok) break
  } catch {
    /* not up yet */
  }
  await new Promise((r) => setTimeout(r, 1000))
}

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const results = []
for (const c of CASES) {
  const t0 = Date.now()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const T = (id) => page.locator(`[data-test=${id}]`)
  const r = { name: c.name, ok: false, notes: [] }
  try {
    await page.goto(BASE)
    await T('file').setInputFiles(join(WORK, `${c.clip}.wav`))
    await T('duration').waitFor()
    await T('spoken').selectOption(c.spoken)
    await T('target').selectOption(c.target)
    await T('quality').selectOption(c.quality)
    await T('make').click()
    if (await T('confirm-go').isVisible({ timeout: 4000 }).catch(() => false)) await T('confirm-go').click()
    let detected = ''
    if (c.spoken === 'auto') {
      await T('detected').waitFor({ timeout: 25 * 60_000 })
      detected = await T('detected').innerText()
    }
    const outcome = await Promise.race([
      T('new-file').waitFor({ timeout: 25 * 60_000 }).then(() => 'done'),
      T('error').waitFor({ timeout: 25 * 60_000 }).then(() => 'error'),
    ])
    if (outcome === 'error') throw new Error('app error: ' + (await T('error').innerText()))
    const rows = async () => T('row-text').evaluateAll((els) => els.map((e) => e.value))
    const shown = (await rows()).join(' ')
    let original = shown
    let translated = ''
    if (await T('view-original').count()) {
      translated = shown
      await T('view-original').click()
      original = (await rows()).join(' ')
    }
    r.original = original
    r.translated = translated
    r.detected = detected
    let pass = true
    if (c.detected) {
      const good = detected.includes(c.detected)
      r.notes.push(`detected: ${detected.replace(/\s+/g, ' ')} ${good ? 'OK' : 'WRONG'}`)
      pass &&= good
    }
    if (c.transcript) {
      const o = overlap(c.transcript.ref, original)
      r.notes.push(`transcript word overlap ${(o * 100).toFixed(0)}% (needs ${(c.transcript.min * 100).toFixed(0)}%)`)
      pass &&= o >= c.transcript.min
    }
    if (c.translation) {
      const h = hits(c.translation.keywords, translated)
      r.notes.push(`translation keyword hits ${h} (needs ${c.translation.min})`)
      pass &&= h >= c.translation.min && translated.trim().length > 0
    }
    if (errors.length) r.notes.push('page errors: ' + errors.join(' | '))
    r.ok = pass && errors.length === 0
  } catch (e) {
    r.notes.push('FAILED: ' + e.message.split('\n')[0])
  }
  r.seconds = Math.round((Date.now() - t0) / 1000)
  results.push(r)
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  (${r.seconds}s)\n   ${r.notes.join('\n   ')}\n   original:   ${r.original ?? ''}\n   translated: ${r.translated ?? ''}`)
  await page.close()
}
await browser.close()
server.kill()

const md = [
  '### Real-model check (WASM path, espeak-ng speech)',
  '',
  '| Case | Result | Seconds | Notes |',
  '|---|---|---|---|',
  ...results.map((r) => `| ${r.name} | ${r.ok ? 'PASS' : 'FAIL'} | ${r.seconds} | ${r.notes.join('; ').replace(/\|/g, '/')} |`),
  '',
  ...results.map((r) => `**${r.name}**\n\n- original: ${r.original ?? ''}\n- translated: ${r.translated ?? ''}\n`),
].join('\n')
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n', { flag: 'a' })
console.log(`::notice title=Real-model check::${results.filter((r) => r.ok).length}/${results.length} cases passed`)
process.exit(results.every((r) => r.ok) ? 0 : 1)
