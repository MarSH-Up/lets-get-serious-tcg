import Dexie, { type Table } from 'dexie'
import type { ProviderId } from '../providers/types'
import type {
  DiscoveryRun,
  ExternalArchetypeSeen,
  MetaAggregateMatchup,
  MetaAggregateMeta,
  MetaDecklist,
  MetaPairing,
  MetaStanding,
  MetaTournament,
  OfficialImport,
  RateBudgetState,
  SyncJob,
  SyncQueueState,
  TournamentLink,
} from './types'

/**
 * External competitive data. A separate database from the personal one: never
 * given the cloud addon, never synced, never in the backup (pinned official
 * imports are the opt-in exception, handled by the export).
 */
export class MetaDB extends Dexie {
  tournaments!: Table<MetaTournament, string>
  standings!: Table<MetaStanding, string>
  decklists!: Table<MetaDecklist, string>
  pairings!: Table<MetaPairing, string>
  aggregateMeta!: Table<MetaAggregateMeta, string>
  aggregateMatchups!: Table<MetaAggregateMatchup, string>
  externalArchetypes!: Table<ExternalArchetypeSeen, string>
  syncJobs!: Table<SyncJob, string>
  discoveryRuns!: Table<DiscoveryRun, string>
  rateBudget!: Table<RateBudgetState, string>
  officialImports!: Table<OfficialImport, string>
  tournamentLinks!: Table<TournamentLink, string>
  syncState!: Table<SyncQueueState, string>

  constructor() {
    super('lgs-meta')
    this.version(1).stores({
      tournaments: '&id, provider, date, players, importId',
      standings: '&id, tournamentId',
      decklists: '&id, tournamentId',
      pairings: '&id, tournamentId',
      aggregateMeta: '&id, tournamentId',
      aggregateMatchups: '&id, tournamentId',
      externalArchetypes: '&id, provider',
      syncJobs: '&id, status, [status+priority], tournamentId',
      discoveryRuns: '&id, startedAt',
      rateBudget: '&id',
      officialImports: '&id, importedAt',
      tournamentLinks: '&id, a, b, status',
    })
    this.version(2).stores({ syncState: '&id' })
  }
}

export const metaDb = new MetaDB()

/**
 * Drops the downloaded cache of one provider: its non-pinned tournaments with
 * their child rows, its sync jobs and its discovery runs. The rate budget,
 * the queue pause flag, official imports and tournament links are kept.
 * Returns tournaments deleted.
 */
export async function clearProviderCache(provider: ProviderId): Promise<number> {
  const childTables = [metaDb.standings, metaDb.decklists, metaDb.pairings, metaDb.aggregateMeta, metaDb.aggregateMatchups]
  return metaDb.transaction(
    'rw',
    [metaDb.tournaments, ...childTables, metaDb.syncJobs, metaDb.discoveryRuns],
    async () => {
      const ids = await metaDb.tournaments
        .where('provider')
        .equals(provider)
        .filter(t => !t.pinned)
        .primaryKeys()
      if (ids.length > 0) {
        for (const table of childTables) {
          await table.where('tournamentId').anyOf(ids).delete()
        }
        await metaDb.tournaments.bulkDelete(ids)
      }
      await metaDb.syncJobs.filter(j => j.provider === provider).delete()
      await metaDb.discoveryRuns.filter(r => r.provider === provider).delete()
      return ids.length
    },
  )
}
