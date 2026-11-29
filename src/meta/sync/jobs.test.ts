import { describe, it, expect, beforeEach } from 'vitest'
import 'fake-indexeddb/auto'
import { metaDb } from '../db'
import { LEASE_MS, MAX_ATTEMPTS } from '../limits'
import type { SyncEndpoint, SyncReason } from '../types'
import {
  backoffMs,
  completeJob,
  enqueueJobs,
  failJob,
  isQueuePaused,
  jobId,
  leaseNext,
  queueSummary,
  releaseJob,
  renewLease,
  retryFailed,
  setQueuePaused,
  type JobSpec,
} from './jobs'

const P = 'limitless-play' as const
const NOW = 1_800_000_000_000

function spec(tournament: string, endpoint: SyncEndpoint, reason: SyncReason): JobSpec {
  return { provider: P, endpoint, tournamentId: `${P}:${tournament}`, page: null, reason }
}

function discovery(runId: string, page: number): JobSpec {
  return { provider: P, endpoint: 'discovery', tournamentId: null, page, runId, windowFrom: '2026-10-30', reason: 'discovery' }
}

async function leaseAll(owner: string, now: number): Promise<string[]> {
  const ids: string[] = []
  for (let job = await leaseNext(owner, now); job; job = await leaseNext(owner, now)) {
    ids.push(job.id)
  }
  return ids
}

