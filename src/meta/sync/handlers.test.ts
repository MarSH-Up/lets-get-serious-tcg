import { beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from '../../db/database'
import tournamentsFixture from '../../providers/__fixtures__/tournaments.json'
import detailsFixture from '../../providers/__fixtures__/details.json'
import standingsFixture from '../../providers/__fixtures__/standings.json'
import pairingsFixture from '../../providers/__fixtures__/pairings.json'
import noDecklistsFixture from '../../providers/__fixtures__/standings-no-decklists.json'
import { InvalidPayloadError, ProviderHttpError, createLimitlessPlayProvider } from '../../providers/limitlessPlay'
import { metaDb } from '../db'
import type { DiscoveryRun, MetaTournament, SyncJob } from '../types'
import { enqueueJobs, jobId, type JobSpec } from './jobs'
import { runJob, type HandlerDeps } from './handlers'

// A five-row page counts as full, so the five-row fixture exercises paging.
vi.mock('../limits', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  DISCOVERY_PAGE_SIZE: 5,
}))

const NOW = new Date('2026-11-29T12:00:00.000Z')
const P = 'limitless-play' as const
const T = '6b09cc81ada8eea1c94d4083'
const TID = `${P}:${T}`
const RUN = 'run-1'

type Routes = Record<string, unknown>

function jsonResponse(body: unknown): Response {
  if (body instanceof Response) return body
  return new Response(JSON.stringify(body), { status: 200 })
}

/** Serves `routes[pathname + page]`: `/tournaments?page=N` keys as `discovery:N`. */
function setup(routes: Routes, autoConsent = false) {
  const fetchMock = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input))
    const key = url.pathname.endsWith('/tournaments')
      ? `discovery:${url.searchParams.get('page')}`
      : url.pathname.split('/').slice(-1)[0]
    if (!(key in routes)) return new Response('not found', { status: 404 })
    return jsonResponse(routes[key])
  })
  const deps: HandlerDeps = {
    provider: createLimitlessPlayProvider({ fetch: fetchMock, now: () => NOW }),
    now: () => NOW,
    autoConsent: () => autoConsent,
  }
  return { deps, fetchMock }
}

async function job(spec: JobSpec): Promise<SyncJob> {
  await enqueueJobs([spec], NOW.getTime())
  const row = await metaDb.syncJobs.get(jobId(spec))
  if (!row) throw new Error('job not stored')
  return row
}

function discoverySpec(page: number, windowFrom: string): JobSpec {
  return { provider: P, endpoint: 'discovery', tournamentId: null, page, runId: RUN, windowFrom, reason: 'discovery' }
}

function tournamentSpec(endpoint: 'details' | 'standings' | 'pairings'): JobSpec {
  return { provider: P, endpoint, tournamentId: TID, page: null, reason: 'manual' }
}

async function startRun(windowFrom: string): Promise<void> {
  const run: DiscoveryRun = {
    id: RUN,
    provider: P,
    startedAt: NOW.toISOString(),
    finishedAt: null,
    windowFrom,
    pages: 0,
    seen: 0,
    added: 0,
    reachedWindowStart: false,
    error: null,
    oldestByPage: {},
  }
  await metaDb.discoveryRuns.put(run)
}

function knownTournament(overrides: Partial<MetaTournament> = {}): MetaTournament {
  return {
    id: TID,
    provider: P,
    externalId: T,
    name: 'Fictional Cup',
    date: '2026-11-28T14:00:00.000Z',
    format: 'STANDARD',
    players: 40,
    organizerId: null,
    organizerName: null,
    country: null,
    city: null,
    platform: null,
    classification: { setting: 'unknown', official: 'unknown', status: 'unknown' },
    phases: null,
    hasDecklists: null,
    multideck: null,
    granularity: ['tournamentMetadata'],
    importId: null,
    pinned: false,
    provenance: { provider: P, externalId: T, sourceUrl: null, sourceName: 'Limitless Play' },
    discoveredAt: '2026-11-28T15:00:00.000Z',
    updatedAt: '2026-11-28T15:00:00.000Z',
    ...overrides,
  }
}

function extraRow(id: string, date: string) {
  return { game: 'PTCG', name: `Fictional Open ${id}`, date, format: 'STANDARD', id, players: 80, organizerId: 1 }
}

