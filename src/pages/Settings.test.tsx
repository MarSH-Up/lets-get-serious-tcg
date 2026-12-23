// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Settings from './Settings'
import { db } from '../db/database'
import { sampleSnapshot } from '../meta/__fixtures__/snapshot'
import { resetCardKnowledgeCache } from '../cards/load'
import { sampleReview } from '../ai/reviews/__fixtures__/review'
import type { MatchLog, SeriesRow } from '../types'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
// AI review is paused in the app; these tests keep covering its section with the flag off.
vi.mock('@/constants/features', () => ({ AI_REVIEW_PAUSED: false }))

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
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.sessions.clear(), db.metaSnapshots.clear(), db.aiReviews.clear()])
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

  it('says it deletes saved meta snapshots and points to the full export before continuing', async () => {
    render(<MemoryRouter><Settings /></MemoryRouter>)
    expect(screen.getByText(/sessions, matches, decks, versions, saved meta snapshots/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Clear all data' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('All saved meta snapshots')).toBeTruthy()
    expect(within(dialog).getByText('Download the full export (JSON) before continuing.')).toBeTruthy()
    expect(within(dialog).queryByText(/CSV/)).toBeNull()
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

describe('Clear all data and AI reviews', () => {
  it('Clear all data also removes AI reviews', async () => {
    await db.matchLogs.put(game)
    await db.aiReviews.put(sampleReview({ gameId: 'g1' }))
    await db.aiReviews.put(sampleReview({ id: 'orphan', gameId: 'gone', inputHash: 'other' }))
    render(<MemoryRouter><Settings /></MemoryRouter>)

    expect(screen.getByText(/saved meta snapshots and AI reviews/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear all data' }))
    expect(within(await screen.findByRole('dialog')).getByText('All AI reviews and their feedback')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Delete everything' }))

    await waitFor(async () => expect(await db.matchLogs.count()).toBe(0))
    expect(await db.aiReviews.count()).toBe(0)
  })
})

describe('Card data section', () => {
  it('Settings shows the Card data section', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    render(<MemoryRouter><Settings /></MemoryRouter>)

    expect(screen.getByText('Card data')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Check card data' })).toBeTruthy()
    const cardDataCalls = fetchSpy.mock.calls.filter(([input]) => String(input).includes('card-knowledge'))
    expect(cardDataCalls).toHaveLength(0)
    fetchSpy.mockRestore()
  })

  it('shows a clear message when the card data file is absent (the SPA rewrite answers 200 with HTML)', async () => {
    resetCardKnowledgeCache()
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('<!doctype html><html><body>app</body></html>', { status: 200 }))
    render(<MemoryRouter><Settings /></MemoryRouter>)

    fireEvent.click(screen.getByRole('button', { name: 'Check card data' }))

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Card data is missing or unreadable on this build')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    const cardDataCalls = fetchSpy.mock.calls.filter(([input]) => String(input).includes('/cards/card-knowledge.v1.json'))
    expect(cardDataCalls).toHaveLength(1)
    fetchSpy.mockRestore()
    resetCardKnowledgeCache()
  })
})

describe('AI review section', () => {
  it('Settings shows the AI review section', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<!doctype html>', { status: 200 }))
    render(<MemoryRouter><Settings /></MemoryRouter>)

    expect(screen.getByRole('heading', { name: 'AI review' })).toBeTruthy()
    expect(screen.queryByLabelText(/api key/i)).toBeNull()
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    const calls = fetchSpy.mock.calls.map(([input]) => String(input))
    expect(calls.every(url => url.startsWith('/api/ai/status'))).toBe(true)
    fetchSpy.mockRestore()
  })
})
