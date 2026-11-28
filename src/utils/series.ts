import type { MatchLog, MatchResult } from '../types'

export interface SeriesRecord {
  wins: number
  losses: number
  ties: number
  result: MatchResult
}

export interface MatchSeries extends SeriesRecord {
  seriesId: string
  games: MatchLog[]
  /** First game in play order — carries the shared context (opponent, deck, round). */
  lead: MatchLog
  isBO3: boolean
  createdAt: string
}

/** A series is won when it took more games than it dropped, regardless of BO1 or BO3. */
export function seriesRecord(games: MatchLog[]): SeriesRecord {
  const wins = games.filter(g => g.result === 'win').length
  const losses = games.filter(g => g.result === 'loss').length
  const ties = games.filter(g => g.result === 'tie').length
  const result: MatchResult = wins > losses ? 'win' : losses > wins ? 'loss' : 'tie'
  return { wins, losses, ties, result }
}

function inPlayOrder(a: MatchLog, b: MatchLog): number {
  const ga = a.gameNumber ?? 0
  const gb = b.gameNumber ?? 0
  if (ga !== gb) return ga - gb
  return a.createdAt.localeCompare(b.createdAt)
}

/**
 * Collapses game rows into the series they belong to, newest series first.
 * Rows logged before seriesId existed and never backfilled stand alone,
 * which keeps them visible rather than silently merged into a wrong series.
 */
export function groupIntoSeries(matches: MatchLog[]): MatchSeries[] {
  const groups = new Map<string, MatchLog[]>()
  for (const m of matches) {
    const key = m.seriesId ?? m.id
    const arr = groups.get(key) ?? []
    arr.push(m)
    groups.set(key, arr)
  }

  return Array.from(groups.entries())
    .map(([seriesId, rows]) => {
      const games = [...rows].sort(inPlayOrder)
      const lead = games[0]
      return {
        seriesId,
        games,
        lead,
        isBO3: lead.bestOf === 3,
        createdAt: games.reduce((min, g) => (g.createdAt < min ? g.createdAt : min), games[0].createdAt),
        ...seriesRecord(games),
      }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/**
 * Infers series for logs written before seriesId existed. BO3 games are grouped
 * by session, round and opponent; within a group a new series starts whenever the
 * game number restarts or three games are already collected, so back-to-back
 * series against the same opponent in an unnumbered session stay separate.
 * Rows that already carry a seriesId are left alone.
 */
export function backfillSeriesIds(matches: MatchLog[]): { id: string; seriesId: string }[] {
  const pending = matches.filter(m => !m.seriesId)
  const groups = new Map<string, MatchLog[]>()

  for (const m of pending) {
    const key = m.bestOf === 3
      ? `${m.sessionId}|${m.roundNumber ?? 'noround'}|${m.opponentDeck.trim().toLowerCase()}`
      : `solo|${m.id}`
    const arr = groups.get(key) ?? []
    arr.push(m)
    groups.set(key, arr)
  }

  const assignments: { id: string; seriesId: string }[] = []
  for (const [key, rows] of groups) {
    const ordered = [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    let chunk = 0
    let lastGameNumber = 0
    let sizeInChunk = 0

    for (const m of ordered) {
      const gn = m.gameNumber ?? 0
      const restarts = sizeInChunk > 0 && gn <= lastGameNumber
      if (restarts || sizeInChunk === 3) {
        chunk += 1
        sizeInChunk = 0
      }
      assignments.push({ id: m.id, seriesId: `legacy-${key}-${chunk}` })
      lastGameNumber = gn
      sizeInChunk += 1
    }
  }

  return assignments
}
