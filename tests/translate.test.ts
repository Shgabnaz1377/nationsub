import { describe, expect, it } from 'vitest'
import { splitSentences } from '../src/lib/sentences'
import { applyGlossary, GLOSSARY } from '../src/lib/glossary'
import { joinTranslation, planTranslation, sanitizeTranslation } from '../src/lib/translatePlan'
import { parseClock, rangeDone, rangeWindows, resolveRange } from '../src/lib/range'

describe('splitSentences', () => {
  it('splits Persian on . ؟ ! and ، (a lone greeting stays with what follows)', () => {
    expect(splitSentences('سلام، خوش اومدید. بفرمایید منو. اسم شما چیست؟ عالی!')).toEqual([
      'سلام، خوش اومدید.',
      'بفرمایید منو.',
      'اسم شما چیست؟',
      'عالی!',
    ])
  })
  it('splits multi-sentence cues so no sentence is lost', () => {
    const parts = splitSentences('بفرمایید یک کباب برگ. دوغ هم می‌خواهید؟ بله، لطفاً.')
    expect(parts).toEqual(['بفرمایید یک کباب برگ.', 'دوغ هم می‌خواهید؟', 'بله، لطفاً.'])
  })
  it('splits at a comma when both sides have at least 2 words', () => {
    expect(splitSentences('من امروز خیلی خسته‌ام، می‌خواهم برم خونه')).toEqual(['من امروز خیلی خسته‌ام،', 'می‌خواهم برم خونه'])
  })
  it('keeps a one-word fragment with its neighbour ("Ali, come")', () => {
    expect(splitSentences('علی، بیا اینجا')).toEqual(['علی، بیا اینجا'])
    expect(splitSentences('Well, that is right.')).toEqual(['Well, that is right.'])
  })
  it('does not split decimals, and keeps closing quotes', () => {
    expect(splitSentences('It costs 3.5 euros. «Really?» Yes.')).toEqual(['It costs 3.5 euros.', '«Really?»', 'Yes.'])
  })
  it('handles empty input and one sentence', () => {
    expect(splitSentences('   ')).toEqual([])
    expect(splitSentences('فقط یک جمله')).toEqual(['فقط یک جمله'])
  })
})

describe('glossary', () => {
  it('keeps food names as transliterations', () => {
    expect(applyGlossary('یک کوبیده و یک قیمه می‌خواهم', 'fa')).toBe('یک kubideh و یک gheymeh می‌خواهم')
    expect(applyGlossary('قرمه‌سبزی و ته‌دیگ و دوغ', 'fa')).toBe('ghormeh sabzi و tahdig و doogh')
    expect(applyGlossary('کباب برگ دارید؟', 'fa')).toBe('kabab barg دارید؟')
  })
  it('keeps forms of address', () => {
    expect(applyGlossary('خانم احمدی و آقا رضا', 'fa')).toBe('khanum احمدی و agha رضا')
    expect(applyGlossary('علی جون، سلام', 'fa')).toBe('علی joon، سلام')
    expect(applyGlossary('مریم جان بیا', 'fa')).toBe('مریم jan بیا')
  })
  it('keeps idioms that translators garble', () => {
    expect(applyGlossary('قربانت برم', 'fa')).toBe('ghorbanet beram')
    expect(applyGlossary('نوش جان', 'fa')).toBe('noosh-e jan')
  })
  it('"برگ" alone is a leaf: only a dish next to kabab', () => {
    expect(applyGlossary('یک برگ سبز روی درخت', 'fa')).toBe('یک برگ سبز روی درخت')
    expect(applyGlossary('برگ بدهید و کباب هم بیاورید', 'fa')).toContain('barg')
  })
  it('does not touch words that merely contain a term', () => {
    expect(applyGlossary('دوغی نیست، آقایی هم نیست', 'fa')).toBe('دوغی نیست، آقایی هم نیست')
    expect(applyGlossary('خانمها', 'fa')).toBe('khanums')
  })
  it('leaves other languages alone', () => {
    expect(applyGlossary('خانم', 'it')).toBe('خانم')
    expect(GLOSSARY.length).toBeGreaterThan(10)
  })
})

describe('translation plan', () => {
  it('flattens segments, applies the glossary, and joins back per cue', () => {
    const plan = planTranslation(['بفرمایید کوبیده. دوغ هم هست.', 'ممنون'], 'fa')
    expect(plan.segments).toEqual(['بفرمایید kubideh.', 'doogh هم هست.', 'ممنون'])
    expect(plan.groups).toEqual([[0, 1], [2]])
    expect(joinTranslation(plan, ['Here is kubideh.', 'There is doogh too.', 'Thanks'])).toEqual(['Here is kubideh. There is doogh too.', 'Thanks'])
  })
  it('collapses loops before translating and survives empty cues', () => {
    const plan = planTranslation(['no no no no no', ''], 'en')
    expect(plan.segments).toEqual(['no'])
    expect(joinTranslation(plan, ['نه'])).toEqual(['نه', ''])
  })
})

