import { describe, expect, it } from 'vitest'
import { BETTER_CER_SMALL, BETTER_CER_TURBO, webgpuGain } from '../src/lib/accuracy'
import { LANGUAGES } from '../src/lib/languages'

describe('webgpuGain', () => {
  it('has a measurement for every language', () => {
    for (const l of LANGUAGES) {
      expect(BETTER_CER_SMALL[l.code], l.code).toBeTypeOf('number')
      expect(BETTER_CER_TURBO[l.code], l.code).toBeTypeOf('number')
    }
  })
  it('points out WebGPU where it was measured to make at most half the errors', () => {
    expect(webgpuGain('fa')).toEqual({ here: 19, webgpu: 7 })
    expect(webgpuGain('hi')).toEqual({ here: 49, webgpu: 14 })
    expect(webgpuGain('zh')).toEqual({ here: 20, webgpu: 9 })
  })
  it('stays quiet where the gain is small, or the WebGPU model is still not usable', () => {
    expect(webgpuGain('en')).toBeNull()
    expect(webgpuGain('ar')).toBeNull()
    expect(webgpuGain('hy')).toBeNull() // 26% → 17%
    expect(webgpuGain('bn')).toBeNull() // 113% → 67%
    expect(webgpuGain('auto')).toBeNull()
  })
})
