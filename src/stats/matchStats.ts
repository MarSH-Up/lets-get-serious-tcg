import type { BrickLevel, MatchResult, SetupQuality } from '../types'
import type { MatchSeries } from '../utils/series'
import { winRate } from '../utils/wilson'
import type { WinRateEstimate } from '../utils/wilson'

export interface MatchRecord {
  wins: number
  losses: number
  ties: number
  /** Finalized matches: wins + losses + ties. */
  n: number
  /** Abandoned series, excluded from every other figure. */
  notFinalized: number
  /** Series whose row and games disagree (row_games_mismatch), excluded until fixed. */
  inconsistent: number
  /** Finalized series counted on an assumption, never verified. */
  legacyAssumed: number
}

export interface Assessment {
  unit: 'game' | 'series'
  setupQuality: SetupQuality
  brickLevel: BrickLevel
  /** Result of the game, or of the series when the answer counts once per series. */
  result: MatchResult
  seriesId: string
}

/** One series is one match: BO3 games never count separately. */
export function matchRecord(series: MatchSeries[]): MatchRecord {
  const record: MatchRecord = { wins: 0, losses: 0, ties: 0, n: 0, notFinalized: 0, inconsistent: 0, legacyAssumed: 0 }
  for (const s of series) {
    if (!s.finalized) {
      if (s.status === 'not_finalized') record.notFinalized += 1
      else record.inconsistent += 1
      continue
    }
    record.n += 1
    if (s.result === 'win') record.wins += 1
    else if (s.result === 'loss') record.losses += 1
    else record.ties += 1
    if (s.status === 'legacy_assumed_finalized') record.legacyAssumed += 1
  }
  return record
}

/** Footnote for series left out of the figures because their row and games disagree. */
export function needsAttentionText(r: MatchRecord): string {
  const count = r.inconsistent
  if (count === 0) return ''
  return `${count} match${count !== 1 ? 'es need' : ' needs'} attention, excluded (see History)`
}

/** W / (W + L + T). Null when there are no matches, never 0%. */
export function matchWinRate(r: MatchRecord): WinRateEstimate | null {
  if (r.n === 0) return null
  return winRate(r.wins, r.n)
}

export function tieRate(r: MatchRecord): number | null {
  if (r.n === 0) return null
  return r.ties / r.n
}

/** W / (W + L). Null when every match was a tie or there are none. */
export function winRateExclTies(r: MatchRecord): WinRateEstimate | null {
  const decided = r.wins + r.losses
  if (decided === 0) return null
  return winRate(r.wins, decided)
}

function assessmentsOf(s: MatchSeries): Assessment[] {
  const [lead] = s.games
  if (!lead) return []
  const series = (g: typeof lead): Assessment => ({
    unit: 'series',
    setupQuality: g.setupQuality,
    brickLevel: g.brickLevel,
    result: s.result,
    seriesId: s.seriesId,
  })

  if (s.row?.assessmentScope === 'series') return [series(lead)]

  const perGame = s.games.map((g): Assessment => ({
    unit: 'game',
    setupQuality: g.setupQuality,
    brickLevel: g.brickLevel,
    result: g.result,
    seriesId: s.seriesId,
  }))

  // Legacy logs repeated one series-level answer on every game; count it once.
  const legacy = s.status === 'legacy_assumed_finalized'
  const identical = s.games.every(g => g.setupQuality === lead.setupQuality && g.brickLevel === lead.brickLevel)
  if (legacy && s.games.length > 1 && identical) return [series(lead)]
  return perGame
}

/** Self-assessments of finalized series, each answer counted once. */
export function selfAssessments(series: MatchSeries[]): Assessment[] {
  return series.filter(s => s.finalized).flatMap(assessmentsOf)
}

/** Current run of equal match results, newest first. Counts matches, not games. */
export function streak(series: MatchSeries[]): { result: MatchResult; count: number } | null {
  const newestFirst = series
    .filter(s => s.finalized)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  if (newestFirst.length === 0) return null

  const result = newestFirst[0].result
  let count = 0
  for (const s of newestFirst) {
    if (s.result !== result) break
    count += 1
  }
  return { result, count }
}
