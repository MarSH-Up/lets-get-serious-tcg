import { useLiveQuery } from 'dexie-react-hooks'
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

  // Writes go through the series repository (src/db/seriesRepo.ts), never straight to the tables.

  /** Deletes the series row and every game in one transaction; pass the result to `undo`. */
  async function deleteSeries(seriesId: string): Promise<Mutation> {
    return deleteSeriesTx(seriesId)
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
    deleteSeries,
    undo,
    getMatch,
    getAllMatches,
    knownOpponentDecks,
    refresh,
  }
}
