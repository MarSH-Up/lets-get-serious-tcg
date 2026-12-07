import { beforeEach, describe, expect, it } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from '../db/database'
import { saveSnapshot } from '../db/snapshotRepo'
import type { Archetype, ArchetypeMapping, CompetitivePeriod } from '../types'
import { NOW, held, pairing, playTournament, standing } from './__fixtures__/metaRows'
import { buildArchetypeResolver, setUserMapping } from './archetypeSync'
import { clearProviderCache, metaDb } from './db'
import type { MetaDataset } from './dataset'
import { DEFAULT_FILTERS, type MetaFilters } from './filters'
import { buildMatrix, cellStat, snapshotCellContext } from './matrix'
import { metaShare } from './metaStats'
import { METHODOLOGY_VERSIONS } from './methodology'
import { matrixExclusionsFromSnapshot, shareExclusionsFromSnapshot } from './snapshotExclusions'
import { buildSnapshot, defaultSnapshotName, type SnapshotInput } from './snapshotBuild'
import type { MetaAggregateMatchup, MetaPairing, MetaStanding, MetaTournament } from './types'

const P = 'limitless-play' as const
const WINDOW = { from: '2026-10-31', to: '2026-11-29' }

const PERIOD: CompetitivePeriod = {
  id: 'standard-2026-hij',
  name: 'Standard 2026 HIJ',
  format: 'standard',
  platform: 'any',
  effectiveFrom: '2026-04-10',
  legalExpansions: [],
  regulationMarks: ['H', 'I', 'J'],
  source: 'bundled',
  verification: 'verified',
  version: 3,
}
const OLD_PERIOD: CompetitivePeriod = { ...PERIOD, id: 'standard-2025-gh', name: 'Standard 2025 GH', version: 1 }

const CATALOG: Archetype[] = [
  { id: 'a', name: 'Alpha Control', icons: ['alpha'], source: 'limitless', updatedAt: NOW.toISOString() },
  { id: 'b', name: 'Beta Box', icons: ['beta', 'beta-2'], source: 'limitless', updatedAt: NOW.toISOString() },
]

function mapping(externalId: string, archetypeId: string): ArchetypeMapping {
  const at = NOW.toISOString()
  return { id: `${P}:${externalId}`, provider: P, externalId, archetypeId, mappedBy: 'auto', createdAt: at, updatedAt: at }
}

const MAPPINGS: ArchetypeMapping[] = [
  mapping('ext-a', 'a'),
  mapping('ext-b', 'b'),
  mapping('ext-c', 'c'),
  mapping('ext-d', 'd'),
  mapping('ext-unused', 'a'),
]

const T1 = held(playTournament(0, 3))
const T2 = held(playTournament(1, 5))
/** Aggregate matchups only: no standings. */
const T3 = playTournament(2, 4, { granularity: ['tournamentMetadata', 'aggregateMatchupCounts'] })

function ext(id: string) {
  return { provider: P, externalId: id, name: id, icons: [] }
}

/** player-01/03/07/08 pilot ext-a, 02/04 ext-b, 05 ext-c, 06 unclassified. */
function standingsOf(t: MetaTournament): MetaStanding[] {
  const plan = ['ext-a', 'ext-b', 'ext-a', 'ext-b', 'ext-c', null, 'ext-a', 'ext-a']
  return plan.map((id, i) => standing(t, i + 1, id))
}

const STANDINGS = [...standingsOf(T1), ...standingsOf(T2)]
const PAIRINGS: MetaPairing[] = [
  pairing(T1, 1, 1, 2, 'player1Win'),
  pairing(T1, 2, 4, 3, 'player1Win'),
  // Mirror: three decided and one tie.
  pairing(T1, 3, 1, 3, 'player1Win'),
  pairing(T1, 4, 1, 3, 'player2Win'),
  pairing(T1, 5, 7, 8, 'player1Win'),
  pairing(T1, 6, 1, 3, 'tie'),
  pairing(T2, 1, 5, 2, 'player2Win'),
]
const AGGREGATES: MetaAggregateMatchup[] = [
  { id: `${T3.id}:agg-1`, tournamentId: T3.id, a: ext('ext-a'), b: ext('ext-d'), wins: 4, losses: 2, ties: 1 },
]

