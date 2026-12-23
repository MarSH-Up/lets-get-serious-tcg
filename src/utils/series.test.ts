import { describe, it, expect } from 'vitest'
import { groupIntoSeries, backfillSeriesIds, seriesRecord, gamesDecideMatch } from './series'
import type { MatchLog, SeriesContext, SeriesRow } from '../types'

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

function contextOf(overrides: Partial<SeriesContext> = {}): SeriesContext {
  return {
    sessionId: 's1',
    sessionDate: '2026-08-18',
    sessionType: 'league',
    location: 'store',
    myDeck: 'Dragapult Dusknoir',
    myDeckVersion: 'v1.0.0',
    bestOf: 3,
    opponentDeck: 'Gardevoir ex',
    opponentDeckConfidence: 'certain',
    primaryCause: '',
    ...overrides,
  }
}

function row(overrides: Partial<SeriesRow> = {}): SeriesRow {
  return {
    id: 'r1',
    sessionId: 's1',
    bestOf: 3,
    verification: 'verified',
    end: 'decided',
    context: contextOf(),
    createdAt: '2026-08-18T10:00:00.000Z',
    updatedAt: '2026-08-18T10:00:00.000Z',
    ...overrides,
  }
}

describe('groupIntoSeries with series rows and legacy status', () => {
  it('legacy series without a row is assumed finalized', () => {
    const [s] = groupIntoSeries([
      game({ seriesId: 'l', gameNumber: 1, result: 'win' }),
      game({ seriesId: 'l', gameNumber: 2, result: 'win' }),
    ])
    expect(s.status).toBe('legacy_assumed_finalized')
    expect(s.finalized).toBe(true)
    expect(s.result).toBe('win')
    expect(s.row).toBeUndefined()
  })

  it('flags a legacy 1-0 BO3 as undecided', () => {
    const [s] = groupIntoSeries([game({ seriesId: 'l', gameNumber: 1, result: 'win' })])
    expect(s.suspicious).toContain('bo3_undecided')
    expect(s.finalized).toBe(true)
  })

  it('does not flag a decided BO3 or a BO1', () => {
    const [bo3] = groupIntoSeries([
      game({ seriesId: 'a', gameNumber: 1, result: 'loss' }),
      game({ seriesId: 'a', gameNumber: 2, result: 'loss' }),
    ])
    const [bo1] = groupIntoSeries([game({ seriesId: 'b', bestOf: 1, gameNumber: 1 })])
    expect(bo3.suspicious).toEqual([])
    expect(bo1.suspicious).toEqual([])
  })

  it('flags gaps, duplicates and mixed context', () => {
    const [gap] = groupIntoSeries([
      game({ seriesId: 'g', gameNumber: 1, result: 'win' }),
      game({ seriesId: 'g', gameNumber: 3, result: 'win' }),
    ])
    const [dup] = groupIntoSeries([
      game({ seriesId: 'd', gameNumber: 1, result: 'win' }),
      game({ seriesId: 'd', gameNumber: 1, result: 'win' }),
    ])
    const [mixed] = groupIntoSeries([
      game({ seriesId: 'm', gameNumber: 1, result: 'win', sessionId: 's1' }),
      game({ seriesId: 'm', gameNumber: 2, result: 'win', sessionId: 's2' }),
    ])
    expect(gap.suspicious).toContain('game_number_gap')
    expect(dup.suspicious).toContain('game_number_duplicate')
    expect(mixed.suspicious).toContain('mixed_context')
  })

  it('time 1-1 is a tie', () => {
    const [s] = groupIntoSeries(
      [
        game({ seriesId: 'r1', gameNumber: 1, result: 'win' }),
        game({ seriesId: 'r1', gameNumber: 2, result: 'loss' }),
      ],
      [row({ end: 'time' })],
    )
    expect(s.result).toBe('tie')
    expect(s.status).toBe('verified')
    expect(s.end).toBe('time')
  })

  it('concession override wins over games', () => {
    const [s] = groupIntoSeries(
      [
        game({ seriesId: 'r1', gameNumber: 1, result: 'win' }),
        game({ seriesId: 'r1', gameNumber: 2, result: 'loss' }),
      ],
      [row({ end: 'concession', resultOverride: 'win' })],
    )
    expect(s.result).toBe('win')
    expect(s.wins).toBe(1)
    expect(s.losses).toBe(1)
  })

  it('zero-game intentional draw', () => {
    const [s] = groupIntoSeries(
      [],
      [row({ id: 's9', end: 'intentional_draw', resultOverride: 'tie', context: contextOf({ opponentDeck: 'Charizard ex' }) })],
    )
    expect(s.seriesId).toBe('s9')
    expect(s.games).toHaveLength(0)
    expect(s.lead).toBeUndefined()
    expect(s.result).toBe('tie')
    expect(s.context.opponentDeck).toBe('Charizard ex')
    expect(s.suspicious).toEqual([])
  })

  it('abandoned is not finalized', () => {
    const [s] = groupIntoSeries(
      [game({ seriesId: 'r1', gameNumber: 1, result: 'win' })],
      [row({ end: 'abandoned' })],
    )
    expect(s.finalized).toBe(false)
    expect(s.status).toBe('not_finalized')
  })

  it('legacy_assumed row keeps legacy status', () => {
    const [s] = groupIntoSeries(
      [
        game({ seriesId: 'r1', gameNumber: 1, result: 'win' }),
        game({ seriesId: 'r1', gameNumber: 1, result: 'win' }),
      ],
      [row({ verification: 'legacy_assumed', end: undefined })],
    )
    expect(s.status).toBe('legacy_assumed_finalized')
    expect(s.finalized).toBe(true)
    expect(s.suspicious).toContain('game_number_duplicate')
  })

  it('flags row/games mismatch as inconsistent', () => {
    const [tooMany] = groupIntoSeries(
      [
        game({ seriesId: 'r1', gameNumber: 1, result: 'win' }),
        game({ seriesId: 'r1', gameNumber: 2, result: 'win' }),
      ],
      [row({ bestOf: 1 })],
    )
    const [missing] = groupIntoSeries([], [row({ end: 'decided' })])
    expect(tooMany.suspicious).toContain('row_games_mismatch')
    expect(missing.suspicious).toContain('row_games_mismatch')
  })

  it('a verified decided or time series without games is not finalized', () => {
    const [decided] = groupIntoSeries([], [row({ end: 'decided' })])
    const [time] = groupIntoSeries([], [row({ id: 'r2', end: 'time' })])
    for (const s of [decided, time]) {
      expect(s.suspicious).toContain('row_games_mismatch')
      expect(s.finalized).toBe(false)
      expect(s.status).toBe('verified')
    }
  })

  it('flags a verified decided series whose games do not decide it', () => {
    const [s] = groupIntoSeries(
      [game({ seriesId: 'r1', gameNumber: 1, bestOf: 3, result: 'win' })],
      [row({ bestOf: 3, end: 'decided' })],
    )
    expect(s.suspicious).toContain('row_games_mismatch')
    expect(s.finalized).toBe(false)
  })

  it('a verified time series with an undecided game count stays consistent', () => {
    const [s] = groupIntoSeries(
      [game({ seriesId: 'r1', gameNumber: 1, bestOf: 3, result: 'win' })],
      [row({ bestOf: 3, end: 'time' })],
    )
    expect(s.suspicious).toEqual([])
    expect(s.finalized).toBe(true)
  })

  it('row present without override for decided behaves like seriesRecord', () => {
    const games = [
      game({ seriesId: 'r1', gameNumber: 1, result: 'loss' }),
      game({ seriesId: 'r1', gameNumber: 2, result: 'win' }),
      game({ seriesId: 'r1', gameNumber: 3, result: 'win' }),
    ]
    const [s] = groupIntoSeries(games, [row()])
    expect(s).toMatchObject(seriesRecord(games))
    expect(s.status).toBe('verified')
    expect(s.suspicious).toEqual([])
  })

  it('takes context from the row when present and from the lead otherwise', () => {
    const [withRow] = groupIntoSeries(
      [game({ seriesId: 'r1', gameNumber: 1, opponentDeck: 'Other' })],
      [row({ context: contextOf({ opponentDeck: 'Row Deck' }) })],
    )
    const [legacy] = groupIntoSeries([game({ seriesId: 'l', gameNumber: 1, opponentDeck: 'Lead Deck' })])
    expect(withRow.context.opponentDeck).toBe('Row Deck')
    expect(legacy.context.opponentDeck).toBe('Lead Deck')
    expect(legacy.context.sessionId).toBe('s1')
  })
})

describe('gamesDecideMatch', () => {
  it('a BO1 is decided by exactly one game, whatever its result', () => {
    expect(gamesDecideMatch(1, ['win'])).toBe(true)
    expect(gamesDecideMatch(1, ['loss'])).toBe(true)
    expect(gamesDecideMatch(1, ['tie'])).toBe(true)
    expect(gamesDecideMatch(1, [])).toBe(false)
    expect(gamesDecideMatch(1, ['win', 'loss'])).toBe(false)
  })

  it('a BO3 is decided when someone has two wins', () => {
    expect(gamesDecideMatch(3, ['win', 'win'])).toBe(true)
    expect(gamesDecideMatch(3, ['loss', 'loss'])).toBe(true)
    expect(gamesDecideMatch(3, ['win', 'loss', 'win'])).toBe(true)
    expect(gamesDecideMatch(3, ['win', 'loss'])).toBe(false)
    expect(gamesDecideMatch(3, ['win'])).toBe(false)
    expect(gamesDecideMatch(3, ['win', 'loss', 'tie'])).toBe(false)
    expect(gamesDecideMatch(3, [])).toBe(false)
  })
})
