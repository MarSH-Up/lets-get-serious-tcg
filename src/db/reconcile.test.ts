import { describe, it, expect, beforeEach } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from './database'
import { reconcileLegacyLinks } from './reconcile'
import type { MatchLog, Session } from '../types'

let n = 0
function session(overrides: Partial<Session> = {}): Session {
  return {
    id: 's1',
    type: 'league',
    location: 'store',
    sessionDate: '2026-08-18',
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    isActive: false,
    createdAt: '2026-08-18T09:00:00.000Z',
    ...overrides,
  }
}

function log(overrides: Partial<MatchLog> = {}): MatchLog {
  n += 1
  return {
    id: `m${n}`,
    sessionId: 's1',
    sessionDate: '2026-08-18',
    sessionType: 'league',
    location: 'store',
    myDeck: 'Dragapult Dusknoir',
    myDeckVersion: 'v1.0.0',
    bestOf: 1,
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

describe('reconcileLegacyLinks', () => {
  beforeEach(async () => {
    n = 0
    await db.open()
    await Promise.all([
      db.matchLogs.clear(),
      db.sessions.clear(),
      db.decks.clear(),
      db.deckVersions.clear(),
      db.series.clear(),
    ])
  })

  it("links logs to their session's deck and version", async () => {
    await db.sessions.add(session())
    await db.deckVersions.add({ id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' })
    await db.matchLogs.add(log({ id: 'a' }))

    const report = await reconcileLegacyLinks()
    const row = await db.matchLogs.get('a')

    expect(row?.myDeckId).toBe('d1')
    expect(row?.myDeckVersionId).toBe('v1')
    expect(report.linked).toBe(1)
  })

  it('links even if the version was deleted', async () => {
    await db.sessions.add(session())
    await db.matchLogs.add(log({ id: 'a' }))

    await reconcileLegacyLinks()
    const row = await db.matchLogs.get('a')

    expect(row?.myDeckVersionId).toBe('v1')
  })

  it('leaves logs without a session unknown', async () => {
    await db.matchLogs.add(log({ id: 'a', sessionId: 'gone' }))

    const report = await reconcileLegacyLinks()
    const row = await db.matchLogs.get('a')

    expect(row?.myDeckId).toBeUndefined()
    expect(row?.myDeckVersionId).toBeUndefined()
    expect(report.stillUnknown).toBe(1)
  })

  it('never overwrites existing ids', async () => {
    await db.sessions.add(session())
    await db.matchLogs.add(log({ id: 'a', myDeckId: 'dX', myDeckVersionId: 'vX' }))

    await reconcileLegacyLinks()
    const row = await db.matchLogs.get('a')

    expect(row?.myDeckId).toBe('dX')
    expect(row?.myDeckVersionId).toBe('vX')
  })

  it('is idempotent', async () => {
    await db.sessions.add(session())
    await db.matchLogs.bulkAdd([log({ id: 'a' }), log({ id: 'b', sessionId: 'gone' })])

    await reconcileLegacyLinks()
    const afterFirst = await db.matchLogs.orderBy('id').toArray()
    const report = await reconcileLegacyLinks()
    const afterSecond = await db.matchLogs.orderBy('id').toArray()

    expect(report.linked).toBe(0)
    expect(report.seriesIdsFilled).toBe(0)
    expect(afterSecond).toEqual(afterFirst)
  })

  it('links rows inserted after a previous run', async () => {
    await db.sessions.add(session())
    await db.matchLogs.add(log({ id: 'a' }))
    await reconcileLegacyLinks()

    await db.matchLogs.bulkAdd([log({ id: 'late' })])
    const report = await reconcileLegacyLinks()
    const row = await db.matchLogs.get('late')

    expect(report.linked).toBe(1)
    expect(row?.myDeckVersionId).toBe('v1')
  })

  it('fills missing seriesId with the legacy rule', async () => {
    await db.sessions.add(session())
    await db.matchLogs.add(log({ id: 'a' }))

    const report = await reconcileLegacyLinks()
    const row = await db.matchLogs.get('a')

    expect(row?.seriesId?.startsWith('legacy-')).toBe(true)
    expect(report.seriesIdsFilled).toBe(1)
  })

  it('ignores name matches', async () => {
    await db.decks.add({
      id: 'd9',
      name: 'Dragapult Dusknoir',
      archetype: 'Dragapult',
      createdAt: '2026-08-01T00:00:00.000Z',
    })
    await db.deckVersions.add({
      id: 'v9',
      deckId: 'd9',
      versionLabel: 'v1.0.0',
      createdAt: '2026-08-01T00:00:00.000Z',
    })
    await db.matchLogs.add(log({ id: 'a', sessionId: 'gone' }))

    await reconcileLegacyLinks()
    const row = await db.matchLogs.get('a')

    expect(row?.myDeckId).toBeUndefined()
    expect(row?.myDeckVersionId).toBeUndefined()
  })

  it('reconciles more than one batch of legacy rows and writes nothing on the second run', async () => {
    const total = 450
    await db.sessions.add(session())
    await db.matchLogs.bulkAdd(Array.from({ length: total }, (_, i) => log({ id: `bulk${i}` })))

    const first = await reconcileLegacyLinks()
    const rows = await db.matchLogs.toArray()
    const second = await reconcileLegacyLinks()

    expect(first.seriesIdsFilled).toBe(total)
    expect(first.linked).toBe(total)
    expect(rows.every(r => r.seriesId?.startsWith('legacy-') && r.myDeckVersionId === 'v1')).toBe(true)
    expect(second).toEqual({ linked: 0, stillUnknown: 0, seriesIdsFilled: 0 })
  })
})
