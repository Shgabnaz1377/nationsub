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

describe("Whisper's invented lines in other languages", () => {
  it('Arabic, Chinese, Japanese, Korean and Russian credit and outro lines are filler', () => {
    for (const s of ['ترجمة نانسي قنقر', '字幕由Amara.org社区提供', '请不吝点赞 订阅 转发 打赏支持明镜与点点栏目', '優優独播剧场——YoYo Television Series Exclusive',
      'ご視聴ありがとうございました', 'チャンネル登録をお願いします！', '시청해주셔서 감사합니다!', 'Продолжение следует...', 'Субтитры подогнал «Симон»!', '谢谢观看。'])
      expect(isFillerLine(s), s).toBe(true)
  })
  it('a real line that only contains the phrase is not', () => {
    expect(isFillerLine('他说谢谢观看这部电影的所有朋友们')).toBe(false)
    expect(isFillerLine('Он сказал: продолжение следует завтра утром.')).toBe(false)
  })
})
