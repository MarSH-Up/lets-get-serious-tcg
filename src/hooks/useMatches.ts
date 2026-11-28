import { useLiveQuery } from 'dexie-react-hooks'
import { v4 as uuidv4 } from 'uuid'
import { db } from '../db/database'
import { deleteSeries as deleteSeriesTx, undo, type Mutation } from '../db/seriesRepo'
import type { MatchLog } from '../types'

/**
 * Live view of the match log. Reads through useLiveQuery so the UI re-renders
 * whenever the table changes — including changes that arrive from another
 * device through cloud sync, which a one-shot read would never notice.
 */
export function useMatches(sessionId?: string) {
  const matches = useLiveQuery(
    () =>
      sessionId
        ? db.matchLogs.where('sessionId').equals(sessionId).reverse().sortBy('createdAt')
        : db.matchLogs.orderBy('createdAt').reverse().toArray(),
    [sessionId],
  )

  const rows = matches ?? []
  const loading = matches === undefined

  // Every log belongs to a series; BO3 callers pass a shared id, BO1 gets its own.
  async function createMatch(data: Omit<MatchLog, 'id' | 'createdAt'>): Promise<MatchLog> {
    const match: MatchLog = {
      ...data,
      id: uuidv4(),
      seriesId: data.seriesId ?? uuidv4(),
      createdAt: new Date().toISOString(),
    }
    await db.matchLogs.add(match)
    return match
  }

  function newSeriesId(): string {
    return uuidv4()
  }

  async function updateMatch(id: string, data: Partial<Omit<MatchLog, 'id' | 'createdAt'>>) {
    await db.matchLogs.update(id, data)
  }

  /** Returns the deleted row so the caller can offer an undo. */
  async function deleteMatch(id: string): Promise<MatchLog | undefined> {
    const removed = await db.matchLogs.get(id)
    await db.matchLogs.delete(id)
    return removed
  }

  /** Deletes the series row and every game in one transaction; pass the result to `undo`. */
  async function deleteSeries(seriesId: string): Promise<Mutation> {
    return deleteSeriesTx(seriesId)
  }

  /** Puts a single deleted log back. Series deletes use `undo` instead. */
  async function restoreMatches(rows: MatchLog[]) {
    if (rows.length === 0) return
    await db.matchLogs.bulkPut(rows)
  }

  async function getMatch(id: string): Promise<MatchLog | undefined> {
    return db.matchLogs.get(id)
  }

  async function getAllMatches(): Promise<MatchLog[]> {
    return db.matchLogs.orderBy('createdAt').reverse().toArray()
  }

  function knownOpponentDecks(): string[] {
    const seen = new Set<string>()
    rows.forEach((m) => seen.add(m.opponentDeck))
    return Array.from(seen).sort()
  }

  /** Kept for callers written before live queries; reads refresh on their own now. */
  async function refresh(): Promise<void> {}

  return {
    matches: rows,
    loading,
    createMatch,
    updateMatch,
    deleteMatch,
    deleteSeries,
    undo,
    restoreMatches,
    newSeriesId,
    getMatch,
    getAllMatches,
    knownOpponentDecks,
    refresh,
  }
}
