import { describe, expect, it } from 'vitest'
import { retimeCues } from '../src/lib/timing'
import { buildCues, resolveOverlaps, type Cue } from '../src/lib/segments'
import { parseSubtitles, toSrt, toVtt } from '../src/lib/subtitles'
import { persianWriting } from '../src/lib/persianNormalize'
import { countMatches, replaceAll } from '../src/lib/editOps'

// random but repeatable inputs: the invariants every caller relies on must hold for all of them
let seed = 1
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const WORDS = ['hello', 'سلام', 'world', 'خوب', '你好', 'a', 'longerword', 'x', '10:30', '؟', '!', '&', '<3', 'R&D', '&amp;']
const text = () => Array.from({ length: 1 + Math.floor(rnd() * 25) }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join(' ')

function inOrder(cues: { start: number; end: number }[]) {
  cues.forEach((c, i) => {
    expect(c.end, JSON.stringify(cues)).toBeGreaterThan(c.start)
    if (i) expect(c.start, JSON.stringify(cues)).toBeGreaterThanOrEqual(cues[i - 1]!.end)
  })
}

describe('timing invariants on random input', () => {
  it('retimeCues: every cue has a length and none overlaps, also when several snap onto the same speech', () => {
    seed = 1
    for (let k = 0; k < 3000; k++) {
      let t = rnd() * 5
      const cues = Array.from({ length: 1 + Math.floor(rnd() * 8) }, (_, i) => {
        const s = Math.max(0, t + (rnd() - 0.3) * 2)
        t = s + rnd() * 3
        return { id: i, start: s, end: s + rnd() * 9 + 0.01, text: text() }
      })
      const speech = rnd() < 0.5 ? null : Array.from({ length: 4 }, (_, i) => ({ start: i * 3 + rnd(), end: i * 3 + 1 + rnd() * 2 }))
      inOrder(retimeCues(cues, speech, { prevEnd: rnd() < 0.3 ? 1 : undefined }).cues)
    }
  })
  it('buildCues: from any Whisper chunks (missing ends, empty text, overlaps) come ordered cues with text', () => {
    seed = 2
    for (let k = 0; k < 3000; k++) {
      const chunks = Array.from({ length: 1 + Math.floor(rnd() * 10) }, () => {
        const s = rnd() * 30
        return { text: rnd() < 0.1 ? '  ' : text(), timestamp: [s, rnd() < 0.1 ? null : s + (rnd() - 0.1) * 12] as [number, number | null] }
      })
      const cues = buildCues(chunks)
      inOrder(cues)
      cues.forEach((c) => expect(c.text.trim()).not.toBe(''))
    }
  })
  it('resolveOverlaps: after any hand edit of the times, no cue overlaps the next', () => {
    seed = 3
    for (let k = 0; k < 3000; k++) {
      const cues: Cue[] = Array.from({ length: 2 + Math.floor(rnd() * 6) }, (_, i) => {
        const s = Math.round(rnd() * 20 * 4) / 4 // quarter seconds: equal starts happen
        return { id: i + 1, start: s, end: s + 0.25 + rnd() * 5, text: 'x' }
      })
      inOrder(resolveOverlaps(cues))
    }
  })
})

describe('files on random input', () => {
  it('SRT and VTT written by NationSub read back to the same cues', () => {
    seed = 4
    for (let k = 0; k < 1000; k++) {
      let t = 0
      const cues: Cue[] = Array.from({ length: 1 + Math.floor(rnd() * 6) }, (_, i) => {
        const s = (t += rnd() * 4 + 0.01)
        t += rnd() * 3 + 0.01
        return { id: i + 1, start: Math.round(s * 1000) / 1000, end: Math.round(t * 1000) / 1000, text: rnd() < 0.2 ? text() + '\n' + text() : text() }
      })
      for (const [out, rtl] of [[toSrt(cues), false], [toVtt(cues, 'auto'), true]] as const) {
        const back = parseSubtitles(out)
        expect(back.skipped).toBe(0)
        expect(back.cues.map((c) => [c.start, c.end, c.text]), String(rtl)).toEqual(cues.map((c) => [c.start, c.end, c.text]))
      }
    }
  })
  it('the same SRT with the blank lines between cues lost reads back to the same cues', () => {
    seed = 11
    for (let k = 0; k < 1000; k++) {
      let t = 0
      const cues: Cue[] = Array.from({ length: 1 + Math.floor(rnd() * 6) }, (_, i) => {
        const s = (t += rnd() * 4 + 0.01)
        t += rnd() * 3 + 0.01
        return { id: i + 1, start: Math.round(s * 1000) / 1000, end: Math.round(t * 1000) / 1000, text: rnd() < 0.2 ? text() + '\n' + text() : text() }
      })
      const squashed = toSrt(cues).replace(/\n\n(?=\d+\n)/g, '\n')
      const back = parseSubtitles(squashed)
      expect(back.skipped).toBe(0)
      expect(back.cues.map((c) => [c.start, c.end, c.text]), squashed).toEqual(cues.map((c) => [c.start, c.end, c.text]))
    }
  })
})

describe('buildCues edge cases found by the random tests', () => {
  // the exact Whisper chunks (times, text lengths) the random tests found; this failed before the fix
  // (the rounding case is covered by the random tests above)
  const chunks = (list: Array<[number, number | null, number]>) => list.map(([a, b, n]) => ({ text: 'word '.repeat(Math.ceil(n / 5)).trim(), timestamp: [a, b] as [number, number | null] }))
  it('two chunks that start less than 1 ms apart give no cue of no length', () => {
    inOrder(buildCues(chunks([[17.479889745581843, null, 73], [21.552833314776805, 32.07183576639361, 27], [13.185510809154021, 12.82559153643697, 80], [18.091958611315096, 19.390108577436816, 13], [26.016201519414878, 31.14834686869213, 45], [20.91721325689797, 26.78688116575912, 45], [19.771360573252366, 18.61454066830433, 5], [14.31964384593053, null, 91], [22.245070851522065, 24.48270794939376, 30], [20.916759823875857, 25.114894117561587, 107]])))
  })
})

describe('text helpers on random input', () => {
  const CH = ['می', 'نمی', ' ', '\u200c', 'ي', 'ك', 'ی', '?', ',', ';', '1', '۱', 'a', '(', '[', '.', '*', '\\', '$', '«', 'خواهم', 'علی', '\n']
  const str = () => Array.from({ length: Math.floor(rnd() * 14) }, () => CH[Math.floor(rnd() * CH.length)]).join('')
  it('persianWriting changes a text only once (running it again changes nothing)', () => {
    seed = 21
    for (let k = 0; k < 5000; k++) {
      const s = str()
      const once = persianWriting(s)
      expect(persianWriting(once), JSON.stringify(s)).toBe(once)
      expect(once.replace(/\u200c/g, ' ').replace(/[؟،؛]/g, '?').length, JSON.stringify(s)).toBeLessThanOrEqual(s.length)
    }
  })
  it('find never throws, and every text finds itself', () => {
    seed = 22
    for (let k = 0; k < 2000; k++) {
      const s = str()
      if (!s) continue
      for (const wholeWord of [false, true]) expect(() => countMatches([s], s, { wholeWord })).not.toThrow()
      expect(countMatches([s], s), JSON.stringify(s)).toBeGreaterThanOrEqual(1)
      expect(replaceAll(s, s, 'X'), JSON.stringify(s)).not.toBe(s === 'X' ? '' : s)
    }
  }, 60_000)
})
