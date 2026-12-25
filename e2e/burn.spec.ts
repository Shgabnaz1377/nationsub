import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Burn the subtitles into a REAL video (H.264 + AAC in mp4, made with ffmpeg), with the real Mediabunny/WebCodecs
 * path, and look at the frames of the result: white text where a cue is on screen, nothing in the gaps.
 */
const T = (page: Page, id: string) => page.getByTestId(id)
let dir = ''
let film = ''
test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'nationsub-burn-'))
  film = join(dir, 'Black Film.mp4')
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=320x240:r=25:d=12', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', film])
})

/** share of bright pixels in the bottom third of the frame at `t` seconds */
function brightAt(file: string, t: number): number {
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'crop=iw:ih/3:0:ih*2/3,format=gray', '-f', 'rawvideo', '-'])
  let n = 0
  for (const v of raw) if (v > 200) n++
  return n / raw.length
}

test('burn: the subtitles are drawn into a copy of the video, at their times, and the sound is kept', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  // no "Save as" dialog in a test: the new video is built in memory and downloaded
  await page.addInitScript(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker })
  // was the page's font (Vazirmatn bold) ready when each line was drawn, or did the first frames get a fallback font?
  await page.addInitScript(() => {
    const w = window as unknown as { __fontReady: boolean[] }
    w.__fontReady = []
    const fill = OffscreenCanvasRenderingContext2D.prototype.fillText
    OffscreenCanvasRenderingContext2D.prototype.fillText = function (text: string, x: number, y: number, max?: number) {
      if (w.__fontReady.length < 50) w.__fontReady.push(document.fonts.check(this.font, text))
      return max === undefined ? fill.call(this, text, x, y) : fill.call(this, text, x, y, max)
    }
  })
  await page.goto('./')
  await T(page, 'file').setInputFiles(film)
  await expect(T(page, 'duration')).toBeVisible()
  await T(page, 'spoken').selectOption('en')
  await T(page, 'target').selectOption('en')
  await T(page, 'make').click()
  await T(page, 'confirm-go').click()
  await expect(T(page, 'new-file')).toBeVisible({ timeout: 30_000 })
  // the mock makes cues at 0.3–1.8 and 6.3–7.8 s; the first one in Persian (its bold letters are not on the page yet)
  await T(page, 'row-text').first().fill('سلام، خوش آمدید')
  await T(page, 'burn').locator('summary').click()
  await T(page, 'burn-size').selectOption('large')
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 90_000 }), T(page, 'burn-start').click()])
  expect(dl.suggestedFilename()).toMatch(/^Black Film\.en-subtitled\.(mp4|webm)$/)
  const out = join(dir, dl.suggestedFilename())
  await dl.saveAs(out)
  await expect(T(page, 'burn-note')).toContainText('Done')
  const ready = await page.evaluate(() => (window as unknown as { __fontReady: boolean[] }).__fontReady)
  expect(ready.length).toBeGreaterThan(5)
  expect(ready.filter((r) => !r)).toEqual([])
  const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', out]).toString().split('\n').filter(Boolean)
  expect(streams.sort()).toEqual(['audio', 'video'])
  expect(brightAt(film, 1)).toBe(0) // the source is black
  expect(brightAt(out, 1)).toBeGreaterThan(0.002) // cue 1 on screen
  expect(brightAt(out, 4)).toBe(0) // gap: nothing drawn
  expect(brightAt(out, 7)).toBeGreaterThan(0.002) // cue 2
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString())
  expect(dur).toBeGreaterThan(11)
  expect(errors).toEqual([])
})

test('burn is not offered for an audio-only file', async ({ page }) => {
  const wav = join(dir, 'talk.wav')
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=8', wav])
  await page.goto('./')
  await T(page, 'file').setInputFiles(wav)
  await T(page, 'spoken').selectOption('en')
  await T(page, 'target').selectOption('en')
  await T(page, 'make').click()
  await T(page, 'confirm-go').click()
  await expect(T(page, 'new-file')).toBeVisible({ timeout: 30_000 })
  await T(page, 'burn').locator('summary').click()
  await T(page, 'burn-start').click()
  await expect(T(page, 'error')).toContainText('no picture')
})
