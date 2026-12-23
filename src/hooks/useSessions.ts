import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'
import type { AiReview } from '../ai/types'
import type { MatchLog, SeriesRow, Session } from '../types'

export interface DeletedSession {
  session: Session
  games: MatchLog[]
  series: SeriesRow[]
  reviews: AiReview[]
}

/**
 * Series ids that vanish with the session: no row of another session and no game
 * outside the session is left. A legacy series whose games disagree on the session
 * can survive in part, and its series-level reviews then stay.
 */
async function seriesRemovedEntirely(sessionId: string, seriesIds: string[], deletedGameIds: Set<string>): Promise<string[]> {
  const [rows, linked, standalone] = await Promise.all([
    db.series.bulkGet(seriesIds),
    db.matchLogs.where('seriesId').anyOf(seriesIds).toArray(),
    db.matchLogs.bulkGet(seriesIds),
  ])
  const survives = new Set<string>()
  rows.forEach(r => { if (r && r.sessionId !== sessionId) survives.add(r.id) })
  linked.forEach(g => { if (!deletedGameIds.has(g.id) && g.seriesId) survives.add(g.seriesId) })
  standalone.forEach(g => { if (g && g.seriesId === undefined && !deletedGameIds.has(g.id)) survives.add(g.id) })
  return seriesIds.filter(id => !survives.has(id))
}

/**
 * Removes a session together with everything logged in it, and returns what
 * was removed so the caller can offer an undo. Deleting a session while
 * keeping its games or series would leave rows nothing points at, so all go.
 */
export async function removeSession(sessionId: string): Promise<DeletedSession | null> {
  return db.transaction('rw', db.sessions, db.matchLogs, db.series, db.aiReviews, async () => {
    const session = await db.sessions.get(sessionId)
    if (!session) return null
    const [games, series] = await Promise.all([
      db.matchLogs.where('sessionId').equals(sessionId).toArray(),
      db.series.where('sessionId').equals(sessionId).toArray(),
    ])
    // A legacy game without a seriesId is a series keyed by its own id.
    const gameIds = games.map(g => g.id)
    const seriesIds = [...new Set([...series.map(r => r.id), ...games.map(g => g.seriesId ?? g.id)])]
    const removedSeries = await seriesRemovedEntirely(sessionId, seriesIds, new Set(gameIds))
    const [ofGames, ofSeries] = await Promise.all([
      db.aiReviews.where('gameId').anyOf(gameIds).toArray(),
      db.aiReviews.where('seriesId').anyOf(removedSeries).toArray(),
    ])
    // Per-game reviews are caught by gameId; a game of another session keeps its review.
    const reviews = [...new Map([...ofGames, ...ofSeries.filter(r => r.gameId === undefined)].map(r => [r.id, r])).values()]
    await db.aiReviews.bulkDelete(reviews.map(r => r.id))
    await db.matchLogs.bulkDelete(gameIds)
    await db.series.bulkDelete(series.map(r => r.id))
    await db.sessions.delete(sessionId)
    return { session, games, series, reviews }
  })
}

/** Puts a deleted session, its games, its series rows and their AI reviews back exactly as they were. */
export async function restoreRemovedSession(removed: DeletedSession): Promise<void> {
  await db.transaction('rw', db.sessions, db.matchLogs, db.series, db.aiReviews, async () => {
    await db.sessions.put(removed.session)
    if (removed.games.length) await db.matchLogs.bulkPut(removed.games)
    if (removed.series.length) await db.series.bulkPut(removed.series)
    if (removed.reviews.length) await db.aiReviews.bulkPut(removed.reviews)
  })
}

/** Live view of every session together with the games and series rows logged into them. */
export function useSessions() {
  const data = useLiveQuery(async () => {
    const [sessions, matches, seriesRows] = await Promise.all([
      db.sessions.orderBy('createdAt').reverse().toArray(),
      db.matchLogs.toArray(),
      db.series.toArray(),
    ])
    return { sessions, matches, seriesRows }
  }, [])

  const sessions = data?.sessions ?? []
  const matches = data?.matches ?? []
  const seriesRows = data?.seriesRows ?? []

  async function endSession(sessionId: string) {
    await db.sessions.update(sessionId, { isActive: false })
  }

  /** Kept for callers written before live queries; reads refresh on their own now. */
  async function refresh(): Promise<void> {}

  return {
    sessions,
    matches,
    seriesRows,
    loading: data === undefined,
    refresh,
    deleteSession: removeSession,
    restoreSession: restoreRemovedSession,
    endSession,
  }
}
