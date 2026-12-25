import { describe, expect, it } from 'vitest'
import { PDF, RLE, downloadName, cueClock, formatTimestamp, parseClock, parseSubtitles, subtitleBaseName, rtlLines, toSrt, toVtt } from '../src/lib/subtitles'
import type { Cue } from '../src/lib/segments'

const cues: Cue[] = [
  { id: 1, start: 0, end: 2.5, text: 'Hello there' },
  { id: 2, start: 3661.007, end: 3665, text: 'Second\ncue' },
]

describe('timestamps', () => {
  it('formats SRT with comma and VTT with dot', () => {
    expect(formatTimestamp(0, ',')).toBe('00:00:00,000')
    expect(formatTimestamp(3661.007, ',')).toBe('01:01:01,007')
    expect(formatTimestamp(3661.007, '.')).toBe('01:01:01.007')
  })
  it('rounds milliseconds and never goes negative', () => {
    expect(formatTimestamp(1.9996, ',')).toBe('00:00:02,000')
    expect(formatTimestamp(-3, ',')).toBe('00:00:00,000')
  })
})

describe('SRT / VTT', () => {
  it('writes numbered SRT blocks', () => {
    expect(toSrt(cues)).toBe(
      '1\n00:00:00,000 --> 00:00:02,500\nHello there\n\n2\n01:01:01,007 --> 01:01:05,000\nSecond\ncue\n',
    )
  })
  it('writes VTT with header', () => {
    const v = toVtt(cues)
    expect(v.startsWith('WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.500\nHello there')).toBe(true)
    expect(v).toContain('01:01:01.007 --> 01:01:05.000')
  })
})

describe('Persian RTL marks', () => {
  const question = 'اسم شما چیست؟'
  const ascii = 'ساعت 10:30 شروع می‌شود?'
  it('wraps every line in RLE…PDF', () => {
    expect(rtlLines('الف\nب')).toBe(`${RLE}الف${PDF}\n${RLE}ب${PDF}`)
  })
  it('keeps the trailing question mark inside the embedding', () => {
    const out = rtlLines(ascii)
    expect(out.startsWith(RLE)).toBe(true)
    expect(out.endsWith('?' + PDF)).toBe(true)
    expect(rtlLines(question).endsWith('؟' + PDF)).toBe(true)
  })
  it('keeps numbers inside the embedding', () => {
    expect(rtlLines(ascii)).toContain('10:30')
  })
  it('applies marks in SRT and VTT only when rtl is on', () => {
    const fa: Cue[] = [{ id: 1, start: 0, end: 2, text: ascii }]
    expect(toSrt(fa, true)).toContain(RLE + ascii + PDF)
    expect(toVtt(fa, true)).toContain(RLE + ascii + PDF)
    expect(toSrt(fa, false)).not.toContain(RLE)
  })
})

describe('download name', () => {
  it('is <video name>.<lang>.<ext>', () => {
    expect(downloadName('My Clip.final.mp4', 'fa', 'srt')).toBe('My Clip.final.fa.srt')
    expect(downloadName('clip', 'it', 'vtt')).toBe('clip.it.vtt')
  })
  it('strips unsafe characters', () => {
    expect(downloadName('a/b:c?.mp4', 'en', 'srt')).toBe('a_b_c_.en.srt')
  })
})

describe('cue text that would break a file', () => {
  const cues = [
    { id: 1, start: 1, end: 2, text: 'one\n\ntwo' },
    { id: 2, start: 3, end: 4, text: 'a --> b' },
    { id: 3, start: 5, end: 6, text: '  \n ' },
    { id: 4, start: 7, end: 8, text: '42' },
  ]
  it.each([['srt', toSrt(cues)], ['vtt', toVtt(cues)]])('%s: a blank line or an arrow in the text loses nothing, empty cues are left out', (_, out) => {
    const back = parseSubtitles(out)
    expect(back.skipped).toBe(0)
    expect(back.cues.map((c) => c.text)).toEqual(['one\ntwo', 'a → b', '42'])
    expect(back.cues.map((c) => c.start)).toEqual([1, 3, 7])
  })
  it('numbers the cues of the file without gaps', () => {
    expect(toSrt(cues)).toMatch(/^1\n[\s\S]*\n\n2\n[\s\S]*\n\n3\n00:00:07,000/)
  })
})

describe('subtitleBaseName', () => {
  const isLang = (c: string) => ['en', 'fa', 'it', 'pt'].includes(c)
  it('takes a language tag off', () => {
    expect(subtitleBaseName('Film.fa.srt', isLang)).toBe('Film')
    expect(subtitleBaseName('Film.eng.srt', isLang)).toBe('Film')
    expect(subtitleBaseName('Film.pt-BR.vtt', isLang)).toBe('Film')
    expect(subtitleBaseName('Film.per.ass', isLang)).toBe('Film')
  })
  it('keeps the rest of the name', () => {
    expect(subtitleBaseName('Film.2020.WEB.srt', isLang)).toBe('Film.2020.WEB')
    expect(subtitleBaseName('Film.HDR.srt', isLang)).toBe('Film.HDR')
    expect(subtitleBaseName('Film.srt', isLang)).toBe('Film')
  })
})

