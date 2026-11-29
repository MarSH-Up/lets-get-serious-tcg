import type { ProviderId } from '../../providers/types'
import { metaDb } from '../db'
import { BACKOFF_BASE_MS, BACKOFF_MAX_MS, LEASE_MS, MAX_ATTEMPTS } from '../limits'
import type { SyncEndpoint, SyncJob, SyncJobStatus, SyncReason } from '../types'

/**
 * Persistent per-endpoint sync queue (spec 6.6). One job = one HTTP request.
 * Leases are the correctness mechanism: every state change checks the lease
 * owner inside one rw transaction, so a runner whose lease expired and was
 * taken over can never overwrite the new owner's work.
 *
 * The user's Pause is a persisted queue-wide flag (`syncState`), read inside
 * the same transactions: while it is set nothing is leased, and jobs that would
 * become pending (enqueued, released, retryable failures) become `paused`.
 */

const QUEUE_STATE_ID = 'queue'

/** Inside a transaction that includes `syncState`. */
async function readPaused(): Promise<boolean> {
  return (await metaDb.syncState.get(QUEUE_STATE_ID))?.paused ?? false
}

/** Where a job waiting for its next attempt goes: `paused` while the queue is paused. */
function waitingStatus(paused: boolean): SyncJobStatus {
  return paused ? 'paused' : 'pending'
}

/** Lower runs first. Manual selections pre-empt every automatic band. */
export const PRIORITY_BAND: Record<SyncReason, number> = {
  manual: 0,
  discovery: 100,
  recent128: 200,
  recent64: 300,
  window: 400,
  revalidate: 500,
}

/** Within a tournament: standings, then details, then pairings. */
export const ENDPOINT_OFFSET: Record<SyncEndpoint, number> = { discovery: 0, standings: 0, details: 1, pairings: 2 }

export interface JobSpec {
  provider: ProviderId
  endpoint: SyncEndpoint
  tournamentId: string | null
  page: number | null
  windowFrom?: string
  runId?: string
  reason: SyncReason
}

export interface QueueSummary {
  pending: number
  leased: number
  failed: number
  paused: number
  pendingRequests: number
  doneByEndpoint: Record<'details' | 'standings' | 'pairings', number>
  failedJobs: SyncJob[]
}

export function jobId(s: Pick<JobSpec, 'provider' | 'endpoint' | 'tournamentId' | 'page' | 'runId'>): string {
  if (s.endpoint === 'discovery') return `${s.provider}:discovery:${s.runId}:${s.page}`
  return `${s.provider}:${s.tournamentId}:${s.endpoint}`
}

function priorityOf(s: Pick<JobSpec, 'endpoint' | 'reason'>): number {
  return PRIORITY_BAND[s.reason] + ENDPOINT_OFFSET[s.endpoint]
}

function newJob(s: JobSpec, now: number, paused: boolean): SyncJob {
  return {
    id: jobId(s),
    provider: s.provider,
    endpoint: s.endpoint,
    tournamentId: s.tournamentId,
    page: s.page,
    windowFrom: s.windowFrom ?? null,
    runId: s.runId ?? null,
    status: waitingStatus(paused),
    priority: priorityOf(s),
    reason: s.reason,
    attempts: 0,
    leaseOwner: null,
    leaseUntil: null,
    nextAttemptAt: now,
    lastError: null,
    fetchedAt: null,
    createdAt: now,
    updatedAt: now,
  }
}

/** Keeps the best (lowest) priority spec per job id, preserving first-seen order. */
function dedupeSpecs(specs: JobSpec[]): JobSpec[] {
  const byId = new Map<string, JobSpec>()
  for (const s of specs) {
    const id = jobId(s)
    const seen = byId.get(id)
    if (!seen || priorityOf(s) < priorityOf(seen)) byId.set(id, s)
  }
  return [...byId.values()]
}

