import type { PlanTarget, TestingPlan } from '../types'
import type { MatchSeries } from '../utils/series'
import type { WinRateEstimate } from '../utils/wilson'
import { matchRecord, matchWinRate, selfAssessments, tieRate } from './matchStats'
import type { MatchRecord } from './matchStats'

/** A matchup needs at least this many matches on both sides to enter the adjusted comparison. */
const MIN_MATCHES_PER_MATCHUP = 3
/** The adjusted comparison is shown only when the covered matchups carry at least this share of the plan. */
const MIN_COVERED_WEIGHT = 0.5
const EPSILON = 1e-9

/** Exact archetype id. Grouping variants later changes only this function (spec 6.8). */
export function matchesTarget(s: MatchSeries, t: PlanTarget): boolean {
  return s.context.opponentArchetypeId === t.archetypeId
}

/**
 * Spec 6.8, one rule everywhere: a series explicitly added to the plan
 * (`addedToPlanAt` set) whose match was created before the plan.
 */
export function isRetroactive(s: MatchSeries, plan: Pick<TestingPlan, 'createdAt'>): boolean {
  return s.row?.addedToPlanAt !== undefined && predatesPlan(s, plan)
}

/** The match was created before the plan, so adding it now would make it retroactive. */
export function predatesPlan(s: MatchSeries, plan: Pick<TestingPlan, 'createdAt'>): boolean {
  return s.createdAt < plan.createdAt
}

export interface TargetProgress {
  target: PlanTarget
  /** Finalized matches against this target, including extras. */
  completed: number
  /** min(completed, targetMatches): what counts toward progress. */
  counted: number
  record: MatchRecord
  winRate: WinRateEstimate | null
}

export interface PlanProgress {
  ratio: number
  countedTotal: number
  targetTotal: number
  pending: number
  targets: TargetProgress[]
  offPlan: MatchRecord
  overall: MatchRecord
  retroactive: number
  notFinalized: number
}

export interface BaselineFilter {
  format?: 'bo1' | 'bo3'
  /** ISO date, inclusive, on the session date. */
  from?: string
  /** ISO date, inclusive, on the session date. */
  to?: string
}

export interface AdjustedComparison {
  weights: { archetypeId: string; weight: number }[]
  covered: { archetypeId: string; weight: number; planRate: number; baselineRate: number }[]
  missing: { archetypeId: string; planN: number; baselineN: number }[]
  coveredWeight: number
  plan: number | null
  baseline: number | null
}

export interface RateSummary {
  record: MatchRecord
  winRate: WinRateEstimate | null
}

export interface BaselineComparison {
  filter: BaselineFilter
  overallOnTargets: RateSummary
  overallAll: RateSummary
  perTarget: { archetypeId: string; record: MatchRecord; winRate: WinRateEstimate | null }[]
  adjusted: AdjustedComparison
}

export interface PlanAnalysis {
  overall: { record: MatchRecord; winRate: WinRateEstimate | null; tieRate: number | null }
  /** This plan's matches against any target: the like-for-like partner of the baseline on targets (spec 6.8). */
  onTargets: RateSummary
  matchups: TargetProgress[]
  /** Per game, not per match. */
  firstSecond: { first: { wins: number; games: number }; second: { wins: number; games: number } }
  assessments: { unit: 'game' | 'series'; avgSetup: number | null; brickRate: number | null; n: number }[]
  /** Match level, non-won finalized series. */
  lossCauses: { cause: string; count: number }[]
  baseline: BaselineComparison | null
}

function summarize(series: MatchSeries[]): RateSummary {
  const record = matchRecord(series)
  return { record, winRate: matchWinRate(record) }
}

function onAnyTarget(plan: TestingPlan, series: MatchSeries[]): MatchSeries[] {
  return series.filter(s => plan.targets.some(t => matchesTarget(s, t)))
}

/** Defensive: the series row names this plan and its deck version is the plan's. Unknown versions are excluded (spec 6.1). */
function belongsToPlan(plan: TestingPlan, s: MatchSeries): boolean {
  if (s.row?.testingPlanId !== plan.id) return false
  const versionId = s.row.myDeckVersionId ?? s.lead?.myDeckVersionId
  return versionId === plan.deckVersionId
}

function targetProgress(target: PlanTarget, series: MatchSeries[]): TargetProgress {
  const record = matchRecord(series.filter(s => matchesTarget(s, target)))
  return {
    target,
    completed: record.n,
    counted: Math.min(record.n, target.targetMatches),
    record,
    winRate: matchWinRate(record),
  }
}

/** Progress is derived on read: Σ min(completed, target) / Σ target. Nothing is stored. */
export function planProgress(plan: TestingPlan, series: MatchSeries[]): PlanProgress {
  const own = series.filter(s => belongsToPlan(plan, s))
  const targets = plan.targets.map(t => targetProgress(t, own))
  const countedTotal = targets.reduce((sum, t) => sum + t.counted, 0)
  const targetTotal = plan.targets.reduce((sum, t) => sum + t.targetMatches, 0)
  const overall = matchRecord(own)
  const retroactive = own.filter(s => s.finalized && isRetroactive(s, plan)).length

  return {
    ratio: targetTotal === 0 ? 0 : countedTotal / targetTotal,
    countedTotal,
    targetTotal,
    pending: targetTotal - countedTotal,
    targets,
    offPlan: matchRecord(own.filter(s => !plan.targets.some(t => matchesTarget(s, t)))),
    overall,
    retroactive,
    notFinalized: overall.notFinalized,
  }
}

