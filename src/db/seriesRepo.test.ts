import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from './database'
import {
  createSeries,
  updateGame,
  updateSeriesContext,
  updateSeriesAssessment,
  deleteSeries,
  deleteGame,
  correctLegacySeries,
  materializeLegacyRow,
  linkOpponentArchetype,
  undo,
  setIdFactory,
  resetIdFactory,
  SeriesValidationError,
  UndoConflictError,
  type GameEdit,
  type NewGame,
  type NewSeriesInput,
  type SeriesContextEdit,
} from './seriesRepo'
import { removeSession, restoreRemovedSession } from '../hooks/useSessions'
import { groupIntoSeries } from '../utils/series'
import { opponentGroupKey } from '../utils/opponentMerge'
import type { Deck, DeckVersion, MatchLog, Session } from '../types'

const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
const VERSION: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' }
const OTHER_VERSION: DeckVersion = { id: 'v9', deckId: 'd9', versionLabel: 'other', createdAt: '2026-08-01T00:00:00.000Z' }

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: 's1',
    type: 'league_cup',
    location: 'store',
    sessionDate: '2026-08-18',
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    bestOf: 3,
    isActive: true,
    createdAt: '2026-08-18T09:00:00.000Z',
    ...overrides,
  }
}

function newGame(overrides: Partial<NewGame> = {}): NewGame {
  return {
    opponentDeck: 'Gardevoir ex',
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: '',
    ...overrides,
  }
}

function input(overrides: Partial<NewSeriesInput> = {}): NewSeriesInput {
  return {
    session: session(),
    deck: DECK,
    version: VERSION,
    context: { opponentDeck: 'Gardevoir ex', opponentDeckConfidence: 'certain', primaryCause: '', roundNumber: 2 },
    bestOf: 3,
    end: 'decided',
    games: [newGame({ result: 'win' }), newGame({ result: 'loss' }), newGame({ result: 'win' })],
    ...overrides,
  }
}

let n = 0
function legacyLog(overrides: Partial<MatchLog> = {}): MatchLog {
  n += 1
  return {
    id: `m${n}`,
    seriesId: 'legacy-1',
    sessionId: 's1',
    sessionDate: '2026-08-18',
    sessionType: 'league_cup',
    location: 'store',
    myDeck: 'Dragapult Dusknoir',
    myDeckVersion: 'v1.0.0',
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    bestOf: 3,
    opponentDeck: 'Gardevoir ex',
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: '',
    gameNumber: n,
    createdAt: `2026-08-18T10:${String(n).padStart(2, '0')}:00.000Z`,
    ...overrides,
  }
}

async function dump() {
  const [series, matchLogs] = await Promise.all([db.series.toArray(), db.matchLogs.toArray()])
  return {
    series: [...series].sort((a, b) => a.id.localeCompare(b.id)),
    matchLogs: [...matchLogs].sort((a, b) => a.id.localeCompare(b.id)),
  }
}

