import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { longWav } from './helpers'

const T = (page: Page, id: string) => page.getByTestId(id)
const srt = [
  '1', '00:00:01,000 --> 00:00:03,000', 'سلام، حالت چطوره؟', '',
  '2', '00:00:04,000 --> 00:00:06,500', '\u202bخیلی ممنون، خوبم.\u202c', 'تو چطوری؟', '',
  '3', '00:00:07,000 --> 00:00:09,000', '<i>بریم خونه.</i>', '',
].join('\r\n')
const subs = { name: 'Film.fa.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(srt, 'utf8') }
const texts = (page: Page) => T(page, 'row-text').evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value))

test('open a Persian .srt without a video: fix it, translate it on this computer, download it', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('./')
  await T(page, 'open-subs').setInputFiles(subs)
  await expect(T(page, 'import-panel')).toBeVisible()
  await expect(T(page, 'notice')).toContainText('3 subtitles opened')
  await expect(T(page, 'import-lang')).toHaveValue('fa') // guessed from the script
  await expect(T(page, 'import-target')).toHaveValue('en')
  await expect(T(page, 'video')).toHaveCount(0) // no video yet
  expect(await texts(page)).toEqual(['سلام، حالت چطوره؟', 'خیلی ممنون، خوبم.\nتو چطوری؟', 'بریم خونه.'])
  await expect(T(page, 'row-text').first()).toHaveAttribute('dir', 'rtl')

  // the editing tools work on it
  await expect(T(page, 'edit-bar')).toBeVisible()
  await T(page, 'row-text').nth(2).fill('بریم خونه دیگه.')

  // translate on this computer (mock translator)
  await expect(T(page, 'translate-here-note')).toContainText('downloads about')
  await T(page, 'translate-here').click()
  await expect(T(page, 'notice')).toContainText('3 lines translated', { timeout: 15_000 })
  await expect(T(page, 'view-translated')).toHaveCount(0) // the switch lives under the player, which needs a video…
  const tr = await texts(page)
  expect(tr.every((x) => x.startsWith('Hello again'))).toBe(true)
  expect(tr[2]).toContain('بریم خونه دیگه') // the edit was translated, not the file's line

  // downloads: named after the film, in the shown language, no "speech recognition" claim
  const [dl] = await Promise.all([page.waitForEvent('download'), T(page, 'dl-vtt').click()])
  expect(dl.suggestedFilename()).toBe('Film.en.vtt')
  const vtt = readFileSync((await dl.path())!, 'utf8')
  expect(vtt).toContain('NOTE Machine-translated by NationSub')
  expect(vtt).not.toContain('speech recognition')

  // the video can be added afterwards to watch them
  await T(page, 'import-video').setInputFiles(await longWav(12))
  await expect(T(page, 'video')).toBeVisible()
  await expect(T(page, 'view-translated')).toBeVisible()
  expect(errors).toEqual([])
})

test('edits of an opened file are kept: opening it again brings them back, or the file as it is', async ({ page }) => {
  await page.goto('./')
  await T(page, 'open-subs').setInputFiles(subs)
  await T(page, 'row-text').first().fill('سلام دوباره')
  await page.waitForTimeout(1800) // edits are saved 1.5 s after the last change
  await page.reload()
  await T(page, 'open-subs').setInputFiles(subs)
  await expect(T(page, 'notice')).toContainText('earlier edits')
  expect((await texts(page))[0]).toBe('سلام دوباره')
  await T(page, 'import-fresh').click()
  expect((await texts(page))[0]).toBe('سلام، حالت چطوره؟')
  await T(page, 'undo').click()
  expect((await texts(page))[0]).toBe('سلام دوباره')
})

test('a subtitle file dropped on the video box is opened as subtitles; an empty one gets a plain message', async ({ page }) => {
  await page.goto('./')
  await T(page, 'file').setInputFiles({ name: 'empty.srt', mimeType: 'text/plain', buffer: Buffer.from('nothing here') })
  await expect(T(page, 'error')).toContainText('No subtitles were found')
  await T(page, 'file').setInputFiles({ name: 'English.vtt', mimeType: 'text/vtt', buffer: Buffer.from('WEBVTT\n\n00:01.000 --> 00:02.000\nWhat are you doing here?\n\n00:03.000 --> 00:04.000\nI told you that this is not my car.\n') })
  await expect(T(page, 'import-lang')).toHaveValue('en')
  await expect(T(page, 'import-target')).not.toHaveValue('en')
})

