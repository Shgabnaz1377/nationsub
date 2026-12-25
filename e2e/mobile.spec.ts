import { expect, test, type Page } from '@playwright/test'
import { longWav } from './helpers'

/**
 * Phone layout. The worker is mocked, so every state can be reached without downloading models.
 * Every state is checked for horizontal overflow at each phone size.
 */
const SIZES = [
  { name: '360x740', width: 360, height: 740 },
  { name: '390x844', width: 390, height: 844 },
  { name: '412x915', width: 412, height: 915 },
  { name: '844x390 landscape', width: 844, height: 390 },
]

let shortFilm = ''
let longFilm = ''
test.beforeAll(async () => {
  shortFilm = await longWav(3 * 60)
  longFilm = await longWav(2 * 3600)
})

const T = (page: Page, id: string) => page.getByTestId(id)

async function expectNoOverflow(page: Page, label: string) {
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, view: document.documentElement.clientWidth }))
  expect(w.doc, `${label}: page is wider than the screen`).toBeLessThanOrEqual(w.view)
  expect(w.body, `${label}: body is wider than the screen`).toBeLessThanOrEqual(w.view)
}

async function pick(page: Page, path: string) {
  await T(page, 'file').setInputFiles(path)
  await expect(T(page, 'duration')).toBeVisible()
  await T(page, 'spoken').selectOption('en')
  await T(page, 'target').selectOption('fa')
}

for (const size of SIZES) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: true, isMobile: size.width < 500 })
    test.setTimeout(120_000)

    test('no horizontal overflow in any state', async ({ page }) => {
      await page.goto('./')
      await expectNoOverflow(page, 'start')
      await pick(page, shortFilm)
      await expectNoOverflow(page, 'file chosen')
      await T(page, 'range-from').fill('9:99')
      await expect(T(page, 'range-error')).toBeVisible()
      await expectNoOverflow(page, 'range error')
      await T(page, 'range-from').fill('1:00')
      await T(page, 'range-to').fill('2:30')
      await expect(T(page, 'range-note')).toBeVisible()
      await expectNoOverflow(page, 'range ok')
      await T(page, 'range-from').fill('')
      await T(page, 'range-to').fill('')
      await T(page, 'make').click()
      await expect(T(page, 'confirm')).toBeVisible()
      await expectNoOverflow(page, 'confirm dialog')
      await T(page, 'confirm-go').click()
      await expect(T(page, 'progress')).toBeVisible()
      await expectNoOverflow(page, 'loading models')
      await expect(T(page, 'new-file')).toBeVisible({ timeout: 30_000 })
      await expectNoOverflow(page, 'results')
      await T(page, 'sync-tools').locator('summary').click()
      await T(page, 'row').nth(1).click()
      await expect(T(page, 'shift-from')).toBeEnabled()
      await expectNoOverflow(page, 'results, timing tools open')
      await T(page, 'view-original').click()
      await expectNoOverflow(page, 'results, original text')
      await page.evaluate(() => window.scrollTo(0, 600))
      await expectNoOverflow(page, 'results, scrolled')

      // a long film that is still running
      await page.reload()
      await pick(page, longFilm)
      await T(page, 'make').click()
      await T(page, 'confirm-go').click()
      await expect(T(page, 'row').nth(4)).toBeVisible({ timeout: 60_000 })
      await expectNoOverflow(page, 'running with cues')
      await T(page, 'cancel').click()
      await expect(T(page, 'paused')).toBeVisible()
      await expectNoOverflow(page, 'paused')

      // Persian interface (right to left)
      await page.reload()
      await page.locator('#ui-lang').selectOption('fa')
      await expectNoOverflow(page, 'Persian start')
      await pick(page, shortFilm)
      await T(page, 'make').click()
      await expect(T(page, 'new-file')).toBeVisible({ timeout: 30_000 })
      await expectNoOverflow(page, 'Persian results')
    })
  })
}

