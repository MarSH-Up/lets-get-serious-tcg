import { describe, expect, it } from 'vitest'
import { formatShare } from './format'

describe('formatShare', () => {
  it('shows one decimal', () => {
    expect(formatShare(1014, 10_000)).toBe('10.1%')
    expect(formatShare(1367, 13_477)).toBe('10.1%')
    expect(formatShare(1, 3)).toBe('33.3%')
  })

  it('keeps the decimal on whole shares, 100 included', () => {
    expect(formatShare(5, 10)).toBe('50.0%')
    expect(formatShare(7, 7)).toBe('100.0%')
  })

  it('shows a non-zero share below 0.05 % as <0.1%, never 0.0%', () => {
    expect(formatShare(4, 10_000)).toBe('<0.1%')
    expect(formatShare(1, 13_477)).toBe('<0.1%')
    expect(formatShare(5, 10_000)).toBe('0.1%')
  })
})