test('an old Persian .srt in Windows-1256 opens with the right letters', async ({ page }) => {
  await page.goto('./')
  // "سلام، حالت چطوره؟" and "مرسي، خوبم" saved by an old Windows program (Windows-1256, not UTF-8)
  const cp1256 = [49, 13, 10, 48, 48, 58, 48, 48, 58, 48, 49, 44, 48, 48, 48, 32, 45, 45, 62, 32, 48, 48, 58, 48, 48, 58, 48, 51, 44, 48, 48, 48, 13, 10, 211, 225, 199, 227, 161, 32, 205, 199, 225, 202, 32, 141, 216, 230, 209, 229, 191, 13, 10, 13, 10, 50, 13, 10, 48, 48, 58, 48, 48, 58, 48, 52, 44, 48, 48, 48, 32, 45, 45, 62, 32, 48, 48, 58, 48, 48, 58, 48, 54, 44, 48, 48, 48, 13, 10, 227, 209, 211, 237, 161, 32, 206, 230, 200, 227, 13, 10]
  await T(page, 'open-subs').setInputFiles({ name: 'Old.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(cp1256) })
  await expect(T(page, 'notice')).toContainText('2 subtitles opened')
  await expect(T(page, 'notice')).toContainText('windows-1256')
  await expect(T(page, 'import-lang')).toHaveValue('fa')
  expect(await texts(page)).toEqual(['سلام، حالت چطوره؟', 'مرسی، خوبم']) // Arabic ي turned into Persian ی
})

test('an .ass file opens without its style codes', async ({ page }) => {
  await page.goto('./')
  const ass = '[Script Info]\nTitle: x\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\i1}Ciao{\\i0}, come stai?\\NBene.\n'
  await T(page, 'open-subs').setInputFiles({ name: 'Film.it.ass', mimeType: 'text/plain', buffer: Buffer.from(ass, 'utf8') })
  await expect(T(page, 'notice')).toContainText('1 subtitles opened')
  await expect(T(page, 'notice')).not.toContainText('encoding')
  expect(await texts(page)).toEqual(['Ciao, come stai?\nBene.'])
})

test('Fix timing: removes the overlap and makes a short cue long enough to read, and Undo brings it back', async ({ page }) => {
  await page.goto('./')
  const messy = [
    '1', '00:00:01,000 --> 00:00:05,000', 'The first line runs into the next one.', '',
    '2', '00:00:04,000 --> 00:00:04,300', 'Far too short to read on screen.', '',
    '3', '00:00:20,000 --> 00:00:22,000', 'Fine.', '',
  ].join('\n')
  await T(page, 'open-subs').setInputFiles({ name: 'Messy.en.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(messy, 'utf8') })
  await expect(T(page, 'notice')).toContainText('3 subtitles opened')
  const times = () => T(page, 'row').evaluateAll((rows) => rows.map((r) => [...r.querySelectorAll('.times input')].map((i) => (i as HTMLInputElement).value.split(':').reduce((a, x) => a * 60 + Number(x), 0))))
  await T(page, 'sync-tools').locator('summary').click()
  await T(page, 'fix-timing').click()
  await expect(T(page, 'sync-note')).toContainText('cues retimed')
  const [a, b, c] = await times()
  expect(a![1]).toBeLessThanOrEqual(b![0]! - 0.08) // a gap, no overlap
  expect(b![1]! - b![0]!).toBeGreaterThanOrEqual(1) // at least 1 s
  expect(b![1]! - b![0]!).toBeGreaterThanOrEqual(26 / 17 - 0.01) // 26 letters at 17 a second
  expect(c).toEqual([20, 22]) // a fine cue is left alone
  // once fixed, a second press changes nothing
  await T(page, 'fix-timing').click()
  await expect(T(page, 'sync-note')).toContainText('nothing changed')
  await T(page, 'undo').click()
  expect(await times()).toEqual([[1, 5], [4, 4.3], [20, 22]])
})

test('a long film (2,000 lines): an edit far down the list, its check and Undo all reach the downloaded file', async ({ page }) => {
  const f = (x: number) => `${String(Math.floor(x / 3600)).padStart(2, '0')}:${String(Math.floor(x / 60) % 60).padStart(2, '0')}:${String(x % 60).padStart(2, '0')},000`
  let srt = ''
  for (let i = 0; i < 2000; i++) srt += `${i + 1}\n${f(i * 3)} --> ${f(i * 3 + 2)}\nLine number ${i + 1} of the film.\n\n`
  await page.goto('./')
  await T(page, 'open-subs').setInputFiles({ name: 'Long.en.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(srt) })
  // 2,000 rows take a moment on a busy test machine
  await expect(T(page, 'row')).toHaveCount(2000, { timeout: 30_000 })
  await expect(T(page, 'notice')).toContainText('2000 subtitles opened')
  await expect(T(page, 'row-check')).toHaveCount(0)
  const row = T(page, 'row-text').nth(1499)
  await row.scrollIntoViewIfNeeded()
  // far too much text for 2 seconds: the row is flagged at once
  await row.fill('This line is now much too long to be read in only two seconds by anybody at all.')
  await expect(T(page, 'row-check')).toHaveCount(1)
  const save = async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), T(page, 'dl-srt').click()])
    return readFileSync((await dl.path())!, 'utf8')
  }
  expect(await save()).toContain('1500\n01:14:57,000 --> 01:14:59,000\nThis line is now much too long')
  await expect(T(page, 'row').nth(1499).locator('.times input').first()).toHaveValue('1:14:57') // not 4497
  await T(page, 'undo').click()
  await expect(row).toHaveValue('Line number 1500 of the film.')
  await expect(T(page, 'row-check')).toHaveCount(0)
  expect(await save()).toContain('1500\n01:14:57,000 --> 01:14:59,000\nLine number 1500 of the film.')
})

test('typing a time: an end before the start is not taken, a start past the end takes the end along', async ({ page }) => {
  await page.goto('./')
  await T(page, 'open-subs').setInputFiles({ name: 'T.en.srt', mimeType: 'application/x-subrip', buffer: Buffer.from('1\n00:00:05,000 --> 00:00:06,000\nOne line here.\n\n2\n00:00:20,000 --> 00:00:22,000\nAnother line.\n') })
  await expect(T(page, 'row')).toHaveCount(2)
  const times = () => T(page, 'row').evaluateAll((rows) => rows.map((r) => [...r.querySelectorAll('.times input')].map((i) => (i as HTMLInputElement).value.split(':').reduce((a, x) => a * 60 + Number(x), 0))))
  const end = T(page, 'row').first().locator('.times input').nth(1)
  await end.fill('3')
  await end.press('Enter')
  await expect.poll(times).toEqual([[5, 6], [20, 22]])
  const start = T(page, 'row').first().locator('.times input').first()
  await start.fill('8')
  await start.press('Enter')
  await expect.poll(times).toEqual([[8, 9], [20, 22]])
  // times read as a clock; typed as a clock, as plain seconds, or with Persian digits
  await expect(start).toHaveValue('0:08')
  await end.fill('0:09.25')
  await end.press('Enter')
  await expect(end).toHaveValue('0:09.25')
  await start.fill('۸٫۵')
  await start.press('Enter')
  await expect(start).toHaveValue('0:08.5')
  await end.fill('nine')
  await end.press('Enter')
  await expect(end).toHaveValue('0:09.25') // not a time: put back
  await T(page, 'row').nth(1).locator('.times input').first().fill('75')
  await T(page, 'row').nth(1).locator('.times input').first().press('Enter')
  await expect(T(page, 'row').nth(1).locator('.times input').first()).toHaveValue('1:15')
  // Up / Down step by 0.1 s, with Shift by 1 s, like the number box did
  await start.press('ArrowUp')
  await expect(start).toHaveValue('0:08.6')
  await start.press('Shift+ArrowDown')
  await expect(start).toHaveValue('0:07.6')
  // presses in a row are one Undo step
  await T(page, 'undo').click()
  await expect(start).toHaveValue('0:08.5')
})

test('Fix line breaks re-wraps lines that are too long, flags what still is, and Undo brings them back', async ({ page }) => {
  const long = 'This sentence was typed on one single line that is far too wide for a screen'
  const huge = Array(14).fill('word').join(' ') + ' ' + Array(14).fill('more').join(' ')
  const srt = `1\n00:00:01,000 --> 00:00:06,000\n${long}\n\n2\n00:00:07,000 --> 00:00:12,000\nFine\n\n3\n00:00:13,000 --> 00:00:19,000\n${huge}\n`
  await page.goto('./')
  await T(page, 'open-subs').setInputFiles({ name: 'Wide.en.srt', mimeType: 'application/x-subrip', buffer: Buffer.from(srt) })
  await expect(T(page, 'row')).toHaveCount(3)
  await expect(T(page, 'row-check')).toHaveCount(2)
  await expect(T(page, 'row-check').first()).toContainText('lines too long')
  await T(page, 'sync-tools').locator('summary').click()
  await T(page, 'fix-lines').click()
  await expect(T(page, 'sync-note')).toContainText('2 cues re-wrapped. Still too long for 2 lines: 1')
  const first = await T(page, 'row-text').nth(0).inputValue()
  expect(first.split('\n')).toHaveLength(2)
  expect(first.replace('\n', ' ')).toBe(long)
  await expect(T(page, 'row-text').nth(1)).toHaveValue('Fine')
  await expect(T(page, 'row-check')).toHaveCount(1)
  await T(page, 'undo').click()
  await expect(T(page, 'row-text').nth(0)).toHaveValue(long)
})
