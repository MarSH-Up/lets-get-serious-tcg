import { beforeEach, describe, expect, it } from 'vitest'
import 'fake-indexeddb/auto'
import { sampleSnapshot } from '../meta/__fixtures__/snapshot'
import type { TestingPlan } from '../types'
import { db } from './database'
import { SnapshotInUseError, deleteSnapshot, plansUsingSnapshot, saveSnapshot } from './snapshotRepo'

function metaPlan(id: string, name: string, snapshotId: string): TestingPlan {
  const snapshot = sampleSnapshot({ id: snapshotId })
  return {
    id,
    name,
    deckId: 'd1',
    deckVersionId: 'v1',
    deckName: 'Deck',
    versionLabel: 'v1',
    hypothesis: 'h',
    format: 'mixed',
    targets: [],
    status: 'active',
    skillObjectives: [],
    origin: {
      kind: 'meta',
      snapshotId,
      strategy: 'share',
      params: { budget: 10, topN: null, minShare: 0, minPerTarget: 1, allocation: [] },
      methodology: snapshot.methodology,
    },
    revisions: [],
    createdAt: '2026-11-29T12:00:00.000Z',
    updatedAt: '2026-11-29T12:00:00.000Z',
  }
}

function manualPlan(id: string): TestingPlan {
  return { ...metaPlan(id, 'Manual plan', 'snap-1'), origin: { kind: 'manual' } }
}

beforeEach(async () => {
  await db.open()
  await Promise.all([db.metaSnapshots.clear(), db.testingPlans.clear()])
})

describe('saveSnapshot', () => {
  it('stores the snapshot as given with a trimmed name', async () => {
    const snapshot = sampleSnapshot({ name: '  Weekly meta  ' })
    await saveSnapshot(snapshot)
    expect(await db.metaSnapshots.get('snap-1')).toEqual({ ...snapshot, name: 'Weekly meta' })
  })

  it('save refuses an existing id', async () => {
    await saveSnapshot(sampleSnapshot())
    await expect(saveSnapshot(sampleSnapshot({ name: 'Other' }))).rejects.toThrow(/already exists/)
    expect((await db.metaSnapshots.get('snap-1'))?.name).toBe('Sample snapshot')
    expect(await db.metaSnapshots.count()).toBe(1)
  })

  it('empty name refused', async () => {
    await expect(saveSnapshot(sampleSnapshot({ name: '   ' }))).rejects.toThrow(/name/i)
    expect(await db.metaSnapshots.count()).toBe(0)
  })

  it('a name over 80 characters is refused and 80 is kept', async () => {
    await expect(saveSnapshot(sampleSnapshot({ name: 'x'.repeat(81) }))).rejects.toThrow(/80/)
    await saveSnapshot(sampleSnapshot({ name: 'x'.repeat(80) }))
    expect((await db.metaSnapshots.get('snap-1'))?.name).toHaveLength(80)
  })
})

describe('deleteSnapshot', () => {
  it('delete refuses while a plan uses it and names the plan', async () => {
    await saveSnapshot(sampleSnapshot())
    await db.testingPlans.bulkPut([metaPlan('p1', 'Gardevoir block', 'snap-1'), manualPlan('p2'), metaPlan('p3', 'Other snapshot', 'snap-2')])
    const error = await deleteSnapshot('snap-1').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(SnapshotInUseError)
    expect((error as SnapshotInUseError).planNames).toEqual(['Gardevoir block'])
    expect((error as SnapshotInUseError).message).toBe('Used by: Gardevoir block. Delete or change those plans first.')
    expect(await db.metaSnapshots.get('snap-1')).toBeDefined()
    expect((await plansUsingSnapshot('snap-1')).map(p => p.id)).toEqual(['p1'])
  })

  it('delete succeeds after the plan is deleted', async () => {
    await saveSnapshot(sampleSnapshot())
    await db.testingPlans.put(metaPlan('p1', 'Gardevoir block', 'snap-1'))
    await expect(deleteSnapshot('snap-1')).rejects.toBeInstanceOf(SnapshotInUseError)
    await db.testingPlans.delete('p1')
    await deleteSnapshot('snap-1')
    expect(await db.metaSnapshots.get('snap-1')).toBeUndefined()
  })

  it('manual plans do not block a delete', async () => {
    await saveSnapshot(sampleSnapshot())
    await db.testingPlans.put(manualPlan('p2'))
    await deleteSnapshot('snap-1')
    expect(await db.metaSnapshots.count()).toBe(0)
    expect(await plansUsingSnapshot('snap-1')).toEqual([])
  })
})