function datasetOf(
  tournaments: MetaTournament[],
  mappings: ArchetypeMapping[] = MAPPINGS,
  filters: MetaFilters = DEFAULT_FILTERS,
): MetaDataset {
  const resolve = buildArchetypeResolver(mappings)
  const ids = new Set(tournaments.map(t => t.id))
  const standings = STANDINGS.filter(s => ids.has(s.tournamentId))
  const pairings = PAIRINGS.filter(p => ids.has(p.tournamentId))
  const aggregateMatchups = AGGREGATES.filter(a => ids.has(a.tournamentId))
  const share = metaShare({ tournaments, standings, aggregates: [], resolve, now: NOW })
  const matrix = buildMatrix({
    tournaments,
    pairings,
    standings,
    aggregateMatchups,
    resolve,
    phase: filters.phase,
    now: NOW,
    order: share.rows.map(r => r.archetypeId),
  })
  return {
    meta: {
      filters,
      window: WINDOW,
      result: { matching: tournaments, awaitingDetails: [], excluded: 0 },
      deduped: tournaments,
      share,
      missingSpecs: [],
      currentPeriod: PERIOD,
      rows: { standings, aggregates: [] },
    },
    standings,
    pairings,
    aggregateMatchups,
    mappings,
    resolve,
    matrix,
    now: NOW,
  }
}

function inputOf(overrides: Partial<SnapshotInput> = {}): SnapshotInput {
  return {
    id: 'snap-x',
    name: 'Weekly meta',
    createdAt: '2026-11-29T12:00:00.000Z',
    dataset: datasetOf([T1, T2, T3]),
    archetypes: CATALOG,
    periods: [PERIOD, OLD_PERIOD],
    ...overrides,
  }
}

