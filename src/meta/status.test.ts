import { describe, it, expect } from 'vitest'
import { inferStatus, tournamentStatus } from './status'

const NOW = new Date('2026-11-29T12:00:00.000Z')
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString()

describe('inferStatus', () => {
  it('reads a tournament that started 2 hours ago as live', () => {
    expect(inferStatus(hoursAgo(2), NOW)).toBe('live')
  })

  it('reads a tournament that started 25 hours ago as completed', () => {
    expect(inferStatus(hoursAgo(25), NOW)).toBe('completed')
  })

  it('reads a tournament dated tomorrow as unknown', () => {
    expect(inferStatus('2026-11-30T12:00:00.000Z', NOW)).toBe('unknown')
  })

  it('reads a tournament exactly 24 hours old as completed', () => {
    expect(inferStatus(hoursAgo(24), NOW)).toBe('completed')
  })
})

describe('tournamentStatus', () => {
  it('keeps the stored completed status for a manual import', () => {
    expect(
      tournamentStatus(
        {
          provider: 'manual-import',
          date: hoursAgo(1),
          classification: { setting: 'in_person', official: 'yes', status: 'completed' },
        },
        NOW,
      ),
    ).toBe('completed')
  })

  it('reads a play tournament stored as live yesterday as completed today', () => {
    expect(
      tournamentStatus(
        {
          provider: 'limitless-play',
          date: hoursAgo(30),
          classification: { setting: 'online', official: 'no', status: 'live' },
        },
        NOW,
      ),
    ).toBe('completed')
  })
})
