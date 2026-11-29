import { describe, it, expect, beforeEach } from 'vitest'
import 'fake-indexeddb/auto'
import { metaDb, clearProviderCache } from './db'
import type { MetaTournament, MetaStanding, MetaPairing, SyncJob, OfficialImport, RateBudgetState, DiscoveryRun } from './types'
import type { ProviderId } from '../providers/types'

const NOW = '2026-11-29T12:00:00.000Z'

function tournament(provider: ProviderId, externalId: string, overrides: Partial<MetaTournament> = {}): MetaTournament {
  const id = `${provider}:${externalId}`
  return {
    id,
    provider,
    externalId,
    name: `Fictional Cup ${externalId}`,
    date: '2026-11-28T15:00:00.000Z',
    format: 'STANDARD',
    players: 96,
    organizerId: null,
    organizerName: null,
    country: null,
    city: null,
    platform: null,
    classification: { setting: 'online', official: 'no', status: 'completed' },
    phases: null,
    hasDecklists: null,
    multideck: null,
    granularity: ['tournamentMetadata', 'standings'],
    importId: null,
    pinned: false,
    provenance: { provider, externalId, fetchedAt: NOW, sourceUrl: null, sourceName: 'Limitless Play' },
    discoveredAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

function standing(t: MetaTournament, player: string): MetaStanding {
  return {
    id: `${t.id}:${player}`,
    tournamentId: t.id,
    player,
    displayName: player,
    country: null,
    placing: 1,
    record: { wins: 5, losses: 1, ties: 0 },
    dropRound: null,
    archetype: null,
    provenance: t.provenance,
  }
}

function pairing(t: MetaTournament, round: number): MetaPairing {
  return {
    id: `${t.id}:1:${round}:1`,
    tournamentId: t.id,
    round,
    phase: 1,
    table: 1,
    player1: 'player-01',
    player2: 'player-02',
    outcome: 'player1Win',
    provenance: t.provenance,
  }
}

function job(t: MetaTournament, endpoint: SyncJob['endpoint']): SyncJob {
  return {
    id: `${t.provider}:${t.id}:${endpoint}`,
    provider: t.provider,
    endpoint,
    tournamentId: t.id,
    page: null,
    windowFrom: null,
    runId: null,
    status: 'done',
    priority: 10,
    reason: 'discovery',
    attempts: 1,
    leaseOwner: null,
    leaseUntil: null,
    nextAttemptAt: 0,
    lastError: null,
    fetchedAt: NOW,
    createdAt: 0,
    updatedAt: 0,
  }
}

describe('lgs-meta database', () => {
  beforeEach(async () => {
    await Promise.all(metaDb.tables.map(table => table.clear()))
  })

  it('opens lgs-meta with every table', async () => {
    await metaDb.open()
    expect(metaDb.name).toBe('lgs-meta')
    expect(metaDb.tables.map(t => t.name).sort()).toEqual([
      'aggregateMatchups',
      'aggregateMeta',
      'decklists',
      'discoveryRuns',
      'externalArchetypes',
      'officialImports',
      'pairings',
      'rateBudget',
      'standings',
      'syncJobs',
      'syncState',
      'tournamentLinks',
      'tournaments',
    ])
  })

  it('lgs-meta has no cloud addon', () => {
    expect('cloud' in metaDb).toBe(false)
  })

  it('clearProviderCache keeps rateBudget and pinned imports', async () => {
    const play1 = tournament('limitless-play', 'aaa')
    const play2 = tournament('limitless-play', 'bbb')
    const imported = tournament('manual-import', 'fictional-regional:r1', {
      importId: 'imp-1',
      pinned: true,
      provenance: { provider: 'manual-import', externalId: 'r1', importedAt: NOW, sourceUrl: null, sourceName: 'Fictional dataset' },
    })
    const officialImport: OfficialImport = {
      id: 'imp-1',
      importedAt: NOW,
      sourceName: 'Fictional dataset',
      sourceUrl: null,
      granularity: ['tournamentMetadata', 'standings'],
      tournamentIds: [imported.id],
      document: { version: 1 },
    }
    const budget: RateBudgetState = {
      id: 'limitless-play',
      requests: Array.from({ length: 12 }, (_, i) => 1_000 + i),
      pausedUntil: null,
      lastSuccessAt: NOW,
      last429At: null,
    }
    const run: DiscoveryRun = {
      id: 'run-1',
      provider: 'limitless-play',
      startedAt: NOW,
      finishedAt: NOW,
      windowFrom: '2026-10-30',
      pages: 1,
      seen: 2,
      added: 2,
      reachedWindowStart: true,
      error: null,
      oldestByPage: { '1': '2026-11-01T10:00:00.000Z' },
    }

    await metaDb.tournaments.bulkAdd([play1, play2, imported])
    await metaDb.standings.bulkAdd([standing(play1, 'player-01'), standing(play2, 'player-02'), standing(imported, 'player-03')])
    await metaDb.pairings.bulkAdd([pairing(play1, 1), pairing(play2, 1)])
    await metaDb.syncJobs.bulkAdd([job(play1, 'standings'), job(play2, 'standings'), job(play2, 'pairings')])
    await metaDb.discoveryRuns.add(run)
    await metaDb.officialImports.add(officialImport)
    await metaDb.rateBudget.add(budget)

    const deleted = await clearProviderCache('limitless-play')

    expect(deleted).toBe(2)
    expect((await metaDb.tournaments.toArray()).map(t => t.id)).toEqual([imported.id])
    expect((await metaDb.standings.toArray()).map(s => s.tournamentId)).toEqual([imported.id])
    expect(await metaDb.pairings.count()).toBe(0)
    expect(await metaDb.syncJobs.count()).toBe(0)
    expect(await metaDb.discoveryRuns.count()).toBe(0)
    expect(await metaDb.officialImports.get('imp-1')).toEqual(officialImport)
    expect((await metaDb.rateBudget.get('limitless-play'))?.requests).toHaveLength(12)
  })
})
