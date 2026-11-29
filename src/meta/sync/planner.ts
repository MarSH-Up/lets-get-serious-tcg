import { AUTO_SCOPE, COMPLETED_AFTER_HOURS, REVALIDATE_AFTER_MS } from '../limits'
import { tournamentStatus } from '../status'
import type { MetaTournament, SyncJob, SyncReason } from '../types'
import { etaMs, type BudgetStatus } from './budget'
import { jobId, type JobSpec } from './jobs'

/**
 * Pure planning of sync jobs (spec 6.6): no reads, no writes. Callers enqueue
 * the result; nothing here downloads on its own.
 */

const DAY_MS = 86_400_000
const RECENT_DAYS = 7
const RECENT_TOP_PLAYERS = 128
const RECENT_MID_PLAYERS = 64

/** Within a tournament: standings, then details, then pairings. */
const TOURNAMENT_ENDPOINTS = ['standings', 'details', 'pairings'] as const
const REVALIDATED_ENDPOINTS = ['standings', 'pairings'] as const

export type TournamentEndpoint = (typeof TOURNAMENT_ENDPOINTS)[number]

function spec(t: MetaTournament, endpoint: TournamentEndpoint, reason: SyncReason): JobSpec {
  return { provider: t.provider, endpoint, tournamentId: t.id, page: null, reason }
}

const isPlay = (t: MetaTournament) => t.provider === 'limitless-play'

/** The automatic band of a tournament, or null when it is outside the default scope. */
function automaticBand(t: MetaTournament, now: Date): SyncReason | null {
  if (!isPlay(t) || t.players === null || t.players < AUTO_SCOPE.minPlayers) return null
  const age = now.getTime() - new Date(t.date).getTime()
  if (Number.isNaN(age) || age < 0 || age > AUTO_SCOPE.days * DAY_MS) return null
  if (age > RECENT_DAYS * DAY_MS) return 'window'
  if (t.players >= RECENT_TOP_PLAYERS) return 'recent128'
  if (t.players >= RECENT_MID_PLAYERS) return 'recent64'
  return 'window'
}

/**
 * Default download scope: Limitless Play, last AUTO_SCOPE.days, at least
 * AUTO_SCOPE.minPlayers. Endpoints whose job id already exists, in any status,
 * are left out so a failed or cancelled job is never revived automatically.
 */
export function planAutomatic(ts: MetaTournament[], existingJobIds: Set<string>, now: Date): JobSpec[] {
  return ts.flatMap(t => {
    const reason = automaticBand(t, now)
    if (!reason) return []
    return TOURNAMENT_ENDPOINTS.map(endpoint => spec(t, endpoint, reason)).filter(s => !existingJobIds.has(jobId(s)))
  })
}

/** Whether the tournament already holds what the endpoint downloads. */
export function holds(t: MetaTournament, endpoint: TournamentEndpoint): boolean {
  if (endpoint === 'standings') return t.granularity.includes('standings')
  if (endpoint === 'pairings') return t.granularity.includes('individualPairings')
  return t.phases !== null
}

/** The endpoints a selection still lacks. Only Limitless Play tournaments are downloadable. */
export function planSelection(ts: MetaTournament[], reason: 'manual' | 'window'): JobSpec[] {
  return ts.filter(isPlay).flatMap(t =>
    TOURNAMENT_ENDPOINTS.filter(endpoint => !holds(t, endpoint)).map(endpoint => spec(t, endpoint, reason)),
  )
}

/** Every endpoint of one tournament, as a manual request. Enqueue with `force` to re-download done jobs. */
export function planRefresh(t: MetaTournament): JobSpec[] {
  if (!isPlay(t)) return []
  return TOURNAMENT_ENDPOINTS.map(endpoint => spec(t, endpoint, 'manual'))
}

function fetchedAtMs(job: SyncJob | undefined): number | null {
  if (!job || job.status !== 'done' || job.fetchedAt === null) return null
  const at = new Date(job.fetchedAt).getTime()
  return Number.isNaN(at) ? null : at
}

/**
 * When an endpoint fetched at `at` is out of date: while the tournament is not
 * completed, once older than REVALIDATE_AFTER_MS; once completed, only when it
 * was fetched before the completion moment (one final snapshot), never again.
 */
function staleBefore(t: MetaTournament, now: Date): number {
  if (tournamentStatus(t, now) !== 'completed') return now.getTime() - REVALIDATE_AFTER_MS
  return new Date(t.date).getTime() + COMPLETED_AFTER_HOURS * 3_600_000
}

/**
 * Limitless Play tournaments: each standings or pairings endpoint whose own job
 * is done and is out of date (see `staleBefore`) is planned again, so a live
 * event is re-downloaded until it completes plus once after. An endpoint never
 * downloaded, or whose job failed or was cancelled, is never revived here: its
 * download needs consent or a manual retry. Enqueue with `force`.
 */
export function planRevalidation(ts: MetaTournament[], jobs: SyncJob[], now: Date): JobSpec[] {
  const byId = new Map(jobs.map(j => [j.id, j]))
  return ts.filter(isPlay).flatMap(t => {
    const before = staleBefore(t, now)
    return REVALIDATED_ENDPOINTS.map(endpoint => spec(t, endpoint, 'revalidate')).filter(s => {
      const at = fetchedAtMs(byId.get(jobId(s)))
      return at !== null && at < before
    })
  })
}

export interface DownloadEstimate {
  tournaments: number
  requests: number
  etaMs: number
}

/** Distinct tournaments and requests (one per job id) with the ETA under the current budget. */
export function downloadEstimate(specs: JobSpec[], budget: BudgetStatus, now: number): DownloadEstimate {
  const requests = new Set(specs.map(s => jobId(s))).size
  const tournaments = new Set(specs.flatMap(s => (s.tournamentId === null ? [] : [s.tournamentId]))).size
  return { tournaments, requests, etaMs: etaMs(requests, budget, now) }
}
