import { describe, expect, it } from 'vitest'
import { editCount, median, parseSrt, textScore, timingScore, translationScore, type SrtCue } from '../scripts/eval/metrics'
import { toSrt } from '../src/lib/subtitles'

const cue = (start: number, end: number, text = 'x'): SrtCue => ({ start, end, text })

describe('parseSrt', () => {
  it('reads what the app writes, Persian RLE/PDF wrapping removed', () => {
    const srt = toSrt([{ id: 1, start: 1.5, end: 3.25, text: 'سلام؟\nخوبی ۱۲' }, { id: 2, start: 3600, end: 3601.001, text: 'two' }], true)
    expect(parseSrt(srt)).toEqual([{ start: 1.5, end: 3.25, text: 'سلام؟\nخوبی ۱۲' }, { start: 3600, end: 3601.001, text: 'two' }])
  })
  it('accepts CRLF, a BOM, VTT dots, tags, and sorts by start', () => {
    const src = '\uFEFFWEBVTT\r\n\r\n00:00:05.000 --> 00:00:06.000\r\n<i>b</i>\r\n\r\n1\r\n00:00:01,000 --> 00:00:02,000\r\n{\\an8}a\r\n'
    expect(parseSrt(src)).toEqual([cue(1, 2, 'a'), cue(5, 6, 'b')])
  })
  it('skips broken blocks', () => {
    expect(parseSrt('1\nnot a time\nhello\n\n2\n00:00:01,000 --> 00:00:02,000\nok\n')).toEqual([cue(1, 2, 'ok')])
  })
})

describe('editCount', () => {
  it('counts substitutions, deletions and insertions', () => {
    expect(editCount(['a', 'b', 'c'], ['a', 'x', 'c'])).toMatchObject({ errors: 1, substitutions: 1, deletions: 0, insertions: 0, refLength: 3 })
    expect(editCount(['a', 'b', 'c'], ['a', 'c'])).toMatchObject({ errors: 1, deletions: 1 })
    expect(editCount(['a', 'c'], ['a', 'b', 'c'])).toMatchObject({ errors: 1, insertions: 1 })
    expect(editCount([], ['a'])).toMatchObject({ errors: 1, insertions: 1, refLength: 0 })
    expect(editCount(['a'], [])).toMatchObject({ errors: 1, deletions: 1 })
  })
})

describe('textScore', () => {
  it('scores normalised Persian across cue boundaries', () => {
    const ref = [cue(0, 2, 'من می\u200Cخواهم'), cue(2, 4, 'كتاب بخرم.')]
    const hyp = [cue(0, 3, 'من میخواهم کتاب'), cue(3, 4, 'بخرم')]
    expect(textScore(ref, hyp).wer).toBe(0)
    expect(textScore(ref, hyp).cer).toBe(0)
  })
  it('one wrong word out of four = 25% WER; CER on characters without spaces', () => {
    const s = textScore([cue(0, 1, 'یک دو سه چهار')], [cue(0, 1, 'یک دو سه پنج')])
    expect(s.wer).toBe(0.25)
    expect(s.chars.refLength).toBe('یکدوسهچهار'.length)
    expect(s.cer).toBeCloseTo(4 / 10)
  })
})

describe('timingScore', () => {
  it('matches each generated cue to the reference cue it overlaps most', () => {
    const ref = [cue(1, 3), cue(5, 7), cue(10, 12)]
    const hyp = [cue(1.1, 3.2), cue(4.6, 7.5), cue(20, 21)]
    const t = timingScore(ref, hyp)
    expect(t.matched).toBe(2)
    expect(t.startErrors.map((x) => +x.toFixed(3))).toEqual([0.1, 0.4])
    expect(t.endErrors.map((x) => +x.toFixed(3))).toEqual([0.2, 0.5])
    expect(t.meanStartError).toBeCloseTo(0.25)
    expect(t.medianStartError).toBeCloseTo(0.25)
    expect(t.within200).toBe(0.5)
    expect(t.within500).toBe(1)
    expect(t.within1000).toBe(1)
    expect(t.missed).toBe(1) // 10-12 has no generated cue
    expect(t.hallucinated).toBe(1) // 20-21 is over no reference cue
    // onsets: 1 → 1.1, 5 → 4.6; 10-12 has none
    expect(t.onsetErrors.map((x) => +x.toFixed(3))).toEqual([0.1, 0.4])
    expect(t.onsetWithin500).toBe(1)
  })
  it('a cue spanning two references is matched to the larger overlap', () => {
    const t = timingScore([cue(0, 2), cue(2.1, 6)], [cue(1, 5)])
    expect(t.startErrors).toEqual([expect.closeTo(1.1, 6)])
    expect(t.missed).toBe(0)
  })
  it('empty inputs give nulls, not NaN', () => {
    const t = timingScore([], [])
    expect(t.meanStartError).toBeNull()
    expect(t.within500).toBeNull()
  })
  it('median', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 2, 3])).toBe(2.5)
    expect(median([])).toBeNull()
  })
})

describe('totals', () => {
  it('pools WER by words and timing by cues across clips; failed clips are left out', async () => {
    const { totals, toMarkdown } = await import('../scripts/eval/report')
    const mk = (ref: string, hyp: string, err?: string) => ({
      clip: 'c', duration: 60, seconds: 30, includesDownload: false, device: 'wasm', models: ['m'], cues: 1,
      text: textScore([cue(0, 1, ref)], [cue(0, 1, hyp)]), timing: timingScore([cue(0, 1)], [cue(0.3, 1)]), translation: null, error: err,
    })
    const t = totals([mk('a b c d', 'a b c x'), mk('a b', 'a b'), mk('a', 'z', 'crashed')])
    expect(t.wer).toBeCloseTo(1 / 6)
    expect(t.failed).toBe(1)
    expect(t.timing!.startErrors.length).toBe(2)
    expect(t.xRealTime).toBe(2)
    const md = toMarkdown({ label: 'x', date: 'd', app: '1', settings: { quality: 'better' }, clips: [mk('a', 'a'), mk('a', 'z', 'crashed')], total: t })
    expect(md).toContain('| clips (failed) | 3 (1) |')
    expect(md).toContain('**failed**: crashed')
  })
})

describe('translationScore', () => {
  it('counts empty and untranslated lines and scores chrF', () => {
    const ref = [cue(0, 2, 'Thank you, dear.'), cue(2, 4, 'Sit down.'), cue(4, 6, 'Come here.')]
    const hypEn = [cue(0, 2, 'Thank you, dear.'), cue(2, 4, ''), cue(4, 6, 'بیا اینجا')]
    const hypFa = [cue(0, 2, 'ممنون عزیزم'), cue(2, 4, 'بشین'), cue(4, 6, 'بیا اینجا')]
    const s = translationScore(ref, hypEn, hypFa)
    expect(s.lines).toBe(3)
    expect(s.empty).toBe(1)
    expect(s.untranslated).toBe(1)
    expect(s.emptyOrUntranslatedShare).toBeCloseTo(2 / 3)
    expect(s.chrf).toBeGreaterThan(20)
    expect(s.chrf).toBeLessThan(100)
    expect(translationScore(ref, ref).chrf).toBe(100)
  })
  it('a line identical to its source counts as untranslated', () => {
    expect(translationScore([cue(0, 1, 'ok')], [cue(0, 1, 'Ali')], [cue(0, 1, 'Ali')]).untranslated).toBe(1)
  })
})
