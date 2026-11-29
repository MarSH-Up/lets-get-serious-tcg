import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from '../../db/database'
import detailsFixture from '../../providers/__fixtures__/details.json'
import standingsFixture from '../../providers/__fixtures__/standings.json'
import tournamentsFixture from '../../providers/__fixtures__/tournaments.json'
import { createLimitlessPlayProvider } from '../../providers/limitlessPlay'
import { metaDb } from '../db'
import { BUDGET_WINDOW_MS, LEASE_MS, REQUEST_BUDGET } from '../limits'
import type { DiscoveryRun, SyncEndpoint, SyncReason } from '../types'
import { budgetStatus } from './budget'
import { enqueueJobs, jobId, leaseNext, setQueuePaused, type JobSpec } from './jobs'
import { nextWakeAt, runOnce, startSyncLoop, type RunnerDeps } from './runner'

// Lets one test make the archetype sync fail after the standings were stored.
const archetypes = vi.hoisted(() => ({ fail: false }))
vi.mock('../archetypeSync', async importOriginal => {
  const actual = await importOriginal<typeof import('../archetypeSync')>()
  return {
    ...actual,
    syncArchetypes: async (...args: Parameters<typeof actual.syncArchetypes>) => {
      if (archetypes.fail) throw new Error('archetype store unavailable')
      return actual.syncArchetypes(...args)
    },
  }
})

const P = 'limitless-play' as const
const T0 = Date.parse('2026-11-29T12:00:00.000Z')
const RUN = 'run-1'
const WINDOW_FROM = '2026-10-30'

type Route = () => Response | Promise<Response>
type Routes = Record<string, Route>

const ok = (body: unknown): Route => () => new Response(JSON.stringify(body), { status: 200 })
const status = (code: number): Route => () => new Response('error', { status: code })
const networkDown: Route = () => {
  throw new TypeError('Failed to fetch')
}

/** `/api/tournaments/<id>/<endpoint>` keys as `<id>/<endpoint>`; the list keys as `discovery`. */
function routeKey(input: RequestInfo | URL): string {
  const path = new URL(String(input)).pathname.replace(/^\/api\/tournaments\/?/, '')
  return path === '' ? 'discovery' : path
}

function harness(routes: Routes) {
  const clock = { now: T0 }
  const fetchMock = vi.fn<typeof fetch>(async input => {
    const route = routes[routeKey(input)]
    return route ? route() : new Response('not found', { status: 404 })
  })
  const provider = createLimitlessPlayProvider({ fetch: fetchMock, now: () => new Date(clock.now) })
  const deps = (owner = 'A', overrides: Partial<RunnerDeps> = {}): RunnerDeps => ({
    provider,
    owner,
    clock: () => clock.now,
    now: () => new Date(clock.now),
    autoConsent: () => false,
    random: () => 1,
    ...overrides,
  })
  const fetchedKeys = () => fetchMock.mock.calls.map(([input]) => routeKey(input))
  return { clock, fetchMock, deps, fetchedKeys }
}

function spec(id: string, endpoint: SyncEndpoint = 'details', reason: SyncReason = 'window'): JobSpec {
  return { provider: P, endpoint, tournamentId: `${P}:${id}`, page: null, reason }
}

const discoverySpec: JobSpec = {
  provider: P,
  endpoint: 'discovery',
  tournamentId: null,
  page: 1,
  runId: RUN,
  windowFrom: WINDOW_FROM,
  reason: 'discovery',
}

const getJob = (s: JobSpec) => metaDb.syncJobs.get(jobId(s))

/** Polls with real timers (setInterval may be faked by the test). */
async function until(check: () => Promise<boolean> | boolean): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('condition not met')
}

/** A sleep that only returns when the loop is aborted. */
function sleepUntilAbort(signal: AbortSignal) {
  return () =>
    new Promise<void>(resolve => {
      if (signal.aborted) return resolve()
      signal.addEventListener('abort', () => resolve(), { once: true })
    })
}

