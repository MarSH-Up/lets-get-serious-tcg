import type { MetaSnapshot, TestingPlan } from '../types'
import { db } from './database'
import { SNAPSHOT_NAME_MAX } from '../meta/snapshotShape'


export class SnapshotInUseError extends Error {
  readonly planNames: string[]

  constructor(planNames: string[]) {
    super(`Used by: ${planNames.join(', ')}. Delete or change those plans first.`)
    this.name = 'SnapshotInUseError'
    this.planNames = planNames
  }
}

function usesSnapshot(plan: TestingPlan, id: string): boolean {
  return plan.origin.kind === 'meta' && plan.origin.snapshotId === id
}

/** Saves a new snapshot. Snapshots are immutable: an existing id is refused, never replaced. */
export async function saveSnapshot(s: MetaSnapshot): Promise<void> {
  const name = s.name.trim()
  if (name.length === 0) throw new Error('A snapshot needs a name.')
  if (name.length > SNAPSHOT_NAME_MAX) throw new Error(`A snapshot name is at most ${SNAPSHOT_NAME_MAX} characters.`)
  await db.transaction('rw', db.metaSnapshots, async () => {
    if (await db.metaSnapshots.get(s.id)) throw new Error('This snapshot already exists and cannot be changed.')
    await db.metaSnapshots.add({ ...s, name })
  })
}

export async function plansUsingSnapshot(id: string): Promise<TestingPlan[]> {
  return db.testingPlans.filter(plan => usesSnapshot(plan, id)).toArray()
}

/** Deletes a snapshot unless a plan was made from it; the check and the delete share one transaction. */
export async function deleteSnapshot(id: string): Promise<void> {
  await db.transaction('rw', [db.metaSnapshots, db.testingPlans], async () => {
    const plans = await db.testingPlans.filter(plan => usesSnapshot(plan, id)).toArray()
    if (plans.length > 0) throw new SnapshotInUseError(plans.map(p => p.name))
    await db.metaSnapshots.delete(id)
  })
}