describe('sync job queue', () => {
  beforeEach(async () => {
    await metaDb.open()
    await metaDb.syncJobs.clear()
    await metaDb.syncState.clear()
  })

  it('builds deterministic job ids', () => {
    expect(jobId(spec('t1', 'standings', 'window'))).toBe('limitless-play:limitless-play:t1:standings')
    expect(jobId(discovery('run-1', 2))).toBe('limitless-play:discovery:run-1:2')
  })

  it('enqueue is idempotent', async () => {
    const specs = [spec('t1', 'standings', 'window'), spec('t1', 'details', 'window'), discovery('run-1', 1)]
    expect(await enqueueJobs(specs, NOW)).toEqual({ added: 3, promoted: 0 })
    expect(await enqueueJobs(specs, NOW + 1)).toEqual({ added: 0, promoted: 0 })
    expect(await metaDb.syncJobs.count()).toBe(3)
    const job = await metaDb.syncJobs.get(jobId(specs[2]))
    expect(job).toMatchObject({ status: 'pending', priority: 100, attempts: 0, runId: 'run-1', windowFrom: '2026-10-30', createdAt: NOW })
  })

  it('manual enqueue promotes an existing automatic job', async () => {
    await enqueueJobs([spec('t1', 'standings', 'window')], NOW)
    expect(await enqueueJobs([spec('t1', 'standings', 'manual')], NOW + 1)).toEqual({ added: 0, promoted: 1 })
    expect(await metaDb.syncJobs.count()).toBe(1)
    const job = await metaDb.syncJobs.get(jobId(spec('t1', 'standings', 'manual')))
    expect(job).toMatchObject({ priority: 0, reason: 'manual', status: 'pending' })
    expect(await enqueueJobs([spec('t1', 'standings', 'revalidate')], NOW + 2)).toEqual({ added: 0, promoted: 0 })
    expect(await metaDb.syncJobs.get(job!.id)).toMatchObject({ priority: 0, reason: 'manual' })
  })

  it('done is not re-enqueued unless force', async () => {
    const s = spec('t1', 'standings', 'window')
    await enqueueJobs([s], NOW)
    const leased = await leaseNext('a', NOW)
    expect(await completeJob(leased!.id, 'a', NOW)).toBe(true)
    expect(await enqueueJobs([s], NOW + 1)).toEqual({ added: 0, promoted: 0 })
    expect(await metaDb.syncJobs.get(leased!.id)).toMatchObject({ status: 'done' })
    expect(await enqueueJobs([s], NOW + 2, { force: true })).toEqual({ added: 0, promoted: 1 })
    expect(await metaDb.syncJobs.get(leased!.id)).toMatchObject({ status: 'pending', attempts: 0 })
  })

  it('leased jobs are untouched by enqueue', async () => {
    await enqueueJobs([spec('t1', 'standings', 'window')], NOW)
    await leaseNext('a', NOW)
    expect(await enqueueJobs([spec('t1', 'standings', 'manual')], NOW + 1)).toEqual({ added: 0, promoted: 0 })
    expect(await metaDb.syncJobs.get(jobId(spec('t1', 'standings', 'manual')))).toMatchObject({
      status: 'leased',
      leaseOwner: 'a',
      reason: 'window',
    })
  })

  it('lease order', async () => {
    await enqueueJobs(
      [
        spec('w', 'standings', 'window'),
        discovery('run-1', 1),
        spec('m', 'standings', 'manual'),
        spec('r64', 'standings', 'recent64'),
        spec('rv', 'standings', 'revalidate'),
        spec('r128', 'standings', 'recent128'),
      ],
      NOW,
    )
    expect(await leaseAll('a', NOW)).toEqual([
      jobId(spec('m', 'standings', 'manual')),
      jobId(discovery('run-1', 1)),
      jobId(spec('r128', 'standings', 'recent128')),
      jobId(spec('r64', 'standings', 'recent64')),
      jobId(spec('w', 'standings', 'window')),
      jobId(spec('rv', 'standings', 'revalidate')),
    ])

    await metaDb.syncJobs.clear()
    await enqueueJobs([spec('t', 'pairings', 'window'), spec('t', 'details', 'window'), spec('t', 'standings', 'window')], NOW)
    expect((await leaseAll('a', NOW)).map(id => id.split(':').pop())).toEqual(['standings', 'details', 'pairings'])
  })

  it('ties on priority lease the oldest job first', async () => {
    await enqueueJobs([spec('late', 'standings', 'window')], NOW + 5)
    await enqueueJobs([spec('early', 'standings', 'window')], NOW)
    expect(await leaseAll('a', NOW + 10)).toEqual([
      jobId(spec('early', 'standings', 'window')),
      jobId(spec('late', 'standings', 'window')),
    ])
  })

  it('future nextAttemptAt is skipped', async () => {
    await enqueueJobs([spec('t1', 'standings', 'manual'), spec('t2', 'standings', 'window')], NOW)
    await metaDb.syncJobs.update(jobId(spec('t1', 'standings', 'manual')), { nextAttemptAt: NOW + 10_000 })
    expect((await leaseNext('a', NOW))?.id).toBe(jobId(spec('t2', 'standings', 'window')))
    expect(await leaseNext('a', NOW)).toBeNull()
    expect((await leaseNext('a', NOW + 10_000))?.id).toBe(jobId(spec('t1', 'standings', 'manual')))
  })

  it('expired lease returns to the pool', async () => {
    await enqueueJobs([spec('t1', 'standings', 'window')], NOW)
    const a = await leaseNext('a', NOW)
    expect(a).toMatchObject({ status: 'leased', leaseOwner: 'a', leaseUntil: NOW + LEASE_MS })
    expect(await leaseNext('b', NOW + LEASE_MS)).toBeNull()
    const b = await leaseNext('b', NOW + LEASE_MS + 1)
    expect(b?.id).toBe(a!.id)
    expect(await completeJob(a!.id, 'a', NOW + LEASE_MS + 2)).toBe(false)
    expect(await renewLease(a!.id, 'a', NOW + LEASE_MS + 2)).toBe(false)
    expect(await metaDb.syncJobs.get(a!.id)).toMatchObject({ status: 'leased', leaseOwner: 'b' })
    expect(await renewLease(a!.id, 'b', NOW + LEASE_MS + 3)).toBe(true)
    expect(await metaDb.syncJobs.get(a!.id)).toMatchObject({ leaseUntil: NOW + 2 * LEASE_MS + 3 })
    expect(await completeJob(a!.id, 'b', NOW + LEASE_MS + 4)).toBe(true)
    expect(await metaDb.syncJobs.get(a!.id)).toMatchObject({
      status: 'done',
      leaseOwner: null,
      leaseUntil: null,
      fetchedAt: new Date(NOW + LEASE_MS + 4).toISOString(),
    })
  })

  it('failJob retryable', async () => {
    for (const [random, delay] of [
      [0, 2_500],
      [1, 5_000],
    ] as const) {
      await metaDb.syncJobs.clear()
      await enqueueJobs([spec('t1', 'standings', 'window')], NOW)
      const job = await leaseNext('a', NOW)
      const failed = await failJob(job!.id, 'a', { message: 'http_503', retryable: true }, NOW, () => random)
      expect(failed).toMatchObject({ status: 'pending', attempts: 1, lastError: 'http_503', leaseOwner: null, leaseUntil: null })
      expect(failed.nextAttemptAt).toBe(NOW + delay)
      expect(failed.nextAttemptAt).toBeGreaterThanOrEqual(NOW + 2_500)
      expect(failed.nextAttemptAt).toBeLessThanOrEqual(NOW + 5_000)
    }
  })

  it('backoff doubles up to the cap', () => {
    expect(backoffMs(1, () => 1)).toBe(5_000)
    expect(backoffMs(2, () => 1)).toBe(10_000)
    expect(backoffMs(3, () => 0)).toBe(10_000)
    expect(backoffMs(20, () => 1)).toBe(300_000)
  })

  it('after MAX_ATTEMPTS the job is failed', async () => {
    await enqueueJobs([spec('t1', 'standings', 'window')], NOW)
    let now = NOW
    let last = null
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      const job = await leaseNext('a', now)
      expect(job).not.toBeNull()
      last = await failJob(job!.id, 'a', { message: `err ${i}`, retryable: true }, now, () => 0)
      now = last.nextAttemptAt
    }
    expect(last).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS, lastError: `err ${MAX_ATTEMPTS}` })
    expect(await leaseNext('a', now + 1_000_000)).toBeNull()
  })

  it('non-retryable fails immediately', async () => {
    await enqueueJobs([spec('t1', 'standings', 'window')], NOW)
    const job = await leaseNext('a', NOW)
    const failed = await failJob(job!.id, 'a', { message: 'invalid_payload: x', retryable: false }, NOW, () => 0)
    expect(failed).toMatchObject({ status: 'failed', attempts: 1, lastError: 'invalid_payload: x', leaseOwner: null })
  })

  it('failJob by a lost owner changes nothing', async () => {
    await enqueueJobs([spec('t1', 'standings', 'window')], NOW)
    const job = await leaseNext('a', NOW)
    await leaseNext('b', NOW + LEASE_MS + 1)
    const result = await failJob(job!.id, 'a', { message: 'x', retryable: false }, NOW + LEASE_MS + 2, () => 0)
    expect(result).toMatchObject({ status: 'leased', leaseOwner: 'b', attempts: 0 })
  })

  it('releaseJob counts no attempt', async () => {
    await enqueueJobs([spec('t1', 'standings', 'window')], NOW)
    const job = await leaseNext('a', NOW)
    await releaseJob(job!.id, 'a', NOW + 30_000)
    expect(await metaDb.syncJobs.get(job!.id)).toMatchObject({
      status: 'pending',
      attempts: 0,
      nextAttemptAt: NOW + 30_000,
      leaseOwner: null,
      leaseUntil: null,
    })
    expect(await leaseNext('a', NOW + 29_999)).toBeNull()
    expect((await leaseNext('a', NOW + 30_000))?.id).toBe(job!.id)
  })

  it('paused queue leases nothing until resumed', async () => {
    await enqueueJobs([spec('t1', 'standings', 'window'), spec('t2', 'standings', 'window')], NOW)
    expect(await setQueuePaused(true)).toBe(2)
    expect(await leaseNext('a', NOW)).toBeNull()
    expect(await setQueuePaused(false)).toBe(2)
    expect(await leaseNext('a', NOW)).not.toBeNull()
  })

  it('the pause flag is persisted and survives a reopened database', async () => {
    expect(await isQueuePaused()).toBe(false)
    await setQueuePaused(true)
    metaDb.close()
    await metaDb.open()
    expect(await isQueuePaused()).toBe(true)
    await setQueuePaused(false)
    expect(await isQueuePaused()).toBe(false)
  })

  it('a paused queue leases nothing, even pending or expired jobs written after the pause', async () => {
    await enqueueJobs([spec('t1', 'standings', 'window')], NOW)
    const held = await leaseNext('a', NOW)
    await setQueuePaused(true)
    await metaDb.syncJobs.put({ ...held!, id: 'stray', status: 'pending', leaseOwner: null, leaseUntil: null })
    expect(await leaseNext('b', NOW + LEASE_MS + 1)).toBeNull()
    await setQueuePaused(false)
    expect(await leaseNext('b', NOW + LEASE_MS + 1)).not.toBeNull()
  })

  it('jobs enqueued, released or failed retryably while paused stay paused until resumed', async () => {
    await enqueueJobs([spec('t1', 'standings', 'window'), spec('t2', 'standings', 'window')], NOW)
    const released = await leaseNext('a', NOW)
    const failing = await leaseNext('a', NOW)
    await setQueuePaused(true)
    await releaseJob(released!.id, 'a', NOW + 1)
    await failJob(failing!.id, 'a', { message: 'x', retryable: true }, NOW, () => 0)
    await enqueueJobs([spec('t3', 'standings', 'manual')], NOW)

    const statuses = (await metaDb.syncJobs.toArray()).map(j => j.status)
    expect(statuses).toEqual(['paused', 'paused', 'paused'])
    expect(await leaseNext('a', NOW + 600_000)).toBeNull()

    expect(await setQueuePaused(false)).toBe(3)
    expect(await isQueuePaused()).toBe(false)
    expect(await leaseNext('a', NOW + 600_000)).not.toBeNull()
  })

  it('retryFailed resets attempts', async () => {
    await enqueueJobs([spec('t1', 'standings', 'window')], NOW)
    const job = await leaseNext('a', NOW)
    await failJob(job!.id, 'a', { message: 'x', retryable: false }, NOW, () => 0)
    expect(await retryFailed(NOW + 1)).toBe(1)
    expect(await metaDb.syncJobs.get(job!.id)).toMatchObject({ status: 'pending', attempts: 0, nextAttemptAt: NOW + 1, lastError: null })
    expect((await leaseNext('a', NOW + 1))?.id).toBe(job!.id)
  })

  it('queueSummary counts', async () => {
    await enqueueJobs(
      [
        spec('t1', 'standings', 'window'),
        spec('t1', 'details', 'window'),
        spec('t1', 'pairings', 'window'),
        spec('t2', 'standings', 'window'),
        spec('t2', 'details', 'window'),
        spec('t3', 'standings', 'revalidate'),
        spec('t4', 'standings', 'revalidate'),
      ],
      NOW,
    )
    const done1 = await leaseNext('a', NOW)
    await completeJob(done1!.id, 'a', NOW)
    const done2 = await leaseNext('a', NOW)
    await completeJob(done2!.id, 'a', NOW)
    const failing = await leaseNext('a', NOW)
    await failJob(failing!.id, 'a', { message: 'x', retryable: false }, NOW, () => 0)
    await leaseNext('a', NOW)
    await metaDb.syncJobs.update(jobId(spec('t4', 'standings', 'revalidate')), { status: 'paused' })

    const summary = await queueSummary()
    expect(summary).toMatchObject({
      pending: 2,
      leased: 1,
      failed: 1,
      paused: 1,
      pendingRequests: 4,
      doneByEndpoint: { standings: 2, details: 0, pairings: 0 },
    })
    expect(summary.failedJobs.map(j => j.id)).toEqual([failing!.id])
  })
})