function firstSecond(series: MatchSeries[]): PlanAnalysis['firstSecond'] {
  const tally = { first: { wins: 0, games: 0 }, second: { wins: 0, games: 0 } }
  for (const s of series.filter(x => x.finalized)) {
    for (const g of s.games) {
      const side = tally[g.firstOrSecond]
      side.games += 1
      if (g.result === 'win') side.wins += 1
    }
  }
  return tally
}

function assessmentSummary(series: MatchSeries[]): PlanAnalysis['assessments'] {
  const all = selfAssessments(series)
  return (['game', 'series'] as const).flatMap(unit => {
    const subset = all.filter(a => a.unit === unit)
    if (subset.length === 0) return []
    const n = subset.length
    return [{
      unit,
      avgSetup: subset.reduce((sum, a) => sum + a.setupQuality, 0) / n,
      brickRate: subset.filter(a => a.brickLevel !== 'none').length / n,
      n,
    }]
  })
}

function lossCauses(series: MatchSeries[]): PlanAnalysis['lossCauses'] {
  const counts = new Map<string, number>()
  for (const s of series) {
    if (!s.finalized || s.result === 'win') continue
    const cause = s.context.primaryCause.trim()
    if (cause === '') continue
    counts.set(cause, (counts.get(cause) ?? 0) + 1)
  }
  return Array.from(counts, ([cause, count]) => ({ cause, count }))
    .sort((a, b) => b.count - a.count || a.cause.localeCompare(b.cause))
}

function applyBaselineFilter(series: MatchSeries[], filter: BaselineFilter): MatchSeries[] {
  return series.filter(s => {
    if (filter.format === 'bo1' && s.isBO3) return false
    if (filter.format === 'bo3' && !s.isBO3) return false
    const date = s.context.sessionDate.slice(0, 10)
    if (filter.from !== undefined && date < filter.from) return false
    if (filter.to !== undefined && date > filter.to) return false
    return true
  })
}

function rateOf(record: MatchRecord): number {
  return matchWinRate(record)?.rate ?? 0
}

function adjustedComparison(
  plan: TestingPlan,
  planSeries: MatchSeries[],
  baselineSeries: MatchSeries[],
): AdjustedComparison {
  const targetTotal = plan.targets.reduce((sum, t) => sum + t.targetMatches, 0)
  const weights = plan.targets.map(t => ({ archetypeId: t.archetypeId, weight: t.targetMatches / targetTotal }))
  const covered: AdjustedComparison['covered'] = []
  const missing: AdjustedComparison['missing'] = []

  for (const target of plan.targets) {
    const { archetypeId } = target
    const weight = target.targetMatches / targetTotal
    const planRecord = matchRecord(planSeries.filter(s => matchesTarget(s, target)))
    const baselineRecord = matchRecord(baselineSeries.filter(s => matchesTarget(s, target)))
    if (planRecord.n >= MIN_MATCHES_PER_MATCHUP && baselineRecord.n >= MIN_MATCHES_PER_MATCHUP) {
      covered.push({ archetypeId, weight, planRate: rateOf(planRecord), baselineRate: rateOf(baselineRecord) })
    } else {
      missing.push({ archetypeId, planN: planRecord.n, baselineN: baselineRecord.n })
    }
  }

  const coveredWeight = covered.reduce((sum, c) => sum + c.weight, 0)
  const shown = coveredWeight + EPSILON >= MIN_COVERED_WEIGHT
  const weighted = (pick: (c: AdjustedComparison['covered'][number]) => number): number | null =>
    shown ? covered.reduce((sum, c) => sum + c.weight * pick(c), 0) / coveredWeight : null

  return {
    weights,
    covered,
    missing,
    coveredWeight,
    plan: weighted(c => c.planRate),
    baseline: weighted(c => c.baselineRate),
  }
}

function baselineComparison(
  plan: TestingPlan,
  planSeries: MatchSeries[],
  baselineSeries: MatchSeries[],
  filter: BaselineFilter,
): BaselineComparison {
  const filtered = applyBaselineFilter(baselineSeries, filter)
  return {
    filter,
    overallOnTargets: summarize(onAnyTarget(plan, filtered)),
    overallAll: summarize(filtered),
    perTarget: plan.targets.map(t => ({
      archetypeId: t.archetypeId,
      ...summarize(filtered.filter(s => matchesTarget(s, t))),
    })),
    adjusted: adjustedComparison(plan, planSeries, filtered),
  }
}

/**
 * `planSeries`: series of this plan. `baselineSeries`: finalized series of the
 * baseline version from any plan, or null when the plan has no baseline.
 * The baseline filter narrows by format and session date.
 */
export function planAnalysis(
  plan: TestingPlan,
  planSeries: MatchSeries[],
  baselineSeries: MatchSeries[] | null,
  filter: BaselineFilter = {},
): PlanAnalysis {
  const own = planSeries.filter(s => belongsToPlan(plan, s))
  const overall = matchRecord(own)

  return {
    overall: { record: overall, winRate: matchWinRate(overall), tieRate: tieRate(overall) },
    onTargets: summarize(onAnyTarget(plan, own)),
    matchups: plan.targets.map(t => targetProgress(t, own)),
    firstSecond: firstSecond(own),
    assessments: assessmentSummary(own),
    lossCauses: lossCauses(own),
    baseline: baselineSeries === null ? null : baselineComparison(plan, own, baselineSeries, filter),
  }
}
