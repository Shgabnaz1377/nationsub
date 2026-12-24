import { expect, test, type Page } from '@playwright/test'
import { longWav } from './helpers'

/** Mock worker: a line every 6 s ([t, t+2] from Whisper), the speech detector hears [t+0.3, t+1.8]. */
const T = (page: Page, id: string) => page.getByTestId(id)
let film = ''
test.beforeAll(async () => {
  film = await longWav(60)
})

async function run(page: Page) {
  await page.goto('./')
  await T(page, 'file').setInputFiles(film)
  await expect(T(page, 'duration')).toBeVisible()
  await T(page, 'spoken').selectOption('en')
  await T(page, 'target').selectOption('en')
  await T(page, 'make').click()
  await expect(T(page, 'confirm')).toBeVisible()
  // the speech detector is listed in the dialog (it downloads with the first run)
  await expect(T(page, 'vad-model')).toContainText('onnx-community/silero-vad')
  await expect(T(page, 'vad-model')).toContainText('2.2 MB')
  await T(page, 'confirm-go').click()
  await expect(T(page, 'new-file')).toBeVisible({ timeout: 30_000 })
}
const times = (page: Page) => T(page, 'row').evaluateAll((els) => els.map((e) => Array.from(e.querySelectorAll('input')).map((i) => (i as HTMLInputElement).value.split(':').reduce((a, x) => a * 60 + Number(x), 0))))

test('cues start where the speech detector heard speech, and the subtitle rules hold', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await run(page)
  const t = await times(page)
  expect(t[0]).toEqual([0.3, 1.8]) // Whisper said 0-2; speech is 0.3-1.8
  expect(t[1]![0]).toBeCloseTo(6.3, 3)
  for (let i = 1; i < t.length; i++) expect(t[i]![0]!).toBeGreaterThanOrEqual(t[i - 1]![1]! + 0.083 - 1e-6)
  for (const [s, e] of t) expect(e! - s!).toBeGreaterThanOrEqual(1 - 1e-6)
  expect(await page.evaluate(() => document.documentElement.dataset.vad)).toBe('onnx-community/silero-vad')
  expect(errors).toEqual([])
})

test('timing tools: shift all, shift from a cue, two-point sync and the [ ] keys', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await run(page)
  const before = await times(page)
  await T(page, 'sync-tools').locator('summary').click()
  await expect(T(page, 'shift-from')).toBeDisabled() // nothing selected yet

  await T(page, 'shift-ms').fill('-200')
  await T(page, 'shift-all').click()
  let now = await times(page)
  now.forEach((c, i) => expect(c[0]).toBeCloseTo(Math.max(0, before[i]![0]! - 0.2), 3))

  await T(page, 'row').nth(2).click()
  await expect(T(page, 'sync-selected')).toContainText('3')
  await T(page, 'shift-ms').fill('1000')
  await T(page, 'shift-from').click()
  now = await times(page)
  expect(now[1]![0]).toBeCloseTo(before[1]![0]! - 0.2, 3)
  expect(now[2]![0]).toBeCloseTo(before[2]![0]! + 0.8, 3)

  // two-point sync: the first cue should start at +0.5 s, the last one at +1.5 s → every cue on that line
  const v = page.getByTestId('video')
  const seekTo = (s: number) => v.evaluate((el, s) => { (el as HTMLVideoElement).currentTime = s }, s)
  const n = now.length
  const a = now[0]!
  const late = n - 3 // the video is 60 s long: keep the corrected time inside it
  const b = now[late]!
  await T(page, 'row').nth(0).click()
  await seekTo(a[0]! + 0.5)
  await expect(T(page, 'sync-mark')).toBeEnabled()
  await T(page, 'sync-mark').click()
  await T(page, 'row').nth(late).click()
  await seekTo(b[0]! + 1.5)
  await T(page, 'sync-mark').click()
  await expect(T(page, 'sync-point')).toHaveCount(2)
  await T(page, 'sync-apply').click()
  await expect(T(page, 'sync-note')).toBeVisible()
  const after = await times(page)
  expect(after[0]![0]).toBeCloseTo(a[0]! + 0.5, 1)
  expect(after[late]![0]).toBeCloseTo(b[0]! + 1.5, 1)

  // [ sets the start of the selected cue to the video time (not while typing in a field)
  await T(page, 'row').nth(3).click()
  const target = after[3]![0]! + 0.25
  await seekTo(target)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('[')
  expect((await times(page))[3]![0]).toBeCloseTo(target, 1)
  expect(errors).toEqual([])
})

test('cues to check: flagged rows, a filter that shows only them, and the machine-made note in .vtt', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => { window.__mockNoSpeechLine = true })
  await run(page)
  const all = await T(page, 'row').count()
  await expect(T(page, 'only-check')).toBeVisible()
  const flagged = await T(page, 'row-check').count()
  expect(flagged).toBeGreaterThan(0)
  expect(flagged).toBeLessThan(all)
  await expect(T(page, 'row-check').first()).toContainText('no speech heard here')
  await T(page, 'only-check').check()
  await expect(T(page, 'row')).toHaveCount(flagged)
  await T(page, 'only-check').uncheck()
  await expect(T(page, 'row')).toHaveCount(all)

  const vtt = async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), T(page, 'dl-vtt').click()])
    const s = await dl.createReadStream()
    let out = ''
    for await (const ch of s) out += ch
    return out
  }
  expect(await vtt()).toMatch(/^WEBVTT\n\nNOTE Machine-generated by NationSub v\d+\.\d+\.\d+ \(speech recognition\), not reviewed by a person\.\n\n1\n/)
  await T(page, 'settings').click()
  await T(page, 'mark-machine').uncheck()
  expect(await vtt()).toMatch(/^WEBVTT\n\n1\n/)
  expect(errors).toEqual([])
})
