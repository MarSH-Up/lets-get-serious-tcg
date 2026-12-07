import { filterSummary } from '../components/meta/format'
import type { ExternalArchetype } from '../providers/types'
import type {
  Archetype,
  CompetitivePeriod,
  FrozenMapping,
  MetaSnapshot,
  SnapshotArchetype,
  SnapshotCoverage,
  SnapshotSource,
} from '../types'
import type { MetaDataset } from './dataset'
import { methodologyFor } from './methodology'
import { snapshotExclusionsFromMatrix, snapshotShareExclusions } from './snapshotExclusions'
import type { MetaTournament } from './types'
import { SNAPSHOT_NAME_MAX } from './snapshotShape'

/**
 * Freezes the current meta view into a self-contained snapshot (spec 5, 6.9). Pure: the id and
 * creation time are inputs. Everything a later render needs is copied here, so nothing in the
 * result refers to lgs-meta rows, mappings or the live archetype catalog.
 */

export interface SnapshotInput {
  id: string
  name: string
  createdAt: string
  dataset: MetaDataset
  archetypes: Archetype[]
  periods: CompetitivePeriod[]
}


function compare(x: string, y: string): number {
  if (x < y) return -1
  if (x > y) return 1
  return 0
}

function sourceOf(t: MetaTournament): SnapshotSource {
  return { provider: t.provider, externalId: t.externalId, name: t.name, date: t.date, granularity: [...t.granularity] }
}

/** Oldest first, so the order does not depend on how the tournaments were listed. */
function sourcesOf(tournaments: MetaTournament[]): SnapshotSource[] {
  return tournaments
    .map(sourceOf)
    .sort((x, y) => compare(x.date, y.date) || compare(x.provider, y.provider) || compare(x.externalId, y.externalId))
}

function periodOf(dataset: MetaDataset, periods: CompetitivePeriod[]): MetaSnapshot['period'] {
  const filter = dataset.meta.filters.period
  const period = filter === 'any' ? null : filter === 'current' ? dataset.meta.currentPeriod : (periods.find(p => p.id === filter) ?? null)
  return period ? { id: period.id, name: period.name, version: period.version } : null
}

function archetypesOf(dataset: MetaDataset, catalog: Archetype[]): SnapshotArchetype[] {
  const byId = new Map(catalog.map(a => [a.id, a]))
  const named = (archetypeId: string) => {
    const known = byId.get(archetypeId)
    return { archetypeId, nameAtTime: known?.name ?? archetypeId, iconsAtTime: [...(known?.icons ?? [])] }
  }
  const fromShare: SnapshotArchetype[] = dataset.meta.share.rows.map(row => ({
    ...named(row.archetypeId),
    entries: row.entries,
    record: { ...row.officialRecord },
    officialRecordEntries: row.officialRecordEntries,
  }))
  const seen = new Set(fromShare.map(a => a.archetypeId))
  const empty = (id: string): SnapshotArchetype => ({
    ...named(id),
    entries: 0,
    record: { wins: 0, losses: 0, ties: 0 },
    officialRecordEntries: 0,
  })
  // Archetypes of the frozen meta only: the share rows, then ids that only the matchup data holds.
  // A mapping target outside both stays a frozen mapping and gets no row, so pages never list it.
  const result = [...fromShare]
  for (const id of dataset.matrix.archetypeIds) {
    if (seen.has(id)) continue
    seen.add(id)
    result.push(empty(id))
  }
  return result
}

function externalKey(a: Pick<ExternalArchetype, 'provider' | 'externalId'>): string {
  return `${a.provider}\u0000${a.externalId}`
}

/** The mappings the selection's standings, aggregates and aggregate matchups actually went through. */
function frozenMappingsOf(dataset: MetaDataset): FrozenMapping[] {
  const used = new Set<string>()
  for (const s of dataset.standings) if (s.archetype) used.add(externalKey(s.archetype))
  for (const a of dataset.meta.rows.aggregates) used.add(externalKey(a.archetype))
  for (const m of dataset.aggregateMatchups) {
    used.add(externalKey(m.a))
    used.add(externalKey(m.b))
  }
  return dataset.mappings
    .filter(m => used.has(externalKey(m)))
    .map(m => ({ provider: m.provider, externalId: m.externalId, archetypeId: m.archetypeId }))
    .sort((x, y) => compare(x.provider, y.provider) || compare(x.externalId, y.externalId))
}

function coverageOf(dataset: MetaDataset): SnapshotCoverage {
  const { share } = dataset.meta
  const { matrix } = dataset
  const exclusions = {
    ...snapshotExclusionsFromMatrix(matrix.exclusions),
    ...snapshotShareExclusions({ unclassified: share.exclusions.unclassified, multideck: share.exclusions.multideck.entries }),
  }
  const pending = dataset.meta.result.awaitingDetails.length
  return {
    // Every matching tournament, those still waiting for details included, as the Overview counts them.
    tournaments: share.tournaments + pending,
    tournamentsWithData: share.tournamentsWithData,
    totalEntries: share.totalEntries,
    classifiedEntries: share.classifiedEntries,
    // Tournaments holding pairings or aggregate matchup counts.
    pairingTournamentsWithData: matrix.tournamentsWithData,
    totalPairings: matrix.totalPairings,
    validPairings: matrix.validPairings,
    aggregateMatches: matrix.aggregateMatches,
    exclusions,
    // The share's own flag, or tournaments waiting for details; snapshotCellContext adds the pairing gap for cells.
    provisional: share.provisional || pending > 0,
  }
}

/** UTC day (YYYY-MM-DD) of a tournament date. */
function dayOf(date: string): string {
  const ms = new Date(date).getTime()
  return Number.isNaN(ms) ? date.slice(0, 10) : new Date(ms).toISOString().slice(0, 10)
}

function dataRangeOf(dataset: MetaDataset, sources: SnapshotSource[]): MetaSnapshot['dataRange'] {
  const days = sources.map(s => dayOf(s.date)).sort(compare)
  return {
    from: dataset.meta.window.from,
    to: dataset.meta.window.to,
    firstEvent: days[0] ?? null,
    lastEvent: days[days.length - 1] ?? null,
  }
}

export function buildSnapshot(input: SnapshotInput): MetaSnapshot {
  const { dataset } = input
  const sources = sourcesOf(dataset.meta.deduped)
  const period = periodOf(dataset, input.periods)
  const frozenMappings = frozenMappingsOf(dataset)
  const filters = dataset.meta.filters
  return {
    id: input.id,
    name: input.name,
    createdAt: input.createdAt,
    methodology: methodologyFor(period, frozenMappings),
    filters: { ...filters, settings: [...filters.settings], bestOf: [...filters.bestOf], statuses: [...filters.statuses] },
    sources,
    period,
    coverage: coverageOf(dataset),
    archetypes: archetypesOf(dataset, input.archetypes),
    matchupCells: dataset.matrix.cells.map(c => ({ ...c })),
    frozenMappings,
    dataRange: dataRangeOf(dataset, sources),
  }
}

/** `Meta <today> · <filters>`, cut to the 80 characters a snapshot name may have. */
export function defaultSnapshotName(dataset: MetaDataset, today: string): string {
  const name = `Meta ${today} · ${filterSummary(dataset.meta.filters, dataset.meta.window)}`
  return name.length <= SNAPSHOT_NAME_MAX ? name : `${name.slice(0, SNAPSHOT_NAME_MAX - 1).trimEnd()}…`
}
