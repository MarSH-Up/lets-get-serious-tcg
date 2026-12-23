import { describe, it, expect } from 'vitest'
import { groupIntoSeries } from '../utils/series'
import type { MatchSeries } from '../utils/series'
import type { MatchLog, MatchResult, SeriesRow } from '../types'
import { matchRecord, matchWinRate, tieRate, winRateExclTies, selfAssessments, streak } from './matchStats'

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
    createdAt: `2026-08-18T10:${String(counter % 60).padStart(2, '0')}:00.000Z`,
    ...overrides,
  }
}

function row(id: string, overrides: Partial<SeriesRow> = {}): SeriesRow {
  return {
    id,
    sessionId: 's1',
    bestOf: 3,
    verification: 'verified',
    end: 'decided',
    context: {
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
    },
    createdAt: '2026-08-18T10:00:00.000Z',
    updatedAt: '2026-08-18T10:00:00.000Z',
    ...overrides,
  }
}

/** Verified series built from game results, with a row so it counts as finalized. */
function verified(id: string, results: MatchResult[], rowOverrides: Partial<SeriesRow> = {}) {
  const games = results.map((result, i) => game({ seriesId: id, gameNumber: i + 1, result }))
  return { games, rows: [row(id, rowOverrides)] }
}

function build(parts: { games: MatchLog[]; rows: SeriesRow[] }[]): MatchSeries[] {
  return groupIntoSeries(
    parts.flatMap(p => p.games),
    parts.flatMap(p => p.rows),
  )
}

function baseline(): MatchSeries[] {
  return build([
    verified('a', ['win', 'loss', 'win']),
    verified('b', ['loss'], { bestOf: 1 }),
    verified('c', ['win', 'loss'], { end: 'time' }),
  ])
}

describe('matchRecord', () => {
  it('counts finalized series once', () => {
    expect(matchRecord(baseline())).toMatchObject({ wins: 1, losses: 1, ties: 1, n: 3 })
  })

  it('excludes abandoned and reports it', () => {
    const series = build([
      verified('a', ['win', 'loss', 'win']),
      verified('b', ['loss'], { bestOf: 1 }),
      verified('c', ['win', 'loss'], { end: 'time' }),
      verified('d', ['win'], { end: 'abandoned' }),
    ])
    expect(matchRecord(series)).toMatchObject({ n: 3, notFinalized: 1 })
  })

  it('counts legacy assumed', () => {
    const series = groupIntoSeries([
      game({ seriesId: 'l1', gameNumber: 1, result: 'win' }),
      game({ seriesId: 'l1', gameNumber: 2, result: 'win' }),
      game({ seriesId: 'l2', gameNumber: 1, result: 'loss' }),
      game({ seriesId: 'l2', gameNumber: 2, result: 'loss' }),
    ])
    const r = matchRecord(series)
    expect(r.legacyAssumed).toBe(2)
    expect(r.n).toBe(2)
  })

  it('counts a zero-game override series as a match', () => {
    const series = build([{ games: [], rows: [row('z', { end: 'administrative', resultOverride: 'win' })] }])
    expect(matchRecord(series)).toMatchObject({ wins: 1, n: 1 })
  })

  it('excludes inconsistent series from W/L/T and counts them separately', () => {
    const series = build([
      verified('a', ['win', 'win']),
      // A decided match whose games were lost (old-build delete, or not synced yet).
      { games: [], rows: [row('orphan', { end: 'decided' })] },
      // A decided best of three with only one game: the games do not decide it.
      verified('half', ['loss']),
    ])
    expect(matchRecord(series)).toMatchObject({ wins: 1, losses: 0, ties: 0, n: 1, notFinalized: 0, inconsistent: 2 })
  })

  it('keeps an abandoned series under not finished even when its games disagree', () => {
    const series = build([verified('gone', ['win', 'loss'], { end: 'abandoned', bestOf: 1 })])
    expect(matchRecord(series)).toMatchObject({ n: 0, notFinalized: 1, inconsistent: 0 })
  })
})

