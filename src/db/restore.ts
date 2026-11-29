import type { Table } from 'dexie'
import { db } from './database'
import { reconcileLegacyLinks } from './reconcile'
import type { RestorePayload } from '../utils/exportBundle'
import type { SeriesRow } from '../types'

export interface RestoreResult {
  added: number
  merged: number
}

/** Fields the backup does not carry stay as they are locally. */
function withoutUndefined<T extends object>(row: T): T {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as T
}

/**
 * verification, end and resultOverride describe one fact ("verified rows always
 * have an end, legacy_assumed rows never do"), so they travel together: when the
 * backup states a verification, its end and override replace the local ones.
 */
function mergeSeries(local: SeriesRow, backup: SeriesRow): SeriesRow {
  const merged: SeriesRow = { ...local, ...withoutUndefined(backup) }
  if (backup.verification === undefined) return merged
  if (backup.end === undefined) delete merged.end
  if (backup.resultOverride === undefined) delete merged.resultOverride
  return merged
}

async function mergeRows<T extends { id: string }>(
  table: Table<T, string>,
  backup: T[],
  combine: (local: T, backup: T) => T = (local, row) => ({ ...local, ...withoutUndefined(row) }),
): Promise<RestoreResult> {
  const local = await table.bulkGet(backup.map(row => row.id))
  let merged = 0
  const rows = backup.map((row, index) => {
    const existing = local[index]
    if (!existing) return row
    merged += 1
    return combine(existing, row)
  })
  await table.bulkPut(rows)
  return { added: backup.length - merged, merged }
}

/**
 * Merges a backup into the database per row: `{ ...local, ...backup }`, so
 * backup fields win and fields it lacks (a newer version id, say) are kept.
 * Missing rows are added and nothing is deleted. Links are reconciled after.
 */
export async function restoreBundle(payload: RestorePayload): Promise<RestoreResult> {
  const result = await db.transaction(
    'rw',
    [db.matchLogs, db.series, db.sessions, db.decks, db.deckVersions, db.archetypes],
    async () => {
      const parts = [
        await mergeRows(db.matchLogs, payload.matches),
        await mergeRows(db.series, payload.series, mergeSeries),
        await mergeRows(db.sessions, payload.sessions),
        await mergeRows(db.decks, payload.decks),
        await mergeRows(db.deckVersions, payload.versions),
        await mergeRows(db.archetypes, payload.archetypes),
      ]
      return {
        added: parts.reduce((sum, p) => sum + p.added, 0),
        merged: parts.reduce((sum, p) => sum + p.merged, 0),
      }
    },
  )
  await reconcileLegacyLinks()
  return result
}
