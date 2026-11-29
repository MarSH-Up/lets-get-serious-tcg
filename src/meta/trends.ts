import { archetypeOverall, buildMatrix, type ArchetypeOverall } from './matrix'
import { metaShare, type MetaShareResult } from './metaStats'
import type {
  ArchetypeResolver,
  MetaAggregateMatchup,
  MetaAggregateMeta,
  MetaPairing,
  MetaStanding,
  MetaTournament,
  PhaseFilter,
} from './types'

/**
 * Weekly trends: the same meta share and matchup statistics as the overview, computed per
 * UTC week over the tournaments that start in it. Counts are summed per week, then divided;
 * weekly figures are never averaged into one.
 */

const DAY_MS = 86_400_000

export interface TrendBucket {
  /** The week's Monday (UTC), YYYY-MM-DD. */
  key: string
  /** First day of the week inside the window, inclusive. */
  from: string
  /** Last day of the week inside the window, inclusive. */
  to: string
}

function dayMs(day: string): number {
  return Date.parse(`${day}T00:00:00.000Z`)
}

function dayText(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function mondayOf(ms: number): number {
  const sinceMonday = (new Date(ms).getUTCDay() + 6) % 7
  return ms - sinceMonday * DAY_MS
}

/** Calendar weeks (Monday to Sunday, UTC) touching the window; the first and last are clipped to it. */
export function weekBuckets(window: { from: string; to: string }): TrendBucket[] {
  const start = dayMs(window.from)
  const end = dayMs(window.to)
  if (Number.isNaN(start) || Number.isNaN(end) || start > end) return []
  const buckets: TrendBucket[] = []
  for (let monday = mondayOf(start); monday <= end; monday += 7 * DAY_MS) {
    buckets.push({
      key: dayText(monday),
      from: dayText(Math.max(monday, start)),
      to: dayText(Math.min(monday + 6 * DAY_MS, end)),
    })
  }
  return buckets
}

/** Tournaments of each bucket, by the UTC day of their date; those outside every bucket are dropped. */
function tournamentsByBucket(tournaments: MetaTournament[], buckets: TrendBucket[]): MetaTournament[][] {
  return buckets.map(bucket => {
    const from = dayMs(bucket.from)
    const to = dayMs(bucket.to)
    return tournaments.filter(t => {
      const started = new Date(t.date).getTime()
      if (Number.isNaN(started)) return false
      const day = Math.floor(started / DAY_MS) * DAY_MS
      return day >= from && day <= to
    })
  })
}

/** How many of `tournaments` start in each week (by bucket key); weeks without one count 0. */
export function tournamentsPerWeek(tournaments: MetaTournament[], window: { from: string; to: string }): Map<string, number> {
  const buckets = weekBuckets(window)
  const groups = tournamentsByBucket(tournaments, buckets)
  return new Map(buckets.map((bucket, i) => [bucket.key, groups[i].length]))
}

function rowsOf<T extends { tournamentId: string }>(rows: T[], tournaments: MetaTournament[]): T[] {
  const ids = new Set(tournaments.map(t => t.id))
  return rows.filter(r => ids.has(r.tournamentId))
}

export interface ShareTrendPoint {
  bucket: TrendBucket
  tournaments: number
  share: MetaShareResult
}

/** Meta share per week: `metaShare` over each bucket's tournaments, so there is one implementation of the figure. */
export function shareTrend(input: {
  tournaments: MetaTournament[]
  standings: MetaStanding[]
  aggregates: MetaAggregateMeta[]
  resolve: ArchetypeResolver
  now: Date
  window: { from: string; to: string }
}): ShareTrendPoint[] {
  const buckets = weekBuckets(input.window)
  const groups = tournamentsByBucket(input.tournaments, buckets)
  return buckets.map((bucket, i) => ({
    bucket,
    tournaments: groups[i].length,
    share: metaShare({
      tournaments: groups[i],
      standings: rowsOf(input.standings, groups[i]),
      aggregates: rowsOf(input.aggregates, groups[i]),
      resolve: input.resolve,
      now: input.now,
    }),
  }))
}

export interface WinRateTrendPoint {
  bucket: TrendBucket
  overall: ArchetypeOverall
  provisional: boolean
}

/** One archetype's valid pairing record per week: `buildMatrix` over each bucket, then `archetypeOverall`. */
export function winRateTrend(input: {
  tournaments: MetaTournament[]
  pairings: MetaPairing[]
  standings: MetaStanding[]
  aggregateMatchups: MetaAggregateMatchup[]
  resolve: ArchetypeResolver
  phase: PhaseFilter
  now: Date
  window: { from: string; to: string }
  archetypeId: string
  includeMirrors: boolean
}): WinRateTrendPoint[] {
  const buckets = weekBuckets(input.window)
  const groups = tournamentsByBucket(input.tournaments, buckets)
  return buckets.map((bucket, i) => {
    const matrix = buildMatrix({
      tournaments: groups[i],
      pairings: rowsOf(input.pairings, groups[i]),
      standings: rowsOf(input.standings, groups[i]),
      aggregateMatchups: rowsOf(input.aggregateMatchups, groups[i]),
      resolve: input.resolve,
      phase: input.phase,
      now: input.now,
    })
    return {
      bucket,
      overall: archetypeOverall(matrix.cells, input.archetypeId, input.includeMirrors),
      provisional: matrix.provisional,
    }
  })
}
