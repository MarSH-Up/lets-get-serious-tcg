import { describe, it, expect, beforeEach, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from './database'
import { restoreBundle } from './restore'
import { buildExportBundle, parseExportBundle } from '../utils/exportBundle'
import type { RestorePayload } from '../utils/exportBundle'
import bundleV1 from '../utils/__fixtures__/bundle-v1.json'
import officialDataset from '../meta/__fixtures__/official-dataset.v1.json'
import { metaDb } from '../meta/db'
import { importOfficialDataset } from '../meta/officialImport/importer'
import { OfficialDatasetSchema } from '../meta/officialImport/schema'
import { sampleSnapshot } from '../meta/__fixtures__/snapshot'
import { sampleReview } from '../ai/reviews/__fixtures__/review'
import type { ArchetypeMapping, CompetitivePeriod, MatchLog, SeriesRow, TestingPlan, TournamentPeriodOverride } from '../types'

async function clearAll() {
  await Promise.all([
    db.matchLogs.clear(), db.series.clear(), db.sessions.clear(),
    db.decks.clear(), db.deckVersions.clear(), db.archetypes.clear(), db.testingPlans.clear(),
    db.archetypeMappings.clear(), db.competitivePeriods.clear(), db.tournamentPeriodOverrides.clear(), db.metaSnapshots.clear(),
    db.aiReviews.clear(),
    ...metaDb.tables.map(t => t.clear()),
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
  archetypeMappings: [], competitivePeriods: [], tournamentPeriodOverrides: [], metaSnapshots: [], aiReviews: [], officialImports: [],
}

const NOW = '2026-11-29T12:00:00.000Z'

function mapping(overrides: Partial<ArchetypeMapping> = {}): ArchetypeMapping {
  return {
    id: 'limitless-play:gardevoir', provider: 'limitless-play', externalId: 'gardevoir', archetypeId: 'gardevoir-ex',
    mappedBy: 'auto', createdAt: '2026-11-20T10:00:00.000Z', updatedAt: '2026-11-20T10:00:00.000Z',
    ...overrides,
  }
}

const PERIOD: CompetitivePeriod = {
  id: 'user-period-1', name: 'Sample period', format: 'STANDARD', platform: 'any', effectiveFrom: '2026-09-01',
  legalExpansions: ['SVI'], regulationMarks: ['G', 'H'], source: 'user', verification: 'unverified', version: 1,
}

const OVERRIDE: TournamentPeriodOverride = {
  id: 'limitless-play:t1', tournamentId: 'limitless-play:t1', periodId: 'user-period-1',
  createdAt: '2026-11-22T10:00:00.000Z', updatedAt: '2026-11-22T10:00:00.000Z',
}

const DATASET = OfficialDatasetSchema.parse(officialDataset)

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

function bundleOf(input: Partial<Parameters<typeof buildExportBundle>[0]>) {
  return buildExportBundle({
    matches: [], sessions: [], decks: [], versions: [], archetypes: [],
    exportedAt: '2026-08-24T12:00:00.000Z',
    ...input,
  })
}

describe('restoreBundle', () => {
  beforeEach(clearAll)

  it('v1 bundle still restores', async () => {
    const payload = parseExportBundle(JSON.stringify(bundleV1))
    const result = await restoreBundle(payload)

    expect(result).toEqual({ added: 3 + 1 + 1 + 2 + 1, merged: 0, danglingPlanRefs: [], officialImports: { added: 0, skipped: 0 }, largeSnapshots: 0 })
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

    it('keeps the local revisions, objectives and origin when the backup plan lacks them', async () => {
      const revisions = [{ at: '2026-08-20T10:00:00.000Z', field: 'hypothesis' as const, previous: 'Older idea' }]
      // Objectives and a non-manual origin are what a newer app writes; whatever is local must survive.
      const local = plan({
        revisions,
        skillObjectives: [{ id: 'obj-1', text: 'Count prizes before Boss' }],
        origin: { kind: 'template', name: 'Sample template' },
      } as unknown as Partial<TestingPlan>)
      await db.testingPlans.put(local)
      const bare: Partial<TestingPlan> = plan({ hypothesis: 'backup hypothesis' })
      delete bare.revisions
      delete bare.skillObjectives
      delete bare.origin

      await restoreBundle(parseExportBundle(JSON.stringify(bundleOf({ testingPlans: [bare as TestingPlan] }))))

      const row = await db.testingPlans.get('sample-plan-1')
      expect(row?.hypothesis).toBe('backup hypothesis')
      expect(row?.revisions).toEqual(local.revisions)
      expect(row?.skillObjectives).toEqual(local.skillObjectives)
      expect(row?.origin).toEqual(local.origin)
    })

    it('gives a backup plan absent locally the default revisions, objectives and origin', async () => {
      const bare: Partial<TestingPlan> = plan()
      delete bare.revisions
      delete bare.skillObjectives
      delete bare.origin

      await restoreBundle(parseExportBundle(JSON.stringify(bundleOf({ testingPlans: [bare as TestingPlan] }))))

      const row = await db.testingPlans.get('sample-plan-1')
      expect(row?.revisions).toEqual([])
      expect(row?.skillObjectives).toEqual([])
      expect(row?.origin).toEqual({ kind: 'manual' })
    })

    it('writes nothing when the backup has malformed plans', async () => {
      const bad = JSON.stringify({ ...bundleOf({ seriesRows: [seriesRow()] }), testingPlans: [{ id: 'x' }] })
      expect(() => parseExportBundle(bad)).toThrow('malformed testing plans')
      expect(await db.series.count()).toBe(0)
      expect(await db.testingPlans.count()).toBe(0)
    })
  })

  describe('meta intelligence (bundle v4)', () => {
    it('bundle v4 round trip includes the personal meta tables', async () => {
      await db.archetypeMappings.put(mapping({ mappedBy: 'user' }))
      await db.competitivePeriods.put(PERIOD)
      await db.tournamentPeriodOverrides.put(OVERRIDE)
      const before = {
        archetypeMappings: await db.archetypeMappings.toArray(),
        competitivePeriods: await db.competitivePeriods.toArray(),
        tournamentPeriodOverrides: await db.tournamentPeriodOverrides.toArray(),
      }

      const bundle = bundleOf(before)
      await clearAll()
      const result = await restoreBundle(parseExportBundle(JSON.stringify(bundle)))

      expect(await db.archetypeMappings.toArray()).toEqual(before.archetypeMappings)
      expect(await db.competitivePeriods.toArray()).toEqual(before.competitivePeriods)
      expect(await db.tournamentPeriodOverrides.toArray()).toEqual(before.tournamentPeriodOverrides)
      expect(result).toMatchObject({ added: 3, merged: 0 })
    })

    it('v1, v2 and v3 bundles restore with meta tables untouched', async () => {
      const localMapping = mapping({ mappedBy: 'user' })
      const seed = async () => {
        await db.archetypeMappings.put(localMapping)
        await db.competitivePeriods.put(PERIOD)
        await db.tournamentPeriodOverrides.put(OVERRIDE)
      }
      const expectUntouched = async () => {
        expect(await db.archetypeMappings.toArray()).toEqual([localMapping])
        expect(await db.competitivePeriods.toArray()).toEqual([PERIOD])
        expect(await db.tournamentPeriodOverrides.toArray()).toEqual([OVERRIDE])
        expect(await metaDb.officialImports.count()).toBe(0)
      }
      const strip = (version: number, keys: string[]) => {
        const old: Record<string, unknown> = { ...bundleOf({ seriesRows: [seriesRow()], testingPlans: [plan()] }), version }
        for (const key of keys) delete old[key]
        return JSON.stringify(old)
      }
      const meta = ['archetypeMappings', 'competitivePeriods', 'tournamentPeriodOverrides', 'officialImports']

      for (const text of [JSON.stringify(bundleV1), strip(2, ['testingPlans', ...meta]), strip(3, meta)]) {
        await clearAll()
        await seed()
        const result = await restoreBundle(parseExportBundle(text))
        expect(result.added).toBeGreaterThan(0)
        await expectUntouched()
      }
    })

    it('restore keeps a local user mapping over a backup auto mapping', async () => {
      const local = mapping({ archetypeId: 'gardevoir-ex', mappedBy: 'user', updatedAt: '2026-11-25T10:00:00.000Z' })
      await db.archetypeMappings.put(local)
      await restoreBundle({ ...emptyPayload, archetypeMappings: [mapping({ archetypeId: 'other-deck', mappedBy: 'auto' })] })
      expect(await db.archetypeMappings.get(local.id)).toEqual(local)
    })

    it('a backup user mapping replaces a local one, auto or user', async () => {
      await db.archetypeMappings.bulkPut([
        mapping({ mappedBy: 'auto' }),
        mapping({ id: 'limitless-play:charizard', externalId: 'charizard', archetypeId: 'charizard-ex', mappedBy: 'user' }),
      ])
      await restoreBundle({
        ...emptyPayload,
        archetypeMappings: [
          mapping({ archetypeId: 'gardevoir-ex-alt', mappedBy: 'user' }),
          mapping({ id: 'limitless-play:charizard', externalId: 'charizard', archetypeId: 'charizard-pidgeot', mappedBy: 'user' }),
        ],
      })
      expect((await db.archetypeMappings.get('limitless-play:gardevoir'))).toMatchObject({ archetypeId: 'gardevoir-ex-alt', mappedBy: 'user' })
      expect((await db.archetypeMappings.get('limitless-play:charizard'))?.archetypeId).toBe('charizard-pidgeot')
    })

    it('merges periods and overrides by id like any other row', async () => {
      await db.competitivePeriods.put({ ...PERIOD, name: 'Local name' })
      await db.tournamentPeriodOverrides.put({ ...OVERRIDE, periodId: 'local-period' })
      const result = await restoreBundle({
        ...emptyPayload,
        competitivePeriods: [{ ...PERIOD, version: 2 }],
        tournamentPeriodOverrides: [OVERRIDE],
      })
      expect(await db.competitivePeriods.get(PERIOD.id)).toEqual({ ...PERIOD, version: 2 })
      expect((await db.tournamentPeriodOverrides.get(OVERRIDE.id))?.periodId).toBe('user-period-1')
      expect(result).toMatchObject({ added: 0, merged: 2 })
    })

    it('restore re-imports absent official datasets and skips present ones', async () => {
      const other = OfficialDatasetSchema.parse({
        ...officialDataset,
        source: { name: 'Another Sample Source' },
      })
      await importOfficialDataset(DATASET, NOW)
      const presentImport = await metaDb.officialImports.toArray()

      const result = await restoreBundle({ ...emptyPayload, officialImports: [DATASET, other] })

      expect(result.officialImports).toEqual({ added: 1, skipped: 1 })
      const imports = await metaDb.officialImports.orderBy('importedAt').toArray()
      expect(imports).toHaveLength(2)
      expect(imports).toContainEqual(presentImport[0])
      expect(imports.map(i => i.sourceName).sort()).toEqual(['Another Sample Source', 'Sample Official Results'])
    })

    it('restoring official datasets twice adds nothing the second time', async () => {
      const payload = { ...emptyPayload, officialImports: [DATASET] }
      expect((await restoreBundle(payload)).officialImports).toEqual({ added: 1, skipped: 0 })
      const tournaments = await metaDb.tournaments.count()
      expect((await restoreBundle(payload)).officialImports).toEqual({ added: 0, skipped: 1 })
      expect(await metaDb.tournaments.count()).toBe(tournaments)
    })
  })

  describe('meta snapshots (bundle v5)', () => {
    const SNAPSHOT = sampleSnapshot()

    function metaPlan(snapshotId: string): TestingPlan {
      return plan({
        id: 'meta-plan-1',
        origin: {
          kind: 'meta',
          snapshotId,
          strategy: 'share',
          params: { budget: 30, topN: 8, minShare: 0.02, minPerTarget: 1, allocation: [{ archetypeId: 'charizard-ex', matches: 4 }] },
          methodology: SNAPSHOT.methodology,
        },
      })
    }

    it('bundle v5 round trip includes snapshots, deck archetypes and meta plans', async () => {
      const deck = { id: 'sample-deck-1', name: 'Dragapult (sample)', archetype: '', archetypeId: 'dragapult-ex', createdAt: NOW }
      const version = { id: 'sample-version-1', deckId: deck.id, versionLabel: 'v1.0.0', archetypeId: 'dragapult-charizard', createdAt: NOW }
      const bundle = bundleOf({ decks: [deck], versions: [version], testingPlans: [metaPlan(SNAPSHOT.id)], metaSnapshots: [SNAPSHOT] })
      const result = await restoreBundle(parseExportBundle(JSON.stringify(bundle)))

      expect(await db.metaSnapshots.toArray()).toEqual([SNAPSHOT])
      expect((await db.decks.get(deck.id))?.archetypeId).toBe('dragapult-ex')
      expect((await db.deckVersions.get(version.id))?.archetypeId).toBe('dragapult-charizard')
      expect((await db.testingPlans.get('meta-plan-1'))?.origin).toEqual(metaPlan(SNAPSHOT.id).origin)
      expect(result).toMatchObject({ added: 4, merged: 0 })
    })

    it('v1, v2, v3 and v4 bundles restore with metaSnapshots untouched', async () => {
      const local = sampleSnapshot({ id: 'local-snap', name: 'Kept as it is' })
      const strip = (version: number, keys: string[]) => {
        const old: Record<string, unknown> = { ...bundleOf({ seriesRows: [seriesRow()], testingPlans: [plan()] }), version }
        for (const key of keys) delete old[key]
        return JSON.stringify(old)
      }
      const meta = ['archetypeMappings', 'competitivePeriods', 'tournamentPeriodOverrides', 'officialImports']
      const texts = [
        JSON.stringify(bundleV1),
        strip(2, ['testingPlans', 'metaSnapshots', ...meta]),
        strip(3, ['metaSnapshots', ...meta]),
        strip(4, ['metaSnapshots']),
      ]
      for (const text of texts) {
        await clearAll()
        await db.metaSnapshots.put(local)
        const payload = parseExportBundle(text)
        expect(payload.metaSnapshots).toEqual([])
        const result = await restoreBundle(payload)
        expect(result.added).toBeGreaterThan(0)
        expect(await db.metaSnapshots.toArray()).toEqual([local])
      }
    })

    it('restore never modifies an existing snapshot', async () => {
      await db.metaSnapshots.put(SNAPSHOT)
      const changed = { ...SNAPSHOT, name: 'Renamed in the backup', matchupCells: [] }
      const result = await restoreBundle({ ...emptyPayload, metaSnapshots: [changed] })
      expect(await db.metaSnapshots.get(SNAPSHOT.id)).toEqual(SNAPSHOT)
      expect(result).toMatchObject({ added: 0, merged: 1 })
    })

    it('missing snapshots are added and nothing is deleted', async () => {
      const other = sampleSnapshot({ id: 'snap-2', name: 'Only on this device' })
      await db.metaSnapshots.put(other)
      const result = await restoreBundle({ ...emptyPayload, metaSnapshots: [SNAPSHOT] })
      expect(await db.metaSnapshots.get(SNAPSHOT.id)).toEqual(SNAPSHOT)
      expect(await db.metaSnapshots.get(other.id)).toEqual(other)
      expect(result).toMatchObject({ added: 1, merged: 0 })
    })

    it('a backup that repeats a snapshot id adds the first copy once and counts the repeat nowhere', async () => {
      const result = await restoreBundle({ ...emptyPayload, metaSnapshots: [SNAPSHOT, { ...SNAPSHOT, name: 'Second copy' }] })
      expect(await db.metaSnapshots.toArray()).toEqual([SNAPSHOT])
      expect(result).toMatchObject({ added: 1, merged: 0 })

      const again = await restoreBundle({ ...emptyPayload, metaSnapshots: [SNAPSHOT, SNAPSHOT] })
      expect(again).toMatchObject({ added: 0, merged: 1 })
    })

    it('reports how many of the added snapshots are above 1 MB', async () => {
      const padding = 'x'.repeat(1024 * 1024)
      const large = sampleSnapshot({ id: 'large', name: padding })
      const present = sampleSnapshot({ id: 'present', name: padding })
      await db.metaSnapshots.put(present)
      const result = await restoreBundle({ ...emptyPayload, metaSnapshots: [large, present, SNAPSHOT] })
      expect(result).toMatchObject({ added: 2, merged: 1, largeSnapshots: 1 })
      expect(await db.metaSnapshots.get('large')).toEqual(large)
    })

    it('a meta plan whose snapshot is absent restores with its origin', async () => {
      const restoredPlan = metaPlan('snap-not-here')
      await restoreBundle(parseExportBundle(JSON.stringify(bundleOf({ testingPlans: [restoredPlan] }))))
      expect(await db.metaSnapshots.count()).toBe(0)
      expect((await db.testingPlans.get(restoredPlan.id))?.origin).toEqual(restoredPlan.origin)
    })

    it.each([
      ['matchup cells that are not an array', { ...SNAPSHOT, matchupCells: 'x' }],
      ['no coverage', { ...SNAPSHOT, coverage: undefined }],
      ['no data range', { ...SNAPSHOT, dataRange: undefined }],
      ['archetypes [1]', { ...SNAPSHOT, archetypes: [1] }],
      ['matchup cells [null]', { ...SNAPSHOT, matchupCells: [null] }],
    ])('a malformed snapshot (%s) refuses the whole file and writes nothing', async (_label, bad) => {
      const bundle = { ...bundleOf({ seriesRows: [seriesRow()] }), metaSnapshots: [sampleSnapshot({ id: 'good' }), bad] }
      expect(() => parseExportBundle(JSON.stringify(bundle))).toThrow('This backup has malformed meta snapshots and was not restored')
      expect(await db.series.count()).toBe(0)
      expect(await db.metaSnapshots.count()).toBe(0)
    })
  })
})


describe('restoreBundle with AI reviews (bundle v6)', () => {
  beforeEach(clearAll)

  const GAME: MatchLog = {
    id: 'g1', seriesId: 'sample-series-1', sessionId: 'sample-session-1', sessionDate: '2026-08-18', sessionType: 'league',
    location: 'Local League (sample)', myDeck: 'Gardevoir ex (sample)', myDeckVersion: 'v1.0.0',
    myDeckId: 'sample-deck-1', myDeckVersionId: 'sample-version-1', bestOf: 3, gameNumber: 1,
    opponentDeck: 'Charizard ex', opponentDeckConfidence: 'certain', result: 'win', firstOrSecond: 'first',
    setupQuality: 4, brickLevel: 'none', primaryCause: '', gameLog: 'Turn # 1', createdAt: '2026-08-18T10:00:00.000Z',
  }

  async function restoreFile(input: Partial<Parameters<typeof buildExportBundle>[0]>) {
    return restoreBundle(parseExportBundle(JSON.stringify(bundleOf(input))))
  }

  it('restore adds reviews missing locally', async () => {
    const review = sampleReview()
    const result = await restoreFile({ matches: [GAME], aiReviews: [review] })

    expect(await db.aiReviews.toArray()).toEqual([review])
    expect(result).toMatchObject({ added: 2, merged: 0 })
  })

  it('restore keeps newer local feedback over older backup feedback', async () => {
    const local = sampleReview({
      feedback: {
        f1: { verdict: 'disagree', note: 'Changed my mind', at: '2026-12-01T10:00:00.000Z' },
        f2: { verdict: 'unsure', at: '2026-12-01T11:00:00.000Z' },
      },
      updatedAt: '2026-12-01T11:00:00.000Z',
    })
    await db.aiReviews.put(local)
    const backup = sampleReview()
    const result = await restoreFile({ aiReviews: [backup] })

    const merged = await db.aiReviews.get(local.id)
    expect(merged?.feedback).toEqual(local.feedback)
    expect(merged?.updatedAt).toBe('2026-12-01T11:00:00.000Z')
    expect(merged?.output).toEqual(backup.output)
    expect(result).toMatchObject({ added: 0, merged: 1 })
  })

  it('restore takes newer backup feedback per finding and keeps entries only one side has', async () => {
    await db.aiReviews.put(sampleReview({
      feedback: {
        f1: { verdict: 'disagree', at: '2026-11-29T10:00:00.000Z' },
        f2: { verdict: 'unsure', at: '2026-11-29T10:00:00.000Z' },
      },
    }))
    await restoreFile({ aiReviews: [sampleReview()] })

    expect((await db.aiReviews.get('review-1'))?.feedback).toEqual({
      f1: sampleReview().feedback.f1,
      f2: { verdict: 'unsure', at: '2026-11-29T10:00:00.000Z' },
    })
  })

  it('a review the restore leaves unchanged is not written again (no sync change), a changed one is', async () => {
    const same = sampleReview()
    const changed = sampleReview({ id: 'review-2', inputHash: 'input-hash-2', feedback: {} })
    await db.aiReviews.bulkPut([same, changed])
    const put = vi.spyOn(db.aiReviews, 'bulkPut')

    const result = await restoreFile({ aiReviews: [sampleReview(), sampleReview({ id: 'review-2', inputHash: 'input-hash-2' })] })

    expect(put.mock.calls.flatMap(([rows]) => rows.map(row => row.id))).toEqual(['review-2'])
    expect(result).toMatchObject({ added: 0, merged: 2 })
    expect((await db.aiReviews.get('review-2'))?.feedback).toEqual(sampleReview().feedback)
    put.mockRestore()
  })

  it('restoring a v5 bundle leaves existing reviews untouched', async () => {
    const review = sampleReview()
    await db.aiReviews.put(review)
    const v5 = { ...bundleOf({ matches: [GAME] }), version: 5 } as Record<string, unknown>
    delete v5.aiReviews
    const result = await restoreBundle(parseExportBundle(JSON.stringify(v5)))

    expect(await db.aiReviews.toArray()).toEqual([review])
    expect(result).toMatchObject({ added: 1, merged: 0 })
  })

  it('restoring a bundle with reviews changes no matchLogs, series or plan field beyond the documented merge', async () => {
    const deck = { id: 'sample-deck-1', name: 'Gardevoir ex (sample)', archetype: '', createdAt: NOW }
    const version = { id: 'sample-version-1', deckId: deck.id, versionLabel: 'v1.0.0', createdAt: NOW }
    const session = {
      id: 'sample-session-1', type: 'league' as const, location: 'Local League (sample)', sessionDate: '2026-08-18',
      myDeckId: deck.id, myDeckVersionId: version.id, isActive: false, createdAt: NOW,
    }
    const row = seriesRow({ testingPlanId: 'sample-plan-1' })
    await Promise.all([
      db.matchLogs.put(GAME), db.series.put(row), db.sessions.put(session),
      db.decks.put(deck), db.deckVersions.put(version), db.testingPlans.put(plan()),
    ])
    const tables = [db.matchLogs, db.series, db.sessions, db.decks, db.deckVersions, db.testingPlans]
    const before = await Promise.all(tables.map(table => table.toArray()))

    await restoreFile({ matches: [GAME], aiReviews: [sampleReview(), sampleReview({ id: 'review-2', inputHash: 'input-hash-2' })] })

    expect(await Promise.all(tables.map(table => table.toArray()))).toEqual(before)
    expect(await db.aiReviews.count()).toBe(2)
  })

  // Parser only: that nothing is written comes from the Export page parsing before it restores (ExportCsv.test.tsx).
  it('the parser refuses a file with a malformed review before restoreBundle is reached', () => {
    const bundle = { ...bundleOf({ matches: [GAME] }), aiReviews: [sampleReview(), { ...sampleReview({ id: 'bad' }), output: null }] }
    expect(() => parseExportBundle(JSON.stringify(bundle))).toThrow('This backup has malformed AI reviews and was not restored')
  })

  it('a review whose game is neither in the file nor on this device is added, and stays hidden from History', async () => {
    const orphan = sampleReview({ id: 'review-orphan', gameId: 'gone-game', inputHash: 'input-hash-orphan' })
    const result = await restoreFile({ aiReviews: [orphan] })
    expect(result).toMatchObject({ added: 1, merged: 0 })
    expect(await db.aiReviews.get('review-orphan')).toEqual(orphan)
    expect(await db.matchLogs.get('gone-game')).toBeUndefined()
  })
})
