import type Dexie from 'dexie'
import type { MatchLog } from '../types'
import { backfillSeriesIds } from '../utils/series'

/**
 * Every schema version, in one place so the app database and the migration
 * tests declare exactly the same thing. v4, v5, v6 and v7 carry no upgrade function: with
 * Dexie Cloud, rows are never rewritten during a schema upgrade. Missing links
 * are filled afterwards by the idempotent reconciliation instead.
 */
export function applySchema(db: Dexie): void {
  db.version(1).stores({
    sessions: '&id, isActive, createdAt',
    decks: '&id, name, createdAt',
    deckVersions: '&id, deckId, createdAt',
    matchLogs: '&id, sessionId, createdAt, result',
  })
  db.version(2).stores({
    archetypes: '&id, name, source',
  })
  // Series grouping: infer seriesId for logs written before the field existed.
  db.version(3)
    .stores({
      matchLogs: '&id, sessionId, createdAt, result, seriesId',
    })
    .upgrade(async (tx) => {
      const table = tx.table<MatchLog>('matchLogs')
      const all = await table.toArray()
      for (const { id, seriesId } of backfillSeriesIds(all)) {
        await table.update(id, { seriesId })
      }
    })
  db.version(4).stores({
    matchLogs: '&id, sessionId, createdAt, result, seriesId, myDeckVersionId',
    series: '&id, sessionId, myDeckVersionId, createdAt',
  })
  db.version(5).stores({
    testingPlans: '&id, status, deckVersionId, createdAt',
    series: '&id, sessionId, myDeckVersionId, createdAt, testingPlanId',
  })
  db.version(6).stores({
    archetypeMappings: '&id, archetypeId, provider',
    competitivePeriods: '&id, effectiveFrom',
    tournamentPeriodOverrides: '&id, tournamentId',
  })
  db.version(7).stores({
    metaSnapshots: '&id, createdAt',
  })
  // AI reviews (M6): additive table only, no upgrade function.
  db.version(8).stores({
    aiReviews: '&id, gameId, seriesId, inputHash, createdAt',
  })
}
