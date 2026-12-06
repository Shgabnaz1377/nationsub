import { expect, test } from '@playwright/test'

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
  await expect(page.getByTestId('make')).toBeDisabled()

  await page.getByTestId('file').setInputFiles(clip)
  await page.getByTestId('target').selectOption('fa')
  await page.getByTestId('make').click()

  // first run asks before downloading
  await expect(page.getByTestId('confirm')).toBeVisible()
  await expect(page.getByTestId('confirm')).toContainText('whisper-base')
  await page.getByTestId('confirm-go').click()

  await expect(page.getByTestId('progress')).toBeVisible()
  await expect(page.getByTestId('row').first()).toBeVisible({ timeout: 15_000 })

  // Persian rows are right to left
  await expect(page.getByTestId('row-text').first()).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('row-text').first()).toHaveValue(/سلام/)

  // editing a row changes the generated VTT track
  await page.getByTestId('row-text').first().fill('ویرایش شد؟')
  const vtt = await page.evaluate(async () => {
    const src = document.querySelector('track')!.getAttribute('src')!
    return await (await fetch(src)).text()
  })
  expect(vtt).toContain('ویرایش شد؟')
  expect(vtt).toContain('‫')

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
  await expect(page.getByTestId('row').first()).toBeVisible({ timeout: 15_000 })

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
