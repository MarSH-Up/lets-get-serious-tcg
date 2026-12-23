import type { Table } from 'dexie'
import { db } from './database'
import { reconcileLegacyLinks } from './reconcile'
import { deepEqual } from './seriesRepo'
import { findDanglingPlanRefs } from './testingPlanRepo'
import { importOfficialDataset } from '../meta/officialImport/importer'
import { OfficialImportError, type OfficialDatasetV1 } from '../meta/officialImport/schema'
import { LARGE_SNAPSHOT_BYTES, snapshotBytes } from '../meta/snapshotShape'
import { mergeReview } from '../ai/reviews/reviewRepo'
import type { RestorePayload } from '../utils/exportBundle'
import type { ArchetypeMapping, MetaSnapshot, SeriesRow, TestingPlan } from '../types'

export interface RestoreResult {
  added: number
  merged: number
  /** Series that point at a testing plan this device does not have. They are kept as they are. */
  danglingPlanRefs: string[]
  /** Official datasets imported again, and those skipped because their tournaments are already on this device. */
  officialImports: { added: number; skipped: number }
  /** Snapshots added by this restore that are larger than 1 MB (each syncs as one record). */
  largeSnapshots: number
}

type RowCounts = Pick<RestoreResult, 'added' | 'merged'>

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

/** A plan's status and its completion date describe one fact, so the backup's status brings its own date. */
function mergePlan(local: TestingPlan, backup: TestingPlan): TestingPlan {
  const merged: TestingPlan = { ...local, ...withoutUndefined(backup) }
  if (backup.status !== undefined && backup.completedAt === undefined) delete merged.completedAt
  return merged
}

/**
 * Only a plan new to this device gets the defaults an older or hand-made file
 * leaves out; a merged plan keeps its local revisions, objectives and origin.
 */
function newPlan(backup: TestingPlan): TestingPlan {
  const defaults: Pick<TestingPlan, 'revisions' | 'skillObjectives' | 'origin'> = {
    revisions: [],
    skillObjectives: [],
    origin: { kind: 'manual' },
  }
  return { ...defaults, ...withoutUndefined(backup) }
}

/** A mapping the player chose is never replaced by an automatic one from a backup. */
function mergeMapping(local: ArchetypeMapping, backup: ArchetypeMapping): ArchetypeMapping {
  if (local.mappedBy === 'user' && backup.mappedBy === 'auto') return local
  return { ...local, ...withoutUndefined(backup) }
}

async function mergeRows<T extends { id: string }>(
  table: Table<T, string>,
  backup: T[],
  combine: (local: T, backup: T) => T = (local, row) => ({ ...local, ...withoutUndefined(row) }),
  added: (backup: T) => T = row => row,
  options: { skipUnchanged?: boolean } = {},
): Promise<RowCounts> {
  const local = await table.bulkGet(backup.map(row => row.id))
  let merged = 0
  const rows = backup.flatMap((row, index) => {
    const existing = local[index]
    if (!existing) return [added(row)]
    merged += 1
    const next = combine(existing, row)
    // Not written again when nothing changed: under sync, a full-row put could override another device's newer edit.
    return options.skipUnchanged === true && deepEqual(next, existing) ? [] : [next]
  })
  await table.bulkPut(rows)
  return { added: backup.length - merged, merged }
}

/**
 * Snapshots are immutable: one already on this device is kept exactly as it is (combine `(local) => local`)
 * and is not even written again, so a restore never produces a sync change for it. Missing ones are added.
 * An id repeated inside the file counts once: the first copy is the one added or matched.
 */
async function addMissingSnapshots(backup: MetaSnapshot[]): Promise<RowCounts & { large: number }> {
  const seen = new Set<string>()
  const unique = backup.filter(row => {
    if (seen.has(row.id)) return false
    seen.add(row.id)
    return true
  })
  const local = await db.metaSnapshots.bulkGet(unique.map(row => row.id))
  const missing = unique.filter((_, index) => !local[index])
  await db.metaSnapshots.bulkAdd(missing)
  return {
    added: missing.length,
    merged: unique.length - missing.length,
    large: missing.filter(row => snapshotBytes(row) > LARGE_SNAPSHOT_BYTES).length,
  }
}

/**
 * Re-imports the official datasets whose tournaments are not on this device.
 * importOfficialDataset refuses (without writing) a dataset whose tournaments
 * are already stored, which is exactly the "present" case.
 */
async function restoreOfficialImports(datasets: OfficialDatasetV1[]): Promise<RestoreResult['officialImports']> {
  const counts = { added: 0, skipped: 0 }
  const now = new Date().toISOString()
  for (const dataset of datasets) {
    try {
      await importOfficialDataset(dataset, now)
      counts.added += 1
    } catch (error) {
      if (!(error instanceof OfficialImportError)) throw error
      counts.skipped += 1
    }
  }
  return counts
}

/**
 * Merges a backup into the database per row: `{ ...local, ...backup }`, so
 * backup fields win and fields it lacks (a newer version id, say) are kept.
 * Missing rows are added and nothing is deleted; an existing meta snapshot is never changed. An AI review on both
 * sides goes through mergeReview (backup fields win, feedback merged per finding by the later `at`) and is not written
 * again when the merge changes nothing; a review the device lacks is added, like any other row (there are no deletion
 * records), even when its game is not on the device (it stays hidden, reachable only by its URL). Links are reconciled after,
 * and series whose plan is missing are kept and reported. Official datasets
 * go to the separate lgs-meta database after the personal transaction.
 */
export async function restoreBundle(payload: RestorePayload): Promise<RestoreResult> {
  const result = await db.transaction(
    'rw',
    [
      db.matchLogs, db.series, db.testingPlans, db.sessions, db.decks, db.deckVersions, db.archetypes,
      db.archetypeMappings, db.competitivePeriods, db.tournamentPeriodOverrides, db.metaSnapshots, db.aiReviews,
    ],
    async () => {
      const snapshots = await addMissingSnapshots(payload.metaSnapshots)
      const parts = [
        await mergeRows(db.matchLogs, payload.matches),
        await mergeRows(db.series, payload.series, mergeSeries),
        await mergeRows(db.testingPlans, payload.testingPlans, mergePlan, newPlan),
        await mergeRows(db.sessions, payload.sessions),
        await mergeRows(db.decks, payload.decks),
        await mergeRows(db.deckVersions, payload.versions),
        await mergeRows(db.archetypes, payload.archetypes),
        await mergeRows(db.archetypeMappings, payload.archetypeMappings, mergeMapping),
        await mergeRows(db.competitivePeriods, payload.competitivePeriods),
        await mergeRows(db.tournamentPeriodOverrides, payload.tournamentPeriodOverrides),
        await mergeRows(db.aiReviews, payload.aiReviews, mergeReview, undefined, { skipUnchanged: true }),
        snapshots,
      ]
      return {
        added: parts.reduce((sum, p) => sum + p.added, 0),
        merged: parts.reduce((sum, p) => sum + p.merged, 0),
        largeSnapshots: snapshots.large,
      }
    },
  )
  await reconcileLegacyLinks()
  const danglingPlanRefs = await findDanglingPlanRefs()
  const officialImports = await restoreOfficialImports(payload.officialImports)
  return { ...result, danglingPlanRefs, officialImports }
}
