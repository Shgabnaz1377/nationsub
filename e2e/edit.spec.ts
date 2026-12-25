import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { longWav } from './helpers'

/** Mock worker: a line every 6 s; Persian speech translated to English. */
const T = (page: Page, id: string) => page.getByTestId(id)
let film = ''
test.beforeAll(async () => {
  film = await longWav(40)
})

async function run(page: Page, spoken = 'en', target = 'en') {
  await page.goto('./')
  await T(page, 'file').setInputFiles(film)
  await expect(T(page, 'duration')).toBeVisible()
  await T(page, 'spoken').selectOption(spoken)
  await T(page, 'target').selectOption(target)
  await T(page, 'make').click()
  await T(page, 'confirm-go').click()
  await expect(T(page, 'new-file')).toBeVisible({ timeout: 30_000 })
}
const texts = (page: Page) => T(page, 'row-text').evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value))
const times = (page: Page) => T(page, 'row').evaluateAll((els) => els.map((e) => Array.from(e.querySelectorAll('input')).map((i) => (i as HTMLInputElement).value.split(':').reduce((a, x) => a * 60 + Number(x), 0))))

test('split, merge, add, delete, and undo/redo of each (buttons and Ctrl+Z)', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await run(page)
  await expect(T(page, 'edit-bar')).toBeVisible()
  await expect(T(page, 'undo')).toBeDisabled()
  await expect(T(page, 'split')).toBeDisabled() // nothing selected
  const start = await texts(page)
  const n = start.length

  // split the first cue (the video is at 0, outside it: split in the middle)
  await T(page, 'row').first().click()
  await T(page, 'split').click()
  await expect(T(page, 'row')).toHaveCount(n + 1)
  const [a, b] = (await times(page)).slice(0, 2)
  expect(a![1]).toBeCloseTo(b![0]!, 3)
  const split = await texts(page)
  expect((split[0] + ' ' + split[1]).replace(/\s+/g, ' ').trim()).toBe(start[0]!.replace(/\s+/g, ' ').trim())

  // merge them back
  await T(page, 'row').first().click()
  await T(page, 'merge').click()
  await expect(T(page, 'row')).toHaveCount(n)
  expect((await texts(page))[0]!.replace(/\s+/g, ' ')).toBe(start[0]!.replace(/\s+/g, ' '))

  // add an empty cue after the first and type into it
  await T(page, 'add').click()
  await expect(T(page, 'row')).toHaveCount(n + 1)
  await expect(T(page, 'row-text').nth(1)).toBeFocused()
  await page.keyboard.type('A new line')
  expect((await texts(page))[1]).toBe('A new line')

  // delete it
  await T(page, 'row').nth(1).click()
  await T(page, 'delete').click()
  await expect(T(page, 'row')).toHaveCount(n)

  // undo: the deleted line comes back with its text, then the typing goes, then the add, ...
  await T(page, 'undo').click()
  await expect(T(page, 'row')).toHaveCount(n + 1)
  expect((await texts(page))[1]).toBe('A new line')
  await page.locator('body').click({ position: { x: 2, y: 2 } }) // focus out of any text box
  await page.keyboard.press('Control+z')
  expect((await texts(page))[1]).toBe('')
  await page.keyboard.press('Control+z')
  await expect(T(page, 'row')).toHaveCount(n)
  await page.keyboard.press('Control+Shift+z')
  await expect(T(page, 'row')).toHaveCount(n + 1)
  await T(page, 'redo').click()
  expect((await texts(page))[1]).toBe('A new line')

  // the player track follows the list
  const vtt = await page.evaluate(async () => (await fetch(document.querySelector('track')!.getAttribute('src')!)).text())
  await expect.poll(async () => page.evaluate(async () => (await fetch(document.querySelector('track')!.getAttribute('src')!)).text())).toContain('A new line')
  expect(vtt).toBeTruthy()
  expect(errors).toEqual([])
})

test('find and replace in the language shown, with whole words; Undo brings it back', async ({ page }) => {
  await run(page)
  const before = await texts(page)
  const word = before[0]!.split(/\s+/)[0]!
  await T(page, 'find').locator('summary').click()
  await T(page, 'find-text').fill(word)
  await expect(T(page, 'find-count')).toContainText(/\d+ found/)
  const n = before.join(' ').split(word).length - 1
  await expect(T(page, 'replace-all')).toContainText(`(${n})`)
  await T(page, 'replace-text').fill('ZZZ')
  await T(page, 'replace-all').click()
  await expect(T(page, 'find-count')).toContainText(`${n} replaced`)
  const after = await texts(page)
  expect(after.join(' ')).not.toContain(word)
  expect(after.join(' ')).toContain('ZZZ')
  await T(page, 'undo').click()
  expect(await texts(page)).toEqual(before)

  // find next selects and focuses the row
  await T(page, 'find-next').click()
  await expect(T(page, 'row').first()).toHaveClass(/selected/)
})

