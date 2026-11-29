import { InvalidPayloadError, ProviderHttpError, RateLimitedError } from '../../providers/limitlessPlay'
import { metaDb } from '../db'
import { BACKOFF_BASE_MS, BUDGET_WINDOW_MS, LEASE_MS } from '../limits'
import type { SyncJob } from '../types'
import { acquireRequest, budgetStatus, pauseProvider, recordSuccess } from './budget'
import { markDiscoveryFailed, runJob, type HandlerDeps } from './handlers'
import { completeJob, failJob, isQueuePaused, leaseNext, releaseJob, renewLease } from './jobs'

/**
 * Lease-safe sync loop (spec 6.6). Leases are the correctness mechanism: any
 * number of runners (tabs, or a tab without Web Locks) can call `runOnce`
 * concurrently and never run the same job twice. Web Locks only keeps one loop
 * per browser profile to avoid wasted lease churn. Runs only while the app is
 * open; nothing here schedules background work.
 */

export interface RunnerDeps extends HandlerDeps {
  owner: string
  clock: () => number
  random?: () => number
}

export type RunOutcome = 'idle' | 'worked' | 'waiting' | 'paused' | 'failed'

export const SYNC_LOCK_NAME = 'lgs-meta-sync'
/** Longest the loop sleeps, so new work and expired leases are noticed. */
export const IDLE_WAKE_MS = 30_000
/**
 * Longest a job may run before it is abandoned as a retryable network failure.
 * The provider client takes no abort signal, so a late response may still land:
 * its writes are idempotent and the lease check ignores its completion.
 */
export const REQUEST_TIMEOUT_MS = 2 * LEASE_MS

export class RequestTimeoutError extends Error {
  constructor(jobId: string) {
    super(`Sync job ${jobId} gave no response within ${REQUEST_TIMEOUT_MS / 1_000} s`)
    this.name = 'RequestTimeoutError'
  }
}

const PROVIDER = 'limitless-play' as const

interface Classified {
  message: string
  retryable: boolean
}

/** 4xx and invalid payloads are permanent; 5xx, network and any other error retry with backoff. */
function classify(err: unknown): Classified {
  if (err instanceof InvalidPayloadError) return { message: `invalid_payload: ${err.issues}`, retryable: false }
  if (err instanceof ProviderHttpError) return { message: err.message, retryable: err.status >= 500 }
  if (err instanceof Error) return { message: err.message, retryable: true }
  return { message: String(err), retryable: true }
}

async function onRateLimited(job: SyncJob, deps: RunnerDeps): Promise<RunOutcome> {
  const at = deps.clock()
  const until = at + BUDGET_WINDOW_MS
  await pauseProvider(job.provider, until, at)
  await releaseJob(job.id, deps.owner, until)
  return 'paused'
}

async function onFailure(job: SyncJob, err: unknown, deps: RunnerDeps): Promise<RunOutcome> {
  const failure = classify(err)
  const now = deps.clock()
  const after = await failJob(job.id, deps.owner, failure, now, deps.random ?? Math.random)
  if (after.status === 'failed') {
    await markDiscoveryFailed(job, failure.message, new Date(now).toISOString())
  }
  return 'failed'
}

/**
 * Runs the job while renewing its lease every LEASE_MS / 3, for at most
 * REQUEST_TIMEOUT_MS: a request that never settles must not hold the lease (or
 * the Web Lock) forever.
 */
async function runLeased(job: SyncJob, deps: RunnerDeps): Promise<void> {
  const renew = setInterval(() => {
    renewLease(job.id, deps.owner, deps.clock()).catch(() => undefined)
  }, LEASE_MS / 3)
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RequestTimeoutError(job.id)), REQUEST_TIMEOUT_MS)
  })
  const work = runJob(job, deps)
  work.catch(() => undefined)
  try {
    await Promise.race([work, timeout])
  } finally {
    clearInterval(renew)
    clearTimeout(timer)
  }
}

/** Leases and runs at most one job (one HTTP request). */
export async function runOnce(deps: RunnerDeps): Promise<RunOutcome> {
  if (await isQueuePaused()) return 'paused'
  const job = await leaseNext(deps.owner, deps.clock())
  if (!job) return 'idle'

  const slot = await acquireRequest(job.provider, deps.clock())
  if (!slot.ok) {
    await releaseJob(job.id, deps.owner, slot.retryAt)
    return 'waiting'
  }

  try {
    await runLeased(job, deps)
  } catch (err) {
    if (err instanceof RateLimitedError) return onRateLimited(job, deps)
    return onFailure(job, err, deps)
  }
  const now = deps.clock()
  await completeJob(job.id, deps.owner, now)
  await recordSuccess(job.provider, new Date(now).toISOString())
  return 'worked'
}

/**
 * When the loop should look again: the moment the next pending job (or an
 * expired lease) can actually run under the budget, and never later than
 * IDLE_WAKE_MS from now. While the queue is paused, IDLE_WAKE_MS.
 */
export async function nextWakeAt(now: number): Promise<number> {
  const idle = now + IDLE_WAKE_MS
  if (await isQueuePaused()) return idle
  const [pending, leased] = await Promise.all([
    metaDb.syncJobs.where('status').equals('pending').toArray(),
    metaDb.syncJobs.where('status').equals('leased').toArray(),
  ])
  const times = [...pending.map(j => j.nextAttemptAt), ...leased.map(j => (j.leaseUntil ?? now) + 1)]
  if (times.length === 0) return idle
  const budget = await budgetStatus(PROVIDER, now)
  const due = Math.max(Math.min(...times), budget.nextFreeAt, now)
  return Math.min(due, idle)
}

/** A sleep that returns early when `signal` aborts. */
export function abortableSleep(signal: AbortSignal): (ms: number) => Promise<void> {
  return ms =>
    new Promise(resolve => {
      if (signal.aborted) return resolve()
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      signal.addEventListener('abort', done, { once: true })
    })
}

type LoopDeps = RunnerDeps & { signal: AbortSignal; sleep?: (ms: number) => Promise<void> }

async function loop(deps: LoopDeps): Promise<void> {
  const sleep = deps.sleep ?? abortableSleep(deps.signal)
  while (!deps.signal.aborted) {
    let wake: number
    try {
      await runOnce(deps)
      wake = await nextWakeAt(deps.clock())
    } catch {
      // Storage failed outside a job's own error handling: wait, then try again.
      wake = deps.clock() + BACKOFF_BASE_MS
    }
    if (deps.signal.aborted) return
    await sleep(Math.max(0, wake - deps.clock()))
  }
}

function lockManager(): LockManager | undefined {
  const nav: { locks?: LockManager } | undefined = globalThis.navigator
  return nav?.locks
}

/**
 * Runs the loop until `signal` aborts. With Web Locks, only the tab holding
 * `lgs-meta-sync` runs it: this waits for the lock (another tab, or a loop
 * still winding down, may hold it) and gives up waiting when `signal` aborts.
 * Without Web Locks it runs anyway; leases keep concurrent runners correct.
 */
export async function startSyncLoop(deps: LoopDeps): Promise<void> {
  const locks = lockManager()
  if (!locks) return loop(deps)
  try {
    await locks.request(SYNC_LOCK_NAME, { signal: deps.signal }, () => loop(deps))
  } catch (err) {
    if (!deps.signal.aborted) throw err
  }
}