/** The updated row, or null when the existing row must stay untouched. */
function mergeExisting(job: SyncJob, s: JobSpec, now: number, force: boolean, paused: boolean): SyncJob | null {
  if (job.status === 'leased') return null
  const priority = priorityOf(s)
  const status = waitingStatus(paused)
  if (job.status === 'done') {
    if (!force) return null
    return {
      ...job,
      status,
      priority,
      reason: s.reason,
      attempts: 0,
      nextAttemptAt: now,
      lastError: null,
      updatedAt: now,
    }
  }
  const wins = priority < job.priority
  const revived = job.status === 'failed' || job.status === 'cancelled'
  if (!wins && job.status === status) return null
  return {
    ...job,
    status,
    priority: wins ? priority : job.priority,
    reason: wins ? s.reason : job.reason,
    ...(revived ? { attempts: 0, nextAttemptAt: now, lastError: null } : {}),
    updatedAt: now,
  }
}

/**
 * New specs become pending jobs. Existing pending, paused, cancelled or failed
 * jobs keep the better priority (the reason follows it) and become pending;
 * failed and cancelled ones restart with zero attempts. Done jobs are left
 * alone unless `force`; leased jobs are always left alone. While the queue is
 * paused, "pending" reads `paused`.
 */
export async function enqueueJobs(
  specs: JobSpec[],
  now: number,
  opts: { force?: boolean } = {},
): Promise<{ added: number; promoted: number }> {
  const unique = dedupeSpecs(specs)
  const force = opts.force ?? false
  return metaDb.transaction('rw', [metaDb.syncJobs, metaDb.syncState], async () => {
    const paused = await readPaused()
    const existing = await metaDb.syncJobs.bulkGet(unique.map(s => jobId(s)))
    const writes: SyncJob[] = []
    let added = 0
    let promoted = 0
    unique.forEach((s, i) => {
      const job = existing[i]
      if (!job) {
        writes.push(newJob(s, now, paused))
        added++
        return
      }
      const merged = mergeExisting(job, s, now, force, paused)
      if (!merged) return
      writes.push(merged)
      promoted++
    })
    if (writes.length > 0) await metaDb.syncJobs.bulkPut(writes)
    return { added, promoted }
  })
}

/** The order jobs are leased in: lowest priority first, then oldest. */
export function byLeaseOrder(a: SyncJob, b: SyncJob): number {
  return a.priority - b.priority || a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/**
 * Leases the next runnable job: pending and due, or leased with an expired
 * lease. Lowest priority first, then oldest. Nothing while the queue is paused.
 */
export async function leaseNext(owner: string, now: number): Promise<SyncJob | null> {
  return metaDb.transaction('rw', [metaDb.syncJobs, metaDb.syncState], async () => {
    if (await readPaused()) return null
    const due = await metaDb.syncJobs
      .where('status')
      .equals('pending')
      .filter(j => j.nextAttemptAt <= now)
      .toArray()
    const expired = await metaDb.syncJobs
      .where('status')
      .equals('leased')
      .filter(j => j.leaseUntil === null || j.leaseUntil < now)
      .toArray()
    const next = [...due, ...expired].sort(byLeaseOrder)[0]
    if (!next) return null
    const leased: SyncJob = { ...next, status: 'leased', leaseOwner: owner, leaseUntil: now + LEASE_MS, updatedAt: now }
    await metaDb.syncJobs.put(leased)
    return leased
  })
}

function holds(job: SyncJob | undefined, owner: string): job is SyncJob {
  return job !== undefined && job.status === 'leased' && job.leaseOwner === owner
}

/** Runs `change` on the job only while `owner` holds its lease; false otherwise. */
async function withLease(
  id: string,
  owner: string,
  change: (job: SyncJob, paused: boolean) => SyncJob,
): Promise<boolean> {
  return metaDb.transaction('rw', [metaDb.syncJobs, metaDb.syncState], async () => {
    const job = await metaDb.syncJobs.get(id)
    if (!holds(job, owner)) return false
    await metaDb.syncJobs.put(change(job, await readPaused()))
    return true
  })
}

export async function renewLease(id: string, owner: string, now: number): Promise<boolean> {
  return withLease(id, owner, job => ({ ...job, leaseUntil: now + LEASE_MS, updatedAt: now }))
}

/** Marks the job done. Ignored (false) when `owner` lost the lease. */
export async function completeJob(id: string, owner: string, now: number): Promise<boolean> {
  return withLease(id, owner, job => ({
    ...job,
    status: 'done',
    leaseOwner: null,
    leaseUntil: null,
    lastError: null,
    fetchedAt: new Date(now).toISOString(),
    updatedAt: now,
  }))
}

/** Back to pending (paused while the queue is) at `retryAt` without counting an attempt (e.g. budget refused). */
export async function releaseJob(id: string, owner: string, retryAt: number): Promise<void> {
  await withLease(id, owner, (job, paused) => ({
    ...job,
    status: waitingStatus(paused),
    leaseOwner: null,
    leaseUntil: null,
    nextAttemptAt: retryAt,
  }))
}

export function backoffMs(attempts: number, random: () => number): number {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (attempts - 1))
  return base * (0.5 + random() / 2)
}

