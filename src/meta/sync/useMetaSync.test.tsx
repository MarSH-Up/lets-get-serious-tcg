// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { useEffect } from 'react'
import { cleanup, render, waitFor } from '@testing-library/react'
import detailsFixture from '../../providers/__fixtures__/details.json'
import { metaDb } from '../db'
import { DISCOVERY_STALE_MS } from '../limits'
import type { MetaTournament, SyncEndpoint, SyncReason } from '../types'
import { budgetStatus, etaMs } from './budget'
import { enqueueJobs, jobId, leaseNext, setQueuePaused, type JobSpec } from './jobs'
import {
  AUTO_SYNC_KEY,
  MetaSyncHost,
  enqueueRevalidation,
  getAutoConsent,
  requestDownload,
  setAutoConsent,
  startDiscovery,
  useMetaSyncStatus,
  type MetaSyncStatus,
} from './useMetaSync'

const P = 'limitless-play' as const
const NOW = new Date('2026-11-29T12:00:00.000Z')

function spec(id: string, endpoint: SyncEndpoint = 'details', reason: SyncReason = 'window'): JobSpec {
  return { provider: P, endpoint, tournamentId: `${P}:${id}`, page: null, reason }
}

const HOUR = 3_600_000

function playRow(externalId: string, ageMs: number): MetaTournament {
  return {
    id: `${P}:${externalId}`, provider: P, externalId, name: `Fictional Cup ${externalId}`,
    date: new Date(NOW.getTime() - ageMs).toISOString(), format: 'STANDARD', players: 150, organizerId: null,
    organizerName: null, country: null, city: null, platform: null,
    classification: { setting: 'unknown', official: 'unknown', status: 'unknown' }, phases: null, hasDecklists: null,
    multideck: null, granularity: ['tournamentMetadata', 'standings', 'individualPairings'], importId: null, pinned: false,
    provenance: { provider: P, externalId, sourceUrl: null, sourceName: 'Limitless Play' },
    discoveredAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  }
}

/** Standings, details and pairings of `t`, all done and fetched `fetchedAgoMs` before NOW. */
async function downloaded(t: MetaTournament, fetchedAgoMs: number) {
  const endpoints: SyncEndpoint[] = ['standings', 'details', 'pairings']
  await enqueueJobs(endpoints.map(endpoint => ({ ...spec(t.externalId, endpoint, 'recent128') })), NOW.getTime())
  const fetchedAt = new Date(NOW.getTime() - fetchedAgoMs).toISOString()
  await metaDb.syncJobs.where('tournamentId').equals(t.id).modify({ status: 'done', fetchedAt })
}

const discoveryJobs = () => metaDb.syncJobs.filter(j => j.endpoint === 'discovery').toArray()

