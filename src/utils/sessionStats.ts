import type { MatchLog, MatchResult, SeriesRow, Session } from '../types'
import { groupIntoSeries } from './series'
import { matchRecord, matchWinRate } from '../stats/matchStats'

export interface SessionSummary {
  session: Session
  /** Matches listed in the session, counting a best-of-three once. */
  matches: number
  games: number
  wins: number
  losses: number
  ties: number
  /** Null when the session has no finished match yet. */
  winRate: number | null
  results: MatchResult[]
}

/**
 * Rolls each session up to what you would want to see in a list: how many
 * matches it holds and how they went. Sessions with nothing logged still
 * appear, so an empty session can be found and removed. Figures follow the
 * shared match statistics: abandoned and inconsistent matches stay out,
 * recorded result overrides count, matches recorded without games count.
 */
export function summarizeSessions(sessions: Session[], matches: MatchLog[], seriesRows: SeriesRow[] = []): SessionSummary[] {
  const bySession = new Map<string, MatchLog[]>()
  for (const m of matches) {
    const arr = bySession.get(m.sessionId) ?? []
    arr.push(m)
    bySession.set(m.sessionId, arr)
  }
  const rowsBySession = new Map<string, SeriesRow[]>()
  for (const r of seriesRows) {
    const arr = rowsBySession.get(r.sessionId) ?? []
    arr.push(r)
    rowsBySession.set(r.sessionId, arr)
  }

  return [...sessions]
    .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate) || b.createdAt.localeCompare(a.createdAt))
    .map(session => {
      const games = bySession.get(session.id) ?? []
      const series = groupIntoSeries(games, rowsBySession.get(session.id) ?? [])
      const record = matchRecord(series)
      return {
        session,
        matches: series.length,
        games: games.length,
        wins: record.wins,
        losses: record.losses,
        ties: record.ties,
        winRate: matchWinRate(record)?.rate ?? null,
        // Oldest first, so the strip reads left to right as the session went.
        results: series.filter(s => s.finalized).reverse().map(s => s.result),
      }
    })
}
