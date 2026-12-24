import { expect, test } from '@playwright/test'
import { mkdtempSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { longWav } from './helpers'

/** 3 seconds of a 440 Hz tone as a 16-bit mono WAV. */
function wav(): Buffer {
  const rate = 16000, n = rate * 3
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), 44 + i * 2)
  return buf
}
const clip = { name: 'My Clip.wav', mimeType: 'audio/wav', buffer: wav() }

test('main flow: drop, confirm, run, edit, download, cancel, run again', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))

  await page.goto('./')
  await expect(page.getByTestId('promise')).toContainText('never leaves your computer')
  await expect(page.getByTestId('version')).toHaveText(/NationSub v1\.\d+\.\d+/)
  await expect(page.getByTestId('make')).toBeDisabled()

  await page.getByTestId('file').setInputFiles(clip)
  await page.getByTestId('target').selectOption('fa')
  await page.getByTestId('make').click()

  // first run asks before downloading
  await expect(page.getByTestId('confirm')).toBeVisible()
  await expect(page.getByTestId('confirm')).toContainText('whisper-small') // auto-detect defaults to Better (no WebGPU here: the small model)
  await page.getByTestId('confirm-go').click()

  await expect(page.getByTestId('progress')).toBeVisible()
  await expect(page.getByTestId('row').first()).toBeVisible({ timeout: 15_000 })

  // the newest cue stays open until the run ends; then everything is editable
  await expect(page.getByTestId('new-file')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('row-text').first()).toBeEnabled()

  // Persian rows are right to left
  await expect(page.getByTestId('row-text').first()).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('row-text').first()).toHaveValue(/سلام/)

  // editing a row changes the generated VTT track
  await page.getByTestId('row-text').first().fill('ویرایش شد؟')
  const readVtt = () => page.evaluate(async () => {
    const src = document.querySelector('track')!.getAttribute('src')!
    return await (await fetch(src)).text()
  })
  await expect.poll(readVtt).toContain('ویرایش شد؟')
  expect(await readVtt()).toContain(String.fromCharCode(0x202b)) // RLE mark

  // both languages are ONE list of cues: same count, same times, row for row
  const rowsOf = () => page.getByTestId('row').evaluateAll((els) => els.map((e) => Array.from(e.querySelectorAll('input')).map((i) => (i as HTMLInputElement).value).join('-')))
  const translatedRows = await rowsOf()
  await page.getByTestId('view-original').click()
  expect(await rowsOf()).toEqual(translatedRows)
  await page.getByTestId('view-translated').click()

  // switch to the original text
  await page.getByTestId('view-original').click()
  await expect(page.getByTestId('row-text').first()).toHaveValue(/Hello/)
  await expect(page.getByTestId('row-text').first()).toHaveAttribute('dir', 'ltr')
  await page.getByTestId('view-translated').click()

  // download names
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('dl-srt').click()])
  expect(dl.suggestedFilename()).toBe('My Clip.fa.srt')
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByTestId('dl-vtt').click()])
  expect(dl2.suggestedFilename()).toBe('My Clip.fa.vtt')

  // second run on the same page, cancelled mid-run, then run once more
  await page.getByTestId('new-file').click()
  await page.getByTestId('make').click() // already confirmed: no dialog now
  await expect(page.getByTestId('progress')).toBeVisible()
  await page.getByTestId('cancel').click()
  await expect(page.getByTestId('notice')).toContainText('Cancelled')
  await page.getByTestId('make').click()
  await expect(page.getByTestId('new-file')).toBeVisible({ timeout: 15_000 })

  expect(errors).toEqual([])
})

test('interface can switch to Persian (RTL layout)', async ({ page }) => {
  await page.goto('./')
  await page.locator('#ui-lang').selectOption('fa')
  await expect(page.locator('.app')).toHaveAttribute('dir', 'rtl')
  await expect(page.locator('footer a')).toHaveAttribute('href', 'https://www.shabnazghaffari.com/projects')
})

test('an undecodable file shows a plain message', async ({ page }) => {
  await page.goto('./')
  await page.getByTestId('file').setInputFiles({ name: 'bad.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not a video') })
  await page.getByTestId('make').click()
  await page.getByTestId('confirm-go').click()
  await expect(page.getByTestId('error')).toContainText('convert it to mp4')
})

