import { expect, test, type Page } from '@playwright/test'
import { longWav } from './helpers'

const T = (page: Page, id: string) => page.getByTestId(id)
let film = ''
test.beforeAll(async () => {
  film = await longWav(30)
})

for (const width of [360, 1280]) {
  test(`AI translation is recommended for Persian → English but stays OFF until the user turns it on (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('./')
    await T(page, 'file').setInputFiles(film)
    await expect(T(page, 'duration')).toBeVisible()
    await T(page, 'spoken').selectOption('fa')
    await T(page, 'target').selectOption('en')
    await expect(T(page, 'ai-recommended')).toBeVisible()
    await expect(T(page, 'ai-choice')).toContainText('Only the subtitle text is sent')
    await expect(T(page, 'ai-toggle')).not.toBeChecked()
    // nothing about a key or consent until it is turned on
    await expect(T(page, 'ai-key')).toHaveCount(0)
    const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, view: document.documentElement.clientWidth }))
    expect(w.doc).toBeLessThanOrEqual(w.view)
    await T(page, 'ai-toggle').check()
    await expect(T(page, 'ai-consent-box')).not.toBeChecked()
    await expect(T(page, 'ai-choice')).toHaveCount(0)
    // other language pairs: the box is there, without the recommendation
    await T(page, 'ai-toggle').uncheck()
    await T(page, 'spoken').selectOption('en')
    await T(page, 'target').selectOption('it')
    await expect(T(page, 'ai')).toBeVisible()
    await expect(T(page, 'ai-recommended')).toHaveCount(0)
  })
}
