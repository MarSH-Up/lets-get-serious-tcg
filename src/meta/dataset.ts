import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { ArchetypeMapping } from '../types'
import { useArchetypeMappings } from './archetypeSync'
import { metaDb } from './db'
import type { MetaFilters } from './filters'
import { useFilteredMeta, useNow, type FilteredMeta } from './hooks'
import { buildMatrix, type MatchupMatrix } from './matrix'
import type { ArchetypeResolver, MetaAggregateMatchup, MetaPairing, MetaStanding } from './types'

/** Everything the M4 views compute from one filter state. Reads only; never writes or enqueues. */
export interface MetaDataset {
  meta: FilteredMeta
  standings: MetaStanding[]
  pairings: MetaPairing[]
  aggregateMatchups: MetaAggregateMatchup[]
  mappings: ArchetypeMapping[]
  resolve: ArchetypeResolver
  matrix: MatchupMatrix
  now: Date
}

/** Pairings and aggregate matchups of `key` (tournament ids joined by newlines, '' = none). */
function useMatchupRows(key: string | undefined): { pairings: MetaPairing[]; aggregateMatchups: MetaAggregateMatchup[] } | undefined {
  return useLiveQuery(async () => {
    if (key === undefined) return undefined
    if (key === '') return { pairings: [], aggregateMatchups: [] }
    const ids = key.split('\n')
    const [pairings, aggregateMatchups] = await Promise.all([
      metaDb.pairings.where('tournamentId').anyOf(ids).toArray(),
      metaDb.aggregateMatchups.where('tournamentId').anyOf(ids).toArray(),
    ])
    return { pairings, aggregateMatchups }
  }, [key])
}

/**
 * The filtered meta plus its matchup matrix: over `meta.deduped`, phase from the filters, rows
 * ordered as the meta share. Undefined while loading.
 */
export function useMetaDataset(filters: MetaFilters): MetaDataset | undefined {
  const meta = useFilteredMeta(filters)
  const { mappings, resolve, loading } = useArchetypeMappings()
  const nowMs = useNow(60_000)
  const rows = useMatchupRows(meta?.deduped.map(t => t.id).join('\n'))

  return useMemo(() => {
    if (!meta || !rows || loading) return undefined
    const now = new Date(nowMs)
    const matrix = buildMatrix({
      tournaments: meta.deduped,
      pairings: rows.pairings,
      standings: meta.rows.standings,
      aggregateMatchups: rows.aggregateMatchups,
      resolve,
      phase: filters.phase,
      now,
      order: meta.share.rows.map(r => r.archetypeId),
      pending: meta.result.awaitingDetails.length,
    })
    return {
      meta,
      standings: meta.rows.standings,
      pairings: rows.pairings,
      aggregateMatchups: rows.aggregateMatchups,
      mappings,
      resolve,
      matrix,
      now,
    }
  }, [meta, rows, loading, mappings, resolve, nowMs, filters.phase])
}
