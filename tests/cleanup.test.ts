import { describe, expect, it } from 'vitest'
import { collapseRepeats } from '../src/lib/cleanup'

describe('collapseRepeats in Chinese and Japanese (no spaces)', () => {
  it('collapses a looping phrase', () => {
    expect(collapseRepeats('我们走吧我们走吧我们走吧我们走吧')).toBe('我们走吧')
    expect(collapseRepeats('ありがとうありがとうありがとうありがとう')).toBe('ありがとう')
    expect(collapseRepeats('谢谢谢谢谢谢谢谢谢谢谢谢')).toBe('谢谢')
  })
  it('leaves normal lines and laughter alone', () => {
    expect(collapseRepeats('哈哈哈，你真有意思。')).toBe('哈哈哈，你真有意思。')
    expect(collapseRepeats('今天天气很好，我们去公园吧。')).toBe('今天天气很好，我们去公园吧。')
    expect(collapseRepeats('我用iPhone 15拍的')).toBe('我用iPhone 15拍的')
  })
})