describe('buildSnapshot', () => {
  it('tournaments still waiting for details are in the stored totals and make the snapshot provisional', () => {
    const complete = [T1, T2, T3]
    const base = datasetOf(complete)
    const waiting = [playTournament(3, 2), playTournament(4, 2)]
    const matrix = buildMatrix({
      tournaments: complete, pairings: base.pairings, standings: base.standings, aggregateMatchups: base.aggregateMatchups,
      resolve: base.resolve, phase: 'all', now: NOW, pending: waiting.length,
    })
    const dataset: MetaDataset = { ...base, meta: { ...base.meta, result: { ...base.meta.result, awaitingDetails: waiting } }, matrix }
    const s = buildSnapshot(inputOf({ dataset }))
    expect(s.coverage.tournaments).toBe(5)
    expect(s.coverage.pairingTournamentsWithData).toBe(3)
    expect(s.coverage.provisional).toBe(true)
  })

  it('buildSnapshot copies counts, names, coverage and methodology', () => {
    const s = buildSnapshot(inputOf())
    expect(s.id).toBe('snap-x')
    expect(s.name).toBe('Weekly meta')
    expect(s.createdAt).toBe('2026-11-29T12:00:00.000Z')
    expect(s.filters).toEqual(DEFAULT_FILTERS)

    const alpha = s.archetypes.find(a => a.archetypeId === 'a')
    expect(alpha).toEqual({
      archetypeId: 'a',
      nameAtTime: 'Alpha Control',
      iconsAtTime: ['alpha'],
      entries: 8,
      record: { wins: 24, losses: 24, ties: 0 },
      officialRecordEntries: 8,
    })
    // Not in the catalog: the id stands in for the name.
    expect(s.archetypes.find(a => a.archetypeId === 'c')).toMatchObject({ nameAtTime: 'c', iconsAtTime: [], entries: 2 })
    // Only in the matchup data: kept with no entries.
    expect(s.archetypes.find(a => a.archetypeId === 'd')).toEqual({
      archetypeId: 'd',
      nameAtTime: 'd',
      iconsAtTime: [],
      entries: 0,
      record: { wins: 0, losses: 0, ties: 0 },
      officialRecordEntries: 0,
    })
    expect(s.archetypes.map(a => a.archetypeId)).toEqual(['a', 'b', 'c', 'd'])

    expect(s.coverage.tournaments).toBe(3)
    expect(s.coverage.tournamentsWithData).toBe(2)
    expect(s.coverage.totalEntries).toBe(16)
    expect(s.coverage.classifiedEntries).toBe(14)
    expect(s.coverage.pairingTournamentsWithData).toBe(3)
    expect(s.coverage.totalPairings).toBe(7)
    expect(s.coverage.validPairings).toBe(7)
    expect(s.coverage.exclusions).toMatchObject({
      'share.unclassified': 2,
      'share.multideck': 0,
      'pairing.bye': 0,
      'pairing.unclassified': 0,
      'aggregate.mirror': 0,
      'aggregate.unmapped': 0,
      'aggregate.duplicate': 0,
    })
    expect(s.coverage.provisional).toBe(true)

    expect(s.methodology.statsDefinitions).toBe('lgs-stats-6.3/1')
    expect(s.methodology).toMatchObject(METHODOLOGY_VERSIONS)
    expect(s.methodology.period).toEqual({ id: 'standard-2026-hij', version: 3 })
    expect(s.period).toEqual({ id: 'standard-2026-hij', name: 'Standard 2026 HIJ', version: 3 })
  })

  it('provisional is the share flag and matrix exclusions travel whole', () => {
    const noPairings = { ...T2, granularity: ['tournamentMetadata' as const, 'standings' as const] }
    const dataset = datasetOf([noPairings])
    expect(dataset.matrix.provisional).toBe(true)
    expect(dataset.meta.share.provisional).toBe(false)
    const s = buildSnapshot(inputOf({ dataset }))
    expect(s.coverage.provisional).toBe(false)
    expect(s.coverage.pairingTournamentsWithData).toBe(0)

    const extra = datasetOf([T1])
    const added = { aggregatePhaseUnknown: 5 }
    extra.matrix = { ...extra.matrix, exclusions: { ...extra.matrix.exclusions, ...added } }
    expect(buildSnapshot(inputOf({ dataset: extra })).coverage.exclusions['aggregate.phaseUnknown']).toBe(5)
  })

  it('aggregate matches and exclusion keys follow the matrix', () => {
    const dataset = datasetOf([T1, T2, T3])
    const s = buildSnapshot(inputOf({ dataset }))
    // One aggregate row of 4 wins, 2 losses and 1 tie.
    expect(s.coverage.aggregateMatches).toBe(7)
    expect(dataset.matrix.aggregateMatches).toBe(7)
    expect(matrixExclusionsFromSnapshot(s.coverage.exclusions)).toEqual(dataset.matrix.exclusions)
    expect(shareExclusionsFromSnapshot(s.coverage.exclusions)).toEqual({ unclassified: 2, multideck: 0 })
    expect(buildSnapshot(inputOf({ dataset: datasetOf([T1]) })).coverage.aggregateMatches).toBe(0)
  })

  it('sources, data range and matchup cells', () => {
    const s = buildSnapshot(inputOf())
    expect(s.sources.map(x => x.externalId)).toEqual([T2.externalId, T3.externalId, T1.externalId])
    expect(s.sources[0]).toEqual({
      provider: P,
      externalId: T2.externalId,
      name: T2.name,
      date: T2.date,
      granularity: T2.granularity,
    })
    expect(s.dataRange).toEqual({
      from: WINDOW.from,
      to: WINDOW.to,
      firstEvent: T2.date.slice(0, 10),
      lastEvent: T1.date.slice(0, 10),
    })
    expect(s.matchupCells).toEqual(inputOf().dataset.matrix.cells)
    expect(s.matchupCells.find(c => c.a === 'a' && c.b === 'd')).toEqual({ a: 'a', b: 'd', W: 4, L: 2, T: 1, n: 7 })
  })

  it('period follows the filter', () => {
    const any = buildSnapshot(inputOf({ dataset: datasetOf([T1], MAPPINGS, { ...DEFAULT_FILTERS, period: 'any' }) }))
    expect(any.period).toBeNull()
    expect(any.methodology.period).toBeNull()
    const named = buildSnapshot(inputOf({ dataset: datasetOf([T1], MAPPINGS, { ...DEFAULT_FILTERS, period: 'standard-2025-gh' }) }))
    expect(named.period).toEqual({ id: 'standard-2025-gh', name: 'Standard 2025 GH', version: 1 })
    expect(named.methodology.period).toEqual({ id: 'standard-2025-gh', version: 1 })
    const missing = buildSnapshot(inputOf({ dataset: datasetOf([T1], MAPPINGS, { ...DEFAULT_FILTERS, period: 'gone' }) }))
    expect(missing.period).toBeNull()
  })

  it('an empty selection builds an empty snapshot', () => {
    const s = buildSnapshot(inputOf({ dataset: datasetOf([]) }))
    expect(s.sources).toEqual([])
    expect(s.archetypes).toEqual([])
    expect(s.matchupCells).toEqual([])
    expect(s.frozenMappings).toEqual([])
    expect(s.dataRange).toEqual({ from: WINDOW.from, to: WINDOW.to, firstEvent: null, lastEvent: null })
    expect(s.coverage.tournaments).toBe(0)
  })

  it('deterministic', () => {
    const a = buildSnapshot(inputOf())
    expect(buildSnapshot(inputOf())).toEqual(a)
    const shuffled = buildSnapshot(inputOf({ dataset: datasetOf([T3, T1, T2], [...MAPPINGS].reverse()) }))
    expect(shuffled).toEqual(a)
  })

  it('frozenMappings only for ids in the selection, sorted', () => {
    const s = buildSnapshot(inputOf())
    expect(s.frozenMappings).toEqual([
      { provider: P, externalId: 'ext-a', archetypeId: 'a' },
      { provider: P, externalId: 'ext-b', archetypeId: 'b' },
      { provider: P, externalId: 'ext-c', archetypeId: 'c' },
      { provider: P, externalId: 'ext-d', archetypeId: 'd' },
    ])
    const onlyT2 = buildSnapshot(inputOf({ dataset: datasetOf([T2]) }))
    expect(onlyT2.frozenMappings.map(m => m.externalId)).toEqual(['ext-a', 'ext-b', 'ext-c'])
  })

  it('mappingSet changes when a used mapping changes', () => {
    const base = buildSnapshot(inputOf())
    const unusedChanged = MAPPINGS.map(m => (m.externalId === 'ext-unused' ? { ...m, archetypeId: 'b' } : m))
    expect(buildSnapshot(inputOf({ dataset: datasetOf([T1, T2, T3], unusedChanged) })).methodology.mappingSet).toBe(
      base.methodology.mappingSet,
    )
    const usedChanged = MAPPINGS.map(m => (m.externalId === 'ext-c' ? { ...m, archetypeId: 'a' } : m))
    expect(buildSnapshot(inputOf({ dataset: datasetOf([T1, T2, T3], usedChanged) })).methodology.mappingSet).not.toBe(
      base.methodology.mappingSet,
    )
  })

  it('mirror cell stored with the 6.3 counts', () => {
    const s = buildSnapshot(inputOf())
    expect(s.matchupCells.find(c => c.a === 'a' && c.b === 'a')).toEqual({ a: 'a', b: 'a', W: 3, L: 3, T: 2, n: 4 })
  })

  it('the snapshot shares no objects with the live dataset', () => {
    const input = inputOf()
    const s = buildSnapshot(input)
    s.archetypes[0].record.wins = 999
    s.matchupCells[0].W = 999
    s.sources[0].granularity.push('decklists')
    s.filters.settings.push('online')
    expect(input.dataset.meta.share.rows[0].officialRecord.wins).not.toBe(999)
    expect(input.dataset.matrix.cells[0].W).not.toBe(999)
    expect(input.dataset.meta.deduped[1].granularity).not.toContain('decklists')
    expect(DEFAULT_FILTERS.settings).toEqual([])
  })
})

