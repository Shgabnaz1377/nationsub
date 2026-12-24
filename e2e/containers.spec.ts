import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { longWav } from './helpers'

/**
 * REAL container files (AAC in mp4, Opus in mkv) with a From/To range, decoded by the real WebCodecs path.
 * Only the speech model is mocked. The film is 20 minutes: 100 s of silence, then a tone ("voices") to the end.
 */
let dir = ''
test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'nationsub-film-'))
  const filter = '[0:a][1:a]concat=n=2:v=0:a=1[o]'
  const inputs = ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=100', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=1100']
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...inputs, '-filter_complex', filter, '-map', '[o]', '-c:a', 'aac', '-b:a', '64k', join(dir, 'film.mp4')])
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...inputs, '-filter_complex', filter, '-map', '[o]', '-c:a', 'libopus', '-ac', '2', join(dir, 'film.mkv')])
})

const T = (page: Page, id: string) => page.getByTestId(id)

async function run(page: Page, file: string, range?: [string, string], duration = '20:00') {
  await page.goto('./')
  await T(page, 'file').setInputFiles(file)
  await expect(T(page, 'duration')).toHaveText(duration)
  await T(page, 'spoken').selectOption('fa')
  await T(page, 'target').selectOption('fa')
  if (range) {
    await T(page, 'range-from').fill(range[0])
    await T(page, 'range-to').fill(range[1])
  }
  await T(page, 'make').click()
  await T(page, 'confirm-go').click()
  await expect(T(page, 'new-file').or(T(page, 'error'))).toBeVisible({ timeout: 90_000 })
}
const log = (page: Page) => page.evaluate(() => window.__mockLog ?? [])
const starts = (page: Page) => T(page, 'row').locator('input').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value.split(':').reduce((a, x) => a * 60 + Number(x), 0)).filter((_, i) => i % 2 === 0))

for (const [name, file] of [['mp4 (AAC)', 'film.mp4'], ['mkv (Opus)', 'film.mkv']] as const) {
  test.describe(name, () => {
    test.setTimeout(120_000)

    test('whole film: the silent start is skipped, speech windows give cues', async ({ page }) => {
      await run(page, join(dir, file))
      await expect(T(page, 'row').first()).toBeVisible()
      expect((await log(page))[0]).toBe(3) // windows 0-2 are silence; window 3 (76-106 s) is the first with sound
      expect(await T(page, 'row').count()).toBeGreaterThan(100)
    })

    test('From 2:40 To 15:00 (the case from the field): cues appear, all inside the range', async ({ page }) => {
      await run(page, join(dir, file), ['2:40', '15:00'])
      await expect(T(page, 'error')).toHaveCount(0)
      const l = await log(page)
      expect(l[0]).toBe(6)
      expect(l.at(-1)).toBe(34)
      const s = await starts(page)
      expect(s.length).toBeGreaterThan(50)
      expect(Math.min(...s)).toBeGreaterThanOrEqual(160)
      expect(Math.max(...s)).toBeLessThan(900)
    })

    test('a range that is only silence says so, with the reason (not a bare "no speech")', async ({ page }) => {
      await run(page, join(dir, file), ['0:10', '1:15'])
      const msg = await T(page, 'error').innerText()
      expect(msg).toContain('No speech was found between 0:10 and 1:15')
      expect(msg).toMatch(/All \d+ pieces are silent/)
      expect(await log(page)).toEqual([]) // nothing was sent to the speech model
    })
  })
}

test.describe('"no speech" is only ever shown for real silence', () => {
  test.setTimeout(90_000)

  test('speech model returns no text: the message counts what happened', async ({ page }) => {
    await page.addInitScript(() => { window.__mockEmpty = true })
    await run(page, await longWav(3 * 60), undefined, '3:00')
    const msg = await T(page, 'error').innerText()
    expect(msg).toContain('No speech was found in this file.')
    expect(msg).toMatch(/\(\d+ pieces checked: 0 silent, \d+ with no text\.\)/)
  })

  test('a worker error is shown instead of "no speech"', async ({ page }) => {
    await page.addInitScript(() => { window.__mockEmpty = true; window.__mockWorkerError = 'WebGPU device lost' })
    await run(page, await longWav(3 * 60), undefined, '3:00')
    const msg = await T(page, 'error').innerText()
    expect(msg).toContain('WebGPU device lost')
    expect(msg).not.toContain('No speech')
  })
})

test.describe('the translator cannot start next to the speech model (std::bad_alloc in the field)', () => {
  test.setTimeout(120_000)

  test('English still arrives on every line: transcribe, release the speech model, translate', async ({ page }) => {
    await page.addInitScript(() => { window.__mockTranslatorNeedsRoom = true })
    await page.goto('./')
    await T(page, 'file').setInputFiles(await longWav(4 * 60))
    await expect(T(page, 'duration')).toHaveText('4:00')
    await T(page, 'spoken').selectOption('fa')
    await T(page, 'target').selectOption('it')
    await T(page, 'make').click()
    await T(page, 'confirm-go').click()
    await expect(T(page, 'new-file')).toBeVisible({ timeout: 90_000 })
    // every cue has its translation, none empty
    await T(page, 'view-translated').click()
    const texts = await T(page, 'row-text').evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value))
    expect(texts.length).toBeGreaterThan(20)
    expect(texts.filter((x) => !x.trim())).toEqual([])
    // the order of events: refused once, the speech model released, then translations
    const ev = await page.evaluate(() => window.__mockEvents ?? [])
    expect(ev.filter((e) => e === 'translate refused')).toHaveLength(1)
    expect(ev.indexOf('speech released')).toBeGreaterThan(ev.indexOf('translate refused'))
    expect(ev.indexOf('translate ok')).toBeGreaterThan(ev.indexOf('speech released'))
    // and it was said out loud, not hidden
    await expect(T(page, 'notice')).toBeVisible()
    // what failed is remembered, so next time the heavy WebGPU translator is not tried (and re-downloaded)
    expect(await page.evaluate(() => localStorage.getItem('nationsub:avoidTranslators'))).toContain('nllbWebgpu')
  })

  test('if no translator can start at all, the real error is shown (not "no speech") and the Persian stays', async ({ page }) => {
    await page.addInitScript(() => { window.__mockTranslatorDead = true })
    await page.goto('./')
    await T(page, 'file').setInputFiles(await longWav(3 * 60))
    await expect(T(page, 'duration')).toHaveText('3:00')
    await T(page, 'spoken').selectOption('fa')
    await T(page, 'target').selectOption('it')
    await T(page, 'make').click()
    await T(page, 'confirm-go').click()
    await expect(T(page, 'error')).toBeVisible({ timeout: 90_000 })
    const msg = await T(page, 'error').innerText()
    expect(msg).toContain('std::bad_alloc')
    expect(msg).not.toContain('No speech')
    expect(await T(page, 'row').count()).toBeGreaterThan(5) // the transcript is kept and shown
  })
})
