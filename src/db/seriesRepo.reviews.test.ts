import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from './database'
import {
  correctLegacySeries,
  createSeries,
  deleteGame,
  deleteSeries,
  resetIdFactory,
  undo,
  updateGame,
  UndoConflictError,
  type NewGame,
  type NewSeriesInput,
} from './seriesRepo'
import type { AiReview } from '../ai/types'
import type { Deck, DeckVersion, MatchLog, Session } from '../types'

const T0 = '2026-11-29T10:00:00.000Z'
const DECK: Deck = { id: 'd1', name: 'Testmon', archetype: 'Testmon', createdAt: T0 }
const VERSION: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: T0 }
const SESSION: Session = {
  id: 's1',
  type: 'league_cup',
  location: 'store',
  sessionDate: '2026-11-29',
  myDeckId: 'd1',
  myDeckVersionId: 'v1',
  bestOf: 3,
  isActive: true,
  createdAt: T0,
}

function newGame(result: NewGame['result']): NewGame {
  return {
    opponentDeck: 'Opponent deck',
    opponentDeckConfidence: 'certain',
    result,
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: '',
  }
}

function input(overrides: Partial<NewSeriesInput> = {}): NewSeriesInput {
  return {
    session: SESSION,
    deck: DECK,
    version: VERSION,
    context: { opponentDeck: 'Opponent deck', opponentDeckConfidence: 'certain', primaryCause: '' },
    bestOf: 3,
    end: 'decided',
    games: [newGame('win'), newGame('loss'), newGame('win')],
    ...overrides,
  }
}

function review(id: string, overrides: Partial<AiReview>): AiReview {
  return {
    id,
    kind: 'game',
    seriesId: 'series-x',
    inputHash: `input-${id}`,
    contentHash: `content-${id}`,
    parserVersion: 2,
    promptVersion: 'p1',
    model: 'model-a',
    tier: 'quick',
    cardDataVersion: 'cards-1',
    output: { summary: 'Summary', outcomeAssessment: 'mixed', findings: [], limitations: [] },
    feedback: { f1: { rating: 'up', note: 'kept me honest', at: '2026-11-29T11:00:00.000Z' } },
    toolCalls: [],
    usage: { inputTokens: 100, outputTokens: 50, rounds: 1 },
    droppedFindings: 0,
    clampedFindings: 0,
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  } as AiReview
}

async function seriesWithReviews() {
  const { row, games } = await createSeries(input())
  await db.aiReviews.bulkAdd([
    review('r1', { gameId: games[0].id, seriesId: row.id }),
    review('r2', { gameId: games[1].id, seriesId: row.id }),
    review('other', { gameId: 'unrelated-game', seriesId: 'unrelated-series' }),
  ])
  return { row, games }
}

function legacyLog(id: string, overrides: Partial<MatchLog> = {}): MatchLog {
  return {
    id,
    seriesId: 'legacy-1',
    sessionId: 's1',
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
    gameNumber: 1,
    createdAt: T0,
    ...overrides,
  }
}

