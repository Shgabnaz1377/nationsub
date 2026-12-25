import { describe, expect, it } from 'vitest'
import { addCueAfter, bilingualCues, countMatches, deleteCue, EditHistory, mergeWithNext, nextUserId, replaceAll, splitCue, splitText, toPlainText, USER_ID_BASE } from '../src/lib/editOps'
import { parseSubtitles, parseTimestamp, RLE, PDF, toSrt, toVtt } from '../src/lib/subtitles'
import type { Cue } from '../src/lib/segments'

const cue = (id: number, start: number, end: number, text: string, translation?: string): Cue => ({ id, start, end, text, ...(translation !== undefined ? { translation } : {}) })

describe('splitText', () => {
  it('Chinese/Japanese: cut between characters, no space added', () => {
    expect(splitText('你好我很好', 0.4)).toEqual(['你好', '我很好'])
    expect(mergeWithNext([cue(1, 0, 1, '你好'), cue(2, 1, 2, '我很好')], 1)![0]!.text).toBe('你好我很好')
  })
  it('cuts at the word nearest the share, ignoring the line break', () => {
    expect(splitText('one two three four', 0.5)).toEqual(['one two', 'three four'])
    expect(splitText('one two\nthree four', 0.25)).toEqual(['one', 'two three four'])
    expect(splitText('سلام خوبی چطوری', 0.5)).toEqual(['سلام خوبی', 'چطوری'])
  })
  it('does not cut a single word', () => {
    expect(splitText('hello', 0.5)).toEqual(['hello', ''])
    expect(splitText('  ', 0.5)).toEqual(['', ''])
  })
})

describe('splitCue', () => {
  const cues = [cue(1, 0, 4, 'one two three four', 'uno due tre quattro'), cue(2, 5, 6, 'x')]
  it('splits at the given time, text and translation by the same share, new id from the user range', () => {
    const out = splitCue(cues, 1, 1)!
    expect(out.map((c) => [c.id, c.start, c.end, c.text, c.translation])).toEqual([
      [1, 0, 1, 'one', 'uno'],
      [USER_ID_BASE, 1, 4, 'two three four', 'due tre quattro'],
      [2, 5, 6, 'x', undefined],
    ])
  })
  it('splits in the middle when the time is outside the cue or too close to an edge', () => {
    expect(splitCue(cues, 1, 10)![0]!.end).toBe(2)
    expect(splitCue(cues, 1, 0.05)![0]!.end).toBe(2)
  })
  it('refuses a cue too short to split, and unknown ids', () => {
    expect(splitCue([cue(1, 0, 0.3, 'a b')], 1)).toBeNull()
    expect(splitCue(cues, 99)).toBeNull()
  })
  it('does not add a translation where there was none', () => {
    const out = splitCue([cue(1, 0, 2, 'a b')], 1)!
    expect(out.every((c) => !('translation' in c))).toBe(true)
  })
})

describe('mergeWithNext', () => {
  it('joins text, translation and time', () => {
    const out = mergeWithNext([cue(1, 0, 1, 'a', 'A'), cue(2, 1.5, 3, 'b\nc', 'B'), cue(3, 4, 5, 'd')], 1)!
    expect(out).toEqual([cue(1, 0, 3, 'a b c', 'A B'), cue(3, 4, 5, 'd')])
  })
  it('keeps a missing translation from turning into "undefined"', () => {
    const out = mergeWithNext([cue(1, 0, 1, 'a'), cue(2, 1, 2, 'b', 'B')], 1)!
    expect(out[0]!.translation).toBe('B')
  })
  it('refuses the last cue and a pending next cue', () => {
    expect(mergeWithNext([cue(1, 0, 1, 'a')], 1)).toBeNull()
    expect(mergeWithNext([cue(1, 0, 1, 'a'), { ...cue(2, 1, 2, 'b'), pending: true }], 1)).toBeNull()
  })
})

