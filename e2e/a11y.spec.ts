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
    expect(await check(page)).toEqual([])
  })
}