describe('series repository', () => {
  beforeEach(async () => {
    n = 0
    resetIdFactory()
    await db.open()
    await Promise.all([
      db.matchLogs.clear(),
      db.sessions.clear(),
      db.decks.clear(),
      db.deckVersions.clear(),
      db.series.clear(),
    ])
    await db.sessions.add(session())
  })

  afterEach(() => resetIdFactory())

  it('creates row and games atomically with ids from the session', async () => {
    const { row, games } = await createSeries(input({ assessmentScope: 'series' }))

    expect(await db.series.count()).toBe(1)
    expect(await db.matchLogs.count()).toBe(3)
    expect(row.verification).toBe('verified')
    expect(row.assessmentScope).toBe('series')
    expect(row.myDeckVersionId).toBe('v1')
    const stored = await db.matchLogs.where('seriesId').equals(row.id).toArray()
    expect(stored).toHaveLength(3)
    for (const g of games) {
      expect(g.seriesId).toBe(row.id)
      expect(g.myDeckVersionId).toBe(session().myDeckVersionId)
      expect(g.myDeckId).toBe('d1')
      expect(g.myDeck).toBe('Dragapult Dusknoir')
      expect(g.myDeckVersion).toBe('v1.0.0')
      expect(g.sessionId).toBe('s1')
      expect(g.roundNumber).toBe(2)
    }
    expect(games.map(g => g.gameNumber)).toEqual([1, 2, 3])
  })

  it('rolls back on failure', async () => {
    let i = 0
    setIdFactory(() => `fixed-${++i}`)
    // The row takes fixed-1, so the first game will collide with this one.
    await db.matchLogs.add(legacyLog({ id: 'fixed-2' }))
    const before = await dump()

    const error: unknown = await createSeries(input()).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(SeriesValidationError)

    expect(await dump()).toEqual(before)
    expect(await db.series.count()).toBe(0)
    expect(await db.matchLogs.count()).toBe(1)
  })

  it('rejects invalid shapes', async () => {
    const cases: NewSeriesInput[] = [
      input({ end: 'time', games: [] }),
      input({ end: 'concession', games: [newGame()] }),
      input({ end: 'decided', games: [newGame({ result: 'win' })] }),
      input({ bestOf: 1, end: 'decided', games: [newGame(), newGame()] }),
      input({ end: 'time', resultOverride: 'win' }),
    ]
    for (const c of cases) {
      await expect(createSeries(c)).rejects.toBeInstanceOf(SeriesValidationError)
    }
    expect(await db.series.count()).toBe(0)
    expect(await db.matchLogs.count()).toBe(0)
  })

  it('accepts a decided BO1 tie and a decided BO3 2-0', async () => {
    await createSeries(input({ bestOf: 1, games: [newGame({ result: 'tie' })] }))
    await createSeries(input({ games: [newGame(), newGame()] }))
    expect(await db.series.count()).toBe(2)
  })

  it('zero-game intentional draw', async () => {
    const { row, games } = await createSeries(input({ end: 'intentional_draw', resultOverride: 'tie', games: [] }))

    expect(games).toHaveLength(0)
    expect(await db.series.count()).toBe(1)
    expect(await db.matchLogs.count()).toBe(0)
    expect(row.context.opponentDeck).toBe('Gardevoir ex')
    expect(row.context.sessionId).toBe('s1')
  })

  it('intentional draw with a non-tie override rejected', async () => {
    await expect(createSeries(input({ end: 'intentional_draw', resultOverride: 'win', games: [] })))
      .rejects.toBeInstanceOf(SeriesValidationError)
    expect(await db.series.count()).toBe(0)
  })

  it('concession with tie rejected', async () => {
    await expect(createSeries(input({ end: 'concession', resultOverride: 'tie', games: [] })))
      .rejects.toBeInstanceOf(SeriesValidationError)
    expect(await db.series.count()).toBe(0)
  })

  it('invalid session/deck/version combinations rejected', async () => {
    await db.sessions.add(session({ id: 's2', myDeckVersionId: 'v2' }))
    const cases: NewSeriesInput[] = [
      input({ version: OTHER_VERSION }),
      input({ session: session({ id: 's2', myDeckVersionId: 'v2' }) }),
      input({ session: session({ id: 'missing' }) }),
    ]
    for (const c of cases) {
      await expect(createSeries(c)).rejects.toBeInstanceOf(SeriesValidationError)
    }
    expect(await db.series.count()).toBe(0)
    expect(await db.matchLogs.count()).toBe(0)
  })

  it('rejects a deck that is not the session deck', async () => {
    // Same version id, but the session says it is played with another deck.
    await db.sessions.add(session({ id: 's3', myDeckId: 'd2' }))

    await expect(createSeries(input({ session: session({ id: 's3', myDeckId: 'd2' }) })))
      .rejects.toBeInstanceOf(SeriesValidationError)
    expect(await db.series.count()).toBe(0)
    expect(await db.matchLogs.count()).toBe(0)
  })

  it('updateGame keeps identity', async () => {
    const { row, games } = await createSeries(input())
    const target = games[1]

    const m = await updateGame(target.id, { notes: 'misplayed turn 2' })

    const updated = await db.matchLogs.get(target.id)
    expect(updated?.notes).toBe('misplayed turn 2')
    expect(updated?.sessionId).toBe(target.sessionId)
    expect(updated?.myDeck).toBe(target.myDeck)
    expect(updated?.myDeckVersionId).toBe(target.myDeckVersionId)
    expect(updated?.seriesId).toBe(target.seriesId)
    expect(await db.series.get(row.id)).toEqual(row)
    expect(m.before.games.find(g => g.id === target.id)?.notes).toBeUndefined()
    expect(m.after.games.find(g => g.id === target.id)?.notes).toBe('misplayed turn 2')
  })

  it('updateGame rejects protected fields', async () => {
    const { games } = await createSeries(input())
    const fields = ['myDeck', 'myDeckVersion', 'sessionDate', 'location', 'sessionId', 'myDeckVersionId', 'bestOf',
      'gameLog', 'opponentArchetypeId', 'id', 'seriesId', 'createdAt']
    for (const field of fields) {
      const before = await dump()
      await expect(updateGame(games[0].id, { [field]: 'x' } as unknown as GameEdit))
        .rejects.toBeInstanceOf(SeriesValidationError)
      expect(await dump()).toEqual(before)
    }
  })

  it('updateGame rejects setup edits on series-scoped assessments', async () => {
    const { games } = await createSeries(input({ assessmentScope: 'series' }))
    const before = await dump()

    await expect(updateGame(games[0].id, { setupQuality: 1 })).rejects.toBeInstanceOf(SeriesValidationError)
    await expect(updateGame(games[0].id, { brickLevel: 'heavy' })).rejects.toBeInstanceOf(SeriesValidationError)
    expect(await dump()).toEqual(before)

    const { games: perGame } = await createSeries(input({ assessmentScope: 'game' }))
    await updateGame(perGame[0].id, { setupQuality: 1 })
    expect((await db.matchLogs.get(perGame[0].id))?.setupQuality).toBe(1)
  })

  it('updateGame refuses an edit that leaves a decided match undecided', async () => {
    const { games } = await createSeries(input({ games: [newGame({ result: 'win' }), newGame({ result: 'win' })] }))
    const before = await dump()

    const error: unknown = await updateGame(games[1].id, { result: 'loss' }).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(SeriesValidationError)
    expect((error as Error).message).toBe('This change leaves the match undecided. Change how it ended first.')
    expect(await dump()).toEqual(before)
  })

  it('updateGame accepts a result change that still decides the match', async () => {
    const { games } = await createSeries(input())

    await updateGame(games[1].id, { result: 'win' })

    expect((await db.matchLogs.get(games[1].id))?.result).toBe('win')
  })

  it('updateGame refuses a duplicated game number', async () => {
    const { games } = await createSeries(input())
    const before = await dump()

    await expect(updateGame(games[2].id, { gameNumber: 1 })).rejects.toBeInstanceOf(SeriesValidationError)
    expect(await dump()).toEqual(before)
  })

  it('updateGame still edits a verified series that was already undecided', async () => {
    // A verified "decided" 2-0 that lost a game outside the repository.
    const { games } = await createSeries(input({ games: [newGame({ result: 'win' }), newGame({ result: 'win' })] }))
    await db.matchLogs.delete(games[0].id)

    await updateGame(games[1].id, { notes: 'kept the read on their Boss' })
    await updateGame(games[1].id, { result: 'loss' })

    const stored = await db.matchLogs.get(games[1].id)
    expect(stored?.notes).toBe('kept the read on their Boss')
    expect(stored?.result).toBe('loss')
  })

  it('updateGame accepts a game number that was already duplicated', async () => {
    const { games } = await createSeries(input())
    await db.matchLogs.update(games[2].id, { gameNumber: 1 })

    await updateGame(games[2].id, { gameNumber: 1, notes: 'same number as before' })

    expect((await db.matchLogs.get(games[2].id))?.notes).toBe('same number as before')
  })

  it('deleteGame refuses to leave a verified decided match undecided', async () => {
    const { games } = await createSeries(input({ games: [newGame({ result: 'win' }), newGame({ result: 'win' })] }))
    const before = await dump()

    const error: unknown = await deleteGame(games[0].id).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(SeriesValidationError)
    expect((error as Error).message)
      .toBe('Deleting this game leaves the match undecided. Delete the whole match from History instead.')
    expect(await dump()).toEqual(before)
  })

  it('deleteGame allows a delete that keeps the match decided', async () => {
    const { row, games } = await createSeries(input())
    const lost = games.find(g => g.result === 'loss')!

    await deleteGame(lost.id)

    expect(await db.matchLogs.count()).toBe(2)
    expect(await db.series.get(row.id)).toEqual(row)
  })

  it('updateSeriesAssessment writes setup and brick to every game and undoes exactly', async () => {
    const { row } = await createSeries(input({ assessmentScope: 'series' }))
    const before = await dump()

    const m = await updateSeriesAssessment(row.id, { setupQuality: 1, brickLevel: 'heavy' })

    const games = await db.matchLogs.where('seriesId').equals(row.id).toArray()
    expect(games).toHaveLength(3)
    expect(games.every(g => g.setupQuality === 1 && g.brickLevel === 'heavy')).toBe(true)
    expect(m.before.games.every(g => g.setupQuality === 3)).toBe(true)

    await undo(m)
    expect(await dump()).toEqual(before)
  })

  it('updateSeriesAssessment rejects other keys and invalid values', async () => {
    const { row } = await createSeries(input({ assessmentScope: 'series' }))
    const before = await dump()
    const edits = [
      { setupQuality: 2, notes: 'x' },
      { result: 'loss' },
      { setupQuality: 9 },
      { brickLevel: 'total' },
    ] as unknown as Parameters<typeof updateSeriesAssessment>[1][]

    for (const edit of edits) {
      await expect(updateSeriesAssessment(row.id, edit)).rejects.toBeInstanceOf(SeriesValidationError)
    }
    await expect(updateSeriesAssessment('missing', { setupQuality: 2 })).rejects.toBeInstanceOf(SeriesValidationError)
    expect(await dump()).toEqual(before)
  })

  it('deleteGame removes one game and keeps the row while games remain', async () => {
    const { row, games } = await createSeries(input())
    const before = await dump()
    // W L W: dropping the lost game keeps the match decided.
    const lost = games.find(g => g.result === 'loss')!

    const m = await deleteGame(lost.id)

    expect(await db.matchLogs.get(lost.id)).toBeUndefined()
    expect(await db.matchLogs.count()).toBe(2)
    expect(await db.series.get(row.id)).toEqual(row)
    expect(m.before.games).toHaveLength(3)
    expect(m.after.games).toHaveLength(2)

    await undo(m)
    expect(await dump()).toEqual(before)
  })

  it('deleteGame removes the row with the last game and undo brings both back', async () => {
    const { row, games } = await createSeries(input({ bestOf: 1, games: [newGame({ result: 'loss' })] }))
    const before = await dump()

    const m = await deleteGame(games[0].id)

    expect(await db.matchLogs.count()).toBe(0)
    expect(await db.series.get(row.id)).toBeUndefined()

    await undo(m)
    expect(await dump()).toEqual(before)
  })

  it('deleteGame keeps the row of a result that stands without games', async () => {
    const { row, games } = await createSeries(input({
      end: 'concession', resultOverride: 'loss', games: [newGame({ result: 'win' })],
    }))
    const before = await dump()

    const m = await deleteGame(games[0].id)

    expect(await db.matchLogs.count()).toBe(0)
    expect(await db.series.get(row.id)).toEqual(row)

    await undo(m)
    expect(await dump()).toEqual(before)
  })

  it('deleteGame removes a legacy log that has no row', async () => {
    await db.matchLogs.bulkAdd([legacyLog(), legacyLog()])
    const before = await dump()

    const m = await deleteGame('m1')

    expect(await db.matchLogs.count()).toBe(1)
    expect(await db.series.count()).toBe(0)
    await expect(deleteGame('missing')).rejects.toBeInstanceOf(SeriesValidationError)

    await undo(m)
    expect(await dump()).toEqual(before)
  })

  it('updateSeriesContext writes row context and every game copy atomically', async () => {
    const { row } = await createSeries(input())

    await updateSeriesContext(row.id, { opponentArchetypeId: 'gardevoir', format: 'standard' })

    const stored = await db.series.get(row.id)
    expect(stored?.context.opponentArchetypeId).toBe('gardevoir')
    expect(stored?.context.format).toBe('standard')
    const games = await db.matchLogs.where('seriesId').equals(row.id).toArray()
    expect(games).toHaveLength(3)
    expect(games.every(g => g.opponentArchetypeId === 'gardevoir' && g.format === 'standard')).toBe(true)
  })

  it('updateSeriesContext updates every game of a legacy series and creates no row', async () => {
    await db.matchLogs.bulkAdd([legacyLog(), legacyLog(), legacyLog()])

    await updateSeriesContext('legacy-1', { opponentArchetypeId: 'gardevoir' })

    const games = await db.matchLogs.where('seriesId').equals('legacy-1').toArray()
    expect(games.every(g => g.opponentArchetypeId === 'gardevoir')).toBe(true)
    expect(await db.series.count()).toBe(0)
  })

  it('updateSeriesContext rejects protected fields', async () => {
    const { row } = await createSeries(input())
    const fields = ['myDeck', 'myDeckVersion', 'sessionDate', 'location', 'sessionId', 'myDeckVersionId', 'bestOf',
      'gameLog', 'notes', 'result', 'id', 'createdAt']
    for (const field of fields) {
      const before = await dump()
      await expect(updateSeriesContext(row.id, { [field]: 'x' } as unknown as SeriesContextEdit))
        .rejects.toBeInstanceOf(SeriesValidationError)
      expect(await dump()).toEqual(before)
    }
  })

  it('delete then undo returns the exact rows', async () => {
    const { row } = await createSeries(input())
    const before = await dump()

    const m = await deleteSeries(row.id)
    expect(await db.series.count()).toBe(0)
    expect(await db.matchLogs.count()).toBe(0)
    expect(m.before.games).toHaveLength(3)

    await undo(m)
    expect(await dump()).toEqual(before)
  })

  it('correctLegacySeries then undo restores the absence of a row', async () => {
    await db.matchLogs.bulkAdd([legacyLog(), legacyLog()])
    const before = await dump()

    const m = await correctLegacySeries('legacy-1', { end: 'time', removeGameIds: ['m2'] })

    const row = await db.series.get('legacy-1')
    expect(row?.verification).toBe('verified')
    expect(row?.end).toBe('time')
    expect(row?.createdAt).toBe(before.matchLogs[0].createdAt)
    expect(await db.matchLogs.where('seriesId').equals('legacy-1').count()).toBe(1)

    await undo(m)
    expect(await db.series.get('legacy-1')).toBeUndefined()
    expect(await dump()).toEqual(before)
  })

  it('correctLegacySeries takes identity from the games that stay when the lead is removed', async () => {
    const stray = legacyLog({
      id: 'stray',
      gameNumber: 1,
      sessionId: 's-other',
      sessionDate: '2026-08-11',
      myDeckId: 'd-other',
      myDeckVersionId: 'v-other',
      bestOf: 1,
      opponentDeck: 'Charizard ex',
    })
    const kept = legacyLog({ id: 'kept', gameNumber: 2 })
    await db.matchLogs.bulkAdd([stray, kept])
    const before = await dump()

    const m = await correctLegacySeries('legacy-1', { end: 'time', removeGameIds: ['stray'] })

    const row = await db.series.get('legacy-1')
    expect(row?.sessionId).toBe('s1')
    expect(row?.myDeckId).toBe('d1')
    expect(row?.myDeckVersionId).toBe('v1')
    expect(row?.bestOf).toBe(3)
    expect(row?.createdAt).toBe(kept.createdAt)
    expect(row?.context.sessionId).toBe('s1')
    expect(row?.context.sessionDate).toBe('2026-08-18')
    expect(row?.context.opponentDeck).toBe('Gardevoir ex')

    await undo(m)
    expect(await db.series.get('legacy-1')).toBeUndefined()
    expect(await dump()).toEqual(before)
  })

  it('correctLegacySeries refuses verified series and foreign games', async () => {
    const { row } = await createSeries(input())
    await expect(correctLegacySeries(row.id, { end: 'time' })).rejects.toBeInstanceOf(SeriesValidationError)

    await db.matchLogs.bulkAdd([legacyLog(), legacyLog()])
    await expect(correctLegacySeries('legacy-1', { end: 'time', removeGameIds: ['not-mine'] }))
      .rejects.toBeInstanceOf(SeriesValidationError)
    await expect(correctLegacySeries('legacy-1', { end: 'concession' }))
      .rejects.toBeInstanceOf(SeriesValidationError)
    expect(await db.series.get('legacy-1')).toBeUndefined()
  })

  it('materializeLegacyRow keeps legacy status and undo removes the row', async () => {
    await db.matchLogs.bulkAdd([legacyLog({ result: 'win' }), legacyLog({ result: 'win' })])
    const before = await dump()

    const m = await materializeLegacyRow('legacy-1', { testingPlanId: 'plan-1', addedToPlanAt: '2026-11-29T00:00:00.000Z' })

    const row = await db.series.get('legacy-1')
    expect(row?.verification).toBe('legacy_assumed')
    expect(row?.end).toBeUndefined()
    expect(row?.testingPlanId).toBe('plan-1')
    expect(row?.myDeckVersionId).toBe('v1')
    expect(row?.context.opponentDeck).toBe('Gardevoir ex')
    const [s] = groupIntoSeries(await db.matchLogs.toArray(), await db.series.toArray())
    expect(s.status).toBe('legacy_assumed_finalized')

    await undo(m)
    expect(await dump()).toEqual(before)
  })

  it('materializeLegacyRow rejects keys outside its patch', async () => {
    await db.matchLogs.bulkAdd([legacyLog()])
    const patch = { testingPlanId: 'p', verification: 'verified' } as unknown as Parameters<typeof materializeLegacyRow>[1]
    await expect(materializeLegacyRow('legacy-1', patch)).rejects.toBeInstanceOf(SeriesValidationError)
    expect(await db.series.count()).toBe(0)
  })

  it('undo after a subsequent change is refused', async () => {
    const { games } = await createSeries(input())
    const a = await updateGame(games[0].id, { notes: 'first' })
    await updateGame(games[0].id, { notes: 'second' })
    const current = await dump()

    await expect(undo(a)).rejects.toBeInstanceOf(UndoConflictError)
    expect(await dump()).toEqual(current)
  })

  it('undo of an edit restores the previous game exactly', async () => {
    const { games } = await createSeries(input())
    const before = await dump()
    const m = await updateSeriesContext(games[0].seriesId!, { opponentArchetypeId: 'gardevoir' })

    await undo(m)
    expect(await dump()).toEqual(before)
  })
})