/**
 * Counts a failed attempt. Retryable errors go back to pending (paused while
 * the queue is) with jittered exponential backoff until MAX_ATTEMPTS;
 * non-retryable ones fail at once. When `owner` lost the lease the job is
 * returned unchanged.
 */
export async function failJob(
  id: string,
  owner: string,
  err: { message: string; retryable: boolean },
  now: number,
  random: () => number = Math.random,
): Promise<SyncJob> {
  return metaDb.transaction('rw', [metaDb.syncJobs, metaDb.syncState], async () => {
    const job = await metaDb.syncJobs.get(id)
    if (!job) throw new Error(`Unknown sync job ${id}`)
    if (!holds(job, owner)) return job
    const attempts = job.attempts + 1
    const failed = !err.retryable || attempts >= MAX_ATTEMPTS
    const next: SyncJob = {
      ...job,
      status: failed ? 'failed' : waitingStatus(await readPaused()),
      attempts,
      lastError: err.message,
      leaseOwner: null,
      leaseUntil: null,
      nextAttemptAt: failed ? job.nextAttemptAt : now + backoffMs(attempts, random),
      updatedAt: now,
    }
    await metaDb.syncJobs.put(next)
    return next
  })
}

/**
 * Pauses or resumes the whole queue: sets the persisted flag and moves pending
 * → paused (or paused → pending). A request already in flight finishes; nothing
 * new is leased until resumed. Returns jobs changed.
 */
export async function setQueuePaused(paused: boolean): Promise<number> {
  const from = paused ? 'pending' : 'paused'
  const to = paused ? 'paused' : 'pending'
  return metaDb.transaction('rw', [metaDb.syncJobs, metaDb.syncState], async () => {
    await metaDb.syncState.put({ id: QUEUE_STATE_ID, paused, updatedAt: Date.now() })
    return metaDb.syncJobs.where('status').equals(from).modify({ status: to })
  })
}

export async function isQueuePaused(): Promise<boolean> {
  return metaDb.transaction('r', metaDb.syncState, readPaused)
}

/** Failed jobs back to pending (paused while the queue is) with zero attempts. Returns jobs changed. */
export async function retryFailed(now: number): Promise<number> {
  return metaDb.transaction('rw', [metaDb.syncJobs, metaDb.syncState], async () => {
    const status = waitingStatus(await readPaused())
    return metaDb.syncJobs
      .where('status')
      .equals('failed')
      .modify({ status, attempts: 0, nextAttemptAt: now, lastError: null, updatedAt: now })
  })
}

export async function queueSummary(): Promise<QueueSummary> {
  return metaDb.transaction('r', metaDb.syncJobs, async () => {
    const count = (status: SyncJob['status']) => metaDb.syncJobs.where('status').equals(status).count()
    const [pending, leased, paused] = await Promise.all([count('pending'), count('leased'), count('paused')])
    const failedJobs = await metaDb.syncJobs.where('status').equals('failed').toArray()
    const done = await metaDb.syncJobs.where('status').equals('done').toArray()
    const doneByEndpoint = { details: 0, standings: 0, pairings: 0 }
    for (const job of done) {
      if (job.endpoint !== 'discovery') doneByEndpoint[job.endpoint]++
    }
    return {
      pending,
      leased,
      failed: failedJobs.length,
      paused,
      pendingRequests: pending + leased + paused,
      doneByEndpoint,
      failedJobs,
    }
  })
}
