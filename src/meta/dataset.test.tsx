// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { db } from '../db/database'
import { NOW, held, pairing, playTournament, seedArchetypeMappings, tenStandings } from './__fixtures__/metaRows'
import { sampleSnapshot } from './__fixtures__/snapshot'
import { useMetaDataset } from './dataset'
import { metaDb } from './db'
import { DEFAULT_FILTERS } from './filters'
import { findCell } from './matrix'
import { ensurePeriodSeed } from './periods'
import { useMetaSnapshot, useMetaSnapshots } from './snapshotQueries'

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  await Promise.all(metaDb.tables.map(t => t.clear()))
  await Promise.all(db.tables.map(t => t.clear()))
  await ensurePeriodSeed()
  await seedArchetypeMappings()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** Inside the default 30-day window. */
const IN = held(playTournament(0, 3))
/** Same period, outside the default 30-day window. */
const OUT = held(playTournament(1, 60))

async function seedTwoTournaments(): Promise<void> {
  await metaDb.tournaments.bulkPut([IN, OUT])
  await metaDb.standings.bulkPut([...tenStandings(IN), ...tenStandings(OUT)])
  // player-01 pilots ext-zeta, player-06 pilots ext-gamma.
  await metaDb.pairings.bulkPut([pairing(IN, 1, 1, 6, 'player1Win'), pairing(OUT, 1, 1, 6, 'player2Win'), pairing(OUT, 2, 6, 1, 'tie')])
}

async function snapshotOfTables(): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  for (const t of db.tables) out[`personal.${t.name}`] = await t.toArray()
  for (const t of metaDb.tables) out[`meta.${t.name}`] = await t.toArray()
  return out
}

describe('useMetaDataset', () => {
  it('matrix covers the filtered tournaments only', async () => {
    await seedTwoTournaments()
    const { result } = renderHook(() => useMetaDataset(DEFAULT_FILTERS))
    await waitFor(() => expect(result.current).toBeDefined())
    const data = result.current!
    expect(data.meta.deduped.map(t => t.id)).toEqual([IN.id])
    expect(data.pairings.map(p => p.tournamentId)).toEqual([IN.id])
    expect(data.standings).toHaveLength(10)
    expect(data.meta.rows.standings).toHaveLength(10)
    expect(data.matrix.tournaments).toBe(1)
    expect(data.matrix.totalPairings).toBe(1)
    expect(findCell(data.matrix.cells, 'ext-zeta', 'ext-gamma')).toEqual({ a: 'ext-zeta', b: 'ext-gamma', W: 1, L: 0, T: 0, n: 1 })
    expect(findCell(data.matrix.cells, 'ext-gamma', 'ext-zeta').L).toBe(1)
    expect(data.matrix.archetypeIds).toEqual(['ext-zeta', 'ext-gamma', 'ext-alpha'])
    expect(data.mappings).toHaveLength(3)
    expect(data.resolve('limitless-play', 'ext-zeta')).toBe('ext-zeta')
    expect(data.now.getTime()).toBe(NOW.getTime())
  })

  it('reads only', async () => {
    await seedTwoTournaments()
    const jobsBefore = await metaDb.syncJobs.count()
    const before = await snapshotOfTables()
    const { result } = renderHook(() => useMetaDataset(DEFAULT_FILTERS))
    await waitFor(() => expect(result.current).toBeDefined())
    expect(await metaDb.syncJobs.count()).toBe(jobsBefore)
    expect(await snapshotOfTables()).toEqual(before)
  })
})

describe('snapshot queries', () => {
  it('lists snapshots newest first and returns null for a missing id', async () => {
    const older = sampleSnapshot({ id: 'snap-old', createdAt: '2026-11-01T12:00:00.000Z' })
    const newer = sampleSnapshot({ id: 'snap-new', createdAt: '2026-11-20T12:00:00.000Z' })
    await db.metaSnapshots.bulkPut([older, newer])

    const list = renderHook(() => useMetaSnapshots())
    await waitFor(() => expect(list.result.current).toBeDefined())
    expect(list.result.current!.map(s => s.id)).toEqual(['snap-new', 'snap-old'])

    const one = renderHook(() => useMetaSnapshot('snap-old'))
    await waitFor(() => expect(one.result.current).toBeDefined())
    expect(one.result.current).toEqual(older)

    const missing = renderHook(() => useMetaSnapshot('nope'))
    await waitFor(() => expect(missing.result.current).toBeNull())
    const none = renderHook(() => useMetaSnapshot(undefined))
    await waitFor(() => expect(none.result.current).toBeNull())
  })
})