describe('range parsing', () => {
  it('parses mm:ss, h:mm:ss, seconds and empty', () => {
    expect(parseClock('')).toEqual({ ok: true, seconds: null })
    expect(parseClock('90')).toEqual({ ok: true, seconds: 90 })
    expect(parseClock('1:30')).toEqual({ ok: true, seconds: 90 })
    expect(parseClock('75:00')).toEqual({ ok: true, seconds: 4500 })
    expect(parseClock('1:12:30')).toEqual({ ok: true, seconds: 4350 })
    expect(parseClock(' 0:05.5 ')).toEqual({ ok: true, seconds: 5.5 })
  })
  it('reads digits only like a timer, for phone keypads without a colon', () => {
    expect(parseClock('1500')).toEqual({ ok: true, seconds: 900 })
    expect(parseClock('130')).toEqual({ ok: true, seconds: 90 })
    expect(parseClock('13000')).toEqual({ ok: true, seconds: 5400 })
    expect(parseClock('012345')).toEqual({ ok: true, seconds: 1 * 3600 + 23 * 60 + 45 })
    expect(parseClock('45')).toEqual({ ok: true, seconds: 45 })
    expect(parseClock('1275').ok).toBe(false) // 75 seconds
    expect(parseClock('1234567').ok).toBe(false)
  })
  it('rejects nonsense', () => {
    for (const bad of ['abc', '1:2:3:4', '1:75', '1:61:00', '-5', '1.5:00', '1::2', ':30']) expect(parseClock(bad).ok).toBe(false)
  })
  it('resolves a range inside the film', () => {
    expect(resolveRange('', '', 7200)).toEqual({ ok: true, range: null })
    expect(resolveRange('2:00', '', 7200)).toEqual({ ok: true, range: { from: 120, to: 7200 } })
    expect(resolveRange('', '15:00', 7200)).toEqual({ ok: true, range: { from: 0, to: 900 } })
    expect(resolveRange('1:00:00', '1:30:00', 7200)).toEqual({ ok: true, range: { from: 3600, to: 5400 } })
  })
  it('clamps To to the film length and treats the whole film as no range', () => {
    expect(resolveRange('', '9:00:00', 7200)).toEqual({ ok: true, range: null })
    expect(resolveRange('10:00', '9:00:00', 7200)).toEqual({ ok: true, range: { from: 600, to: 7200 } })
  })
  it('reports bad order, bad format and a start beyond the end', () => {
    expect(resolveRange('10:00', '5:00', 7200)).toEqual({ ok: false, error: 'order' })
    expect(resolveRange('10:00', '10:00', 7200)).toEqual({ ok: false, error: 'order' })
    expect(resolveRange('x', '', 7200)).toEqual({ ok: false, error: 'format' })
    expect(resolveRange('3:00:00', '', 7200)).toEqual({ ok: false, error: 'beyond' })
  })
  it('works when the duration is not known yet', () => {
    expect(resolveRange('1:00', '2:00', null)).toEqual({ ok: true, range: { from: 60, to: 120 } })
    expect(resolveRange('2:00', '1:00', null)).toEqual({ ok: false, error: 'order' })
  })
})

describe('range windows', () => {
  it('maps a range to the windows that own it', () => {
    expect(rangeWindows(0, 900)).toEqual({ first: 0, last: 34 }) // 900/26 = 34.6
    expect(rangeWindows(3600, 5400)).toEqual({ first: 138, last: 207 })
    expect(rangeWindows(52, 78)).toEqual({ first: 2, last: 2 }) // exactly window 2
    expect(rangeWindows(60, 61)).toEqual({ first: 2, last: 2 })
  })
  it('counts progress inside the range only', () => {
    expect(rangeDone(2, 60, 200)).toBe(18) // window 2 ends at 78 s; range began at 60
    expect(rangeDone(0, 60, 200)).toBe(0)
    expect(rangeDone(100, 60, 200)).toBe(140) // clipped to the range end
  })
})

describe('sanitizeTranslation', () => {
  it('caps a runaway to a length relative to its source', () => {
    const runaway = Array.from({ length: 60 }, (_, i) => `n${i}`).join(', ')
    expect(sanitizeTranslation('yek do se chahar panj', runaway).split(/\s+/).length).toBe(Math.ceil(5 * 2.5) + 3)
  })
  it('collapses loops and leaves normal answers alone', () => {
    expect(sanitizeTranslation('نه', 'No no no no no')).toBe('No')
    expect(sanitizeTranslation('میخوام برم', "I'm going to go.")).toBe("I'm going to go.")
    expect(sanitizeTranslation('', '')).toBe('')
  })
  it('does not cut a translation from Chinese or Japanese (no spaces: the whole line is not one word)', () => {
    const en = 'Hello, my name is Xiaoming, and the weather is very nice today.'
    expect(sanitizeTranslation('你好我叫小明今天天气很好', en)).toBe(en)
    expect(sanitizeTranslation('こんにちは、今日はとても良い天気ですね', 'Hello, the weather is really nice today, isn\'t it?')).toBe('Hello, the weather is really nice today, isn\'t it?')
  })
  it('keeps one output per input piece, in order, when joining', () => {
    const plan = planTranslation(['الف. ب.', 'ج', ''], 'fa')
    const out = joinTranslation(plan, ['A.', 'B.', 'C'])
    expect(out).toEqual(['A. B.', 'C', ''])
  })
})
