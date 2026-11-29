import { describe, expect, it } from 'vitest'
import { formatShare, rateText, recordText } from './format'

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

describe('recordText', () => {
  it('joins wins, losses and ties', () => {
    expect(recordText({ wins: 6, losses: 3, ties: 1 })).toBe('6-3-1')
    expect(recordText({ wins: 0, losses: 0, ties: 0 })).toBe('0-0-0')
  })
})

describe('rateText', () => {
  it('reads No data for a missing rate and a rounded percentage otherwise', () => {
    expect(rateText(null)).toBe('No data')
    expect(rateText(0.375)).toBe('38%')
    expect(rateText(0)).toBe('0%')
  })
})