describe('defaultSnapshotName', () => {
  it('names the date and the filters', () => {
    expect(defaultSnapshotName(datasetOf([T1]), '2026-11-29')).toBe('Meta 2026-11-29 · Play · Last 30 days · ≥64 players')
  })

  it('never exceeds the 80 characters a snapshot name allows', () => {
    const filters: MetaFilters = {
      ...DEFAULT_FILTERS,
      source: 'all',
      datePreset: 'custom',
      from: '2026-01-01',
      to: '2026-11-29',
      settings: ['online', 'in_person'],
      bestOf: ['bo1', 'bo3'],
      phase: 'top_cut',
      minPlayers: 256,
    }
    const dataset = datasetOf([T1], MAPPINGS, filters)
    dataset.meta.window = { from: '2026-01-01', to: '2026-11-29' }
    expect(defaultSnapshotName(dataset, '2026-11-29').length).toBeLessThanOrEqual(80)
  })
})

/** Reads the live databases the way the meta views do and builds a dataset from the rows read. */
async function datasetFromDatabases(filters: MetaFilters = DEFAULT_FILTERS): Promise<MetaDataset> {
  const [tournaments, standings, pairings, aggregateMatchups, mappings] = await Promise.all([
    metaDb.tournaments.toArray(),
    metaDb.standings.toArray(),
    metaDb.pairings.toArray(),
    metaDb.aggregateMatchups.toArray(),
    db.archetypeMappings.toArray(),
  ])
  const resolve = buildArchetypeResolver(mappings)
  const share = metaShare({ tournaments, standings, aggregates: [], resolve, now: NOW })
  const matrix = buildMatrix({
    tournaments,
    pairings,
    standings,
    aggregateMatchups,
    resolve,
    phase: filters.phase,
    now: NOW,
    order: share.rows.map(r => r.archetypeId),
  })
  return {
    meta: {
      filters,
      window: WINDOW,
      result: { matching: tournaments, awaitingDetails: [], excluded: 0 },
      deduped: tournaments,
      share,
      missingSpecs: [],
      currentPeriod: PERIOD,
      rows: { standings, aggregates: [] },
    },
    standings,
    pairings,
    aggregateMatchups,
    mappings,
    resolve,
    matrix,
    now: NOW,
  }
}