const clock = (t: string) => t.split(':').map(Number).reduce((a, b) => a * 60 + b, 0)

test('a 2-hour film streams in small pieces, shows progress, saves partial results and resumes', async ({ page }) => {
  test.setTimeout(240_000)
  const path = await longWav(2 * 3600)
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  // record how the page reads the file: it must never read it whole
  await page.addInitScript(() => {
    const stats = { maxRead: 0, bigReads: 0 }
    ;(window as unknown as { __blob: typeof stats }).__blob = stats
    const ab = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = function () {
      stats.maxRead = Math.max(stats.maxRead, this.size)
      if (this.size > 20_000_000) stats.bigReads++
      return ab.call(this)
    }
  })
  await page.goto('./')
  await expect(page.getByTestId('promise-file')).toContainText('never uploaded')
  await page.getByTestId('file').setInputFiles(path)
  await expect(page.getByTestId('duration')).toHaveText('2:00:00')
  await page.getByTestId('target').selectOption('fa')
  await page.getByTestId('spoken').selectOption('en')
  await page.getByTestId('make').click()

  // honest confirm dialog: estimate + the WASM warning (the test browser has no WebGPU)
  await expect(page.getByTestId('confirm')).toBeVisible()
  await expect(page.getByTestId('estimate')).toContainText('Rough estimate')
  await expect(page.getByTestId('device-note')).toContainText('WebGPU')
  await page.getByTestId('confirm-go').click()

  // cues appear while the run is still going, with a real progress bar
  await expect(page.getByTestId('row').first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('progress')).toBeVisible()
  await expect(page.getByTestId('progress-text')).toContainText('of 2:00:00')

  // a partial download works while the run continues
  const [part] = await Promise.all([page.waitForEvent('download'), page.getByTestId('dl-srt').click()])
  expect(part.suggestedFilename()).toBe('Long Film.fa.srt')

  // let it get a good way in, then stop
  await expect.poll(async () => page.getByTestId('row').count(), { timeout: 60_000 }).toBeGreaterThan(150)
  await page.getByTestId('cancel').click()
  await expect(page.getByTestId('paused')).toBeVisible()
  const rowsAtPause = await page.getByTestId('row').count()
  expect(rowsAtPause).toBeGreaterThan(100)
  const label = (await page.getByTestId('continue').innerText()).replace('Continue from ', '')
  const resumeAt = clock(label) / 26
  expect(Number.isInteger(resumeAt)).toBe(true)

  // the film was never loaded whole, and memory stayed flat
  const mem = await page.evaluate(() => ({
    blob: (window as unknown as { __blob: { maxRead: number; bigReads: number } }).__blob,
    stats: (window as unknown as { __nationsubStats: { peakBuffered: number } }).__nationsubStats,
    heap: (performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize,
  }))
  expect(mem.blob.bigReads).toBe(0)
  expect(mem.blob.maxRead).toBeLessThan(16_000_000)
  expect(mem.stats.peakBuffered).toBeLessThanOrEqual(33 * 16000) // never more than one 30 s window of audio
  expect(mem.heap).toBeLessThan(250_000_000)

  // reload the page (a closed tab): the same file offers to continue from the saved place
  await page.reload()
  await page.getByTestId('file').setInputFiles(path)
  await page.getByTestId('target').selectOption('fa')
  await page.getByTestId('spoken').selectOption('en')
  await expect(page.getByTestId('resume')).toBeVisible()
  await expect(page.getByTestId('continue-saved')).toHaveText(`Continue from ${label}`)
  await page.getByTestId('continue-saved').click()
  await page.getByTestId('confirm-go').click()
  await expect(page.getByTestId('row').first()).toBeVisible({ timeout: 30_000 })
  // the saved cues are back at once, and the run restarts at the saved window, not at 0
  await expect.poll(() => page.evaluate(() => window.__mockLog?.[0]), { timeout: 30_000 }).toBe(resumeAt)

  await expect(page.getByTestId('new-file')).toBeVisible({ timeout: 120_000 })
  const texts = await page.getByTestId('row-text').evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value))
  expect(texts.length).toBeGreaterThan(1300)
  expect(new Set(texts).size).toBe(texts.length) // no window was done twice, none was lost across the resume
  const log = await page.evaluate(() => window.__mockLog ?? [])
  expect(log.at(-1)).toBe(Math.ceil(7200 / 26) - 1)
  expect(errors).toEqual([])

  // finished subtitles are saved too: reopening needs no run at all
  await page.reload()
  await page.getByTestId('file').setInputFiles(path)
  await page.getByTestId('target').selectOption('fa')
  await page.getByTestId('spoken').selectOption('en')
  await expect(page.getByTestId('open-saved')).toBeVisible()
  await page.getByTestId('open-saved').click()
  await expect(page.getByTestId('new-file')).toBeVisible()
  expect(await page.getByTestId('row').count()).toBe(texts.length)
})

