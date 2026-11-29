import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'
import { groupIntoSeries, type MatchSeries } from '../utils/series'
import type { MatchLog, TestingPlan } from '../types'

/** Live list of every testing plan, newest first. */
export function useTestingPlans(): { plans: TestingPlan[]; loading: boolean } {
  const plans = useLiveQuery(() => db.testingPlans.orderBy('createdAt').reverse().toArray(), [])
  return { plans: plans ?? [], loading: plans === undefined }
}

/**
 * Live series of one plan, finalized and not finalized, grouped through
 * groupIntoSeries. A reference to a plan that no longer exists here (deleted on
 * another device) belongs to no plan, so it yields nothing.
 */
export function usePlanSeries(planId: string | undefined): { series: MatchSeries[]; loading: boolean } {
  const series = useLiveQuery(async () => {
    if (!planId) return []
    const plan = await db.testingPlans.get(planId)
    if (!plan) return []
    const rows = await db.series.where('testingPlanId').equals(planId).toArray()
    const ids = rows.map(r => r.id)
    const [linked, standalone] = await Promise.all([
      db.matchLogs.where('seriesId').anyOf(ids).toArray(),
      db.matchLogs.bulkGet(ids),
    ])
    // A legacy log never given a seriesId is keyed by its own id.
    const unlinked = standalone.filter((g): g is MatchLog => g !== undefined && g.seriesId === undefined)
    return groupIntoSeries([...linked, ...unlinked], rows)
  }, [planId])
  return { series: series ?? [], loading: series === undefined }
}
