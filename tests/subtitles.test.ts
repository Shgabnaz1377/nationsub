import { describe, expect, it } from 'vitest'
import { PDF, RLE, downloadName, formatTimestamp, rtlLines, toSrt, toVtt } from '../src/lib/subtitles'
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