describe('rates', () => {
  it('n = 0 yields null', () => {
    const r = matchRecord([])
    expect(matchWinRate(r)).toBeNull()
    expect(tieRate(r)).toBeNull()
    expect(winRateExclTies(r)).toBeNull()
  })

  it('win rate uses W/(W+L+T)', () => {
    const est = matchWinRate(matchRecord(baseline()))
    expect(est?.rate).toBeCloseTo(1 / 3)
    expect(est?.total).toBe(3)
  })

  it('tie rate is T/n', () => {
    expect(tieRate(matchRecord(baseline()))).toBeCloseTo(1 / 3)
  })

  it('excl ties uses W/(W+L)', () => {
    const est = winRateExclTies(matchRecord(baseline()))
    expect(est?.rate).toBe(0.5)
    expect(est?.total).toBe(2)
  })

  it('excl ties is null when every match is a tie', () => {
    const series = build([verified('t', ['win', 'loss'], { end: 'time' })])
    expect(winRateExclTies(matchRecord(series))).toBeNull()
  })
})

describe('selfAssessments', () => {
  it('series-scoped assessments count once', () => {
    const series = build([verified('a', ['win', 'loss', 'win'], { assessmentScope: 'series' })])
    const result = selfAssessments(series)
    expect(result).toEqual([{ unit: 'series', setupQuality: 3, brickLevel: 'none', result: 'win', seriesId: 'a' }])
  })

  it('game-scoped assessments count per game', () => {
    const series = build([verified('a', ['win', 'loss'], { assessmentScope: 'game', end: 'time' })])
    const result = selfAssessments(series)
    expect(result).toHaveLength(2)
    expect(result.every(a => a.unit === 'game')).toBe(true)
  })

  it('legacy BO3 with identical setup/brick counts once', () => {
    const series = groupIntoSeries([
      game({ seriesId: 'l', gameNumber: 1, setupQuality: 4, brickLevel: 'mild' }),
      game({ seriesId: 'l', gameNumber: 2, setupQuality: 4, brickLevel: 'mild' }),
    ])
    const result = selfAssessments(series)
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ setupQuality: 4, brickLevel: 'mild', seriesId: 'l' })
  })

  it('legacy BO3 with different values counts per game', () => {
    const series = groupIntoSeries([
      game({ seriesId: 'l', gameNumber: 1, setupQuality: 4, brickLevel: 'mild' }),
      game({ seriesId: 'l', gameNumber: 2, setupQuality: 2, brickLevel: 'heavy' }),
    ])
    const result = selfAssessments(series)
    expect(result).toHaveLength(2)
    expect(result.every(a => a.unit === 'game')).toBe(true)
  })

  it('zero-game series contribute no assessments', () => {
    const series = build([{ games: [], rows: [row('z', { end: 'administrative', resultOverride: 'win', assessmentScope: 'series' })] }])
    expect(selfAssessments(series)).toEqual([])
  })

  it('abandoned series contribute no assessments', () => {
    const series = build([verified('d', ['win'], { end: 'abandoned' })])
    expect(selfAssessments(series)).toEqual([])
  })
})

describe('streak', () => {
  it('counts matches, not games', () => {
    const series = build([
      { ...verified('a', ['loss']), rows: [row('a', { bestOf: 1, createdAt: '2026-08-18T10:00:00.000Z' })] },
      { ...verified('b', ['win']), rows: [row('b', { bestOf: 1, createdAt: '2026-08-18T11:00:00.000Z' })] },
      { ...verified('c', ['win', 'loss', 'win']), rows: [row('c', { createdAt: '2026-08-18T12:00:00.000Z' })] },
    ])
    expect(streak(series)).toEqual({ result: 'win', count: 2 })
  })

  it('skips inconsistent series', () => {
    const series = build([
      verified('a', ['win', 'win']),
      { games: [], rows: [row('orphan', { end: 'decided', createdAt: '2026-08-19T00:00:00.000Z' })] },
    ])
    expect(streak(series)).toEqual({ result: 'win', count: 1 })
  })

  it('skips abandoned series', () => {
    const series = build([
      { ...verified('a', ['loss']), rows: [row('a', { bestOf: 1, createdAt: '2026-08-18T10:00:00.000Z' })] },
      { ...verified('b', ['win']), rows: [row('b', { bestOf: 1, createdAt: '2026-08-18T11:00:00.000Z' })] },
      { ...verified('c', ['loss'], { end: 'abandoned' }), rows: [row('c', { end: 'abandoned', createdAt: '2026-08-18T12:00:00.000Z' })] },
    ])
    expect(streak(series)).toEqual({ result: 'win', count: 1 })
  })

  it('is null with no finalized series', () => {
    expect(streak([])).toBeNull()
  })
})