/** Serves the details fixture for every tournament; `gate` holds the response back until released. */
function stubFetch(gate?: Promise<void>) {
  const fetchMock = vi.fn<typeof fetch>(async () => {
    if (gate) await gate
    return new Response(JSON.stringify(detailsFixture), { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** An exclusive lock manager whose waiting requests queue up and reject with AbortError when their signal aborts. */
function installFakeLocks() {
  let held = false
  const queue: (() => void)[] = []
  const aborted = () => new DOMException('The request was aborted', 'AbortError')
  const acquire = (signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(aborted())
      if (!held) {
        held = true
        return resolve()
      }
      const grant = () => {
        signal?.removeEventListener('abort', onAbort)
        held = true
        resolve()
      }
      const onAbort = () => {
        queue.splice(queue.indexOf(grant), 1)
        reject(aborted())
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      queue.push(grant)
    })
  const request = vi.fn(async (_name: string, options: LockOptions, callback: (lock: Lock | null) => Promise<void>) => {
    if (options.ifAvailable && held) return callback(null)
    await acquire(options.signal)
    try {
      return await callback({ name: 'lgs-meta-sync', mode: 'exclusive' })
    } finally {
      held = false
      queue.shift()?.()
    }
  })
  Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true })
  return { request, isHeld: () => held, waiting: () => queue.length }
}

describe('meta sync host and hooks', () => {
  beforeEach(async () => {
    await metaDb.open()
    await Promise.all(
      [metaDb.syncJobs, metaDb.rateBudget, metaDb.discoveryRuns, metaDb.tournaments, metaDb.syncState].map(t => t.clear()),
    )
    localStorage.clear()
  })

  afterEach(() => {
    cleanup()
    Reflect.deleteProperty(navigator, 'locks')
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('auto consent is a localStorage preference', () => {
    expect(getAutoConsent()).toBe(false)
    setAutoConsent(true)
    expect(localStorage.getItem(AUTO_SYNC_KEY)).toBe('true')
    expect(getAutoConsent()).toBe(true)
    setAutoConsent(false)
    expect(getAutoConsent()).toBe(false)
  })

  it('MetaSyncHost idles without pending jobs and starts when one is enqueued', async () => {
    const fetchMock = stubFetch()
    render(<MetaSyncHost />)
    await pause(50)
    expect(fetchMock).not.toHaveBeenCalled()

    await enqueueJobs([spec('t1', 'details', 'manual')], Date.now())
    await waitFor(async () => expect((await metaDb.syncJobs.get(jobId(spec('t1'))))?.status).toBe('done'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://play.limitlesstcg.com/api/tournaments/t1/details')
  })

  it('MetaSyncHost does not lease while paused and finishes only the request in flight', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const fetchMock = stubFetch(gate)
    await enqueueJobs([spec('t1', 'details', 'manual'), spec('t2', 'details', 'manual')], Date.now())
    render(<MetaSyncHost />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    await setQueuePaused(true)
    release()
    await waitFor(async () => expect((await metaDb.syncJobs.get(jobId(spec('t1'))))?.status).toBe('done'))
    await pause(100)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((await metaDb.syncJobs.get(jobId(spec('t2'))))?.status).toBe('paused')

    await setQueuePaused(false)
    await waitFor(async () => expect((await metaDb.syncJobs.get(jobId(spec('t2'))))?.status).toBe('done'), { timeout: 3_000 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('a second host acquires the Web Lock as soon as the first releases it', async () => {
    const locks = installFakeLocks()
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const fetchMock = vi.fn<typeof fetch>(async input => {
      if (String(input).includes('/t1/')) await gate
      return new Response(JSON.stringify(detailsFixture), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    await enqueueJobs([spec('t1', 'details', 'manual'), spec('t2', 'details', 'manual')], Date.now())

    const first = render(<MetaSyncHost />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    render(<MetaSyncHost />)
    await waitFor(() => expect(locks.waiting()).toBe(1))

    first.unmount()
    release()
    await waitFor(async () => expect((await metaDb.syncJobs.get(jobId(spec('t2'))))?.status).toBe('done'), { timeout: 3_000 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(locks.request).toHaveBeenCalledTimes(2)
  })

  it('startDiscovery enqueues once and respects DISCOVERY_STALE_MS', async () => {
    expect(await startDiscovery(30, NOW)).toBe(true)
    const [job] = await discoveryJobs()
    expect(job).toMatchObject({ status: 'pending', page: 1, windowFrom: '2026-10-30', reason: 'discovery' })
    expect(job.runId).toEqual(expect.any(String))
    expect(await metaDb.discoveryRuns.get(job.runId as string)).toMatchObject({
      startedAt: NOW.toISOString(),
      finishedAt: null,
      windowFrom: '2026-10-30',
      pages: 0,
      oldestByPage: {},
    })

    expect(await startDiscovery(30, NOW)).toBe(false)
    expect(await discoveryJobs()).toHaveLength(1)

    await metaDb.syncJobs.update(job.id, { status: 'done' })
    await metaDb.discoveryRuns.update(job.runId as string, { finishedAt: NOW.toISOString(), reachedWindowStart: true })
    expect(await startDiscovery(30, new Date(NOW.getTime() + 60_000))).toBe(false)
    expect(await startDiscovery(30, new Date(NOW.getTime() + DISCOVERY_STALE_MS + 1))).toBe(true)
    expect(await discoveryJobs()).toHaveLength(2)
  })

  it('startDiscovery creates nothing while paused and counts a paused discovery job as existing', async () => {
    await setQueuePaused(true)
    expect(await startDiscovery(30, NOW)).toBe(false)
    expect(await discoveryJobs()).toHaveLength(0)
    expect(await metaDb.discoveryRuns.count()).toBe(0)

    await setQueuePaused(false)
    expect(await startDiscovery(30, NOW)).toBe(true)
    const [job] = await discoveryJobs()
    await metaDb.syncJobs.update(job.id, { status: 'paused' })
    expect(await startDiscovery(30, new Date(NOW.getTime() + DISCOVERY_STALE_MS + 1))).toBe(false)
    expect(await discoveryJobs()).toHaveLength(1)
  })

  it('startDiscovery with force retries a recently failed run, but never while one is live or the queue is paused', async () => {
    expect(await startDiscovery(30, NOW)).toBe(true)
    const [job] = await discoveryJobs()
    await metaDb.syncJobs.update(job.id, { status: 'failed', lastError: 'HTTP 500' })
    await metaDb.discoveryRuns.update(job.runId as string, { finishedAt: NOW.toISOString(), error: 'HTTP 500' })
    const soon = new Date(NOW.getTime() + 60_000)
    expect(await startDiscovery(30, soon)).toBe(false)
    expect(await startDiscovery(30, soon, { force: true })).toBe(true)
    expect(await discoveryJobs()).toHaveLength(2)
    expect(await startDiscovery(30, soon, { force: true })).toBe(false)

    await metaDb.syncJobs.where('status').equals('pending').modify({ status: 'done' })
    await setQueuePaused(true)
    expect(await startDiscovery(30, soon, { force: true })).toBe(false)
    expect(await discoveryJobs()).toHaveLength(2)
  })

  it('requestDownload of manual specs leases before automatic ones', async () => {
    const auto = ['standings', 'details', 'pairings'].map(e => spec('auto', e as SyncEndpoint, 'recent128'))
    await enqueueJobs(auto, Date.now())
    const manual = ['standings', 'details', 'pairings'].map(e => spec('picked', e as SyncEndpoint, 'manual'))
    expect(await requestDownload(manual)).toBe(3)
    expect(await requestDownload(manual)).toBe(0)

    const order: string[] = []
    for (let job = await leaseNext('a', Date.now()); job; job = await leaseNext('a', Date.now())) order.push(job.id)
    expect(order.slice(0, 3)).toEqual(manual.map(s => jobId(s)))
  })

  it('requestDownload with force re-downloads done jobs', async () => {
    await enqueueJobs([spec('t1')], Date.now())
    await metaDb.syncJobs.update(jobId(spec('t1')), { status: 'done' })
    expect(await requestDownload([spec('t1', 'details', 'manual')])).toBe(0)
    expect(await requestDownload([spec('t1', 'details', 'manual')], { force: true })).toBe(1)
    expect((await metaDb.syncJobs.get(jobId(spec('t1'))))?.status).toBe('pending')
  })

  it('enqueueRevalidation re-queues stale standings and pairings of live tournaments, last, and never while paused', async () => {
    const live = playRow('live', 2 * HOUR)
    const fresh = playRow('fresh', 2 * HOUR)
    const old = playRow('old', 5 * 24 * HOUR)
    await metaDb.tournaments.bulkPut([live, fresh, old])
    await downloaded(live, 2 * HOUR)
    await downloaded(fresh, 10 * 60_000)
    await downloaded(old, 3 * 24 * HOUR)

    await setQueuePaused(true)
    expect(await enqueueRevalidation(NOW)).toBe(0)
    expect(await metaDb.syncJobs.where('status').notEqual('done').count()).toBe(0)
    await setQueuePaused(false)

    expect(await enqueueRevalidation(NOW)).toBe(2)
    const requeued = await metaDb.syncJobs.where('status').equals('pending').toArray()
    expect(requeued.map(j => `${j.tournamentId}:${j.endpoint}`).sort()).toEqual([`${live.id}:pairings`, `${live.id}:standings`])
    expect(requeued.every(j => j.reason === 'revalidate' && j.priority >= 500)).toBe(true)
    expect((await metaDb.syncJobs.get(jobId(spec('live', 'details'))))?.status).toBe('done')
    expect(await enqueueRevalidation(NOW)).toBe(0)
  })

  it('MetaSyncHost revalidates a live tournament fetched 2 h ago as soon as it mounts', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    let release: () => void = () => {}
    const fetchMock = stubFetch(new Promise<void>(resolve => (release = resolve)))
    const live = playRow('live', 2 * HOUR)
    await metaDb.tournaments.put(live)
    await downloaded(live, 2 * HOUR)

    render(<MetaSyncHost />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://play.limitlesstcg.com/api/tournaments/live/standings')
    const standings = await metaDb.syncJobs.get(jobId(spec('live', 'standings')))
    expect(standings).toMatchObject({ status: 'leased', reason: 'revalidate' })
    expect((await metaDb.syncJobs.get(jobId(spec('live', 'pairings'))))?.status).toBe('pending')
    cleanup()
    release()
  })

  it('useMetaSyncStatus reports pending requests, budget and ETA', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    const now = NOW.getTime()
    const requests = Array.from({ length: 38 }, (_, i) => now - 200_000 + i * 1_000)
    await metaDb.rateBudget.put({ id: P, requests, pausedUntil: null, lastSuccessAt: null, last429At: null })
    await enqueueJobs([spec('t1'), spec('t2'), spec('t3')], now)
    await startDiscovery(30, NOW)

    const seen: { current: MetaSyncStatus | undefined } = { current: undefined }
    function Probe() {
      const status = useMetaSyncStatus()
      useEffect(() => {
        seen.current = status
      })
      return null
    }
    render(<Probe />)

    const budget = await budgetStatus(P, now)
    await waitFor(() => expect(seen.current?.summary.pendingRequests).toBe(4))
    const status = seen.current as MetaSyncStatus
    expect(status.budget).toEqual(budget)
    expect(status.budget.used).toBe(38)
    expect(status.etaMs).toBe(etaMs(4, budget, now))
    expect(status.etaMs).toBeGreaterThan(0)
    expect(status.running).toBe(true)
    expect(status.paused).toBe(false)
    expect(status.lastDiscovery).toMatchObject({ windowFrom: '2026-10-30', finishedAt: null })

    await setQueuePaused(true)
    await waitFor(() => expect(seen.current?.paused).toBe(true))
    expect(seen.current?.running).toBe(false)
    expect(seen.current?.summary.paused).toBe(4)
  })
})