describe('times in the editor', () => {
  it('cueClock: minutes:seconds under an hour, hours after, trailing zeros dropped', () => {
    expect(cueClock(0)).toBe('0:00')
    expect(cueClock(4.5)).toBe('0:04.5')
    expect(cueClock(723.25)).toBe('12:03.25')
    expect(cueClock(4497)).toBe('1:14:57')
    expect(cueClock(3600.001)).toBe('1:00:00.001')
    expect(cueClock(59.9996)).toBe('1:00')
  })
  it('parseClock reads a clock, plain seconds, a comma, and Persian or Arabic digits', () => {
    expect(parseClock('1:14:57.5')).toBe(4497.5)
    expect(parseClock('74:57,5')).toBe(4497.5)
    expect(parseClock('4497.5')).toBe(4497.5)
    expect(parseClock(' 75 ')).toBe(75)
    expect(parseClock('۱:۰۲:۰۳٫۲۵')).toBe(3723.25)
    expect(parseClock('٧٥')).toBe(75)
    expect(parseClock('0:09.1234')).toBe(9.123)
    for (const bad of ['', 'nine', '-3', '1:60', '1:61:00', '1::2', '1.2.3', 'Infinity']) expect(parseClock(bad)).toBeNull()
  })
  it('every time survives a round trip through the box', () => {
    for (let i = 0; i < 2000; i++) {
      const t = Math.round(Math.random() * 20000 * 1000) / 1000
      expect(parseClock(cueClock(t))).toBe(t)
    }
  })
})

describe('files saved without the blank line between cues', () => {
  it('each "start --> end" line starts its own cue, and the number before it is dropped', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,000\nHello\n2\n00:00:03,000 --> 00:00:04,000\nWorld\nsecond line\n3\n00:00:05,000 --> 00:00:06,000\nEnd\n'
    const { cues, skipped } = parseSubtitles(srt)
    expect(skipped).toBe(0)
    expect(cues.map((c) => [c.start, c.end, c.text])).toEqual([[1, 2, 'Hello'], [3, 4, 'World\nsecond line'], [5, 6, 'End']])
  })
  it('a number that is the last word of a cue is kept when no time follows it', () => {
    expect(parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\nThe answer is\n42\n').cues[0]!.text).toBe('The answer is\n42')
  })
  it('a line with an arrow that is not a time stays text', () => {
    expect(parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\nleft --> right\n').cues[0]!.text).toBe('left --> right')
  })
})

describe('times written by other tools', () => {
  it('milliseconds after a colon are read', () => {
    const { cues, skipped } = parseSubtitles('1\n00:00:01:500 --> 00:00:02:250\nHi\n')
    expect(skipped).toBe(0)
    expect([cues[0]!.start, cues[0]!.end]).toEqual([1.5, 2.25])
  })
  it('h:m:s is still h:m:s', () => {
    expect(parseSubtitles('1\n1:02:03 --> 1:02:05\nHi\n').cues[0]!.start).toBe(3723)
  })
})

describe('WebVTT markup characters', () => {
  const cues = [{ id: 1, start: 1, end: 2, text: 'I <3 you & R&D <b>not bold</b>' }]
  it('& < > are written as entities in .vtt, as they are in .srt', () => {
    expect(toVtt(cues)).toContain('I &lt;3 you &amp; R&amp;D &lt;b&gt;not bold&lt;/b&gt;')
    expect(toSrt(cues)).toContain('I <3 you & R&D <b>not bold</b>')
  })
  it('a .vtt reads back to the same text, and entities from other tools are decoded', () => {
    expect(parseSubtitles(toVtt(cues)).cues[0]!.text).toBe('I <3 you & R&D <b>not bold</b>')
    expect(parseSubtitles('WEBVTT\n\n00:01.000 --> 00:02.000\nTom &amp; Jerry&nbsp;&#169; &#x263A;\n').cues[0]!.text).toBe('Tom & Jerry\u00a0© ☺')
    // an SRT has no entities: the text stays as written
    expect(parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\nAT&amp;T\n').cues[0]!.text).toBe('AT&amp;T')
  })
})

describe('YouTube .sbv', () => {
  it('reads the "start,end" timing lines', () => {
    const sbv = '0:00:01.000,0:00:03.500\nHello there\nsecond line\n\n0:01:02.250,0:01:04.000\nسلام\n'
    const { cues, skipped } = parseSubtitles(sbv)
    expect(skipped).toBe(0)
    expect(cues.map((c) => [c.start, c.end, c.text])).toEqual([[1, 3.5, 'Hello there\nsecond line'], [62.25, 64, 'سلام']])
  })
  it('the download name drops .sbv and the language tag', () => {
    expect(subtitleBaseName('Talk.en.sbv', () => true)).toBe('Talk')
  })
})

describe('cues that end before they start', () => {
  it('keeps their words with a reading-time end, not past the next cue, and counts them', () => {
    const r = parseSubtitles('1\n00:00:05,000 --> 00:00:02,000\nbackwards\n\n2\n00:00:05,600 --> 00:00:08,000\nnext\n\n3\n00:00:10,000 --> 00:00:10,000\nzero length but a long line of words here, read slowly\n')
    expect(r.skipped).toBe(0)
    expect(r.repaired).toBe(2)
    expect(r.cues.map((c) => [c.start, c.end, c.text])).toEqual([
      [5, 5.6, 'backwards'],
      [5.6, 8, 'next'],
      [10, 13.176, 'zero length but a long line of words here, read slowly'],
    ])
  })
  it('a timing-only block with no words is still skipped, and good files report nothing repaired', () => {
    expect(parseSubtitles('1\n00:00:05,000 --> 00:00:05,000\n\n2\n00:00:06,000 --> 00:00:07,000\nok\n')).toEqual({ cues: [{ id: 1, start: 6, end: 7, text: 'ok' }], skipped: 1 })
  })
  it('gives at least half a second when the next cue starts at once', () => {
    const r = parseSubtitles('1\n00:00:05,000 --> 00:00:01,000\nhi\n\n2\n00:00:05,100 --> 00:00:06,000\nthere\n')
    expect(r.cues[0]!.end).toBe(5.5)
  })
})
