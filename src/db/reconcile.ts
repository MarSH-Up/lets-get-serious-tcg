import { cloudEnabled, db, type PokemonTrackerDB } from './database'
import { backfillSeriesIds } from '../utils/series'
import type { MatchLog, Session } from '../types'

export interface ReconcileReport {
  linked: number
  stillUnknown: number
  seriesIdsFilled: number
}

const BATCH_SIZE = 200
const DEBOUNCE_MS = 1000

function linkPatch(log: MatchLog, session: Session | undefined): Partial<MatchLog> {
  if (!session) return {}
  const patch: Partial<MatchLog> = {}
  if (log.myDeckId === undefined && session.myDeckId) patch.myDeckId = session.myDeckId
  if (log.myDeckVersionId === undefined && session.myDeckVersionId) {
    patch.myDeckVersionId = session.myDeckVersionId
  }
  return patch
}

async function reconcileBatch(target: PokemonTrackerDB, ids: string[]): Promise<ReconcileReport> {
  return target.transaction('rw', target.matchLogs, target.sessions, async () => {
    const logs = (await target.matchLogs.bulkGet(ids)).filter((l): l is MatchLog => !!l)
    const sessionIds = [...new Set(logs.map(l => l.sessionId))]
    const sessions = await target.sessions.bulkGet(sessionIds)
    const sessionById = new Map(sessions.filter((s): s is Session => !!s).map(s => [s.id, s]))

    const report: ReconcileReport = { linked: 0, stillUnknown: 0, seriesIdsFilled: 0 }
    for (const log of logs) {
      const patch = linkPatch(log, sessionById.get(log.sessionId))
      if (Object.keys(patch).length > 0) {
        await target.matchLogs.update(log.id, patch)
        report.linked += 1
      } else if (log.myDeckVersionId === undefined) {
        report.stillUnknown += 1
      }
    }
    return report
  })
}

async function fillSeriesIds(target: PokemonTrackerDB): Promise<number> {
  const assignments = backfillSeriesIds(await target.matchLogs.toArray())

  let filled = 0
  for (let i = 0; i < assignments.length; i += BATCH_SIZE) {
    const chunk = assignments.slice(i, i + BATCH_SIZE)
    filled += await target.transaction('rw', target.matchLogs, async () => {
      const current = await target.matchLogs.bulkGet(chunk.map(a => a.id))
      let written = 0
      for (const [index, row] of current.entries()) {
        if (!row || row.seriesId !== undefined) continue
        await target.matchLogs.update(row.id, { seriesId: chunk[index].seriesId })
        written += 1
      }
      return written
    })
  }
  return filled
}

/**
 * Fills deck and version ids on logs that predate them, using only the session
 * the log belongs to. Never matches by name or label, never overwrites a value
 * that is already set, so it is safe to run repeatedly and after every sync.
 */
export async function reconcileLegacyLinks(target: PokemonTrackerDB = db): Promise<ReconcileReport> {
  const seriesIdsFilled = await fillSeriesIds(target)
  const ids = (await target.matchLogs.toCollection().primaryKeys()) as string[]

  const report: ReconcileReport = { linked: 0, stillUnknown: 0, seriesIdsFilled }
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const batch = await reconcileBatch(target, ids.slice(i, i + BATCH_SIZE))
    report.linked += batch.linked
    report.stillUnknown += batch.stillUnknown
  }
  return report
}

/**
 * Runs the reconciliation once, then again each time Dexie Cloud finishes a sync
 * so rows pulled from another device get linked too. Returns an unsubscribe.
 */
export function startReconciliation(): () => void {
  let running = false
  let rerun = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const run = async (): Promise<void> => {
    if (running) {
      rerun = true
      return
    }
    running = true
    try {
      do {
        rerun = false
        await reconcileLegacyLinks()
      } while (rerun)
    } catch {
      // Reconciliation is best effort; the next sync or launch retries it.
    } finally {
      running = false
    }
  }

  void run()

  if (!cloudEnabled) return () => undefined

  let wasInSync = false
  const subscription = db.cloud.syncState.subscribe((state) => {
    const inSync = state.phase === 'in-sync'
    if (inSync && !wasInSync) {
      clearTimeout(timer)
      timer = setTimeout(() => void run(), DEBOUNCE_MS)
    }
    wasInSync = inSync
  })

  return () => {
    clearTimeout(timer)
    subscription.unsubscribe()
  }
}
