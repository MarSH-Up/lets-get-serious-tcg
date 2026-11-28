import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'
import type { MatchLog, Session } from '../types'

export interface DeletedSession {
  session: Session
  games: MatchLog[]
}

/** Live view of every session together with the games logged into them. */
export function useSessions() {
  const data = useLiveQuery(async () => {
    const [sessions, matches] = await Promise.all([
      db.sessions.orderBy('createdAt').reverse().toArray(),
      db.matchLogs.toArray(),
    ])
    return { sessions, matches }
  }, [])

  const sessions = data?.sessions ?? []
  const matches = data?.matches ?? []

  /**
   * Removes a session together with everything logged in it, and returns what
   * was removed so the caller can offer an undo. Deleting a session while
   * keeping its games would leave games nothing points at, so both go.
   */
  async function deleteSession(sessionId: string): Promise<DeletedSession | null> {
    const session = await db.sessions.get(sessionId)
    if (!session) return null
    const games = await db.matchLogs.where('sessionId').equals(sessionId).toArray()

    await db.transaction('rw', db.sessions, db.matchLogs, async () => {
      await db.matchLogs.bulkDelete(games.map(g => g.id))
      await db.sessions.delete(sessionId)
    })
    return { session, games }
  }

  /** Puts a deleted session and its games back exactly as they were. */
  async function restoreSession(removed: DeletedSession) {
    await db.transaction('rw', db.sessions, db.matchLogs, async () => {
      await db.sessions.put(removed.session)
      if (removed.games.length) await db.matchLogs.bulkPut(removed.games)
    })
  }

  async function endSession(sessionId: string) {
    await db.sessions.update(sessionId, { isActive: false })
  }

  /** Kept for callers written before live queries; reads refresh on their own now. */
  async function refresh(): Promise<void> {}

  return { sessions, matches, loading: data === undefined, refresh, deleteSession, restoreSession, endSession }
}