describe('sync job handlers', () => {
  beforeEach(async () => {
    await metaDb.open()
    await Promise.all(
      [metaDb.tournaments, metaDb.standings, metaDb.decklists, metaDb.pairings, metaDb.syncJobs, metaDb.discoveryRuns, metaDb.externalArchetypes].map(
        t => t.clear(),
      ),
    )
    await db.archetypes.clear()
    await db.archetypeMappings.clear()
  })

  describe('discovery', () => {
    it('discovery upserts and dedupes ids repeated across pages', async () => {
      const page2 = [
        tournamentsFixture[3],
        tournamentsFixture[4],
        extraRow('fictional-1', '2026-11-27T10:00:00.000Z'),
        extraRow('fictional-2', '2026-11-27T09:00:00.000Z'),
        extraRow('fictional-3', '2026-11-27T08:00:00.000Z'),
      ]
      const { deps, fetchMock } = setup({ 'discovery:1': tournamentsFixture, 'discovery:2': page2 })
      await startRun('2026-10-30')
      await runJob(await job(discoverySpec(1, '2026-10-30')), deps)
      const next = await metaDb.syncJobs.get(jobId(discoverySpec(2, '2026-10-30')))
      expect(next).toBeDefined()
      await runJob(next as SyncJob, deps)

      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(await metaDb.tournaments.count()).toBe(8)
      const row = await metaDb.tournaments.get(TID)
      expect(row).toMatchObject({
        provider: P,
        externalId: T,
        players: 52,
        organizerId: '1216',
        phases: null,
        hasDecklists: null,
        multideck: null,
        granularity: ['tournamentMetadata'],
        pinned: false,
        importId: null,
        discoveredAt: NOW.toISOString(),
      })
      expect(await metaDb.discoveryRuns.get(RUN)).toMatchObject({ pages: 2, seen: 10, added: 8 })
    })

    it('discovery keeps details fields of known tournaments', async () => {
      const phases = [{ phase: 1, type: 'SWISS', rounds: 6, mode: 'BO1' }]
      await metaDb.tournaments.put(
        knownTournament({
          phases,
          hasDecklists: true,
          multideck: false,
          organizerName: 'Fictional Organizer',
          platform: 'PTCGL',
          classification: { setting: 'online', official: 'no', status: 'unknown' },
          granularity: ['tournamentMetadata', 'standings', 'decklists'],
        }),
      )
      const { deps } = setup({ 'discovery:1': tournamentsFixture })
      await startRun('2026-10-30')
      await runJob(await job(discoverySpec(1, '2026-10-30')), deps)

      const row = await metaDb.tournaments.get(TID)
      expect(row).toMatchObject({
        players: 52,
        name: "Saturday's Random Tourney (Open)",
        phases,
        hasDecklists: true,
        multideck: false,
        organizerName: 'Fictional Organizer',
        platform: 'PTCGL',
        classification: { setting: 'online', official: 'no' },
        granularity: ['tournamentMetadata', 'standings', 'decklists'],
        discoveredAt: '2026-11-28T15:00:00.000Z',
        updatedAt: NOW.toISOString(),
      })
      expect(await metaDb.discoveryRuns.get(RUN)).toMatchObject({ pages: 1, seen: 5, added: 4 })
    })

    it('next page only when full and not past windowFrom', async () => {
      const open = setup({ 'discovery:1': tournamentsFixture })
      await startRun('2026-11-01')
      await runJob(await job(discoverySpec(1, '2026-11-01')), open.deps)
      expect(await metaDb.syncJobs.get(jobId(discoverySpec(2, '2026-11-01')))).toMatchObject({
        status: 'pending',
        reason: 'discovery',
        runId: RUN,
        page: 2,
        windowFrom: '2026-11-01',
      })
      expect(await metaDb.discoveryRuns.get(RUN)).toMatchObject({ reachedWindowStart: false, finishedAt: null })

      await metaDb.syncJobs.clear()
      const windowFrom = '2026-11-28T12:00:00.000Z'
      await startRun(windowFrom)
      await runJob(await job(discoverySpec(1, windowFrom)), open.deps)
      expect(await metaDb.syncJobs.get(jobId(discoverySpec(2, windowFrom)))).toBeUndefined()
      expect(await metaDb.discoveryRuns.get(RUN)).toMatchObject({
        reachedWindowStart: true,
        finishedAt: NOW.toISOString(),
        pages: 1,
      })

      await metaDb.syncJobs.clear()
      const short = setup({ 'discovery:1': tournamentsFixture.slice(0, 3) })
      await startRun('2026-11-01')
      await runJob(await job(discoverySpec(1, '2026-11-01')), short.deps)
      expect(await metaDb.syncJobs.get(jobId(discoverySpec(2, '2026-11-01')))).toBeUndefined()
      expect(await metaDb.discoveryRuns.get(RUN)).toMatchObject({ reachedWindowStart: true, finishedAt: NOW.toISOString() })
    })

    it('stops without reaching the window when a page brings nothing older (provider ignores page)', async () => {
      const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(tournamentsFixture), { status: 200 }))
      const deps: HandlerDeps = {
        provider: createLimitlessPlayProvider({ fetch: fetchMock, now: () => NOW }),
        now: () => NOW,
        autoConsent: () => false,
      }
      await startRun('2026-10-30')
      await runJob(await job(discoverySpec(1, '2026-10-30')), deps)
      const page2 = await metaDb.syncJobs.get(jobId(discoverySpec(2, '2026-10-30')))
      expect(page2).toBeDefined()
      const oldest = new Date(Math.min(...tournamentsFixture.map(t => new Date(t.date).getTime()))).toISOString()
      expect(await metaDb.discoveryRuns.get(RUN)).toMatchObject({ oldestByPage: { '1': oldest }, finishedAt: null })

      await runJob(page2 as SyncJob, deps)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(await metaDb.syncJobs.get(jobId(discoverySpec(3, '2026-10-30')))).toBeUndefined()
      const run = await metaDb.discoveryRuns.get(RUN)
      expect(run).toMatchObject({ pages: 2, reachedWindowStart: false, finishedAt: NOW.toISOString(), oldestByPage: { '1': oldest, '2': oldest } })
      expect(run?.error).toMatch(/no older/i)
    })

    it('re-running an already counted page neither trips the no-progress guard nor counts twice', async () => {
      const page2 = [
        extraRow('fictional-1', '2026-11-20T10:00:00.000Z'),
        extraRow('fictional-2', '2026-11-19T10:00:00.000Z'),
      ]
      const { deps } = setup({ 'discovery:1': tournamentsFixture, 'discovery:2': page2 })
      await startRun('2026-10-30')
      const first = await job(discoverySpec(1, '2026-10-30'))
      await runJob(first, deps)
      await runJob(first, deps)
      expect(await metaDb.discoveryRuns.get(RUN)).toMatchObject({ pages: 1, seen: 5, added: 5, error: null, finishedAt: null })

      const last = (await metaDb.syncJobs.get(jobId(discoverySpec(2, '2026-10-30')))) as SyncJob
      await runJob(last, deps)
      const done = await metaDb.discoveryRuns.get(RUN)
      await runJob(last, deps)
      const rerun = await metaDb.discoveryRuns.get(RUN)
      expect(rerun).toMatchObject({ pages: 2, seen: 7, added: 7, error: null, reachedWindowStart: true })
      expect(rerun).toEqual(done)
    })

    it('a late write for a counted page of a finished run keeps finishedAt and does not re-enqueue the next page', async () => {
      const page2 = [extraRow('fictional-1', '2026-11-20T10:00:00.000Z')]
      const { deps } = setup({ 'discovery:1': tournamentsFixture, 'discovery:2': page2 })
      await startRun('2026-10-30')
      const first = await job(discoverySpec(1, '2026-10-30'))
      await runJob(first, deps)
      const second = (await metaDb.syncJobs.get(jobId(discoverySpec(2, '2026-10-30')))) as SyncJob
      await runJob(second, deps)
      const finished = await metaDb.discoveryRuns.get(RUN)
      expect(finished).toMatchObject({ reachedWindowStart: true, finishedAt: NOW.toISOString() })
      await metaDb.syncJobs.delete(second.id)

      await runJob(first, deps)
      expect(await metaDb.discoveryRuns.get(RUN)).toEqual(finished)
      expect(await metaDb.syncJobs.get(second.id)).toBeUndefined()
    })

    it('a late write for a counted page keeps the terminal error and leaves the failed next page failed', async () => {
      const { deps } = setup({ 'discovery:1': tournamentsFixture })
      await startRun('2026-10-30')
      const first = await job(discoverySpec(1, '2026-10-30'))
      await runJob(first, deps)
      const secondId = jobId(discoverySpec(2, '2026-10-30'))
      await metaDb.syncJobs.update(secondId, { status: 'failed', lastError: 'HTTP 404', attempts: 1 })
      const failedAt = '2026-11-29T12:05:00.000Z'
      await metaDb.discoveryRuns.update(RUN, { error: 'HTTP 404', finishedAt: failedAt })

      await runJob(first, deps)
      expect(await metaDb.discoveryRuns.get(RUN)).toMatchObject({ error: 'HTTP 404', finishedAt: failedAt, pages: 1, seen: 5 })
      expect(await metaDb.syncJobs.get(secondId)).toMatchObject({ status: 'failed', attempts: 1 })
    })

    it('a page that succeeds after a recorded failure clears the error and reopens the run', async () => {
      await startRun('2026-11-01')
      await metaDb.discoveryRuns.update(RUN, { error: 'failed earlier', finishedAt: NOW.toISOString() })
      const { deps } = setup({ 'discovery:1': tournamentsFixture })
      await runJob(await job(discoverySpec(1, '2026-11-01')), deps)
      expect(await metaDb.discoveryRuns.get(RUN)).toMatchObject({ error: null, finishedAt: null, reachedWindowStart: false })
    })

    it('auto consent plans automatic jobs, no consent plans none', async () => {
      const tournamentJobs = () => metaDb.syncJobs.filter(j => j.tournamentId !== null).toArray()
      const without = setup({ 'discovery:1': tournamentsFixture }, false)
      await startRun('2026-11-01')
      await runJob(await job(discoverySpec(1, '2026-11-01')), without.deps)
      expect(await tournamentJobs()).toEqual([])

      await metaDb.syncJobs.clear()
      const withConsent = setup({ 'discovery:1': tournamentsFixture }, true)
      await startRun('2026-11-01')
      await runJob(await job(discoverySpec(1, '2026-11-01')), withConsent.deps)
      const planned = (await tournamentJobs()).map(j => `${j.tournamentId}:${j.endpoint}:${j.reason}`).sort()
      expect(planned).toEqual(
        [
          'limitless-play:6ae97a9ae94eae0f94746409:details:recent128',
          'limitless-play:6ae97a9ae94eae0f94746409:pairings:recent128',
          'limitless-play:6ae97a9ae94eae0f94746409:standings:recent128',
          'limitless-play:6b0969e1e0b5cca158bbe832:details:recent64',
          'limitless-play:6b0969e1e0b5cca158bbe832:pairings:recent64',
          'limitless-play:6b0969e1e0b5cca158bbe832:standings:recent64',
        ].sort(),
      )
      expect(withConsent.fetchMock).toHaveBeenCalledTimes(1)
    })
  })

  describe('tournament endpoints', () => {
    it('details set setting, phases, hasDecklists, organizerName', async () => {
      await metaDb.tournaments.put(knownTournament({ granularity: ['tournamentMetadata', 'standings'] }))
      const { deps, fetchMock } = setup({ details: detailsFixture })
      await runJob(await job(tournamentSpec('details')), deps)

      expect(fetchMock.mock.calls[0][0]).toBe(`https://play.limitlesstcg.com/api/tournaments/${T}/details`)
      expect(await metaDb.tournaments.get(TID)).toMatchObject({
        classification: { setting: 'online', official: 'no' },
        phases: [{ phase: 1, type: 'SWISS', rounds: 6, mode: 'BO1' }],
        hasDecklists: true,
        organizerName: 'Shiny Eevee Tourneys',
        organizerId: '1216',
        platform: 'PTCGL',
        players: 52,
        granularity: ['tournamentMetadata', 'standings'],
        discoveredAt: '2026-11-28T15:00:00.000Z',
        updatedAt: NOW.toISOString(),
      })
    })

    it('details set multideck', async () => {
      await metaDb.tournaments.put(knownTournament())
      expect((await metaDb.tournaments.get(TID))?.multideck).toBeNull()
      const single = setup({ details: detailsFixture })
      await runJob(await job(tournamentSpec('details')), single.deps)
      expect((await metaDb.tournaments.get(TID))?.multideck).toBe(false)

      await metaDb.syncJobs.clear()
      const multi = setup({ details: { ...detailsFixture, multideck: true } })
      await runJob(await job(tournamentSpec('details')), multi.deps)
      expect((await metaDb.tournaments.get(TID))?.multideck).toBe(true)
    })

    it('standings stored with decklists apart and archetypes synced', async () => {
      await metaDb.tournaments.put(knownTournament())
      const { deps, fetchMock } = setup({ standings: standingsFixture })
      await runJob(await job(tournamentSpec('standings')), deps)

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock.mock.calls[0][0]).toBe(`https://play.limitlesstcg.com/api/tournaments/${T}/standings`)
      expect(await metaDb.standings.where('tournamentId').equals(TID).count()).toBe(10)
      expect(await metaDb.decklists.where('tournamentId').equals(TID).count()).toBe(10)
      const standing = await metaDb.standings.get(`${TID}:player-01`)
      expect(standing).toMatchObject({ tournamentId: TID, player: 'player-01', archetype: { externalId: 'talonflame-dusknoir' } })
      expect(standing).not.toHaveProperty('decklist')
      const decklist = await metaDb.decklists.get(`${TID}:player-01`)
      expect(decklist?.cards.length).toBeGreaterThan(0)
      const row = await metaDb.tournaments.get(TID)
      expect(row?.granularity).toEqual(expect.arrayContaining(['tournamentMetadata', 'standings', 'decklists']))
      expect(await db.archetypeMappings.count()).toBe(8)
      expect(await metaDb.externalArchetypes.count()).toBe(8)
    })

    it('standings of an event without decklists store unclassified entries and complete', async () => {
      await metaDb.tournaments.put(knownTournament())
      await runJob(await job(tournamentSpec('standings')), setup({ standings: noDecklistsFixture }).deps)

      expect(await metaDb.standings.where('tournamentId').equals(TID).count()).toBe(3)
      expect(await metaDb.decklists.where('tournamentId').equals(TID).count()).toBe(0)
      expect(await metaDb.standings.get(`${TID}:player-03`)).toMatchObject({ archetype: null, placing: null, dropRound: 7 })
      expect(await metaDb.standings.get(`${TID}:player-02`)).toMatchObject({ archetype: { externalId: 'ext-alpha' } })
      const row = await metaDb.tournaments.get(TID)
      expect(row?.granularity).toContain('standings')
      expect(row?.granularity).not.toContain('decklists')
    })

    it('re-downloaded standings replace previous rows', async () => {
      await metaDb.tournaments.put(knownTournament())
      await runJob(await job(tournamentSpec('standings')), setup({ standings: standingsFixture }).deps)
      await metaDb.syncJobs.clear()
      const withoutFirst = standingsFixture.filter(s => s.player !== 'player-01')
      await runJob(await job(tournamentSpec('standings')), setup({ standings: withoutFirst }).deps)

      expect(await metaDb.standings.where('tournamentId').equals(TID).count()).toBe(9)
      expect(await metaDb.decklists.where('tournamentId').equals(TID).count()).toBe(9)
      expect(await metaDb.standings.get(`${TID}:player-01`)).toBeUndefined()
      expect(await metaDb.decklists.get(`${TID}:player-01`)).toBeUndefined()
      expect((await metaDb.tournaments.get(TID))?.granularity.filter(g => g === 'standings')).toHaveLength(1)
    })

    it('pairings stored with outcomes', async () => {
      await metaDb.tournaments.put(knownTournament())
      await runJob(await job(tournamentSpec('pairings')), setup({ pairings: pairingsFixture }).deps)

      const rows = await metaDb.pairings.where('tournamentId').equals(TID).toArray()
      expect(rows).toHaveLength(pairingsFixture.length)
      expect(await metaDb.pairings.get(`${TID}:1:1:2`)).toMatchObject({
        player1: 'player-11',
        player2: 'player-06',
        outcome: 'player2Win',
      })
      const outcomes: Record<string, number> = {}
      for (const r of rows) outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1
      expect(outcomes).toEqual({ player2Win: 8, player1Win: 4, bye: 4, tie: 1, doubleLoss: 1 })
      expect(await metaDb.pairings.get(`${TID}:1:1:player-20`)).toMatchObject({ player2: null, table: null, outcome: 'bye' })
      expect((await metaDb.tournaments.get(TID))?.granularity).toEqual(['tournamentMetadata', 'individualPairings'])
    })

    it('a pairings failure keeps stored standings', async () => {
      await metaDb.tournaments.put(knownTournament())
      const routes: Routes = { standings: standingsFixture, pairings: new Response('down', { status: 503 }) }
      const { deps } = setup(routes)
      await runJob(await job(tournamentSpec('standings')), deps)
      await expect(runJob(await job(tournamentSpec('pairings')), deps)).rejects.toBeInstanceOf(ProviderHttpError)

      expect(await metaDb.standings.where('tournamentId').equals(TID).count()).toBe(10)
      expect(await metaDb.pairings.count()).toBe(0)
      expect((await metaDb.tournaments.get(TID))?.granularity).toEqual(['tournamentMetadata', 'standings', 'decklists'])
    })

    it('invalid payload leaves stored data untouched', async () => {
      await metaDb.tournaments.put(knownTournament())
      await runJob(await job(tournamentSpec('standings')), setup({ standings: standingsFixture }).deps)
      const before = await metaDb.tournaments.get(TID)
      await metaDb.syncJobs.clear()

      const broken = setup({ standings: [{ player: 'player-01' }] })
      await expect(runJob(await job(tournamentSpec('standings')), broken.deps)).rejects.toBeInstanceOf(InvalidPayloadError)
      expect(await metaDb.standings.where('tournamentId').equals(TID).count()).toBe(10)
      expect(await metaDb.decklists.where('tournamentId').equals(TID).count()).toBe(10)
      expect(await metaDb.tournaments.get(TID)).toEqual(before)
    })
  })
})
