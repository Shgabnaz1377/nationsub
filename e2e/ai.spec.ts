import { expect, test } from '@playwright/test'

/** 3 seconds of a 440 Hz tone as a 16-bit mono WAV. */
function wav(seconds = 60): Buffer {
  const rate = 16000, n = rate * seconds
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), 44 + i * 2)
  return buf
}

test('AI translation: opt-in with consent, own key kept in the browser, only text sent, forget key', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await page.getByTestId('file').setInputFiles({ name: 'Clip.wav', mimeType: 'audio/wav', buffer: wav() })
  await page.getByTestId('spoken').selectOption('en')
  await page.getByTestId('target').selectOption('it')

  // off by default; the consent text appears only when it is turned on
  await expect(page.getByTestId('ai-toggle')).not.toBeChecked()
  await expect(page.getByTestId('ai-consent')).toBeHidden()
  await page.getByTestId('ai-toggle').check()
  await expect(page.getByTestId('ai-consent')).toContainText('Your video and its sound are never sent')
  await expect(page.getByTestId('best-translation')).toBeHidden()

  // no key, no consent: it says what is missing
  await page.getByTestId('make').click()
  await expect(page.getByTestId('error')).toContainText('Paste your API key')
  await page.getByTestId('ai-key').fill('test-key-123')
  await page.getByTestId('make').click()
  await expect(page.getByTestId('error')).toContainText('Tick the box')
  await page.getByTestId('ai-consent-box').check()
  expect(await page.evaluate(() => localStorage.getItem('nationsub:aiKey'))).toBe('test-key-123')

  await page.getByTestId('names').locator('summary').click()
  await page.getByTestId('names-text').fill('علی = Ali')

  await page.getByTestId('make').click()
  await expect(page.getByTestId('confirm')).toBeVisible()
  await expect(page.getByTestId('ai-no-download')).toBeVisible()
  await expect(page.getByTestId('confirm')).not.toContainText('nllb')
  await page.getByTestId('confirm-go').click()
  await expect(page.getByTestId('keep-front')).toBeVisible()

  await expect(page.getByTestId('new-file')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('row-text').first()).toHaveValue(/^AI: Hello/)
  const sent = await page.evaluate(() => window.__mockAiRequests ?? [])
  expect(sent.length).toBeGreaterThan(0)
  expect(sent.join('\n')).toContain('علی = Ali')
  expect(sent.join('\n')).not.toMatch(/data:|base64|blob:/)
  // the on-device translator was never asked
  expect(await page.evaluate(() => window.__mockTranslateCalls ?? 0)).toBe(0)

  // forget the key
  await page.getByTestId('new-file').click()
  await page.getByTestId('ai-forget').click()
  await expect(page.getByTestId('notice')).toContainText('removed')
  expect(await page.evaluate(() => localStorage.getItem('nationsub:aiKey'))).toBeNull()
  await expect(page.getByTestId('ai-key')).toHaveValue('')
  expect(errors).toEqual([])
})

async function setUpAi(page: import('@playwright/test').Page) {
  await page.goto('./')
  await page.getByTestId('file').setInputFiles({ name: 'Clip.wav', mimeType: 'audio/wav', buffer: wav() })
  await page.getByTestId('spoken').selectOption('en')
  await page.getByTestId('target').selectOption('it')
  await page.getByTestId('ai-toggle').check()
  await page.getByTestId('ai-key').fill('test-key-123')
  await page.getByTestId('ai-consent-box').check()
}

test('AI translation v1.4.1: Google overloaded (503) -> short retries -> next model, and the estimate is shown', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await setUpAi(page)
  await expect(page.getByTestId('ai-model')).toHaveValue('gemini-flash-latest')
  await expect(page.getByTestId('ai-estimate')).toContainText(/About 1 requests? to Google Gemini/)
  await expect(page.getByTestId('ai-estimate')).toContainText('20 a day')
  await page.evaluate(() => { window.__mockAiFail = { 'gemini-flash-latest': 503 } })
  await page.getByTestId('make').click()
  await expect(page.getByTestId('confirm-ai-estimate')).toBeVisible()
  await page.getByTestId('confirm-go').click()
  await expect(page.getByTestId('new-file')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('row-text').first()).toHaveValue(/^AI \(gemini-flash-lite-latest\): Hello/)
  expect(new Set(await page.evaluate(() => window.__mockAiModels ?? []))).toEqual(new Set(['gemini-flash-lite-latest']))
  await expect(page.getByTestId('notice')).toBeHidden()
  expect(errors).toEqual([])
})

test('AI translation v1.4.1: daily limit stops with a plain reason; "Translate again with AI" finishes it without Whisper', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await setUpAi(page)
  await page.evaluate(() => { window.__mockAiFail = { '*': 'daily' } })
  await page.getByTestId('make').click()
  await page.getByTestId('confirm-go').click()
  await expect(page.getByTestId('new-file')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('notice')).toContainText('Today’s free limit for gemini-flash-latest is used up')
  await expect(page.getByTestId('notice')).toContainText('Everything translated so far is kept')
  const rows = await page.getByTestId('row').count()
  expect(rows).toBeGreaterThan(0)
  await expect(page.getByTestId('ai-again')).toContainText(`${rows} lines without a translation`)
  const windowsBefore = await page.evaluate(() => window.__nationsubStats?.windows ?? 0)

  // the next day / another model: translate the transcript that exists
  await page.evaluate(() => { window.__mockAiFail = {}; window.__mockAiRequests = [] })
  await page.getByTestId('ai-again').click()
  await expect(page.getByTestId('ai-again-panel')).toBeVisible()
  await expect(page.getByTestId('ai-again-missing')).toBeChecked()
  await expect(page.getByTestId('ai-again-estimate')).toContainText(`About 1 requests to Google Gemini for ${rows} lines`)
  await page.getByTestId('ai-again-model').fill('gemini-flash-lite-latest')
  await page.getByTestId('ai-again-start').click()
  await expect(page.getByTestId('notice')).toContainText('AI translation finished with gemini-flash-lite-latest', { timeout: 15_000 })
  await expect(page.getByTestId('row-text').first()).toHaveValue(/^AI: Hello/)
  await expect(page.getByTestId('ai-again')).not.toContainText('without a translation')
  // Whisper did not run again
  expect(await page.evaluate(() => window.__nationsubStats?.windows ?? 0)).toBe(windowsBefore)
  expect(errors).toEqual([])
})