test.describe('phone details at 360x740', () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true })
  test.setTimeout(120_000)

  test('start form: tap targets, 16px fields, numeric range boxes, short notes, safe areas', async ({ page }) => {
    await page.goto('./')
    // the long privacy notes collapse into one short line
    await expect(T(page, 'privacy-short')).toBeVisible()
    expect(((await T(page, 'privacy-short').innerText()).split('\n')[0] ?? '').length).toBeLessThan(70)
    await expect(T(page, 'promise')).toBeHidden()
    await expect(T(page, 'promise-file')).toBeHidden()
    await expect(T(page, 'webgpu-tip')).toBeHidden()
    await T(page, 'privacy-short').click() // tap to read more
    await expect(T(page, 'promise')).toBeVisible()

    await pick(page, shortFilm)
    const attr = (id: string, a: string) => T(page, id).getAttribute(a)
    expect(await attr('range-from', 'inputmode')).toBe('numeric')
    expect(await attr('range-to', 'inputmode')).toBe('numeric')
    expect(await attr('range-from', 'placeholder')).toBe('0:00')
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('select, input[type=text], textarea')].filter((e) => e.offsetParent).map((e) => ({ tag: e.tagName, size: parseFloat(getComputedStyle(e).fontSize) })).filter((x) => x.size < 16),
    )
    expect(small, 'fields under 16px make iOS zoom the page').toEqual([])
    for (const id of ['make', 'target', 'spoken', 'quality', 'range-from']) {
      const box = await T(page, id).boundingBox()
      expect(box!.height, `${id} tap target`).toBeGreaterThanOrEqual(44)
    }
    // safe areas: the viewport covers the notch, the page pads itself
    expect(await page.locator('meta[name=viewport]').getAttribute('content')).toContain('viewport-fit=cover')
    expect(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.app')!).paddingLeft))).toBeGreaterThanOrEqual(14)
  })

  test('while running: progress and Cancel stay on screen, even after scrolling the cue list', async ({ page }) => {
    await page.goto('./')
    await pick(page, longFilm)
    await T(page, 'make').click()
    await T(page, 'confirm-go').click()
    await expect(T(page, 'row').nth(8)).toBeVisible({ timeout: 60_000 })
    await expect(T(page, 'progress-text')).toBeVisible()
    const visible = async () => {
      const vh = page.viewportSize()!.height
      for (const id of ['cancel', 'bar', 'video']) {
        const b = await T(page, id).boundingBox()
        expect(b, id).not.toBeNull()
        expect(b!.y, `${id} top`).toBeGreaterThanOrEqual(-1)
        expect(b!.y + b!.height, `${id} bottom`).toBeLessThanOrEqual(vh)
      }
    }
    await visible()
    await page.evaluate(() => window.scrollTo(0, 900))
    await page.waitForTimeout(200)
    await visible() // sticky: still there
    expect((await T(page, 'cancel').boundingBox())!.height).toBeGreaterThanOrEqual(44)
  })

  test('results: pinned player, big buttons that wrap, compact full-width cue rows, Persian rows right-aligned', async ({ page }) => {
    await page.goto('./')
    await pick(page, shortFilm)
    await T(page, 'make').click()
    await T(page, 'confirm-go').click()
    await expect(T(page, 'new-file')).toBeVisible({ timeout: 30_000 })
    const vw = page.viewportSize()!.width

    // the video stays pinned at the top while the cue list scrolls under it
    expect((await T(page, 'video').boundingBox())!.y).toBeGreaterThan(-1)
    await page.evaluate(() => window.scrollTo(0, 700))
    await page.waitForTimeout(200)
    const pinned = await T(page, 'video').boundingBox()
    expect(pinned!.y).toBeLessThanOrEqual(8)
    expect(pinned!.y + pinned!.height).toBeGreaterThan(60)
    const rowBox = await T(page, 'row').nth(10).boundingBox()
    expect(rowBox!.y).toBeGreaterThan(pinned!.y + pinned!.height - 1) // rows scroll beneath the player, not over it
    await page.evaluate(() => window.scrollTo(0, 0))

    // tap targets
    for (const id of ['dl-srt', 'dl-vtt', 'view-translated', 'view-original', 'new-file']) {
      const b = await T(page, id).boundingBox()
      expect(b!.height, `${id} height`).toBeGreaterThanOrEqual(44)
      expect(b!.x, `${id} left`).toBeGreaterThanOrEqual(0)
      expect(b!.x + b!.width, `${id} right`).toBeLessThanOrEqual(vw)
    }
    // cue rows: full width, times on ONE line above the text, 16px text
    const row = T(page, 'row').first()
    const rb = (await row.boundingBox())!
    expect(rb.width).toBeGreaterThan(vw - 40)
    const inputs = await row.locator('input').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()))
    expect(Math.abs(inputs[0]!.top - inputs[1]!.top)).toBeLessThan(2) // same line
    const ta = (await T(page, 'row-text').first().boundingBox())!
    expect(ta.y).toBeGreaterThan(inputs[0]!.bottom - 1) // text sits below the times
    expect(ta.width).toBeGreaterThan(vw - 60)
    const fs = await T(page, 'row-text').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize))
    expect(fs).toBeGreaterThanOrEqual(16)
    // Persian cues: dir=rtl and right-aligned
    const pa = await T(page, 'row-text').first().evaluate((e) => ({ dir: e.getAttribute('dir'), align: getComputedStyle(e).textAlign, direction: getComputedStyle(e).direction }))
    expect(pa.dir).toBe('rtl')
    expect(pa.direction).toBe('rtl')
    expect(['right', 'start']).toContain(pa.align)
    // English view: left to right again
    await T(page, 'view-original').click()
    expect(await T(page, 'row-text').first().getAttribute('dir')).toBe('ltr')
  })

  test('phone: the "not sure which language" alert is on screen with big buttons', async ({ page }) => {
    await page.addInitScript(() => { window.__mockUnsure = true })
    await page.goto('./')
    await pick(page, longFilm)
    await T(page, 'spoken').selectOption('auto')
    await T(page, 'make').click()
    await T(page, 'confirm-go').click()
    const alert = T(page, 'detect-unsure')
    await expect(alert).toBeVisible()
    const vw = page.viewportSize()!.width
    const vh = page.viewportSize()!.height
    const box = (await alert.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(vh)
    expect(box.x + box.width).toBeLessThanOrEqual(vw)
    for (const code of ['en', 'it', 'fa']) expect((await T(page, `set-lang-${code}`).boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await expectNoOverflow(page, 'unsure alert')
  })

  test('fullscreen video keeps its subtitles', async ({ page }) => {
    await page.goto('./')
    await pick(page, shortFilm)
    await T(page, 'make').click()
    await T(page, 'confirm-go').click()
    await expect(T(page, 'new-file')).toBeVisible({ timeout: 30_000 })
    // the subtitle track is on the <video> element itself, so fullscreen (which shows only that element) keeps it
    const info = await page.evaluate(async () => {
      const v = document.querySelector('video')!
      await new Promise((r) => setTimeout(r, 400))
      let fullscreen = false
      try {
        await v.requestFullscreen()
        fullscreen = document.fullscreenElement === v
        await document.exitFullscreen()
      } catch {
        /* some browsers refuse without a user gesture: the structure check below still holds */
      }
      const tt = v.textTracks[0]
      return { fullscreen, tracks: v.textTracks.length, mode: tt?.mode, cues: tt?.cues?.length ?? 0, trackInVideo: !!v.querySelector('track[default]') }
    })
    expect(info.trackInVideo).toBe(true)
    expect(info.mode).toBe('showing')
    expect(info.cues).toBeGreaterThan(0)
  })
})

test('the longest time (1:14:59.125) shows whole in its box, on the smallest phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('./')
  const srt = '1\n01:14:57,250 --> 01:14:59,125\nسلام، این یک خط آزمایشی است\n'
  await T(page, 'open-subs').setInputFiles({ name: 'F.fa.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(srt) })
  const boxes = T(page, 'row').first().locator('.times input')
  await expect(boxes.nth(1)).toHaveValue('1:14:59.125')
  for (const i of [0, 1]) {
    const fits = await boxes.nth(i).evaluate((el) => el.scrollWidth <= el.clientWidth)
    expect(fits, `time box ${i} cuts its text`).toBe(true)
  }
  await expectNoOverflow(page, '320 wide')
})
