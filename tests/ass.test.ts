import { describe, expect, it } from 'vitest'
import { parseSubtitles } from '../src/lib/subtitles'

const ASS = `[Script Info]
Title: test
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize
Style: Default,Arial,20

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\i1}Hello,{\\i0} world\\Nsecond line
Dialogue: 0,0:00:00.20,0:00:01.00,Default,,0,0,0,,سلام\\hدوست
Comment: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,not shown
Dialogue: 0,0:00:06.00,0:00:05.00,Default,,0,0,0,,backwards
Dialogue: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}
Dialogue: 1,0:00:09.00,0:00:10.00,Outline,,0,0,0,,Twice
Dialogue: 0,0:00:09.00,0:00:10.00,Default,,0,0,0,,Twice
`

describe('parseSubtitles with .ass', () => {
  it('reads the Dialogue lines, without styles, in time order', () => {
    const { cues, skipped } = parseSubtitles(ASS)
    expect(cues.map((c) => [c.id, c.start, c.end, c.text])).toEqual([
      [1, 0.2, 1, 'سلام دوست'],
      [2, 1.5, 3, 'Hello, world\nsecond line'],
      [3, 9, 10, 'Twice'],
    ])
    expect(skipped).toBe(1)
  })
  it('follows a different Format order (.ssa)', () => {
    const ssa = '[Script Info]\r\n\r\n[Events]\r\nFormat: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\r\nDialogue: Marked=0,0:00:02.00,0:00:04.25,Default,,0000,0000,0000,,Ciao, a tutti\r\n'
    expect(parseSubtitles(ssa).cues).toEqual([{ id: 1, start: 2, end: 4.25, text: 'Ciao, a tutti' }])
  })
})
