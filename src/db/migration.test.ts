import { describe, it, expect, beforeEach } from 'vitest'
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { applySchema } from './schema'
import type { Deck, MatchLog, TestingPlan } from '../types'

const DB_NAME = 'migration-test'

/** The v1/v2 schema, i.e. what an existing install looks like before the upgrade. */
function openLegacyDb() {
  const db = new Dexie(DB_NAME)
  db.version(1).stores({
    sessions: '&id, isActive, createdAt',
    decks: '&id, name, createdAt',
    deckVersions: '&id, deckId, createdAt',
    matchLogs: '&id, sessionId, createdAt, result',
  })
  db.version(2).stores({ archetypes: '&id, name, source' })
  return db
}

/** The v3 schema, i.e. an install that already ran the series backfill. */
function openV3Db() {
  const db = openLegacyDb()
  db.version(3).stores({ matchLogs: '&id, sessionId, createdAt, result, seriesId' })
  return db
}

/** The v4 schema, i.e. an install that already has the series table. */
function openV4Db() {
  const db = openV3Db()
  db.version(4).stores({
    matchLogs: '&id, sessionId, createdAt, result, seriesId, myDeckVersionId',
    series: '&id, sessionId, myDeckVersionId, createdAt',
  })
  return db
}

/** The v6 schema, i.e. an install that already has testing plans and the meta personal tables. */
function openV6Db() {
  const db = openV4Db()
  db.version(5).stores({
    testingPlans: '&id, status, deckVersionId, createdAt',
    series: '&id, sessionId, myDeckVersionId, createdAt, testingPlanId',
  })
  db.version(6).stores({
    archetypeMappings: '&id, archetypeId, provider',
    competitivePeriods: '&id, effectiveFrom',
    tournamentPeriodOverrides: '&id, tournamentId',
  })
  return db
}

/** The current schema, as the app declares it. */
function openCurrentDb() {
  const db = new Dexie(DB_NAME)
  applySchema(db)
  return db
}

let n = 0
function legacyGame(overrides: Partial<MatchLog> = {}): MatchLog {
  n += 1
  return {
    id: `m${n}`,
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
    createdAt: `2026-08-18T10:${String(n).padStart(2, '0')}:00.000Z`,
    ...overrides,
  }
}