describe('addCueAfter / deleteCue', () => {
  it('puts a cue in the gap after the selected one, up to 2 s', () => {
    const { cues, id } = addCueAfter([cue(1, 0, 1, 'a'), cue(2, 5, 6, 'b')], 1)
    expect(cues.map((c) => [c.id, c.start, c.end])).toEqual([[1, 0, 1], [id, 1, 3], [2, 5, 6]])
    expect(id).toBe(USER_ID_BASE)
  })
  it('fits a short gap', () => {
    const { cues } = addCueAfter([cue(1, 0, 1, 'a'), cue(2, 1.6, 2, 'b')], 1)
    expect(cues[1]!.end).toBe(1.6)
  })
  it('without room it takes the second half of the selected cue', () => {
    const { cues } = addCueAfter([cue(1, 0, 2, 'a'), cue(2, 2, 3, 'b')], 1)
    expect(cues.map((c) => [c.start, c.end])).toEqual([[0, 1], [1, 2], [2, 3]])
  })
  it('at the start of an empty list, with an empty translation when the list is translated', () => {
    expect(addCueAfter([], null).cues).toEqual([{ id: USER_ID_BASE, start: 0, end: 2, text: '' }])
    expect(addCueAfter([cue(1, 3, 4, 'a', 'A')], null).cues[0]).toEqual({ id: USER_ID_BASE, start: 0, end: 2, text: '', translation: '' })
  })
  it('deletes by id', () => {
    expect(deleteCue([cue(1, 0, 1, 'a'), cue(2, 1, 2, 'b')], 1)).toEqual([cue(2, 1, 2, 'b')])
    expect(deleteCue([], 1)).toBeNull()
  })
  it('hand-made ids keep counting up and never fall into the run\'s own range', () => {
    expect(nextUserId([cue(5, 0, 1, '')])).toBe(USER_ID_BASE)
    expect(nextUserId([cue(USER_ID_BASE + 4, 0, 1, '')])).toBe(USER_ID_BASE + 5)
  })
})

describe('find and replace', () => {
  it('counts and replaces case-insensitively by default, literally', () => {
    expect(countMatches(['Ali and ali', 'ALI'], 'ali')).toBe(3)
    expect(replaceAll('Ali and ali', 'ali', 'Alì $1')).toBe('Alì $1 and Alì $1')
    expect(countMatches(['a.b axb'], 'a.b')).toBe(1)
  })
  it('case-sensitive and whole-word options, also for Persian', () => {
    expect(countMatches(['Ali ali'], 'ali', { caseSensitive: true })).toBe(1)
    expect(countMatches(['Alice Ali'], 'Ali', { wholeWord: true })).toBe(1)
    expect(countMatches(['علیرضا و علی'], 'علی', { wholeWord: true })).toBe(1)
    expect(countMatches(['می‌رود رود'], 'رود', { wholeWord: true })).toBe(1)
    expect(replaceAll('علیرضا و علی', 'علی', 'Ali', { wholeWord: true })).toBe('علیرضا و Ali')
  })
  it('an empty query matches nothing', () => {
    expect(countMatches(['abc'], '')).toBe(0)
    expect(replaceAll('abc', '', 'x')).toBe('abc')
  })
})

describe('EditHistory', () => {
  it('undoes and redoes whole snapshots; a new change clears redo', () => {
    const h = new EditHistory()
    let cur = [cue(1, 0, 1, 'a')]
    h.record(cur); cur = [cue(1, 0, 1, 'b')]
    h.record(cur); cur = [cue(1, 0, 1, 'c')]
    cur = h.undo(cur)!; expect(cur[0]!.text).toBe('b')
    cur = h.undo(cur)!; expect(cur[0]!.text).toBe('a')
    expect(h.undo(cur)).toBeNull()
    cur = h.redo(cur)!; expect(cur[0]!.text).toBe('b')
    h.record(cur)
    expect(h.canRedo).toBe(false)
  })
  it('keeps at most `limit` steps and skips identical snapshots', () => {
    const h = new EditHistory(2)
    h.record([cue(1, 0, 1, 'a')]); h.record([cue(1, 0, 1, 'a')]); h.record([cue(1, 0, 1, 'b')]); h.record([cue(1, 0, 1, 'c')])
    let cur: Cue[] = []
    cur = h.undo(cur)!; expect(cur[0]!.text).toBe('c')
    cur = h.undo(cur)!; expect(cur[0]!.text).toBe('b')
    expect(h.undo(cur)).toBeNull()
  })
})

