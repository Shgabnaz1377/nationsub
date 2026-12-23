import { describe, expect, it } from 'vitest'
import { isCjkText, joinPair, joinUnits, units } from '../src/lib/units'

describe('units (Chinese/Japanese without spaces)', () => {
  it('spaced scripts: words, as before', () => {
    expect(units(' Hello,  dear world ')).toEqual(['Hello,', 'dear', 'world'])
    expect(units('سلام دوست من')).toEqual(['سلام', 'دوست', 'من'])
    expect(joinUnits(['Hello,', 'dear', 'world'])).toBe('Hello, dear world')
  })
  it('CJK: one unit per character, punctuation kept with the character before it', () => {
    expect(units('你好，我很好。')).toEqual(['你', '好，', '我', '很', '好。'])
    expect(units('今日は「晴れ」です')).toEqual(['今', '日', 'は', '「', '晴', 'れ」', 'で', 'す'])
    expect(joinUnits(units('你好，我很好。'))).toBe('你好，我很好。')
  })
  it('Latin words and numbers inside CJK stay whole, and spaces between scripts are kept only where needed', () => {
    expect(units('我有iPhone手机')).toEqual(['我', '有', 'iPhone', '手', '机'])
    expect(joinPair('Hello', '你好')).toBe('Hello你好')
    expect(joinPair('Hello', 'world')).toBe('Hello world')
    expect(joinPair('好。', 'OK')).toBe('好。OK')
  })
  it('detects mostly-CJK text', () => {
    expect(isCjkText('你好，我很好')).toBe(true)
    expect(isCjkText('Hello 你')).toBe(false)
    expect(isCjkText('')).toBe(false)
  })
})