test('more downloads: both languages in one file (each line with its direction) and plain text', async ({ page }) => {
  await run(page, 'en', 'fa')
  await T(page, 'more-downloads').locator('summary').click()
  const [dl] = await Promise.all([page.waitForEvent('download'), T(page, 'dl-both-srt').click()])
  expect(dl.suggestedFilename()).toBe('Long Film.en-fa.srt')
  const srt = readFileSync((await dl.path())!, 'utf8')
  const first = srt.split('\n\n')[0]!.split('\n')
  expect(first[2]).toMatch(/^Hello/) // English line, untouched
  expect(first[3]!.startsWith('\u202b')).toBe(true) // Persian line, right to left
  const [dl2] = await Promise.all([page.waitForEvent('download'), T(page, 'dl-txt').click()])
  expect(dl2.suggestedFilename()).toBe('Long Film.fa.txt')
  const txt = readFileSync((await dl2.path())!, 'utf8')
  expect(txt.split('\n').filter(Boolean).length).toBe((await T(page, 'row').count()))
})

test('keys while typing: Alt+Down/Up move between cues and the video follows; Alt+P plays', async ({ page }) => {
  await run(page)
  await T(page, 'row-text').first().click()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(T(page, 'row').nth(1)).toHaveClass(/selected/)
  await expect(T(page, 'row-text').nth(1)).toBeFocused()
  const start = (await times(page))[1]![0]!
  expect(await page.evaluate(() => document.querySelector('video')!.currentTime)).toBeCloseTo(start, 1)
  await page.keyboard.press('Alt+ArrowUp')
  await expect(T(page, 'row-text').first()).toBeFocused()
  await page.keyboard.press('Alt+p')
  await expect.poll(() => page.evaluate(() => !document.querySelector('video')!.paused)).toBe(true)
  await page.keyboard.press('Alt+p')
  await expect.poll(() => page.evaluate(() => document.querySelector('video')!.paused)).toBe(true)
})

test('Alt+Down in a time box moves to the next cue and leaves the time alone', async ({ page }) => {
  await run(page)
  const before = await times(page)
  await T(page, 'row').first().locator('.times input').first().click()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(T(page, 'row').nth(1)).toHaveClass(/selected/)
  expect(await times(page)).toEqual(before)
})

test('auto-detect says Hindi: one tap starts again in Urdu (they sound almost the same)', async ({ page }) => {
  await page.addInitScript(() => { (window as unknown as { __mockDetect: string }).__mockDetect = 'hi' })
  await page.goto('./')
  await T(page, 'file').setInputFiles(film)
  await T(page, 'target').selectOption('en')
  await T(page, 'make').click()
  await T(page, 'confirm-go').click()
  await expect(T(page, 'new-file')).toBeVisible({ timeout: 30_000 })
  await expect(T(page, 'detected-after')).toContainText('हिन्दी')
  await T(page, 'confused-after-ur').click()
  await expect(T(page, 'new-file')).toBeVisible({ timeout: 30_000 })
  await expect(T(page, 'view-original')).toContainText('اردو')
  await T(page, 'new-file').click()
  await expect(T(page, 'spoken')).toHaveValue('ur')
})

test('Ctrl+F opens the page Find box and puts the cursor in it; a second Ctrl+F is left to the browser', async ({ page }) => {
  await run(page)
  await expect(T(page, 'find')).not.toHaveAttribute('open', '')
  await page.locator('body').click({ position: { x: 2, y: 2 } })
  await page.keyboard.press('Control+f')
  await expect(T(page, 'find')).toHaveAttribute('open', '')
  await expect(T(page, 'find-text')).toBeFocused()
  await page.keyboard.type('zz')
  // inside the box, the same keys are not taken again (the browser's own find stays reachable)
  const taken = await T(page, 'find-text').evaluate((el) => {
    const e = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true })
    el.dispatchEvent(e)
    return e.defaultPrevented
  })
  expect(taken).toBe(false)
  await expect(T(page, 'find-text')).toHaveValue('zz')
})

test('each text box says its language, so spell check, fonts and screen readers use the right one', async ({ page }) => {
  await run(page, 'fa', 'it')
  await T(page, 'view-original').click()
  await expect(T(page, 'row-text').first()).toHaveAttribute('lang', 'fa')
  await expect(T(page, 'row-text').first()).toHaveAttribute('dir', 'rtl')
  await T(page, 'view-translated').click()
  await expect(T(page, 'row-text').first()).toHaveAttribute('lang', 'it')
  await expect(T(page, 'row-text').first()).toHaveAttribute('dir', 'ltr')
  // the page itself stays in the language of its menus
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en')
})