describe('exports', () => {
  it('plain text: one cue per line', () => {
    expect(toPlainText([cue(1, 0, 1, 'a\nb'), cue(2, 1, 2, ' '), cue(3, 2, 3, 'c')])).toBe('a b\nc\n')
  })
  it('both languages: original on top, translation under it, each line with its own direction', () => {
    const both = bilingualCues([cue(1, 0, 1, 'سلام\nخوبی؟', 'Hi, how are you?'), cue(2, 1, 2, 'x')])
    expect(both.map((c) => c.text)).toEqual(['سلام خوبی؟\nHi, how are you?', 'x'])
    expect(toSrt(both, 'auto')).toBe(`1\n00:00:00,000 --> 00:00:01,000\n${RLE}سلام خوبی؟${PDF}\nHi, how are you?\n\n2\n00:00:01,000 --> 00:00:02,000\nx\n`)
  })
})

describe('parseSubtitles', () => {
  it('reads SRT, with CRLF, a BOM, markup and direction marks', () => {
    const srt = '\ufeff1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Hello</i>\r\nthere\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\n\u202bسلام؟\u202c\r\n'
    expect(parseSubtitles(srt)).toEqual({ cues: [cue(1, 1, 2.5, 'Hello\nthere'), cue(2, 3, 4, 'سلام؟')], skipped: 0 })
  })
  it('reads VTT with a header, NOTE, STYLE, cue ids, settings and short times', () => {
    const vtt = 'WEBVTT - x\n\nNOTE made by hand\n\nSTYLE\n::cue { color: red }\n\nintro\n00:01.000 --> 00:02.000 align:start line:0\n<v Bob>Hi {\\an8}\n\n00:00:00.500 --> 00:00:00.900\nFirst\n'
    expect(parseSubtitles(vtt).cues).toEqual([cue(1, 0.5, 0.9, 'First'), cue(2, 1, 2, 'Hi')])
  })
  it('round-trips what NationSub writes', () => {
    const cues = [cue(1, 1, 2, 'سلام\nچطوری؟'), cue(2, 2.5, 3.25, 'عدد ۱۲')]
    expect(parseSubtitles(toSrt(cues, true)).cues).toEqual(cues)
    expect(parseSubtitles(toVtt(cues, true, 'Machine-generated')).cues).toEqual(cues)
  })
  it('skips and counts broken blocks; keeps the words of a backwards cue', () => {
    const r = parseSubtitles('1\n00:00:02,000 --> 00:00:01,000\nbackwards\n\n2\nnot a time\ntext\n\n3\n00:00:03,000 --> 00:00:04,000\nok\n')
    expect(r.cues.map((c) => c.text)).toEqual(['backwards', 'ok'])
    expect(r.skipped).toBe(1)
    expect(r.repaired).toBe(1)
  })
  it('timestamps', () => {
    expect(parseTimestamp('01:02:03,456')).toBeCloseTo(3723.456)
    expect(parseTimestamp('1:02:03.4')).toBeCloseTo(3723.4)
    expect(parseTimestamp('02:03')).toBe(123)
    expect(parseTimestamp('00:61:00,000')).toBeNull()
    expect(parseTimestamp('abc')).toBeNull()
  })
})

describe('Persian search finds the word however it was typed', () => {
  const texts = ['من میخواهم بروم', 'من می خواهم بروم', 'من می‌خواهم بروم', 'علي آمد', 'كتاب']
  it('with or without a space or a non-joiner, Arabic or Persian yeh and kaf', () => {
    expect(countMatches(texts, 'می‌خواهم')).toBe(3)
    expect(countMatches(texts, 'میخواهم')).toBe(2) // the invisible non-joiner may be there or not; a space is visible
    expect(countMatches(texts, 'می خواهم')).toBe(3)
    expect(countMatches(texts, 'علی')).toBe(1)
    expect(countMatches(texts, 'کتاب')).toBe(1)
  })
  it('replace writes the replacement as typed', () => {
    expect(replaceAll('علي و علی', 'علی', 'رضا')).toBe('رضا و رضا')
    expect(replaceAll('می خواهم', 'می‌خواهم', 'می‌روم')).toBe('می‌روم')
  })
  it('whole word still stops at a non-joiner and at other letters', () => {
    expect(countMatches(['علیرضا', 'علی رضا'], 'علی', { wholeWord: true })).toBe(1)
    expect(countMatches(['می‌خواهم'], 'می', { wholeWord: true })).toBe(0)
  })
  it('Latin searches are unchanged', () => {
    expect(countMatches(['a.b', 'axb'], 'a.b')).toBe(1)
  })
})
