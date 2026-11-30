// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Settings from './Settings'
import { db } from '../db/database'
import { sampleSnapshot } from '../meta/__fixtures__/snapshot'
import type { MatchLog, SeriesRow } from '../types'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const context = {
  sessionId: 's1', sessionDate: '2026-08-18', sessionType: 'league' as const, location: 'store',
  myDeck: 'Dragapult', myDeckVersion: 'v1.0.0', bestOf: 1 as const,
  opponentDeck: 'Gardevoir ex', opponentDeckConfidence: 'certain' as const, primaryCause: '',
}

const row: SeriesRow = {
  id: 'r1', sessionId: 's1', bestOf: 1, verification: 'verified', end: 'decided', context,
  createdAt: '2026-08-18T10:00:00.000Z', updatedAt: '2026-08-18T10:00:00.000Z',
}

const game: MatchLog = {
  ...context, id: 'g1', seriesId: 'r1', result: 'win', firstOrSecond: 'first',
  setupQuality: 3, brickLevel: 'none', createdAt: '2026-08-18T10:00:00.000Z',
}

beforeEach(async () => {
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.sessions.clear(), db.metaSnapshots.clear()])
})
afterEach(cleanup)

describe('Clear all data', () => {
  it('removes series rows along with the games, so no orphan match is left behind', async () => {
    await db.series.put(row)
    await db.matchLogs.put(game)
    render(<MemoryRouter><Settings /></MemoryRouter>)

    fireEvent.click(screen.getByRole('button', { name: 'Clear all data' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete everything' }))

    await waitFor(async () => expect(await db.matchLogs.count()).toBe(0))
    expect(await db.series.count()).toBe(0)
  })

  it('removes saved meta snapshots too', async () => {
    await db.metaSnapshots.put(sampleSnapshot())
    await db.matchLogs.put(game)
    render(<MemoryRouter><Settings /></MemoryRouter>)

    fireEvent.click(screen.getByRole('button', { name: 'Clear all data' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete everything' }))

    await waitFor(async () => expect(await db.matchLogs.count()).toBe(0))
    expect(await db.metaSnapshots.count()).toBe(0)
  })
})
