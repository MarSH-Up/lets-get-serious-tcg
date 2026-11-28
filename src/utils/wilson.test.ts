import { describe, it, expect } from 'vitest'
import { winRate, formatWinRate, formatPct } from './wilson'

describe('winRate', () => {
  it('returns a neutral, flagged estimate with no games', () => {
    const e = winRate(0, 0)
    expect(e.total).toBe(0)
    expect(e.rate).toBe(0)
    expect(e.small).toBe(true)
  })

  it('reports the observed rate', () => {
    expect(winRate(3, 4).rate).toBeCloseTo(0.75, 5)
  })

  it('keeps the interval inside 0 and 1 even at a perfect record', () => {
    const e = winRate(3, 3)
    expect(e.low).toBeGreaterThan(0)
    expect(e.high).toBeLessThanOrEqual(1)
    // A 3-0 is not evidence of a 100% deck.
    expect(e.low).toBeLessThan(0.7)
  })

  it('keeps the interval inside 0 and 1 at a winless record', () => {
    const e = winRate(0, 4)
    expect(e.low).toBe(0)
    expect(e.high).toBeGreaterThan(0)
    expect(e.high).toBeLessThan(1)
  })

  it('matches the known Wilson interval for 50% of 20', () => {
    const e = winRate(10, 20)
    expect(e.low).toBeCloseTo(0.2993, 3)
    expect(e.high).toBeCloseTo(0.7007, 3)
  })

  it('narrows as the sample grows at the same rate', () => {
    expect(winRate(30, 60).spread).toBeLessThan(winRate(5, 10).spread)
    expect(winRate(300, 600).spread).toBeLessThan(winRate(30, 60).spread)
  })

  it('flags small samples and clears the flag once there is enough data', () => {
    expect(winRate(6, 9).small).toBe(true)
    expect(winRate(6, 10).small).toBe(false)
  })

  it('does not claim a 3-1 matchup is favourable', () => {
    // The reason the interval exists: a 75% off four games spans a coin flip.
    const e = winRate(3, 4)
    expect(e.low).toBeLessThan(0.5)
  })
})

describe('formatting', () => {
  it('renders the rate with its interval and sample size', () => {
    expect(formatWinRate(winRate(10, 20))).toBe('50% (30–70%, n=20)')
  })

  it('renders a dash when there is nothing to show', () => {
    expect(formatWinRate(winRate(0, 0))).toBe('—')
  })

  it('rounds percentages to whole numbers', () => {
    expect(formatPct(0.666)).toBe('67%')
  })
})
