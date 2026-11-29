import { describe, it, expect, beforeEach } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from './database'
import { restoreBundle } from './restore'
import { buildExportBundle, parseExportBundle } from '../utils/exportBundle'
import type { RestorePayload } from '../utils/exportBundle'
import bundleV1 from '../utils/__fixtures__/bundle-v1.json'
import type { MatchLog, SeriesRow, TestingPlan } from '../types'

async function clearAll() {
  await Promise.all([
    db.matchLogs.clear(), db.series.clear(), db.sessions.clear(),
    db.decks.clear(), db.deckVersions.clear(), db.archetypes.clear(), db.testingPlans.clear(),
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

const emptyPayload: RestorePayload = {
  matches: [], series: [], testingPlans: [], sessions: [], decks: [], versions: [], archetypes: [],
}

function plan(overrides: Partial<TestingPlan> = {}): TestingPlan {
  return {
    id: 'sample-plan-1',
    name: 'Second Boss test',
    deckId: 'sample-deck-1',
    deckVersionId: 'sample-version-1',
    deckName: 'Gardevoir ex (sample)',
    versionLabel: 'v1.0.0',
    hypothesis: 'A second Boss fixes the prize trade',
    format: 'mixed',
    targets: [{ archetypeId: 'charizard-ex', archetypeName: 'Charizard ex', targetMatches: 4 }],
    skillObjectives: [],
    origin: { kind: 'manual' },
    revisions: [],
    status: 'active',
    createdAt: '2026-08-18T09:00:00.000Z',
    updatedAt: '2026-08-18T09:00:00.000Z',
    ...overrides,
  }
}

function bundleOf({ seriesRows = [], testingPlans = [] }: { seriesRows?: SeriesRow[]; testingPlans?: TestingPlan[] }) {
  return buildExportBundle({
    matches: [], seriesRows, testingPlans, sessions: [], decks: [], versions: [], archetypes: [],
    exportedAt: '2026-08-24T12:00:00.000Z',
  })
}

describe('restoreBundle', () => {
  beforeEach(clearAll)

  it('v1 bundle still restores', async () => {
    const payload = parseExportBundle(JSON.stringify(bundleV1))
    const result = await restoreBundle(payload)

    expect(result).toEqual({ added: 3 + 1 + 1 + 2 + 1, merged: 0, danglingPlanRefs: [] })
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

  it('v1 and v2 bundles still restore', async () => {
    const v2 = bundleOf({ seriesRows: [seriesRow()] })
    const asV2: Record<string, unknown> = { ...v2, version: 2 }
    delete asV2.testingPlans

    const fromV2 = await restoreBundle(parseExportBundle(JSON.stringify(asV2)))
    expect(fromV2.danglingPlanRefs).toEqual([])
    expect(await db.series.count()).toBe(1)
    expect(await db.testingPlans.count()).toBe(0)

    await clearAll()
    const fromV1 = await restoreBundle(parseExportBundle(JSON.stringify(bundleV1)))
    expect(fromV1.added).toBeGreaterThan(0)
    expect(await db.testingPlans.count()).toBe(0)
  })

  describe('testing plans', () => {
    it('bundle v3 round trip includes plans', async () => {
      await db.testingPlans.put(plan({ verdict: 'confirmed', verdictNotes: 'held up', status: 'completed', completedAt: '2026-08-20T00:00:00.000Z' }))
      await db.series.put(seriesRow({ testingPlanId: 'sample-plan-1', addedToPlanAt: '2026-08-19T10:00:00.000Z' }))
      const before = { plans: await db.testingPlans.toArray(), series: await db.series.toArray() }

      const bundle = bundleOf({ seriesRows: before.series, testingPlans: before.plans })
      await clearAll()
      const result = await restoreBundle(parseExportBundle(JSON.stringify(bundle)))

      expect(await db.testingPlans.toArray()).toEqual(before.plans)
      expect(await db.series.toArray()).toEqual(before.series)
      expect(result.danglingPlanRefs).toEqual([])
    })

    it('merges plans by id: backup fields win, fields it lacks are kept, nothing is deleted', async () => {
      await db.testingPlans.bulkPut([
        plan({ notes: 'local notes', verdict: 'inconclusive', hypothesis: 'local hypothesis' }),
        plan({ id: 'local-only', name: 'Only here' }),
      ])
      const result = await restoreBundle({ ...emptyPayload, testingPlans: [plan({ hypothesis: 'backup hypothesis' })] })

      const merged = await db.testingPlans.get('sample-plan-1')
      expect(merged?.hypothesis).toBe('backup hypothesis')
      expect(merged?.notes).toBe('local notes')
      expect(merged?.verdict).toBe('inconclusive')
      expect(await db.testingPlans.get('local-only')).toBeDefined()
      expect(result).toMatchObject({ added: 0, merged: 1 })
    })

    it('lets a backup status replace the local completion date', async () => {
      await db.testingPlans.put(plan({ status: 'completed', completedAt: '2026-08-20T00:00:00.000Z' }))
      await restoreBundle({ ...emptyPayload, testingPlans: [plan({ status: 'active' })] })

      const row = await db.testingPlans.get('sample-plan-1')
      expect(row?.status).toBe('active')
      expect(row).not.toHaveProperty('completedAt')
    })

    it('restoring the same plans twice changes nothing', async () => {
      const payload = { ...emptyPayload, testingPlans: [plan()] }
      await restoreBundle(payload)
      const first = await db.testingPlans.toArray()
      const result = await restoreBundle(payload)

      expect(await db.testingPlans.toArray()).toEqual(first)
      expect(result).toMatchObject({ added: 0, merged: 1 })
    })

    it('keeps a series whose plan is missing and reports it', async () => {
      await db.testingPlans.put(plan())
      const dangling = seriesRow({ id: 'sample-series-dangling', testingPlanId: 'deleted-elsewhere' })
      const linked = seriesRow({ testingPlanId: 'sample-plan-1' })

      const result = await restoreBundle({ ...emptyPayload, series: [linked, dangling] })

      expect(result.danglingPlanRefs).toEqual(['sample-series-dangling'])
      expect((await db.series.get('sample-series-dangling'))?.testingPlanId).toBe('deleted-elsewhere')
    })

    it('writes nothing when the backup has malformed plans', async () => {
      const bad = JSON.stringify({ ...bundleOf({ seriesRows: [seriesRow()] }), testingPlans: [{ id: 'x' }] })
      expect(() => parseExportBundle(bad)).toThrow('malformed testing plans')
      expect(await db.series.count()).toBe(0)
      expect(await db.testingPlans.count()).toBe(0)
    })
  })
})
