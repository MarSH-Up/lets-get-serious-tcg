import { describe, it, expect, beforeEach } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from './database'
import { restoreBundle } from './restore'
import { buildExportBundle, parseExportBundle } from '../utils/exportBundle'
import type { RestorePayload } from '../utils/exportBundle'
import bundleV1 from '../utils/__fixtures__/bundle-v1.json'
import type { MatchLog, SeriesRow } from '../types'

async function clearAll() {
  await Promise.all([
    db.matchLogs.clear(), db.series.clear(), db.sessions.clear(),
    db.decks.clear(), db.deckVersions.clear(), db.archetypes.clear(),
  ])
}

function seriesRow(overrides: Partial<SeriesRow> = {}): SeriesRow {
  return {
    id: 'sample-series-1',
    sessionId: 'sample-session-1',
    myDeckId: 'sample-deck-1',
    myDeckVersionId: 'sample-version-1',
    bestOf: 3,
    verification: 'verified',
    end: 'time',
    context: {
      sessionId: 'sample-session-1', sessionDate: '2026-08-18', sessionType: 'league',
      location: 'Local League (sample)', myDeck: 'Gardevoir ex (sample)', myDeckVersion: 'v1.0.0',
      bestOf: 3, opponentDeck: 'Charizard ex', opponentDeckConfidence: 'certain', primaryCause: '',
    },
    createdAt: '2026-08-18T10:00:00.000Z',
    updatedAt: '2026-08-18T10:20:00.000Z',
    ...overrides,
  }
}

const emptyPayload: RestorePayload = { matches: [], series: [], sessions: [], decks: [], versions: [], archetypes: [] }