describe('legacy log without a seriesId', () => {
  beforeEach(async () => {
    n = 0
    resetIdFactory()
    await db.open()
    await Promise.all([db.matchLogs.clear(), db.sessions.clear(), db.series.clear()])
    await db.sessions.add(session())
  })

  it('correcting it also writes the seriesId on the game, so the row and the game stay linked', async () => {
    await db.matchLogs.put(legacyLog({ id: 'solo', seriesId: undefined, bestOf: 1, gameNumber: undefined }))
    const before = await dump()
    const m = await correctLegacySeries('solo', { end: 'time' })
    expect((await db.matchLogs.get('solo'))?.seriesId).toBe('solo')
    expect((await db.series.get('solo'))?.verification).toBe('verified')
    await undo(m)
    expect(await dump()).toEqual(before)
  })

  it('materializing its row also writes the seriesId on the game', async () => {
    await db.matchLogs.put(legacyLog({ id: 'solo', seriesId: undefined, bestOf: 1, gameNumber: undefined }))
    const before = await dump()
    const m = await materializeLegacyRow('solo', { testingPlanId: 'plan-1', addedToPlanAt: '2026-08-19T00:00:00.000Z' })
    expect((await db.matchLogs.get('solo'))?.seriesId).toBe('solo')
    await undo(m)
    expect(await dump()).toEqual(before)
  })
})

