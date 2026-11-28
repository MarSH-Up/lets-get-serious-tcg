import { describe, it, expect } from 'vitest'
import { groupIntoSeries, backfillSeriesIds, seriesRecord } from './series'
import type { MatchLog } from '../types'

let counter = 0
function game(overrides: Partial<MatchLog> = {}): MatchLog {
  counter += 1
  return {
    id: `m${counter}`,
    sessionId: 's1',
    sessionDate: '2026-08-18',
    sessionType: 'league',
    location: 'store',
    myDeck: 'Dragapult Dusknoir',
    myDeckVersion: 'v1.0.0',
    bestOf: 3,
    opponentDeck: 'Gardevoir ex',
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: '',
    createdAt: `2026-08-18T10:0${counter}:00.000Z`,
    ...overrides,
  }
}

describe('seriesRecord', () => {
  it('reports a 2-1 series as a win', () => {
    const r = seriesRecord([
      game({ result: 'win' }),
      game({ result: 'loss' }),
      game({ result: 'win' }),
    ])
    expect(r).toEqual({ wins: 2, losses: 1, ties: 0, result: 'win' })
  })

  it('reports a 0-2 series as a loss', () => {
    const r = seriesRecord([game({ result: 'loss' }), game({ result: 'loss' })])
    expect(r).toEqual({ wins: 0, losses: 2, ties: 0, result: 'loss' })
  })

  it('reports an even series as a tie', () => {
    const r = seriesRecord([game({ result: 'win' }), game({ result: 'loss' })])
    expect(r.result).toBe('tie')
  })
})

describe('groupIntoSeries', () => {
  it('collapses the games of one seriesId into a single series', () => {
    const games = [
      game({ seriesId: 'a', gameNumber: 1, result: 'win' }),
      game({ seriesId: 'a', gameNumber: 2, result: 'loss' }),
      game({ seriesId: 'a', gameNumber: 3, result: 'win' }),
    ]
    const series = groupIntoSeries(games)
    expect(series).toHaveLength(1)
    expect(series[0].result).toBe('win')
    expect(series[0].wins).toBe(2)
    expect(series[0].games).toHaveLength(3)
    expect(series[0].isBO3).toBe(true)
  })

  it('orders games by gameNumber regardless of input order', () => {
    const series = groupIntoSeries([
      game({ seriesId: 'a', gameNumber: 3 }),
      game({ seriesId: 'a', gameNumber: 1 }),
      game({ seriesId: 'a', gameNumber: 2 }),
    ])
    expect(series[0].games.map(g => g.gameNumber)).toEqual([1, 2, 3])
  })

  it('keeps separate series apart and sorts newest first', () => {
    const series = groupIntoSeries([
      game({ seriesId: 'a', createdAt: '2026-08-18T10:00:00.000Z' }),
      game({ seriesId: 'b', createdAt: '2026-08-18T12:00:00.000Z' }),
    ])
    expect(series.map(s => s.seriesId)).toEqual(['b', 'a'])
  })

  it('treats a BO1 log as a series of one', () => {
    const series = groupIntoSeries([game({ seriesId: 'x', bestOf: 1, result: 'loss' })])
    expect(series).toHaveLength(1)
    expect(series[0].isBO3).toBe(false)
    expect(series[0].result).toBe('loss')
  })

  it('falls back to the row id for legacy logs with no seriesId', () => {
    const series = groupIntoSeries([game({ id: 'legacy1' }), game({ id: 'legacy2' })])
    expect(series).toHaveLength(2)
  })
})

describe('backfillSeriesIds', () => {
  it('groups BO3 games of the same round and opponent into one series', () => {
    counter = 0
    const assignments = backfillSeriesIds([
      game({ id: 'g1', roundNumber: 1, gameNumber: 1 }),
      game({ id: 'g2', roundNumber: 1, gameNumber: 2 }),
      game({ id: 'g3', roundNumber: 1, gameNumber: 3 }),
    ])
    const ids = new Set(assignments.map(a => a.seriesId))
    expect(assignments).toHaveLength(3)
    expect(ids.size).toBe(1)
  })

  it('separates different rounds', () => {
    const assignments = backfillSeriesIds([
      game({ id: 'a1', roundNumber: 1, gameNumber: 1 }),
      game({ id: 'a2', roundNumber: 1, gameNumber: 2 }),
      game({ id: 'b1', roundNumber: 2, gameNumber: 1 }),
    ])
    const byId = Object.fromEntries(assignments.map(a => [a.id, a.seriesId]))
    expect(byId.a1).toBe(byId.a2)
    expect(byId.b1).not.toBe(byId.a1)
  })

  it('splits a new series when gameNumber restarts without a round number', () => {
    const assignments = backfillSeriesIds([
      game({ id: 'x1', roundNumber: undefined, gameNumber: 1, createdAt: '2026-08-18T10:00:00.000Z' }),
      game({ id: 'x2', roundNumber: undefined, gameNumber: 2, createdAt: '2026-08-18T10:05:00.000Z' }),
      game({ id: 'y1', roundNumber: undefined, gameNumber: 1, createdAt: '2026-08-18T11:00:00.000Z' }),
      game({ id: 'y2', roundNumber: undefined, gameNumber: 2, createdAt: '2026-08-18T11:05:00.000Z' }),
    ])
    const byId = Object.fromEntries(assignments.map(a => [a.id, a.seriesId]))
    expect(byId.x1).toBe(byId.x2)
    expect(byId.y1).toBe(byId.y2)
    expect(byId.x1).not.toBe(byId.y1)
  })

  it('never groups more than three games together', () => {
    const assignments = backfillSeriesIds([
      game({ id: 'n1', roundNumber: 1, gameNumber: 1 }),
      game({ id: 'n2', roundNumber: 1, gameNumber: 2 }),
      game({ id: 'n3', roundNumber: 1, gameNumber: 3 }),
      game({ id: 'n4', roundNumber: 1, gameNumber: 4 }),
    ])
    const counts = new Map<string, number>()
    for (const a of assignments) counts.set(a.seriesId, (counts.get(a.seriesId) ?? 0) + 1)
    expect(Math.max(...counts.values())).toBeLessThanOrEqual(3)
  })

  it('gives every BO1 log its own series and never touches rows that already have one', () => {
    const assignments = backfillSeriesIds([
      game({ id: 'solo1', bestOf: 1 }),
      game({ id: 'solo2', bestOf: 1 }),
      game({ id: 'already', seriesId: 'kept' }),
    ])
    const byId = Object.fromEntries(assignments.map(a => [a.id, a.seriesId]))
    expect(byId.solo1).not.toBe(byId.solo2)
    expect(byId.already).toBeUndefined()
  })

  it('is deterministic across runs', () => {
    const input = [
      game({ id: 'd1', roundNumber: 1, gameNumber: 1 }),
      game({ id: 'd2', roundNumber: 1, gameNumber: 2 }),
    ]
    expect(backfillSeriesIds(input)).toEqual(backfillSeriesIds(input))
  })
})