describe('sync runner', () => {
  beforeEach(async () => {
    await metaDb.open()
    await Promise.all(
      [metaDb.syncJobs, metaDb.rateBudget, metaDb.discoveryRuns, metaDb.tournaments, metaDb.standings, metaDb.decklists, metaDb.syncState].map(
        t => t.clear(),
      ),
    )
    await db.archetypes.clear()
    await db.archetypeMappings.clear()
    archetypes.fail = false
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('idle without jobs', async () => {
    const h = harness({})
    expect(await runOnce(h.deps())).toBe('idle')
    expect(h.fetchMock).not.toHaveBeenCalled()
  })

  it('success completes the job and records lastSuccessAt', async () => {
    const h = harness({ 't1/details': ok(detailsFixture) })
    await enqueueJobs([spec('t1')], T0)
    expect(await runOnce(h.deps())).toBe('worked')
    expect(await getJob(spec('t1'))).toMatchObject({ status: 'done', attempts: 0, fetchedAt: new Date(T0).toISOString() })
    expect((await budgetStatus(P, T0)).lastSuccessAt).toBe(new Date(T0).toISOString())
    expect(await metaDb.tournaments.count()).toBe(1)
  })

  it('exhausted budget releases the job without an attempt', async () => {
    const first = T0 - 100_000
    const requests = Array.from({ length: REQUEST_BUDGET }, (_, i) => first + i * 1_000)
    await metaDb.rateBudget.put({ id: P, requests, pausedUntil: null, lastSuccessAt: null, last429At: null })
    const h = harness({ 't1/details': ok(detailsFixture) })
    await enqueueJobs([spec('t1')], T0)

    expect(await runOnce(h.deps())).toBe('waiting')
    expect(h.fetchMock).not.toHaveBeenCalled()
    expect(await getJob(spec('t1'))).toMatchObject({
      status: 'pending',
      attempts: 0,
      leaseOwner: null,
      nextAttemptAt: first + BUDGET_WINDOW_MS,
    })
  })

  it('429 pauses the whole queue for the full window', async () => {
    const h = harness({ 'a/details': status(429), 'b/details': ok(detailsFixture) })
    await enqueueJobs([spec('a')], T0)
    expect(await runOnce(h.deps())).toBe('paused')
    expect(await getJob(spec('a'))).toMatchObject({ status: 'pending', attempts: 0, nextAttemptAt: T0 + BUDGET_WINDOW_MS })
    expect(await metaDb.rateBudget.get(P)).toMatchObject({ pausedUntil: T0 + BUDGET_WINDOW_MS, last429At: T0 })

    await enqueueJobs([spec('b', 'details', 'manual')], T0)
    h.clock.now = T0 + 1_000
    expect(await runOnce(h.deps())).toBe('waiting')
    expect(h.fetchedKeys()).toEqual(['a/details'])
    expect(await getJob(spec('b'))).toMatchObject({ status: 'pending', attempts: 0, nextAttemptAt: T0 + BUDGET_WINDOW_MS })

    h.clock.now = T0 + BUDGET_WINDOW_MS + 1
    expect(await runOnce(h.deps())).toBe('worked')
    expect(h.fetchedKeys()).toEqual(['a/details', 'b/details'])
    expect(await getJob(spec('b'))).toMatchObject({ status: 'done' })
  })

  it('5xx and network errors back off; 404 and invalid payload fail permanently while other tournaments continue', async () => {
    const h = harness({
      't500/details': status(500),
      'tnet/details': networkDown,
      'tbad/details': ok([]),
      'tok/details': ok(detailsFixture),
    })
    const ids = ['t404', 't500', 'tbad', 'tnet', 'tok']
    await enqueueJobs(ids.map(id => spec(id)), T0)

    const outcomes: string[] = []
    for (let i = 1; i <= ids.length; i++) {
      h.clock.now = T0 + i * 1_000
      outcomes.push(await runOnce(h.deps()))
    }

    expect(outcomes).toEqual(['failed', 'failed', 'failed', 'failed', 'worked'])
    expect(h.fetchedKeys()).toEqual(ids.map(id => `${id}/details`))
    expect(await getJob(spec('t404'))).toMatchObject({ status: 'failed', attempts: 1, lastError: expect.stringContaining('404') })
    expect(await getJob(spec('tbad'))).toMatchObject({ status: 'failed', attempts: 1, lastError: expect.stringMatching(/^invalid_payload: /) })
    expect(await getJob(spec('t500'))).toMatchObject({ status: 'pending', attempts: 1, nextAttemptAt: T0 + 2_000 + 5_000 })
    expect(await getJob(spec('tnet'))).toMatchObject({ status: 'pending', attempts: 1, nextAttemptAt: T0 + 4_000 + 5_000 })
    expect(await getJob(spec('tok'))).toMatchObject({ status: 'done' })
  })

  it('an error that is not a provider error backs off instead of completing the job', async () => {
    const h = harness({ 't1/standings': ok(standingsFixture) })
    await enqueueJobs([spec('t1', 'standings')], T0)
    archetypes.fail = true

    expect(await runOnce(h.deps())).toBe('failed')
    expect(await getJob(spec('t1', 'standings'))).toMatchObject({
      status: 'pending',
      attempts: 1,
      leaseOwner: null,
      lastError: 'archetype store unavailable',
      nextAttemptAt: T0 + 5_000,
    })
  })

  it('a terminally failed discovery page finishes its run with the error', async () => {
    const run: DiscoveryRun = {
      id: RUN,
      provider: P,
      startedAt: new Date(T0).toISOString(),
      finishedAt: null,
      windowFrom: WINDOW_FROM,
      pages: 0,
      seen: 0,
      added: 0,
      reachedWindowStart: false,
      error: null,
      oldestSeen: null,
    }
    await metaDb.discoveryRuns.put(run)
    const routes: Routes = { discovery: status(503) }
    const h = harness(routes)
    await enqueueJobs([discoverySpec], T0)

    expect(await runOnce(h.deps())).toBe('failed')
    expect(await metaDb.discoveryRuns.get(RUN)).toMatchObject({ finishedAt: null, error: null })

    delete routes.discovery
    h.clock.now = T0 + 10_000
    expect(await runOnce(h.deps())).toBe('failed')
    expect(await getJob(discoverySpec)).toMatchObject({ status: 'failed' })
    const finished = await metaDb.discoveryRuns.get(RUN)
    expect(finished).toMatchObject({ finishedAt: new Date(T0 + 10_000).toISOString(), reachedWindowStart: false })
    expect(finished?.error).toContain('404')
  })

  it('a discovery page that works stores its tournaments', async () => {
    const h = harness({ discovery: ok(tournamentsFixture) })
    await enqueueJobs([discoverySpec], T0)
    expect(await runOnce(h.deps())).toBe('worked')
    expect(await metaDb.tournaments.count()).toBe(tournamentsFixture.length)
  })

  it('two runners without Web Locks never fetch the same endpoint twice', async () => {
    const h = harness({ 't1/details': ok(detailsFixture), 't2/details': ok(detailsFixture), 't3/details': ok(detailsFixture) })
    await enqueueJobs([spec('t1'), spec('t2'), spec('t3')], T0)

    for (let round = 0; round < 10; round++) {
      await Promise.all(Array.from({ length: 6 }, (_, i) => runOnce(h.deps(i % 2 === 0 ? 'A' : 'B'))))
      h.clock.now += 1_000
    }

    expect(h.fetchedKeys().sort()).toEqual(['t1/details', 't2/details', 't3/details'])
    expect((await metaDb.syncJobs.toArray()).map(j => j.status)).toEqual(['done', 'done', 'done'])
  })

  it('lease renewed during a slow request', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const h = harness({
      'slow/details': async () => {
        await gate
        return new Response(JSON.stringify(detailsFixture), { status: 200 })
      },
    })
    await enqueueJobs([spec('slow')], T0)

    const run = runOnce(h.deps('A'))
    await until(() => h.fetchMock.mock.calls.length === 1)
    h.clock.now = T0 + 90_000
    await vi.advanceTimersByTimeAsync(90_000)
    await until(async () => (await getJob(spec('slow')))?.leaseUntil === T0 + 90_000 + LEASE_MS)

    expect(await leaseNext('B', T0 + 90_000)).toBeNull()
    release()
    expect(await run).toBe('worked')
    expect(await getJob(spec('slow'))).toMatchObject({ status: 'done' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a user pause stops leasing', async () => {
    const h = harness({ 't1/details': ok(detailsFixture) })
    await enqueueJobs([spec('t1')], T0)
    await setQueuePaused(true)
    expect(await runOnce(h.deps())).toBe('paused')
    expect(h.fetchMock).not.toHaveBeenCalled()
    expect(await nextWakeAt(T0)).toBe(T0 + 30_000)

    await setQueuePaused(false)
    expect(await runOnce(h.deps())).toBe('worked')
  })

  it('nextWakeAt', async () => {
    expect(await nextWakeAt(T0)).toBe(T0 + 30_000)

    await enqueueJobs([spec('later')], T0 + 5_000)
    expect(await nextWakeAt(T0)).toBe(T0 + 5_000)

    await metaDb.syncJobs.clear()
    await enqueueJobs([spec('far')], T0 + 3_600_000)
    expect(await nextWakeAt(T0)).toBe(T0 + 30_000)

    await metaDb.syncJobs.clear()
    await enqueueJobs([spec('due')], T0)
    await metaDb.rateBudget.put({ id: P, requests: [T0], pausedUntil: null, lastSuccessAt: null, last429At: null })
    expect(await nextWakeAt(T0)).toBe(T0 + 1_000)

    await metaDb.rateBudget.put({ id: P, requests: [], pausedUntil: T0 + 120_000, lastSuccessAt: null, last429At: T0 })
    expect(await nextWakeAt(T0)).toBe(T0 + 30_000)
    expect(await nextWakeAt(T0 + 100_000)).toBe(T0 + 120_000)
  })

  describe('loop', () => {
    function fakeLocks() {
      let held = false
      const request = vi.fn(async (_name: string, _options: LockOptions, callback: (lock: Lock | null) => Promise<void>) => {
        if (held) return callback(null)
        held = true
        try {
          return await callback({ name: 'lgs-meta-sync', mode: 'exclusive' })
        } finally {
          held = false
        }
      })
      return { request, isHeld: () => held }
    }

    it('a second loop does not run while the lock is held', async () => {
      const locks = fakeLocks()
      vi.stubGlobal('navigator', { locks: { request: locks.request } })
      const h = harness({ 't1/details': ok(detailsFixture) })

      const first = new AbortController()
      let sleeping = false
      const firstSleep = sleepUntilAbort(first.signal)
      const loop1 = startSyncLoop({
        ...h.deps('A'),
        signal: first.signal,
        sleep: () => {
          sleeping = true
          return firstSleep()
        },
      })
      await until(() => locks.isHeld() && sleeping)
      await enqueueJobs([spec('t1')], T0)

      const second = new AbortController()
      await startSyncLoop({ ...h.deps('B'), signal: second.signal, sleep: sleepUntilAbort(second.signal) })
      expect(h.fetchMock).not.toHaveBeenCalled()
      expect(locks.request).toHaveBeenCalledTimes(2)
      expect(locks.request.mock.calls[1].slice(0, 2)).toEqual(['lgs-meta-sync', { ifAvailable: true }])

      first.abort()
      await loop1
      expect(locks.isHeld()).toBe(false)
      expect(h.fetchMock).not.toHaveBeenCalled()
    })

    it('runs without Web Locks (leases keep it correct)', async () => {
      vi.stubGlobal('navigator', {})
      const h = harness({ 't1/details': ok(detailsFixture) })
      await enqueueJobs([spec('t1')], T0)
      const controller = new AbortController()
      await startSyncLoop({
        ...h.deps(),
        signal: controller.signal,
        sleep: async () => controller.abort(),
      })
      expect(h.fetchedKeys()).toEqual(['t1/details'])
      expect(await getJob(spec('t1'))).toMatchObject({ status: 'done' })
    })

    it('loop stops on abort', async () => {
      vi.stubGlobal('navigator', {})
      const h = harness({})
      const controller = new AbortController()
      const waits: number[] = []
      await startSyncLoop({
        ...h.deps(),
        signal: controller.signal,
        sleep: async ms => {
          waits.push(ms)
          h.clock.now += ms
          if (waits.length === 3) controller.abort()
        },
      })
      expect(waits).toEqual([30_000, 30_000, 30_000])
    })

    it('the default sleep wakes up on abort', async () => {
      vi.stubGlobal('navigator', {})
      const h = harness({})
      const controller = new AbortController()
      const loop = startSyncLoop({ ...h.deps(), clock: () => Date.now(), signal: controller.signal })
      await new Promise(resolve => setTimeout(resolve, 20))
      controller.abort()
      await expect(Promise.race([loop.then(() => 'stopped'), new Promise(r => setTimeout(() => r('hung'), 1_000))])).resolves.toBe(
        'stopped',
      )
    })
  })
})
