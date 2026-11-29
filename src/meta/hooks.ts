import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { CompetitivePeriod } from '../types'
import { useArchetypeMappings } from './archetypeSync'
import { clearProviderCache, metaDb } from './db'
import { applyFilters, filterWindow, type FilterResult, type MetaFilters } from './filters'
import { AUTO_SCOPE } from './limits'
import { dedupeLinked, metaShare, type MetaShareResult } from './metaStats'
import { currentPeriod, resolvePeriod, useCompetitivePeriods } from './periods'
import { jobId, setQueuePaused, type JobSpec } from './sync/jobs'
import { planAutomatic, planSelection } from './sync/planner'
import { AUTO_SYNC_KEY } from './sync/useMetaSync'
import type { MetaAggregateMeta, MetaStanding, MetaTournament, SyncJob } from './types'

/** Live meta queries and small helpers for the meta pages. Changing filters never writes. */

const DAY_MS = 86_400_000
/** Statuses whose job will run (or ran) without asking again. */
const QUEUED: SyncJob['status'][] = ['pending', 'leased', 'paused', 'done']

/** Epoch ms, refreshed every `intervalMs` while `enabled`; the interval is cleared on unmount. */
export function useNow(intervalMs: number, enabled = true): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs, enabled])
  return now
}

export function utcToday(now: number): string {
  return new Date(now).toISOString().slice(0, 10)
}

/** Days from the window start to today, inclusive, never below the automatic scope. */
export function discoveryDays(window: { from: string }, today: string): number {
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${window.from}T00:00:00Z`)) / DAY_MS) + 1
  return Number.isFinite(days) ? Math.max(AUTO_SCOPE.days, days) : AUTO_SCOPE.days
}

export function useMetaTournaments(): MetaTournament[] | undefined {
  return useLiveQuery(() => metaDb.tournaments.toArray(), [])
}

/** Ids of every sync job, in any status. */
export function useSyncJobIds(): Set<string> | undefined {
  const ids = useLiveQuery(() => metaDb.syncJobs.toCollection().primaryKeys(), [])
  return useMemo(() => (ids ? new Set(ids) : undefined), [ids])
}

/** Ids of jobs that will run, or ran, without asking: pending, leased, paused or done. */
export function useQueuedJobIds(): Set<string> | undefined {
  const ids = useLiveQuery(() => metaDb.syncJobs.where('status').anyOf(QUEUED).primaryKeys(), [])
  return useMemo(() => (ids ? new Set(ids) : undefined), [ids])
}

export interface FilteredMeta {
  filters: MetaFilters
  window: { from: string; to: string }
  result: FilterResult
  deduped: MetaTournament[]
  share: MetaShareResult
  /** planSelection(matching ∪ awaitingDetails, 'window'): what the selection still lacks. */
  missingSpecs: JobSpec[]
  currentPeriod: CompetitivePeriod | null
}

/** Rows of `tournamentIds` (joined by newlines, '' = none); undefined while the ids are loading. */
function useChildRows(key: string | undefined): { standings: MetaStanding[]; aggregates: MetaAggregateMeta[] } | undefined {
  return useLiveQuery(async () => {
    if (key === undefined) return undefined
    if (key === '') return { standings: [], aggregates: [] }
    const ids = key.split('\n')
    const [standings, aggregates] = await Promise.all([
      metaDb.standings.where('tournamentId').anyOf(ids).toArray(),
      metaDb.aggregateMeta.where('tournamentId').anyOf(ids).toArray(),
    ])
    return { standings, aggregates }
  }, [key])
}

/**
 * Every figure of the meta views for one filter state. Linked events count once
 * (dedupeLinked over the matching tournaments); standings and aggregates are read
 * for the kept tournaments only. Undefined while loading.
 */
export function useFilteredMeta(filters: MetaFilters): FilteredMeta | undefined {
  const tournaments = useMetaTournaments()
  const links = useLiveQuery(() => metaDb.tournamentLinks.toArray(), [])
  const { periods, overrides, loading: periodsLoading } = useCompetitivePeriods()
  const { resolve, loading: mappingsLoading } = useArchetypeMappings()
  const now = useNow(60_000)
  const today = utcToday(now)

  const base = useMemo(() => {
    if (!tournaments || !links || periodsLoading) return undefined
    const period = currentPeriod(periods, today)
    const window = filterWindow(filters, today, period)
    const result = applyFilters(tournaments, filters, {
      now: new Date(now),
      window,
      currentPeriodId: period?.id ?? null,
      periodOf: t => resolvePeriod({ id: t.id, date: t.date, setting: t.classification.setting }, periods, overrides),
    })
    const deduped = dedupeLinked(result.matching, links)
    const missingSpecs = planSelection([...result.matching, ...result.awaitingDetails], 'window')
    return { period, window, result, deduped, missingSpecs }
  }, [tournaments, links, periods, overrides, periodsLoading, filters, today, now])

  const rows = useChildRows(base?.deduped.map(t => t.id).join('\n'))

  return useMemo(() => {
    if (!base || !rows || mappingsLoading) return undefined
    const share = metaShare({ tournaments: base.deduped, ...rows, resolve, now: new Date(now) })
    return {
      filters,
      window: base.window,
      result: base.result,
      deduped: base.deduped,
      share,
      missingSpecs: base.missingSpecs,
      currentPeriod: base.period,
    }
  }, [base, rows, mappingsLoading, resolve, filters, now])
}

/** Whether the first-download question was answered (either way). */
export function autoConsentAnswered(): boolean {
  try {
    return localStorage.getItem(AUTO_SYNC_KEY) !== null
  } catch {
    return false
  }
}

/** Endpoints of the default scope that are still missing and have no job yet. */
export function defaultDownloadSpecs(ts: MetaTournament[], jobIds: Set<string>, now: Date): JobSpec[] {
  const missing = new Set(planSelection(ts, 'window').map(s => jobId(s)))
  return planAutomatic(ts, jobIds, now).filter(s => missing.has(jobId(s)))
}

/** True when the tournament falls inside the automatic (consented) scope. */
export function inAutoScope(t: MetaTournament, now: Date): boolean {
  return planAutomatic([t], new Set(), now).length > 0
}

/**
 * Pauses the queue first, then drops the downloaded Limitless Play cache.
 * Pinned official imports, tournament links, the rate budget and the personal
 * database are never touched. Returns tournaments deleted.
 */
export async function clearDownloadedData(): Promise<number> {
  await setQueuePaused(true)
  return clearProviderCache('limitless-play')
}