describe('v3 series migration', () => {
  beforeEach(async () => {
    await Dexie.delete(DB_NAME)
  })

  it('backfills seriesId on existing logs without losing any data', async () => {
    n = 0
    const legacy = openLegacyDb()
    await legacy.open()
    await legacy.table('matchLogs').bulkAdd([
      legacyGame({ id: 'r1g1', roundNumber: 1, gameNumber: 1, result: 'win' }),
      legacyGame({ id: 'r1g2', roundNumber: 1, gameNumber: 2, result: 'loss' }),
      legacyGame({ id: 'r1g3', roundNumber: 1, gameNumber: 3, result: 'win' }),
      legacyGame({ id: 'r2g1', roundNumber: 2, gameNumber: 1, result: 'loss', opponentDeck: 'Miraidon ex' }),
      legacyGame({ id: 'bo1', bestOf: 1, roundNumber: undefined, gameNumber: undefined, result: 'win' }),
    ])
    legacy.close()

    const db = openCurrentDb()
    await db.open()
    const rows = await db.table<MatchLog>('matchLogs').toArray()
    db.close()

    expect(rows).toHaveLength(5)
    expect(rows.every(r => !!r.seriesId)).toBe(true)

    const byId = Object.fromEntries(rows.map(r => [r.id, r.seriesId]))
    // The three games of round 1 became one series
    expect(byId.r1g1).toBe(byId.r1g2)
    expect(byId.r1g2).toBe(byId.r1g3)
    // Different round and the BO1 stayed separate
    expect(byId.r2g1).not.toBe(byId.r1g1)
    expect(byId.bo1).not.toBe(byId.r1g1)

    // Original fields survived the upgrade untouched
    const g2 = rows.find(r => r.id === 'r1g2')!
    expect(g2.result).toBe('loss')
    expect(g2.myDeck).toBe('Dragapult Dusknoir')
    expect(g2.opponentDeck).toBe('Gardevoir ex')
  })

  it('upgrades an empty database without error', async () => {
    const legacy = openLegacyDb()
    await legacy.open()
    legacy.close()

    const db = openCurrentDb()
    await db.open()
    expect(await db.table('matchLogs').count()).toBe(0)
    expect(db.verno).toBe(8)
    db.close()
  })

  it('makes seriesId queryable so a whole match can be deleted at once', async () => {
    n = 0
    const legacy = openLegacyDb()
    await legacy.open()
    await legacy.table('matchLogs').bulkAdd([
      legacyGame({ id: 'a1', roundNumber: 4, gameNumber: 1 }),
      legacyGame({ id: 'a2', roundNumber: 4, gameNumber: 2 }),
      legacyGame({ id: 'keep', roundNumber: 5, gameNumber: 1 }),
    ])
    legacy.close()

    const db = openCurrentDb()
    await db.open()
    const first = await db.table<MatchLog>('matchLogs').get('a1')
    const removed = await db.table<MatchLog>('matchLogs').where('seriesId').equals(first!.seriesId!).delete()
    const left = await db.table<MatchLog>('matchLogs').toArray()
    db.close()

    expect(removed).toBe(2)
    expect(left.map(r => r.id)).toEqual(['keep'])
  })

  it('opening v3 data with v4 changes no row', async () => {
    n = 0
    const v3 = openV3Db()
    await v3.open()
    await v3.table('matchLogs').bulkAdd([
      legacyGame({ id: 'a1', seriesId: 'series-a', roundNumber: 1, gameNumber: 1 }),
      legacyGame({ id: 'a2', seriesId: 'series-a', roundNumber: 1, gameNumber: 2 }),
      legacyGame({ id: 'b1', seriesId: 'legacy-solo|b1-0', bestOf: 1 }),
    ])
    const before = await v3.table<MatchLog>('matchLogs').orderBy('id').toArray()
    v3.close()

    const db = openCurrentDb()
    await db.open()
    const after = await db.table<MatchLog>('matchLogs').orderBy('id').toArray()
    const seriesCount = await db.table('series').count()
    db.close()

    expect(after).toEqual(before)
    expect(seriesCount).toBe(0)
  })
})

describe('v5 testing plans', () => {
  beforeEach(async () => {
    await Dexie.delete(DB_NAME)
  })

  it('opening v4 data with v5 changes no row', async () => {
    n = 0
    const v4 = openV4Db()
    await v4.open()
    await v4.table('sessions').add({ id: 's1', type: 'league', isActive: true, createdAt: '2026-08-18T10:00:00.000Z' })
    await v4.table('matchLogs').bulkAdd([
      legacyGame({ id: 'a1', seriesId: 'series-a', roundNumber: 1, gameNumber: 1 }),
      legacyGame({ id: 'a2', seriesId: 'series-a', roundNumber: 1, gameNumber: 2 }),
    ])
    await v4.table('series').add({ id: 'series-a', sessionId: 's1', myDeckVersionId: 'dv1', createdAt: '2026-08-18T10:00:00.000Z' })
    const before = {
      sessions: await v4.table('sessions').orderBy('id').toArray(),
      matchLogs: await v4.table('matchLogs').orderBy('id').toArray(),
      series: await v4.table('series').orderBy('id').toArray(),
    }
    v4.close()

    const db = openCurrentDb()
    await db.open()
    const after = {
      sessions: await db.table('sessions').orderBy('id').toArray(),
      matchLogs: await db.table('matchLogs').orderBy('id').toArray(),
      series: await db.table('series').orderBy('id').toArray(),
    }
    const plans = await db.table('testingPlans').count()
    const bySeriesPlan = await db.table('series').where('testingPlanId').equals('p1').count()
    db.close()

    expect(after).toEqual(before)
    expect(plans).toBe(0)
    expect(bySeriesPlan).toBe(0)
  })
})