test('a huge file in a format that cannot be streamed gets a plain message, not a crash', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'nationsub-'))
  const path = join(dir, 'big.mkv')
  writeFileSync(path, 'not really a film')
  truncateSync(path, 320 * 1024 * 1024) // sparse: costs no disk
  await page.goto('./')
  await page.getByTestId('file').setInputFiles(path)
  await expect(page.getByTestId('error')).toContainText('cannot be read in pieces')
})

test('From/To: only that part is processed, progress and cue times respect it', async ({ page }) => {
  test.setTimeout(120_000)
  const path = await longWav(30 * 60)
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto('./')
  await page.getByTestId('file').setInputFiles(path)
  await expect(page.getByTestId('duration')).toHaveText('30:00')
  await page.getByTestId('spoken').selectOption('en')
  await page.getByTestId('target').selectOption('fa')

  // bad input is explained and blocks the run
  await page.getByTestId('range-from').fill('9:99')
  await expect(page.getByTestId('range-error')).toBeVisible()
  await expect(page.getByTestId('make')).toBeDisabled()
  await page.getByTestId('range-from').fill('20:00')
  await page.getByTestId('range-to').fill('10:00')
  await expect(page.getByTestId('range-error')).toContainText('later')
  await page.getByTestId('range-from').fill('10:00')
  await page.getByTestId('range-to').fill('15:00')
  await expect(page.getByTestId('range-note')).toContainText('10:00 to 15:00')
  await expect(page.getByTestId('best-translation')).toHaveCount(0) // no WebGPU here: the big translator is not offered

  await page.getByTestId('make').click()
  await page.getByTestId('confirm-go').click()
  await expect(page.getByTestId('progress-text')).toContainText('of 5:00', { timeout: 30_000 })
  await expect(page.getByTestId('new-file')).toBeVisible({ timeout: 60_000 })

  const log = await page.evaluate(() => window.__mockLog ?? [])
  expect(log[0]).toBe(Math.floor(600 / 26))
  expect(log.at(-1)).toBe(Math.ceil(900 / 26) - 1)
  expect(await page.evaluate(() => window.__mockTranslateCalls)).toBeGreaterThan(5)
  const starts = await page.getByTestId('row').locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value.split(':').reduce((a, x) => a * 60 + Number(x), 0)).filter((_, i) => i % 2 === 0))
  expect(Math.min(...starts)).toBeGreaterThanOrEqual(600)
  expect(Math.max(...starts)).toBeLessThan(900)
  // translation ran in the second worker, alongside transcription
  expect(await page.evaluate(() => window.__nationsubStats?.maxAhead)).toBeGreaterThanOrEqual(2)
  expect(errors).toEqual([])
})

