import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from '../db/database'
import { removeSession, restoreRemovedSession } from './useSessions'
import type { AiReview } from '../ai/types'
import type { MatchLog, SeriesRow, Session } from '../types'

const T0 = '2026-11-29T10:00:00.000Z'

function session(id: string): Session {
  return {
    id,
    type: 'league_cup',
    location: 'store',
    sessionDate: '2026-11-29',
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    bestOf: 3,
    isActive: false,
    createdAt: T0,
  }
}

function game(id: string, sessionId: string, seriesId?: string): MatchLog {
  return {
    id,
    seriesId,
    sessionId,
    sessionDate: '2026-11-29',
    sessionType: 'league_cup',
    location: 'store',
    myDeck: 'Testmon',
    myDeckVersion: 'v1.0.0',
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    bestOf: 3,
    opponentDeck: 'Opponent deck',
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: '',
    createdAt: T0,
  }
}

function row(id: string, sessionId: string): SeriesRow {
  return {
    id,
    sessionId,
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    bestOf: 3,
    verification: 'verified',
    end: 'decided',
    context: { opponentDeck: 'Opponent deck', opponentDeckConfidence: 'certain', primaryCause: '' },
    createdAt: T0,
    updatedAt: T0,
  } as SeriesRow
}

function review(id: string, overrides: Partial<AiReview>): AiReview {
  return {
    id,
    kind: 'game',
    seriesId: 'x',
    inputHash: `input-${id}`,
    contentHash: `content-${id}`,
    parserVersion: 2,
    promptVersion: 'p1',
    model: 'model-a',
    tier: 'quick',
    cardDataVersion: 'cards-1',
    output: { summary: 'Summary', outcomeAssessment: 'mixed', findings: [], limitations: [] },
    feedback: { f1: { rating: 'up', note: 'useful', at: '2026-11-29T11:00:00.000Z' } },
    toolCalls: [],
    usage: { inputTokens: 100, outputTokens: 50, rounds: 1 },
    droppedFindings: 0,
    clampedFindings: 0,
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  } as AiReview
}

async function dump() {
  const sorted = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id))
  const [sessions, matchLogs, series, aiReviews] = await Promise.all([
    db.sessions.toArray(), db.matchLogs.toArray(), db.series.toArray(), db.aiReviews.toArray(),
  ])
  return { sessions: sorted(sessions), matchLogs: sorted(matchLogs), series: sorted(series), aiReviews: sorted(aiReviews) }
}

describe('removing a session and its AI reviews', () => {
  afterEach(() => vi.restoreAllMocks())

  beforeEach(async () => {
    await db.open()
    await Promise.all([db.sessions.clear(), db.matchLogs.clear(), db.series.clear(), db.aiReviews.clear()])
    await db.sessions.bulkAdd([session('s1'), session('s2')])
    await db.series.bulkAdd([row('ser1', 's1'), row('ser2', 's2')])
    await db.matchLogs.bulkAdd([
      game('g1', 's1', 'ser1'),
      game('g2', 's1', 'ser1'),
      game('legacy', 's1'),
      game('g3', 's2', 'ser2'),
    ])
    await db.aiReviews.bulkAdd([
      review('r1', { gameId: 'g1', seriesId: 'ser1' }),
      review('r2', { gameId: 'g2', seriesId: 'ser1' }),
      review('rl', { gameId: 'legacy', seriesId: 'legacy' }),
      review('synth', { kind: 'series', seriesId: 'ser1' }),
      review('r3', { gameId: 'g3', seriesId: 'ser2' }),
    ])
  })

  it('removing a session removes its reviews and restore brings them back', async () => {
    const before = await dump()

    const removed = await removeSession('s1')

    expect(removed?.reviews.map(r => r.id).sort()).toEqual(['r1', 'r2', 'rl', 'synth'])
    expect((await db.aiReviews.toArray()).map(r => r.id)).toEqual(['r3'])
    expect(await db.matchLogs.count()).toBe(1)

    await restoreRemovedSession(removed!)

    expect(await dump()).toEqual(before)
  })

  it('a session without reviews is removed and restored as before', async () => {
    await db.aiReviews.clear()
    const before = await dump()

    const removed = await removeSession('s1')
    expect(removed?.reviews).toEqual([])
    await restoreRemovedSession(removed!)

    expect(await dump()).toEqual(before)
  })

  it('keeps the reviews of a game that lives in another session, and undo restores exactly what went', async () => {
    // A suspicious legacy series whose games disagree on the session.
    await db.matchLogs.put(game('g2', 's2', 'ser1'))
    const before = await dump()

    const removed = await removeSession('s1')

    expect(removed?.reviews.map(r => r.id).sort()).toEqual(['r1', 'rl'])
    expect(await db.aiReviews.get('r2')).toBeDefined()
    expect(await db.aiReviews.get('synth')).toBeDefined()
    expect(await db.matchLogs.get('g2')).toBeDefined()

    await restoreRemovedSession(removed!)

    expect(await dump()).toEqual(before)
  })

  it('a series review goes with the session only when nothing of the series stays', async () => {
    const removed = await removeSession('s1')
    expect(removed?.reviews.map(r => r.id)).toContain('synth')
  })

  it('a failure while deleting the reviews leaves the session, its games and its reviews', async () => {
    const before = await dump()
    vi.spyOn(db.aiReviews, 'bulkDelete').mockRejectedValue(new Error('disk full'))

    await expect(removeSession('s1')).rejects.toThrow('disk full')

    expect(await dump()).toEqual(before)
  })

  it('removing a missing session changes nothing', async () => {
    const before = await dump()
    expect(await removeSession('nope')).toBeNull()
    expect(await dump()).toEqual(before)
  })
})