describe('v6 meta personal tables', () => {
  beforeEach(async () => {
    await Dexie.delete(DB_NAME)
  })

  it('opening v4 data with v6 adds empty meta personal tables and changes no row', async () => {
    n = 0
    const v4 = openV4Db()
    await v4.open()
    await v4.table('sessions').add({ id: 's1', type: 'league', isActive: true, createdAt: '2026-08-18T10:00:00.000Z' })
    await v4.table('decks').add({ id: 'd1', name: 'Dragapult Dusknoir', createdAt: '2026-08-18T09:00:00.000Z' })
    await v4.table('deckVersions').add({ id: 'dv1', deckId: 'd1', createdAt: '2026-08-18T09:00:00.000Z' })
    await v4.table('archetypes').add({ id: 'dragapult-dusknoir', name: 'Dragapult Dusknoir', source: 'seed' })
    await v4.table('matchLogs').bulkAdd([
      legacyGame({ id: 'a1', seriesId: 'series-a', roundNumber: 1, gameNumber: 1 }),
      legacyGame({ id: 'a2', seriesId: 'series-a', roundNumber: 1, gameNumber: 2 }),
    ])
    await v4.table('series').add({ id: 'series-a', sessionId: 's1', myDeckVersionId: 'dv1', createdAt: '2026-08-18T10:00:00.000Z' })
    const tables = ['sessions', 'decks', 'deckVersions', 'archetypes', 'matchLogs', 'series'] as const
    const before: Record<string, unknown[]> = {}
    for (const name of tables) before[name] = await v4.table(name).orderBy('id').toArray()
    v4.close()

    const db = openCurrentDb()
    await db.open()
    const after: Record<string, unknown[]> = {}
    for (const name of tables) after[name] = await db.table(name).orderBy('id').toArray()
    const counts = {
      archetypeMappings: await db.table('archetypeMappings').count(),
      competitivePeriods: await db.table('competitivePeriods').count(),
      tournamentPeriodOverrides: await db.table('tournamentPeriodOverrides').count(),
    }
    const indexed = {
      byArchetype: await db.table('archetypeMappings').where('archetypeId').equals('x').count(),
      byProvider: await db.table('archetypeMappings').where('provider').equals('limitless-play').count(),
      byFrom: await db.table('competitivePeriods').where('effectiveFrom').aboveOrEqual('2026-01-01').count(),
      byTournament: await db.table('tournamentPeriodOverrides').where('tournamentId').equals('t1').count(),
    }
    const verno = db.verno
    db.close()

    expect(after).toEqual(before)
    expect(verno).toBe(8)
    expect(counts).toEqual({ archetypeMappings: 0, competitivePeriods: 0, tournamentPeriodOverrides: 0 })
    expect(indexed).toEqual({ byArchetype: 0, byProvider: 0, byFrom: 0, byTournament: 0 })
  })
})

const V6_TABLES = [
  'sessions',
  'decks',
  'deckVersions',
  'archetypes',
  'matchLogs',
  'series',
  'testingPlans',
  'archetypeMappings',
  'competitivePeriods',
  'tournamentPeriodOverrides',
] as const

function manualPlan(): TestingPlan {
  return {
    id: 'p1',
    name: 'Gardevoir gauntlet',
    deckId: 'd1',
    deckVersionId: 'dv1',
    deckName: 'Dragapult Dusknoir',
    versionLabel: 'v1.0.0',
    hypothesis: 'Two Counter Catcher fix the late game',
    format: 'bo3',
    targets: [{ archetypeId: 'gardevoir-ex', archetypeName: 'Gardevoir ex', targetMatches: 10 }],
    skillObjectives: [],
    origin: { kind: 'manual' },
    revisions: [],
    status: 'active',
    createdAt: '2026-08-18T10:00:00.000Z',
    updatedAt: '2026-08-18T10:00:00.000Z',
  }
}

const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult ex', createdAt: '2026-08-18T09:00:00.000Z' }

