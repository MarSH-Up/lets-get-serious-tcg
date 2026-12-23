import { db } from '../../db/database'
import { buildArchetypeResolver } from '../../meta/archetypeSync'
import { metaDb } from '../../meta/db'
import { DEFAULT_FILTERS, applyFilters, filterWindow } from '../../meta/filters'
import type { MetaFilters } from '../../meta/filters'
import { dedupeLinked } from '../../meta/metaStats'
import { currentPeriod, resolvePeriod } from '../../meta/periods'
import type {
  ArchetypeResolver,
  MetaAggregateMatchup,
  MetaAggregateMeta,
  MetaDecklist,
  MetaPairing,
  MetaStanding,
  MetaTournament,
} from '../../meta/types'

/**
 * Read-only one-shot twin of M4's `useFilteredMeta` and `useMetaDataset` hooks, built only from
 * existing exports of src/meta. Nothing here writes to a database, enqueues a download or calls
 * the network: data that was not downloaded simply is not there.
 */

export interface MetaToolFilter {
  window: '7d' | '30d' | '90d' | 'season'
  source: 'play' | 'official' | 'all'
  minPlayers: number
}

export interface MetaSelection {
  filterOut: {
    window: MetaToolFilter['window']
    from: string
    to: string
    source: MetaToolFilter['source']
    minPlayers: number
    periodId: string | null
  }
  /** Matching tournaments, a linked event counted once (confirmed links only). */
  tournaments: MetaTournament[]
  awaitingDetails: number
  resolve: ArchetypeResolver
  /** Archetype id to name, from the personal catalog. */
  names: Map<string, string>
  asOf: string
  sourceKind: 'meta_cache' | 'official_import' | 'meta_mixed'
}

function sourceKindOf(tournaments: MetaTournament[], source: MetaToolFilter['source']): MetaSelection['sourceKind'] {
  if (tournaments.length === 0) {
    if (source === 'official') return 'official_import'
    return source === 'play' ? 'meta_cache' : 'meta_mixed'
  }
  const imported = tournaments.filter(t => t.provider === 'manual-import').length
  if (imported === 0) return 'meta_cache'
  return imported === tournaments.length ? 'official_import' : 'meta_mixed'
}

function latestFetch(tournaments: MetaTournament[], fallback: Date): string {
  let latest = ''
  for (const t of tournaments) {
    const at = t.provenance.fetchedAt ?? t.provenance.importedAt ?? ''
    if (at > latest) latest = at
  }
  return latest === '' ? fallback.toISOString() : latest
}

/** The tournaments one tool call is about, chosen as the meta pages choose them with the default filters. */
export async function selectMeta(filter: MetaToolFilter, now: Date): Promise<MetaSelection> {
  const filters: MetaFilters = {
    ...DEFAULT_FILTERS,
    source: filter.source,
    datePreset: filter.window,
    minPlayers: filter.minPlayers,
  }
  const [all, links, periods, overrides, mappings, archetypes] = await Promise.all([
    metaDb.tournaments.toArray(),
    metaDb.tournamentLinks.toArray(),
    db.competitivePeriods.toArray(),
    db.tournamentPeriodOverrides.toArray(),
    db.archetypeMappings.toArray(),
    db.archetypes.toArray(),
  ])

  const today = now.toISOString().slice(0, 10)
  const period = currentPeriod(periods, today)
  const window = filterWindow(filters, today, period)
  const result = applyFilters(all, filters, {
    now,
    window,
    currentPeriodId: period?.id ?? null,
    periodOf: t => resolvePeriod({ id: t.id, date: t.date, setting: t.classification.setting }, periods, overrides),
  })
  const tournaments = dedupeLinked(result.matching, links)

  return {
    filterOut: {
      window: filter.window,
      from: window.from,
      to: window.to,
      source: filter.source,
      minPlayers: filter.minPlayers,
      periodId: period === null ? null : period.id.slice(0, 80),
    },
    tournaments,
    awaitingDetails: result.awaitingDetails.length,
    resolve: buildArchetypeResolver(mappings),
    names: new Map(archetypes.map(a => [a.id, a.name])),
    asOf: latestFetch(tournaments, now),
    sourceKind: sourceKindOf(tournaments, filter.source),
  }
}

export async function loadStandings(ids: string[]): Promise<{ standings: MetaStanding[]; aggregates: MetaAggregateMeta[] }> {
  if (ids.length === 0) return { standings: [], aggregates: [] }
  const [standings, aggregates] = await Promise.all([
    metaDb.standings.where('tournamentId').anyOf(ids).toArray(),
    metaDb.aggregateMeta.where('tournamentId').anyOf(ids).toArray(),
  ])
  return { standings, aggregates }
}

export async function loadPairings(ids: string[]): Promise<{ pairings: MetaPairing[]; aggregateMatchups: MetaAggregateMatchup[] }> {
  if (ids.length === 0) return { pairings: [], aggregateMatchups: [] }
  const [pairings, aggregateMatchups] = await Promise.all([
    metaDb.pairings.where('tournamentId').anyOf(ids).toArray(),
    metaDb.aggregateMatchups.where('tournamentId').anyOf(ids).toArray(),
  ])
  return { pairings, aggregateMatchups }
}

/** Decklists by standing id (a decklist id equals its standing id): only the rows asked for are read. */
export async function loadDecklistsByStandingId(standingIds: string[]): Promise<Map<string, MetaDecklist>> {
  if (standingIds.length === 0) return new Map()
  const rows = await metaDb.decklists.bulkGet(standingIds)
  const found = new Map<string, MetaDecklist>()
  rows.forEach(row => {
    if (row !== undefined) found.set(row.id, row)
  })
  return found
}

export async function loadDecklists(ids: string[]): Promise<MetaDecklist[]> {
  if (ids.length === 0) return []
  return metaDb.decklists.where('tournamentId').anyOf(ids).toArray()
}
