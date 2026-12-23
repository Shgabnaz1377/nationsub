import { expect, test } from '@playwright/test'
import { longWav } from './helpers'

/** After one visit the page opens and works with no network at all (public/sw.js); models have their own cache. */
test('the page opens and reads a file offline after the first visit', async ({ page, context }) => {
  await page.goto('./')
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  // first visit: open a file once, so the file reader (loaded on use) is kept too
  await page.reload()
  await page.getByTestId('file').setInputFiles(await longWav(5))
  await expect(page.getByTestId('duration')).toBeVisible()

  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('h1')).toBeVisible()
  await expect(page.getByTestId('version')).toHaveText(/NationSub v/)
  await page.getByTestId('file').setInputFiles(await longWav(7))
  await expect(page.getByTestId('duration')).toHaveText('0:07')
  await context.setOffline(false)
})
