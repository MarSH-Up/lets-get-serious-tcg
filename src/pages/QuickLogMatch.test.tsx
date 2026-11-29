// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import QuickLogMatch from './QuickLogMatch'
import { db } from '../db/database'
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
vi.mock('../hooks/useIsDesktop', () => ({ useIsDesktop: () => true }))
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
    type: 'league_cup',
    location: 'store',
    sessionDate: '2026-08-18',
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    bestOf,
    isActive: true,
    createdAt: '2026-08-18T09:00:00.000Z',
  }
}

async function start(bestOf: 1 | 3) {
  const s = session(bestOf)
  await db.sessions.add(s)
  active.current = { activeSession: s, activeDeck: DECK, activeVersion: VERSION }
  render(<MemoryRouter><QuickLogMatch /></MemoryRouter>)
  fireEvent.change(screen.getByPlaceholderText('Opponent deck name'), { target: { value: 'Gardevoir ex' } })
}

function chooseSetupAndBrick() {
  fireEvent.click(screen.getAllByRole('button', { name: '4' })[0])
  fireEvent.click(screen.getAllByRole('button', { name: 'None' })[0])
}

beforeEach(async () => {
  navigate.mockClear()
  toast.success.mockClear()
  toast.error.mockClear()
  await db.open()
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.sessions.clear()])
})

afterEach(cleanup)

describe('Quick log', () => {
  it('writes assessmentScope series', async () => {
    await start(3)
    fireEvent.click(screen.getAllByRole('button', { name: 'WIN' })[0])
    fireEvent.click(screen.getAllByRole('button', { name: 'FIRST' })[0])
    fireEvent.click(screen.getAllByRole('button', { name: 'WIN' })[1])
    fireEvent.click(screen.getAllByRole('button', { name: 'SECOND' })[1])
    chooseSetupAndBrick()

    fireEvent.click(screen.getByText('Save match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/'))
    const rows = await db.series.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ end: 'decided', assessmentScope: 'series', bestOf: 3 })
    const games = await db.matchLogs.toArray()
    expect(games).toHaveLength(2)
    expect(games.every(g => g.seriesId === rows[0].id && g.setupQuality === 4)).toBe(true)
  })

  it('saves a BO1 win as a decided series of one', async () => {
    await start(1)
    fireEvent.click(screen.getByText('Win'))
    fireEvent.click(screen.getByText('Went first'))
    chooseSetupAndBrick()

    fireEvent.click(screen.getByText('Save match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/'))
    const rows = await db.series.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ end: 'decided', bestOf: 1 })
    expect(await db.matchLogs.count()).toBe(1)
  })

  it('asks how a BO1 tie ended', async () => {
    await start(1)
    fireEvent.click(screen.getByText('Tie'))
    fireEvent.click(screen.getByText('Went first'))
    chooseSetupAndBrick()

    fireEvent.click(screen.getByText('Save match'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Choose how the match ended'))
    expect(await db.series.count()).toBe(0)

    fireEvent.click(screen.getByRole('radio', { name: 'Ended by time' }))
    expect(screen.getByText('Primary cause')).toBeTruthy()
  })
})