describe('restoreBundle', () => {
  beforeEach(clearAll)

  it('v1 bundle still restores', async () => {
    const payload = parseExportBundle(JSON.stringify(bundleV1))
    const result = await restoreBundle(payload)

    expect(result).toEqual({ added: 3 + 1 + 1 + 2 + 1, merged: 0 })
    expect(await db.matchLogs.count()).toBe(3)
    expect(await db.decks.count()).toBe(1)
    expect(await db.deckVersions.count()).toBe(2)
    expect(await db.archetypes.count()).toBe(1)
    expect(await db.series.count()).toBe(0)
  })

  it('links restored v1 games to the version of their session', async () => {
    await restoreBundle(parseExportBundle(JSON.stringify(bundleV1)))
    const game = await db.matchLogs.get('sample-game-1')
    expect(game?.myDeckVersionId).toBe('sample-version-1')
    expect(game?.myDeckId).toBe('sample-deck-1')
  })

  it('restoring v1 over newer data keeps newer fields', async () => {
    const newer: MatchLog = {
      ...(bundleV1.matches[0].games[0] as MatchLog),
      myDeckVersionId: 'v1',
      myDeckId: 'newer-deck',
      notes: 'written after the backup',
    }
    await db.matchLogs.put(newer)
    await db.series.put(seriesRow())

    const result = await restoreBundle(parseExportBundle(JSON.stringify(bundleV1)))

    const game = await db.matchLogs.get('sample-game-1')
    expect(game?.myDeckVersionId).toBe('v1')
    expect(game?.myDeckId).toBe('newer-deck')
    expect(game?.notes).toBe('written after the backup')
    expect(game?.result).toBe('win')
    expect(await db.series.get('sample-series-1')).toEqual(seriesRow())
    expect(result.merged).toBe(1)
  })

  it('lets backup fields win over local ones and deletes nothing', async () => {
    await db.matchLogs.put({
      ...(bundleV1.matches[0].games[0] as MatchLog),
      result: 'loss',
    })
    await db.matchLogs.put({
      ...(bundleV1.matches[1].games[0] as MatchLog),
      id: 'local-only',
      seriesId: 'local-only',
    })

    await restoreBundle(parseExportBundle(JSON.stringify(bundleV1)))

    expect((await db.matchLogs.get('sample-game-1'))?.result).toBe('win')
    expect(await db.matchLogs.get('local-only')).toBeDefined()
    expect(await db.matchLogs.count()).toBe(4)
  })

  it('does not let an undefined backup field erase a local value', async () => {
    await db.matchLogs.put({
      ...(bundleV1.matches[0].games[0] as MatchLog),
      notes: 'keep me',
    })
    const payload = parseExportBundle(JSON.stringify(bundleV1))
    payload.matches = payload.matches.map(m => ({ ...m, notes: undefined }))

    await restoreBundle(payload)
    expect((await db.matchLogs.get('sample-game-1'))?.notes).toBe('keep me')
  })

  it('round trip v2 is lossless, including a zero-game ID row', async () => {
    await restoreBundle(parseExportBundle(JSON.stringify(bundleV1)))
    const timed = seriesRow()
    const zeroGame = seriesRow({
      id: 'sample-series-zero',
      end: 'intentional_draw',
      resultOverride: 'tie',
      bestOf: 1,
      note: 'ID before round 1',
      context: { ...seriesRow().context, bestOf: 1, opponentDeck: 'Dragapult ex' },
      createdAt: '2026-08-18T11:00:00.000Z',
    })
    await db.series.bulkPut([timed, zeroGame])

    const read = async () => ({
      matches: await db.matchLogs.orderBy('id').toArray(),
      series: await db.series.orderBy('id').toArray(),
      sessions: await db.sessions.orderBy('id').toArray(),
      decks: await db.decks.orderBy('id').toArray(),
      versions: await db.deckVersions.orderBy('id').toArray(),
      archetypes: await db.archetypes.orderBy('id').toArray(),
    })
    const before = await read()

    const bundle = buildExportBundle({
      matches: before.matches, seriesRows: before.series, sessions: before.sessions,
      decks: before.decks, versions: before.versions, archetypes: before.archetypes,
      exportedAt: '2026-08-24T12:00:00.000Z',
    })
    await clearAll()
    const result = await restoreBundle(parseExportBundle(JSON.stringify(bundle)))

    expect(await read()).toEqual(before)
    expect(result.merged).toBe(0)
    expect(result.added).toBe(before.matches.length + 2 + 1 + 1 + 2 + 1)
  })

  it('restoring the same backup twice changes nothing', async () => {
    const payload = parseExportBundle(JSON.stringify(bundleV1))
    await restoreBundle(payload)
    const first = await db.matchLogs.orderBy('id').toArray()
    const result = await restoreBundle(payload)

    expect(await db.matchLogs.orderBy('id').toArray()).toEqual(first)
    expect(result.added).toBe(0)
    expect(result.merged).toBeGreaterThan(0)
  })

  it('merges verification, end and resultOverride as a unit: backup legacy_assumed clears the local end', async () => {
    await db.series.put(seriesRow({ end: 'concession', resultOverride: 'win' }))
    const legacy = seriesRow({ verification: 'legacy_assumed', end: undefined, resultOverride: undefined })
    await restoreBundle({ ...emptyPayload, series: [legacy] })

    const row = await db.series.get('sample-series-1')
    expect(row?.verification).toBe('legacy_assumed')
    expect(row).not.toHaveProperty('end')
    expect(row).not.toHaveProperty('resultOverride')
    expect(row?.note).toBeUndefined()
  })

  it('backup verified with an end replaces a local legacy_assumed row', async () => {
    await db.series.put(seriesRow({ verification: 'legacy_assumed', end: undefined }))
    await restoreBundle({ ...emptyPayload, series: [seriesRow({ end: 'time' })] })

    const row = await db.series.get('sample-series-1')
    expect(row?.verification).toBe('verified')
    expect(row?.end).toBe('time')
  })

  it('keeps other series fields on the generic merge rule', async () => {
    await db.series.put(seriesRow({ note: 'local note', testingPlanId: 'plan-1' }))
    await restoreBundle({ ...emptyPayload, series: [seriesRow({ end: 'decided' })] })

    const row = await db.series.get('sample-series-1')
    expect(row?.note).toBe('local note')
    expect(row?.testingPlanId).toBe('plan-1')
    expect(row?.end).toBe('decided')
  })
})
