import { describe, expect, it } from 'vitest'
import { maxNewTokens, sourceUnits } from '../src/lib/onDevice'

describe('token budget of a translation', () => {
  it('counts each Chinese or Japanese character, not one "word" for a whole line without spaces', () => {
    expect(sourceUnits('你好我叫小明今天天气很好')).toBe(12)
    expect(sourceUnits('今日はとても良い天気ですね')).toBeGreaterThan(10)
    // was 20 tokens for any Chinese line: an English translation of 12 characters needs more
    expect(maxNewTokens('你好我叫小明今天天气很好')).toBeGreaterThanOrEqual(60)
  })
  it('counts words where there are spaces', () => {
    expect(sourceUnits('hello there my friend')).toBe(4)
    expect(sourceUnits('سلام دوست من')).toBe(3)
    expect(maxNewTokens('hello there my friend')).toBe(32)
    expect(sourceUnits('')).toBe(1)
  })
})