describe('deleting games and series removes their AI reviews', () => {
  beforeEach(async () => {
    resetIdFactory()
    await db.open()
    await Promise.all([
      db.matchLogs.clear(),
      db.sessions.clear(),
      db.series.clear(),
      db.aiReviews.clear(),
    ])
    await db.sessions.add(SESSION)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    resetIdFactory()
  })

  it('deleteGame removes the reviews of that game only', async () => {
    const { games } = await seriesWithReviews()

    const m = await deleteGame(games[1].id)

    const left = (await db.aiReviews.toArray()).map(r => r.id).sort()
    expect(left).toEqual(['other', 'r1'])
    expect(m.reviews?.map(r => r.id)).toEqual(['r2'])
  })

  it('deleteGame of the last game of a series with no row also removes its series reviews', async () => {
    await db.matchLogs.add(legacyLog('only', { seriesId: undefined }))
    await db.aiReviews.bulkAdd([
      review('g', { gameId: 'only', seriesId: 'only' }),
      review('synth', { kind: 'series', seriesId: 'only' }),
      review('other', { gameId: 'unrelated-game', seriesId: 'unrelated-series' }),
    ])

    const m = await deleteGame('only')

    expect((await db.aiReviews.toArray()).map(r => r.id)).toEqual(['other'])
    expect(m.reviews?.map(r => r.id).sort()).toEqual(['g', 'synth'])
  })

  it('deleteGame keeps the series reviews while the series still has games or a row', async () => {
    const { row, games } = await seriesWithReviews()
    await db.aiReviews.add(review('synth', { kind: 'series', seriesId: row.id }))

    await deleteGame(games[1].id)

    expect(await db.aiReviews.get('synth')).toBeDefined()
  })

  it('deleteSeries removes every review of the series', async () => {
    const { row } = await seriesWithReviews()
    await db.aiReviews.add(review('synth', { kind: 'series', seriesId: row.id }))

    const m = await deleteSeries(row.id)

    expect((await db.aiReviews.toArray()).map(r => r.id)).toEqual(['other'])
    expect(m.reviews?.map(r => r.id).sort()).toEqual(['r1', 'r2', 'synth'])
  })

  it('correctLegacySeries removes the reviews of the stray games it deletes', async () => {
    await db.matchLogs.bulkAdd([legacyLog('m1'), legacyLog('m2', { gameNumber: 2 })])
    await db.aiReviews.bulkAdd([
      review('r1', { gameId: 'm1', seriesId: 'legacy-1' }),
      review('r2', { gameId: 'm2', seriesId: 'legacy-1' }),
    ])

    const m = await correctLegacySeries('legacy-1', { end: 'time', removeGameIds: ['m2'] })

    expect((await db.aiReviews.toArray()).map(r => r.id)).toEqual(['r1'])
    expect(m.reviews?.map(r => r.id)).toEqual(['r2'])

    await undo(m)
    expect(await db.aiReviews.count()).toBe(2)
  })

  it('undo restores the deleted reviews identically, feedback included', async () => {
    const { row } = await seriesWithReviews()
    const before = await db.aiReviews.toArray()
    const sorted = (rows: AiReview[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id))

    const m = await deleteSeries(row.id)
    expect(await db.aiReviews.count()).toBe(1)

    await undo(m)

    expect(sorted(await db.aiReviews.toArray())).toEqual(sorted(before))
    expect((await db.aiReviews.get('r1'))?.feedback.f1.note).toBe('kept me honest')
  })

  it('undo refused by a later change restores no review', async () => {
    const { games } = await seriesWithReviews()
    const m = await deleteGame(games[1].id)
    await db.matchLogs.put({ ...games[1], id: 'late-game' })
    expect(await db.aiReviews.count()).toBe(2)

    const error: unknown = await undo(m).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(UndoConflictError)
    expect(await db.aiReviews.count()).toBe(2)
    expect(await db.aiReviews.get('r2')).toBeUndefined()
  })

  it('undo of a mutation that created games deletes their reviews with them', async () => {
    const { row, games } = await createSeries(input())
    const sortedGames = [...games].sort((a, b) => a.id.localeCompare(b.id))
    const created = sortedGames[2]
    await db.aiReviews.add(review('rc', { gameId: created.id, seriesId: row.id }))
    const withoutNew = { ...(await db.series.get(row.id))!, id: row.id }
    const m = {
      before: { seriesId: row.id, row: withoutNew, games: sortedGames.slice(0, 2) },
      after: { seriesId: row.id, row: withoutNew, games: sortedGames },
    }

    await undo(m)

    expect(await db.matchLogs.get(created.id)).toBeUndefined()
    expect(await db.aiReviews.get('rc')).toBeUndefined()
  })

  it('a failure inside the transaction deletes nothing', async () => {
    const { row, games } = await seriesWithReviews()
    vi.spyOn(db.aiReviews, 'bulkDelete').mockRejectedValue(new Error('disk full'))
    const reviewsBefore = await db.aiReviews.count()

    await expect(deleteGame(games[1].id)).rejects.toThrow('disk full')
    await expect(deleteSeries(row.id)).rejects.toThrow('disk full')

    expect(await db.matchLogs.count()).toBe(3)
    expect(await db.series.get(row.id)).toBeDefined()
    expect(await db.aiReviews.count()).toBe(reviewsBefore)
  })

  it('mutations that delete nothing carry no reviews', async () => {
    const { games } = await seriesWithReviews()

    const m = await updateGame(games[0].id, { notes: 'edited' })

    expect(m.reviews).toBeUndefined()
    expect(await db.aiReviews.count()).toBe(3)
  })

  it('deleting a game without reviews behaves exactly as before', async () => {
    const { row, games } = await createSeries(input())

    const m = await deleteGame(games[1].id)

    expect(m.reviews).toBeUndefined()
    expect(Object.keys(m).sort()).toEqual(['after', 'before'])
    expect(m.after.games).toHaveLength(2)
    expect(await db.series.get(row.id)).toBeDefined()
    await undo(m)
    expect(await db.matchLogs.count()).toBe(3)
    expect(await db.aiReviews.count()).toBe(0)
  })
})
