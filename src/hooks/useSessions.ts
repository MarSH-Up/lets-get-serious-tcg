import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'
import type { MatchLog, SeriesRow, Session } from '../types'

export interface DeletedSession {
  session: Session
  games: MatchLog[]
  series: SeriesRow[]
}

/**
 * Removes a session together with everything logged in it, and returns what
 * was removed so the caller can offer an undo. Deleting a session while
 * keeping its games or series would leave rows nothing points at, so all go.
 */
export async function removeSession(sessionId: string): Promise<DeletedSession | null> {
  return db.transaction('rw', db.sessions, db.matchLogs, db.series, async () => {
    const session = await db.sessions.get(sessionId)
    if (!session) return null
    const [games, series] = await Promise.all([
      db.matchLogs.where('sessionId').equals(sessionId).toArray(),
      db.series.where('sessionId').equals(sessionId).toArray(),
    ])
    await db.matchLogs.bulkDelete(games.map(g => g.id))
    await db.series.bulkDelete(series.map(r => r.id))
    await db.sessions.delete(sessionId)
    return { session, games, series }
  })
}

/** Puts a deleted session, its games and its series rows back exactly as they were. */
export async function restoreRemovedSession(removed: DeletedSession): Promise<void> {
  await db.transaction('rw', db.sessions, db.matchLogs, db.series, async () => {
    await db.sessions.put(removed.session)
    if (removed.games.length) await db.matchLogs.bulkPut(removed.games)
    if (removed.series.length) await db.series.bulkPut(removed.series)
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
