// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import MatchHistory from './MatchHistory'
import { db } from '../db/database'
import type { MatchLog } from '../types'

/**
 * Guards the reason the hooks use live queries: a match that arrives from
 * another device through cloud sync lands straight in the database, with no
 * React code involved. If the UI only read once on mount, it would keep
 * showing stale data until the user navigated away and back.
 *
 * These tests use the real useMatches against a real (in-memory) database.
 */

beforeAll(() => {
  // jsdom has no matchMedia, which useIsDesktop reads.
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

let n = 0
function game(overrides: Partial<MatchLog> = {}): MatchLog {
  n += 1
  return {
    id: `live${n}`,
    seriesId: `live-series-${n}`,
    sessionId: 's1',
    sessionDate: '2026-08-24',
    sessionType: 'online',
    location: 'from another device',
    myDeck: 'Gardevoir ex',
    myDeckVersion: 'v1.1.0',
    bestOf: 1,
    opponentDeck: 'Terapagos ex',
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 5,
    brickLevel: 'none',
    primaryCause: '',
    createdAt: `2026-08-24T10:0${n}:00.000Z`,
    ...overrides,
  }
}

beforeEach(async () => {
  n = 0
  await db.matchLogs.clear()
})
afterEach(cleanup)

function renderHistory() {
  return render(<MemoryRouter><MatchHistory /></MemoryRouter>)
}

describe('History reacting to data arriving from another device', () => {
  it('shows a match written to the database after the page rendered', async () => {
    renderHistory()
    await waitFor(() => expect(screen.getByText('No matches yet')).toBeTruthy())

    // No navigation, no remount: this is a sync push landing in the table.
    await db.matchLogs.put(game({ opponentDeck: 'Terapagos ex' }))

    await waitFor(() => expect(screen.getByText('Terapagos ex')).toBeTruthy())
    expect(screen.queryByText('No matches yet')).toBeNull()
  })

  it('updates the totals as more matches arrive', async () => {
    await db.matchLogs.put(game())
    renderHistory()
    await waitFor(() => expect(screen.getByText(/1 matches · 1 games/)).toBeTruthy())

    await db.matchLogs.put(game({ opponentDeck: 'Charizard ex' }))

    await waitFor(() => expect(screen.getByText(/2 matches · 2 games/)).toBeTruthy())
    expect(screen.getByText('Charizard ex')).toBeTruthy()
  })

  it('drops a match that was deleted on another device', async () => {
    const doomed = game({ opponentDeck: 'Miraidon ex' })
    await db.matchLogs.put(doomed)
    renderHistory()
    await waitFor(() => expect(screen.getByText('Miraidon ex')).toBeTruthy())

    await db.matchLogs.delete(doomed.id)

    await waitFor(() => expect(screen.queryByText('Miraidon ex')).toBeNull())
  })

  it('regroups a best-of-three as its later games arrive', async () => {
    await db.matchLogs.put(game({ seriesId: 'bo3', gameNumber: 1, bestOf: 3, result: 'win' }))
    renderHistory()
    await waitFor(() => expect(screen.getByText(/1 matches · 1 games/)).toBeTruthy())

    await db.matchLogs.put(game({ seriesId: 'bo3', gameNumber: 2, bestOf: 3, result: 'loss' }))
    await db.matchLogs.put(game({ seriesId: 'bo3', gameNumber: 3, bestOf: 3, result: 'win' }))

    // Still one match, now three games, showing the series record.
    await waitFor(() => expect(screen.getByText(/1 matches · 3 games/)).toBeTruthy())
    expect(screen.getByText('2–1')).toBeTruthy()
  })
})
