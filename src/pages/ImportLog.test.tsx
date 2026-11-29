// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ImportLog from './ImportLog'
import { db } from '../db/database'
import { SAMPLE_GAME_LOG } from '../utils/__fixtures__/sampleGameLog'
import type { Deck, DeckVersion, Session } from '../types'

const { navigate, toast, active } = vi.hoisted(() => ({
  navigate: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  active: {
    current: { activeSession: null, activeDeck: null, activeVersion: null } as {
      activeSession: Session | null
      activeDeck: Deck | null
      activeVersion: DeckVersion | null
    },
  },
}))

vi.mock('sonner', () => ({ toast }))
vi.mock('../hooks/useArchetypes', () => ({
  useArchetypes: () => ({
    archetypes: [],
    loading: false,
    refresh: vi.fn(),
    addCustomArchetype: vi.fn(),
    getArchetype: () => undefined,
  }),
}))
vi.mock('../store/useActiveSession', () => ({ useActiveSession: () => active.current }))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => navigate }
})

const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
const VERSION: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' }
function session(bestOf: 1 | 3): Session {
  return {
    id: 's1',
    type: 'online',
    location: 'PTCG Live',
    sessionDate: '2026-08-18',
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    bestOf,
    isActive: true,
    createdAt: '2026-08-18T09:00:00.000Z',
  }
}

async function pasteLog(bestOf: 1 | 3) {
  const s = session(bestOf)
  await db.sessions.add(s)
  active.current = { activeSession: s, activeDeck: DECK, activeVersion: VERSION }
  render(<MemoryRouter><ImportLog /></MemoryRouter>)
  fireEvent.change(screen.getByPlaceholderText(/Paste one game log/), { target: { value: SAMPLE_GAME_LOG } })
  fireEvent.change(screen.getByPlaceholderText('Opponent deck name'), { target: { value: 'Mega Scrafty ex' } })
  fireEvent.click(screen.getByRole('button', { name: '3' }))
  fireEvent.click(screen.getByRole('button', { name: 'none' }))
}

beforeEach(async () => {
  navigate.mockClear()
  toast.error.mockClear()
  localStorage.setItem('ptcg_live_username', 'PlayerOne')
  await db.open()
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.sessions.clear()])
})

afterEach(cleanup)

describe('Importing a PTCG Live log', () => {
  it('writes one row per import', async () => {
    await pasteLog(1)

    fireEvent.click(screen.getByText('Review and save'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))
    const rows = await db.series.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ end: 'decided', bestOf: 1, assessmentScope: 'game' })
    const games = await db.matchLogs.toArray()
    expect(games).toHaveLength(1)
    expect(games[0].seriesId).toBe(rows[0].id)
    expect(games[0].gameLog).toBe(SAMPLE_GAME_LOG.trim())
    expect(games[0].result).toBe('win')
  })

  it('asks how the match ended when one game does not decide a best of three', async () => {
    await pasteLog(3)

    fireEvent.click(screen.getByText('Review and save'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Choose how the match ended'))
    expect(await db.series.count()).toBe(0)

    fireEvent.click(screen.getByRole('radio', { name: 'Ended by time' }))
    fireEvent.click(screen.getByText('Review and save'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))
    const [row] = await db.series.toArray()
    expect(row).toMatchObject({ end: 'time', bestOf: 3 })
  })
})
