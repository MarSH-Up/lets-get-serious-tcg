import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { createLimitlessPlayProvider } from '../../providers/limitlessPlay'
import { metaDb } from '../db'
import { DISCOVERY_STALE_MS, REVALIDATE_CHECK_MS } from '../limits'
import type { DiscoveryRun, MetaTournament, SyncJob } from '../types'
import { budgetStatus, etaMs, type BudgetStatus } from './budget'
import { enqueueJobs, isQueuePaused, queueSummary, type JobSpec, type QueueSummary } from './jobs'
import { planRevalidation } from './planner'
import { IDLE_WAKE_MS, abortableSleep, startSyncLoop } from './runner'

/**
 * App-level sync host and status. The loop runs only while the app is open and
 * the queue has pending or leased jobs; there is no background sync.
 */

export const AUTO_SYNC_KEY = 'lgs.meta.autoSync'

const PROVIDER = 'limitless-play' as const
const DAY_MS = 86_400_000
const LIVE_DISCOVERY: SyncJob['status'][] = ['pending', 'leased', 'paused']

export function getAutoConsent(): boolean {
  try {
    return localStorage.getItem(AUTO_SYNC_KEY) === 'true'
  } catch {
    return false
  }
}

export function setAutoConsent(v: boolean): void {
  try {
    localStorage.setItem(AUTO_SYNC_KEY, String(v))
  } catch {
    // Storage unavailable (private mode): the preference is simply not kept.
  }
}

/**
 * Runs the sync loop until aborted. `startSyncLoop` waits for the Web Lock
 * itself; it only returns early on an unexpected error, which is retried after
 * IDLE_WAKE_MS.
 */
async function hostLoop(owner: string, signal: AbortSignal): Promise<void> {
  const deps = {
    provider: createLimitlessPlayProvider(),
    owner,
    clock: () => Date.now(),
    now: () => new Date(),
    autoConsent: getAutoConsent,
    signal,
  }
  const wait = abortableSleep(signal)
  while (!signal.aborted) {
    await startSyncLoop(deps).catch(() => undefined)
    if (signal.aborted) return
    await wait(IDLE_WAKE_MS)
  }
}

async function hasRunnableWork(): Promise<boolean> {
  if (await isQueuePaused()) return false
  return (await metaDb.syncJobs.where('status').anyOf('pending', 'leased').count()) > 0
}

/**
 * Re-queues (forced, lowest priority) the standings and pairings of Limitless
 * Play tournaments that planRevalidation finds out of date: live events whose
 * download is older than REVALIDATE_AFTER_MS, and one final download of an
 * event fetched before it completed. Only endpoints already downloaded; nothing
 * while the queue is paused. Returns jobs re-queued.
 */
export async function enqueueRevalidation(now: Date): Promise<number> {
  return metaDb.transaction('rw', [metaDb.syncJobs, metaDb.tournaments, metaDb.syncState], async () => {
    if (await isQueuePaused()) return 0
    const done = await metaDb.syncJobs
      .where('status')
      .equals('done')
      .filter(j => j.endpoint === 'standings' || j.endpoint === 'pairings')
      .toArray()
    const ids = [...new Set(done.flatMap(j => (j.tournamentId ? [j.tournamentId] : [])))]
    const tournaments = (await metaDb.tournaments.bulkGet(ids)).filter((t): t is MetaTournament => t !== undefined)
    const specs = planRevalidation(tournaments, done, now)
    if (specs.length === 0) return 0
    const { added, promoted } = await enqueueJobs(specs, now.getTime(), { force: true })
    return added + promoted
  })
}

/**
 * Runs the sync loop while there is work and the queue is not paused; aborts on unmount or when none remains.
 * While mounted it also looks for tournaments due for revalidation every REVALIDATE_CHECK_MS.
 */
export function MetaSyncHost(): null {
  const [owner] = useState(() => crypto.randomUUID())
  const active = useLiveQuery(hasRunnableWork, [], false)

  useEffect(() => {
    const check = () => {
      enqueueRevalidation(new Date()).catch(() => undefined)
    }
    check()
    const id = setInterval(check, REVALIDATE_CHECK_MS)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    void hostLoop(owner, controller.signal)
    return () => controller.abort()
  }, [active, owner])

  return null
}

/** `now - windowDays`, as the UTC calendar date discovery pages back to. */
function windowStart(windowDays: number, now: Date): string {
  return new Date(now.getTime() - windowDays * DAY_MS).toISOString().slice(0, 10)
}

/**
 * Starts a discovery run (page 1 of the tournament list back to
 * `today - windowDays`) unless the queue is paused, a discovery job is still
 * pending, leased or paused, or the last run finished less than
 * DISCOVERY_STALE_MS ago. `force` skips only that last check (Retry discovery
 * after a terminal failure, or a window wider than the last run's).
 * True when enqueued.
 */
export async function startDiscovery(
  windowDays: number,
  now: Date,
  opts: { force?: boolean } = {},
): Promise<boolean> {
  const tables = [metaDb.syncJobs, metaDb.discoveryRuns, metaDb.syncState]
  return metaDb.transaction('rw', tables, async () => {
    if (await isQueuePaused()) return false
    const live = await metaDb.syncJobs
      .where('status')
      .anyOf(LIVE_DISCOVERY)
      .filter(j => j.endpoint === 'discovery')
      .count()
    if (live > 0) return false
    const last = await metaDb.discoveryRuns.orderBy('startedAt').last()
    const finishedAt = last?.finishedAt ? new Date(last.finishedAt).getTime() : Number.NaN
    if (!opts.force && now.getTime() - finishedAt < DISCOVERY_STALE_MS) return false

    const nowIso = now.toISOString()
    const run: DiscoveryRun = {
      id: crypto.randomUUID(),
      provider: PROVIDER,
      startedAt: nowIso,
      finishedAt: null,
      windowFrom: windowStart(windowDays, now),
      pages: 0,
      seen: 0,
      added: 0,
      reachedWindowStart: false,
      error: null,
      oldestByPage: {},
    }
    await metaDb.discoveryRuns.put(run)
    const page1: JobSpec = {
      provider: PROVIDER,
      endpoint: 'discovery',
      tournamentId: null,
      page: 1,
      windowFrom: run.windowFrom,
      runId: run.id,
      reason: 'discovery',
    }
    await enqueueJobs([page1], now.getTime())
    return true
  })
}

/** Enqueues user-confirmed specs. Returns jobs added or promoted. */
export async function requestDownload(specs: JobSpec[], opts: { force?: boolean } = {}): Promise<number> {
  const { added, promoted } = await enqueueJobs(specs, Date.now(), opts)
  return added + promoted
}

export interface MetaSyncStatus {
  summary: QueueSummary
  budget: BudgetStatus
  etaMs: number
  lastDiscovery: DiscoveryRun | null
  /** The loop has work and the queue is not paused. */
  running: boolean
  /** The user paused downloads. */
  paused: boolean
}

async function readStatus(): Promise<MetaSyncStatus> {
  const now = Date.now()
  const [summary, budget, lastDiscovery, paused] = await Promise.all([
    queueSummary(),
    budgetStatus(PROVIDER, now),
    metaDb.discoveryRuns.orderBy('startedAt').last(),
    isQueuePaused(),
  ])
  return {
    summary,
    budget,
    etaMs: etaMs(summary.pendingRequests, budget, now),
    lastDiscovery: lastDiscovery ?? null,
    running: !paused && summary.pending + summary.leased > 0,
    paused,
  }
}

export function useMetaSyncStatus(): MetaSyncStatus | undefined {
  return useLiveQuery(readStatus, [])
}