describe('frozen mapping targets', () => {
  it('a mapping target left out of the counted rows stays frozen but gets no archetype row', () => {
    const swiss: MetaFilters = { ...DEFAULT_FILTERS, phase: 'swiss' }
    const dataset = datasetOf([T1, T3], MAPPINGS, swiss)
    expect(dataset.matrix.cells.some(c => c.a === 'd' || c.b === 'd')).toBe(false)
    expect(dataset.matrix.archetypeIds).not.toContain('d')
    const s = buildSnapshot(inputOf({ dataset }))
    expect(s.frozenMappings).toContainEqual({ provider: P, externalId: 'ext-d', archetypeId: 'd' })
    expect(s.archetypes.map(a => a.archetypeId)).not.toContain('d')
  })
})

describe('snapshot is self-contained', () => {
  beforeEach(async () => {
    await db.open()
    await Promise.all([db.metaSnapshots.clear(), db.archetypes.clear(), db.archetypeMappings.clear()])
    await Promise.all(metaDb.tables.map(t => t.clear()))
  })

  it('snapshot is self-contained', async () => {
    const at = NOW.toISOString()
    await db.archetypes.bulkPut([
      ...CATALOG,
      { id: 'z', name: 'Zeta', icons: ['zeta'], source: 'custom', updatedAt: at },
    ])
    await db.archetypeMappings.bulkPut(MAPPINGS)
    await metaDb.tournaments.bulkPut([T1, T2, T3])
    await metaDb.standings.bulkPut(STANDINGS)
    await metaDb.pairings.bulkPut(PAIRINGS)
    await metaDb.aggregateMatchups.bulkPut(AGGREGATES)

    const dataset = await datasetFromDatabases()
    await saveSnapshot(buildSnapshot(inputOf({ dataset, archetypes: await db.archetypes.toArray() })))

    const before = await db.metaSnapshots.get('snap-x')
    if (!before) throw new Error('snapshot not saved')
    const cell = before.matchupCells.find(c => c.a === 'a' && c.b === 'b')
    if (!cell) throw new Error('cell a/b missing')
    const contextBefore = snapshotCellContext(before)
    const statBefore = cellStat(cell, contextBefore)

    // Everything a renderer needs is in the row: every archetype of a cell or a share row has a name entry.
    const named = new Set(before.archetypes.map(a => a.archetypeId))
    for (const c of before.matchupCells) {
      expect(named.has(c.a)).toBe(true)
      expect(named.has(c.b)).toBe(true)
    }
    for (const row of dataset.meta.share.rows) expect(named.has(row.archetypeId)).toBe(true)

    // The live world moves on: cache cleared, ext-a remapped, the custom archetype renamed.
    await clearProviderCache(P)
    await setUserMapping(P, 'ext-a', 'z', '2026-11-30T00:00:00.000Z')
    await db.archetypes.update('a', { name: 'Alpha Renamed', icons: ['renamed'] })
    expect(await metaDb.tournaments.count()).toBe(0)
    expect((await db.archetypes.get('a'))?.name).toBe('Alpha Renamed')
    expect((await db.archetypeMappings.get(`${P}:ext-a`))?.archetypeId).toBe('z')

    const after = await db.metaSnapshots.get('snap-x')
    if (!after) throw new Error('snapshot lost')
    const alpha = after.archetypes.find(a => a.archetypeId === 'a')
    expect(alpha?.nameAtTime).toBe('Alpha Control')
    expect(alpha?.iconsAtTime).toEqual(['alpha'])
    expect(after.frozenMappings).toContainEqual({ provider: P, externalId: 'ext-a', archetypeId: 'a' })
    expect(after.methodology.mappingSet).toBe(before.methodology.mappingSet)
    expect(after).toEqual(before)

    const afterCell = after.matchupCells.find(c => c.a === 'a' && c.b === 'b')
    expect(snapshotCellContext(after)).toEqual(contextBefore)
    expect(afterCell && cellStat(afterCell, snapshotCellContext(after))).toEqual(statBefore)
  })
})
