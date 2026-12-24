import { describe, expect, it } from 'vitest'
import { isFillerLine, judgeCue, repetition } from '../src/lib/hallucination'

describe('isFillerLine', () => {
  it('knows the usual Persian, English and Italian credits and outros', () => {
    for (const t of ['زیرنویس توسط علی رضایی', 'زيرنويس توسط', 'ممنون که تماشا کردید.', 'لطفاً سابسکرایب کنید!', 'Thank you for watching!', 'Thanks for watching.', 'Subtitles by the Amara.org community', 'Sottotitoli creati dalla comunità Amara.org', 'Grazie per la visione', 'Thank you for watching. Please subscribe.'])
      expect(isFillerLine(t), t).toBe(true)
  })
  it('leaves real dialogue alone, also when it uses the same words', () => {
    for (const t of ['ممنون عزیزم، خیلی لطف کردی', 'زیرنویس این فیلم رو کی نوشته که اینقدر غلط داره؟ واقعاً عجیبه', 'Thank you for coming, Auntie', 'I was watching TV', 'سلام', 'b 0', 'ok', ''])
      expect(isFillerLine(t), t).toBe(false)
  })
})

describe('repetition', () => {
  it('is low for a normal sentence and high for a loop', () => {
    expect(repetition('اگه فردا صبح زود بیای میتونیم با هم بریم بازار')).toBeLessThan(0.2)
    expect(repetition('I am going to the market tomorrow with my aunt')).toBeLessThan(0.2)
    expect(repetition('نه نه نه نه نه نه نه نه نه نه نه نه نه نه نه نه')).toBeGreaterThan(0.7)
    expect(repetition('بله')).toBe(0)
  })
})

describe('judgeCue', () => {
  it('drops a credit line where no speech was heard, flags it where there was speech or no VAD', () => {
    expect(judgeCue('زیرنویس توسط امیر', false)).toEqual({ action: 'drop', reason: 'filler' })
    expect(judgeCue('Thanks for watching!', true)).toEqual({ action: 'flag', reason: 'filler' })
    expect(judgeCue('Thanks for watching!', null)).toEqual({ action: 'flag', reason: 'filler' })
  })
  it('flags a long loop, keeps a short repeat and normal lines', () => {
    expect(judgeCue('برو برو برو برو برو برو برو برو برو برو', true)).toEqual({ action: 'flag', reason: 'repetitive' })
    expect(judgeCue('نه نه نه', true)).toEqual({ action: 'keep' })
    expect(judgeCue('خسته نباشی بیا یه چایی بخور', true)).toEqual({ action: 'keep' })
  })
})

describe('judgeCue in Chinese and Japanese', () => {
  it('flags a looping line, which is shorter in characters than a Latin one', () => {
    expect(judgeCue('我们走吧我们走吧我们走吧我们走吧', true)).toEqual({ action: 'flag', reason: 'repetitive' })
    expect(judgeCue('今天天气很好，我们去公园吧。', true)).toEqual({ action: 'keep' })
  })
})
