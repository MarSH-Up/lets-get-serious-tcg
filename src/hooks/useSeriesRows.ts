import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'
import type { SeriesRow } from '../types'

/**
 * Live series rows, scoped like useMatches: one session's rows when a session
 * id is given, every row otherwise. Undefined while loading, so a caller never
 * computes figures from an empty list that is really "not read yet".
 */
export function useSeriesRows(sessionId?: string): SeriesRow[] | undefined {
  return useLiveQuery(
    () => (sessionId ? db.series.where('sessionId').equals(sessionId).toArray() : db.series.toArray()),
    [sessionId],
  )
}
