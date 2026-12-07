import { describe, expect, it } from 'vitest'
import { dayLabel, formatShare, overallLine, rateText, recordText, savedDay } from './format'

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

describe('overallLine', () => {
  const nonMirror = { W: 4, L: 1, T: 1, n: 6 }

  it('mirrors on with a mirror cell: non-mirror record, n counts the mirror matches once, and the note', () => {
    const line = overallLine({ nonMirror, mirror: { n: 4 }, includeMirrors: true })
    expect(line).toEqual({
      record: '4-1-1 non-mirror · n = 10',
      note: 'Includes 4 mirror matches; the interval uses non-mirror matches only',
      n: 10,
    })
  })

  it('mirrors off with a mirror cell: the plain record and the matches left out', () => {
    expect(overallLine({ nonMirror, mirror: { n: 4 }, includeMirrors: false })).toEqual({
      record: '4-1-1 · n = 6',
      note: '4 mirror matches not counted',
      n: 6,
    })
  })

  it('no mirror cell: no note, whatever the switch says', () => {
    for (const includeMirrors of [true, false]) {
      expect(overallLine({ nonMirror, mirror: null, includeMirrors })).toEqual({ record: '4-1-1 · n = 6', note: null, n: 6 })
    }
  })

  it('one mirror match reads in the singular', () => {
    expect(overallLine({ nonMirror, mirror: { n: 1 }, includeMirrors: true }).note).toBe(
      'Includes 1 mirror match; the interval uses non-mirror matches only',
    )
    expect(overallLine({ nonMirror, mirror: { n: 1 }, includeMirrors: false }).note).toBe('1 mirror match not counted')
  })

  it("never prints the mirror cell's own W, L or T", () => {
    const mirror = { W: 3, L: 3, T: 2, n: 4 }
    const line = overallLine({ nonMirror, mirror, includeMirrors: true })
    expect(line.record).not.toContain('3-3-2')
    expect(line.note).not.toContain('3-3-2')
  })
})

describe('dayLabel', () => {
  it('reads a UTC day or timestamp as month and day, with the year when asked', () => {
    expect(dayLabel('2026-11-23')).toBe('Nov 23')
    expect(dayLabel('2026-11-23T23:30:00.000Z')).toBe('Nov 23')
    expect(dayLabel('2026-12-28', { years: true })).toBe('Dec 28, 2026')
  })
})

describe('savedDay', () => {
  it('is the UTC calendar day of the save, the same on every page', () => {
    expect(savedDay('2026-11-29T23:30:00.000Z')).toBe('2026-11-29')
    expect(savedDay('2026-11-29T00:10:00.000Z')).toBe('2026-11-29')
  })
})