async function seedV6(db: Dexie): Promise<void> {
  const at = '2026-08-18T10:00:00.000Z'
  await db.table('sessions').add({ id: 's1', type: 'league', isActive: true, createdAt: at })
  await db.table('decks').add(DECK)
  await db.table('deckVersions').add({ id: 'dv1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: at })
  await db.table('archetypes').add({ id: 'gardevoir-ex', name: 'Gardevoir ex', icons: [], source: 'seed', updatedAt: at })
  await db.table('matchLogs').bulkAdd([
    legacyGame({ id: 'a1', seriesId: 'series-a', roundNumber: 1, gameNumber: 1 }),
    legacyGame({ id: 'a2', seriesId: 'series-a', roundNumber: 1, gameNumber: 2 }),
  ])
  await db.table('series').add({ id: 'series-a', sessionId: 's1', myDeckVersionId: 'dv1', testingPlanId: 'p1', createdAt: at })
  await db.table('testingPlans').add(manualPlan())
  await db.table('archetypeMappings').add({
    id: 'limitless-play:gardevoir-ex', provider: 'limitless-play', externalId: 'gardevoir-ex', archetypeId: 'gardevoir-ex',
    mappedBy: 'auto', createdAt: at, updatedAt: at,
  })
  await db.table('competitivePeriods').add({
    id: 'period-1', name: 'Fictional period', format: 'standard', platform: 'any', effectiveFrom: '2026-04-10',
    legalExpansions: [], regulationMarks: ['H', 'I'], source: 'user', verification: 'unverified', version: 1,
  })
  await db.table('tournamentPeriodOverrides').add({ id: 't1', tournamentId: 't1', periodId: 'period-1', createdAt: at, updatedAt: at })
}

describe('v7 meta snapshots', () => {
  beforeEach(async () => {
    await Dexie.delete(DB_NAME)
  })

  it('opening v6 data with v7 adds an empty metaSnapshots table and changes no row', async () => {
    n = 0
    const v6 = openV6Db()
    await v6.open()
    await seedV6(v6)
    const before: Record<string, unknown[]> = {}
    for (const name of V6_TABLES) before[name] = await v6.table(name).orderBy('id').toArray()
    v6.close()

    const db = openCurrentDb()
    await db.open()
    const after: Record<string, unknown[]> = {}
    for (const name of V6_TABLES) after[name] = await db.table(name).orderBy('id').toArray()
    const snapshots = await db.table('metaSnapshots').count()
    const byCreatedAt = await db.table('metaSnapshots').where('createdAt').aboveOrEqual('2026-01-01').count()
    const verno = db.verno
    db.close()

    expect(Object.values(before).every(rows => rows.length > 0)).toBe(true)
    expect(after).toEqual(before)
    expect(verno).toBe(8)
    expect(snapshots).toBe(0)
    expect(byCreatedAt).toBe(0)
  })

  it('a plan with origin manual and a deck without archetypeId read back unchanged', async () => {
    n = 0
    const v6 = openV6Db()
    await v6.open()
    await seedV6(v6)
    v6.close()

    const db = openCurrentDb()
    await db.open()
    const plan = await db.table<TestingPlan>('testingPlans').get('p1')
    const deck = await db.table<Deck>('decks').get('d1')
    db.close()

    expect(plan).toEqual(manualPlan())
    expect(plan?.origin).toEqual({ kind: 'manual' })
    expect(deck).toEqual(DECK)
    expect(deck && 'archetypeId' in deck).toBe(false)
  })
})

describe('v8 ai reviews', () => {
  beforeEach(async () => {
    await Dexie.delete(DB_NAME)
  })

  it('opening v6 data with v8 adds an empty aiReviews table and changes no row', async () => {
    n = 0
    const v6 = openV6Db()
    await v6.open()
    await seedV6(v6)
    const before: Record<string, unknown[]> = {}
    for (const name of V6_TABLES) before[name] = await v6.table(name).orderBy('id').toArray()
    v6.close()

    const db = openCurrentDb()
    await db.open()
    const after: Record<string, unknown[]> = {}
    for (const name of V6_TABLES) after[name] = await db.table(name).orderBy('id').toArray()
    const reviews = await db.table('aiReviews').count()
    const indexed = {
      byGame: await db.table('aiReviews').where('gameId').equals('a1').count(),
      bySeries: await db.table('aiReviews').where('seriesId').equals('series-a').count(),
      byHash: await db.table('aiReviews').where('inputHash').equals('h').count(),
      byCreatedAt: await db.table('aiReviews').where('createdAt').aboveOrEqual('2026-01-01').count(),
    }
    const verno = db.verno
    db.close()

    expect(Object.values(before).every(rows => rows.length > 0)).toBe(true)
    expect(after).toEqual(before)
    expect(verno).toBe(8)
    expect(reviews).toBe(0)
    expect(indexed).toEqual({ byGame: 0, bySeries: 0, byHash: 0, byCreatedAt: 0 })
  })
})
