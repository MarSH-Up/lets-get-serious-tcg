import type { MatchLog, MatchResult, Session } from '../types'
import { groupIntoSeries } from './series'

export interface SessionSummary {
  session: Session
  /** Matches, counting a best-of-three once. */
  matches: number
  games: number
  wins: number
  losses: number
  ties: number
  /** Null when the session has no logged games yet. */
  winRate: number | null
  results: MatchResult[]
}

/**
 * Rolls each session up to what you would want to see in a list: how many
 * matches it holds and how they went. Sessions with nothing logged still
 * appear, so an empty session can be found and removed.
 */
export function summarizeSessions(sessions: Session[], matches: MatchLog[]): SessionSummary[] {
  const bySession = new Map<string, MatchLog[]>()
  for (const m of matches) {
    const arr = bySession.get(m.sessionId) ?? []
    arr.push(m)
    bySession.set(m.sessionId, arr)
  }

  return [...sessions]
    .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate) || b.createdAt.localeCompare(a.createdAt))
    .map(session => {
      const games = bySession.get(session.id) ?? []
      const series = groupIntoSeries(games)
      const wins = series.filter(s => s.result === 'win').length
      const losses = series.filter(s => s.result === 'loss').length
      const ties = series.filter(s => s.result === 'tie').length
      return {
        session,
        matches: series.length,
        games: games.length,
        wins,
        losses,
        ties,
        winRate: series.length > 0 ? wins / series.length : null,
        // Oldest first, so the strip reads left to right as the session went.
        results: [...series].reverse().map(s => s.result),
      }
    })
}