test('Quality: Better by default for Persian and auto-detect, with the hint on Better; Fast for English; a manual choice sticks', async ({ page }) => {
  await page.goto('./')
  const quality = page.getByTestId('quality')
  // spoken language "Auto-detect" (the default): Better is chosen and recommended
  await expect(page.getByTestId('spoken')).toHaveValue('auto')
  await expect(quality).toHaveValue('better')
  await expect(quality.locator('option[value=better]')).toContainText('recommended for Persian')
  await expect(page.getByTestId('better-hint')).toContainText('Better is recommended for Persian')
  // English: Fast, and no recommendation
  await page.getByTestId('spoken').selectOption('en')
  await expect(quality).toHaveValue('fast')
  await expect(page.getByTestId('better-hint')).toHaveCount(0)
  await expect(quality.locator('option[value=better]')).not.toContainText('recommended')
  // French: Better (measured: Fast makes twice the errors), recommended by its own name, not "for Persian"
  await page.getByTestId('spoken').selectOption('fr')
  await expect(quality).toHaveValue('better')
  await expect(quality.locator('option[value=better]')).toContainText('recommended for Français')
  await expect(page.getByTestId('better-hint')).toContainText('Better is recommended for Français')
  await expect(page.getByTestId('weak-language')).toHaveCount(0)
  // Bengali: the page says recognition is still very weak
  await page.getByTestId('spoken').selectOption('bn')
  await expect(page.getByTestId('weak-language')).toContainText('very weak')
  // Persian: Better again
  await page.getByTestId('spoken').selectOption('fa')
  await expect(quality).toHaveValue('better')
  // this test browser has no WebGPU: the page says what the WebGPU model was measured to give for Persian
  await expect(page.getByTestId('webgpu-gain')).toContainText('about 7% of the letters wrong in فارسی, against 19% here')
  await page.getByTestId('spoken').selectOption('en')
  await quality.selectOption('better')
  await expect(page.getByTestId('webgpu-gain')).toHaveCount(0)
  await page.getByTestId('spoken').selectOption('fa')
  // once she chooses by hand, the choice is left alone
  await quality.selectOption('fast')
  await page.getByTestId('spoken').selectOption('en')
  await page.getByTestId('spoken').selectOption('auto')
  await expect(quality).toHaveValue('fast')
})

test.describe('language auto-detection that is not sure', () => {
  const wav = async () => longWav(3 * 60)

  test('shows a prominent "set it by hand" alert; one tap restarts with the right language', async ({ page }) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => { window.__mockUnsure = true })
    await page.goto('./')
    await page.getByTestId('file').setInputFiles(await wav())
    await expect(page.getByTestId('duration')).toBeVisible()
    await page.getByTestId('target').selectOption('it')
    await page.getByTestId('make').click()
    await page.getByTestId('confirm-go').click()
    const alert = page.getByTestId('detect-unsure')
    await expect(alert).toBeVisible()
    await expect(alert).toContainText('Not sure which language')
    await expect(alert).toContainText('best guess: English')
    await expect(alert).not.toContainText('your last choice') // nothing remembered yet
    for (const code of ['en', 'it', 'fa']) await expect(page.getByTestId(`set-lang-${code}`)).toBeVisible()
    // one tap: stop the wrong run, run again with Persian
    await page.getByTestId('set-lang-fa').click()
    await expect(page.getByTestId('new-file')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('view-original')).toContainText('فارسی')
    expect(await page.evaluate(() => localStorage.getItem('nationsub:lastSpoken'))).toBe('fa')
    expect(await page.evaluate(() => window.__mockLog?.[0])).toBe(0) // it started again from the beginning, not from the wrong run's place
  })

  test('uses the last choice instead of a shaky guess, and says so', async ({ page }) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => { window.__mockUnsure = true; localStorage.setItem('nationsub:lastSpoken', 'fa') })
    await page.goto('./')
    await page.getByTestId('file').setInputFiles(await wav())
    await expect(page.getByTestId('duration')).toBeVisible()
    await page.getByTestId('target').selectOption('it')
    await page.getByTestId('make').click()
    await page.getByTestId('confirm-go').click()
    await expect(page.getByTestId('detect-unsure')).toContainText('Using فارسی, your last choice')
    await expect(page.getByTestId('new-file')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('view-original')).toContainText('فارسی') // the run used Persian, not the wrong guess
  })

  test('a sure detection shows no alert and is remembered for next time', async ({ page }) => {
    test.setTimeout(90_000)
    await page.goto('./')
    await page.getByTestId('file').setInputFiles(await wav())
    await expect(page.getByTestId('duration')).toBeVisible()
    await page.getByTestId('target').selectOption('it')
    await page.getByTestId('make').click()
    await page.getByTestId('confirm-go').click()
    await expect(page.getByTestId('new-file')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('detect-unsure')).toHaveCount(0)
    expect(await page.evaluate(() => localStorage.getItem('nationsub:lastSpoken'))).toBe('en')
  })
})
