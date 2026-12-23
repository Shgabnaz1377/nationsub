import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { longWav } from './helpers'

/** Automatic accessibility checks (axe-core, WCAG 2.x A and AA) on the start screen and the editor, in English and Persian. */
const T = (page: Page, id: string) => page.getByTestId(id)
const check = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return r.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(' ')} (${v.help})`)
}

for (const [lang, scheme] of [['en', 'light'], ['fa', 'light'], ['en', 'dark']] as const) {
  test(`no WCAG A/AA violations on the start screen and in the editor (${lang}, ${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.addInitScript((l) => localStorage.setItem('nationsub:ui', l), lang)
    await page.goto('./')
    expect(await check(page)).toEqual([])
    await T(page, 'file').setInputFiles(await longWav(20))
    await T(page, 'spoken').selectOption('en')
    await T(page, 'target').selectOption('fa')
    await T(page, 'make').click()
    await T(page, 'confirm-go').click()
    await expect(T(page, 'new-file')).toBeVisible({ timeout: 30_000 })
    await T(page, 'row').first().click()
    await T(page, 'more-downloads').locator('summary').click()
    await T(page, 'find').locator('summary').click()
    await T(page, 'sync-tools').locator('summary').click()
    expect(await check(page)).toEqual([])
  })
}

test('no WCAG A/AA violations with an opened subtitle file (fa)', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nationsub:ui', 'fa'))
  await page.goto('./')
  const srt = '1\n00:00:01,000 --> 00:00:03,000\nسلام، حالت چطوره؟\n\n2\n00:00:04,000 --> 00:00:04,300\nخیلی کوتاه\n'
  await T(page, 'open-subs').setInputFiles({ name: 'Film.fa.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(srt, 'utf8') })
  await expect(T(page, 'import-panel')).toBeVisible()
  await T(page, 'sync-tools').locator('summary').click()
  await T(page, 'fix-timing').click()
  expect(await check(page)).toEqual([])
})