describe('session delete', () => {
  beforeEach(async () => {
    resetIdFactory()
    await db.open()
    await Promise.all([db.matchLogs.clear(), db.sessions.clear(), db.series.clear()])
    await db.sessions.add(session())
  })

  it('session delete also removes and restores series rows', async () => {
    await createSeries(input())
    await createSeries(input({ end: 'intentional_draw', resultOverride: 'tie', games: [] }))
    const before = await dump()
    const storedSession = await db.sessions.get('s1')

    const removed = await removeSession('s1')
    expect(removed?.series).toHaveLength(2)
    expect(await db.sessions.count()).toBe(0)
    expect(await db.series.count()).toBe(0)
    expect(await db.matchLogs.count()).toBe(0)

    await restoreRemovedSession(removed!)
    expect(await dump()).toEqual(before)
    expect(await db.sessions.get('s1')).toEqual(storedSession)
  })
})

describe('linking an opponent text to an archetype (Merge opponents)', () => {
  beforeEach(async () => {
    n = 0
    resetIdFactory()
    await db.open()
    await Promise.all([db.matchLogs.clear(), db.sessions.clear(), db.series.clear()])
    await db.sessions.add(session())
  })

  it('updates the games and the series context, so matchups group by the archetype', async () => {
    const decided = await createSeries(input())
    const draw = await createSeries(input({ end: 'intentional_draw', resultOverride: 'tie', games: [] }))
    const other = await createSeries(input({
      context: { opponentDeck: 'Charizard ex', opponentDeckConfidence: 'certain', primaryCause: '' },
    }))
    await db.matchLogs.put(legacyLog({ id: 'legacy', seriesId: 'legacy-1', opponentDeck: ' Gardevoir ex ' }))

    const updated = await linkOpponentArchetype('Gardevoir ex', 'gardevoir')

    expect(updated).toBe(3)
    expect((await db.series.get(decided.row.id))?.context.opponentArchetypeId).toBe('gardevoir')
    expect((await db.series.get(draw.row.id))?.context.opponentArchetypeId).toBe('gardevoir')
    expect((await db.series.get(other.row.id))?.context.opponentArchetypeId).toBeUndefined()
    expect((await db.matchLogs.get('legacy'))?.opponentArchetypeId).toBe('gardevoir')

    const series = groupIntoSeries(await db.matchLogs.toArray(), await db.series.toArray())
    const keys = Object.fromEntries(series.map(s => [s.seriesId, opponentGroupKey(s.context)]))
    expect(keys[decided.row.id]).toBe('gardevoir')
    expect(keys[draw.row.id]).toBe('gardevoir')
    expect(keys['legacy-1']).toBe('gardevoir')
    expect(keys[other.row.id]).toBe('legacy:Charizard ex')
  })

  it('counts matches linked, so a series with no games counts and a best of three counts once', async () => {
    await createSeries(input({ end: 'intentional_draw', resultOverride: 'tie', games: [] }))
    expect(await linkOpponentArchetype('Gardevoir ex', 'gardevoir')).toBe(1)

    await createSeries(input())
    await db.matchLogs.put(legacyLog({ id: 'legacy-a', seriesId: 'legacy-1', opponentDeck: 'Charizard ex' }))
    await db.matchLogs.put(legacyLog({ id: 'legacy-b', seriesId: 'legacy-1', opponentDeck: 'Charizard ex' }))
    await db.matchLogs.put(legacyLog({ id: 'legacy-c', seriesId: undefined, opponentDeck: 'Charizard ex' }))
    expect(await linkOpponentArchetype('Gardevoir ex', 'gardevoir')).toBe(1)
    expect(await linkOpponentArchetype('Charizard ex', 'charizard')).toBe(2)
  })

  it('leaves games and rows already linked to another archetype alone', async () => {
    const linked = await createSeries(input({
      context: { opponentDeck: 'Gardevoir ex', opponentArchetypeId: 'other', opponentDeckConfidence: 'certain', primaryCause: '' },
    }))
    const updated = await linkOpponentArchetype('Gardevoir ex', 'gardevoir')
    expect(updated).toBe(0)
    expect((await db.series.get(linked.row.id))?.context.opponentArchetypeId).toBe('other')
    for (const g of linked.games) expect((await db.matchLogs.get(g.id))?.opponentArchetypeId).toBe('other')
  })
})
