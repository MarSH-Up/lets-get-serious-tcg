// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import FullLogMatch from './FullLogMatch'
import { db } from '../db/database'
import type { Archetype, Deck, DeckVersion, MatchLog, Session, TestingPlan } from '../types'

/** The Full log edit screen on a phone: the delete confirm in the footer must be touch sized. */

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

const ARCHETYPES: Archetype[] = [
  { id: 'gardevoir', name: 'Gardevoir ex', icons: [], source: 'seed', updatedAt: '2026-08-01T00:00:00.000Z' },
]

vi.mock('sonner', () => ({ toast }))
vi.mock('../hooks/useIsDesktop', () => ({ useIsDesktop: () => false }))
vi.mock('../hooks/useArchetypes', () => ({
  useArchetypes: () => ({
    archetypes: ARCHETYPES, loading: false, refresh: vi.fn(), addCustomArchetype: vi.fn(),
    getArchetype: (id?: string) => ARCHETYPES.find(a => a.id === id),
  }),
}))
vi.mock('../store/useActiveSession', () => ({ useActiveSession: () => active.current }))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => navigate }
})

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = () => {}
  window.HTMLElement.prototype.hasPointerCapture = () => false
  window.HTMLElement.prototype.releasePointerCapture = () => {}
})

const OLD_LOG: MatchLog = {
  id: 'old-log', seriesId: 'old-series', sessionId: 'session-from-june', sessionDate: '2026-06-01',
  sessionType: 'regional', location: 'Buenos Aires Regional', myDeck: 'Charizard ex', myDeckVersion: 'v2.1.0',
  bestOf: 1, opponentDeck: 'Gardevoir ex', opponentDeckConfidence: 'certain', result: 'loss',
  firstOrSecond: 'second', setupQuality: 2, brickLevel: 'moderate', primaryCause: 'setup_brick',
  avoidableLoss: false, createdAt: '2026-06-01T14:00:00.000Z',
}

beforeEach(async () => {
  active.current = { activeSession: null, activeDeck: null, activeVersion: null }
  navigate.mockClear()
  await db.open()
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.sessions.clear(), db.testingPlans.clear()])
  await db.matchLogs.add(OLD_LOG)
})
afterEach(cleanup)

describe('Full log delete on a phone (Y6)', () => {
  it('gives Delete log, Cancel and Delete 40 px targets, separated and wrapping', async () => {
    render(
      <MemoryRouter initialEntries={['/history/old-log/edit']}>
        <Routes><Route path="/history/:id/edit" element={<FullLogMatch />} /></Routes>
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByDisplayValue('Gardevoir ex')).toBeTruthy())

    expect(screen.getByRole('button', { name: 'Delete log' }).style.minHeight).toBe('40px')
    fireEvent.click(screen.getByRole('button', { name: 'Delete log' }))

    // The page footer has its own Cancel, so find the confirm row by its question.
    const row = screen.getByText('Delete this game permanently?').parentElement as HTMLElement
    const cancel = within(row).getByRole('button', { name: 'Cancel' })
    const confirm = within(row).getByRole('button', { name: 'Delete' })
    expect(cancel.style.minHeight).toBe('40px')
    expect(confirm.style.minHeight).toBe('40px')
    expect(row.className).toContain('flex-wrap')
    expect(row.className).toMatch(/gap-(2|3|4)/)
  })
})

describe('Full log into a testing plan on a phone', () => {
  const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
  const VERSION: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' }
  const SESSION: Session = {
    id: 's1', type: 'league_cup', location: 'store', sessionDate: '2026-08-18', myDeckId: 'd1', myDeckVersionId: 'v1',
    bestOf: 1, testingPlanId: 'p1', isActive: true, createdAt: '2026-08-18T09:00:00.000Z',
  }
  const PLAN: TestingPlan = {
    id: 'p1', name: 'Gardevoir campaign', deckId: 'd1', deckVersionId: 'v1', deckName: 'Dragapult Dusknoir',
    versionLabel: 'v1.0.0', hypothesis: 'Beats Gardevoir', format: 'mixed',
    targets: [{ archetypeId: 'gardevoir', archetypeName: 'Gardevoir ex', targetMatches: 5 }],
    skillObjectives: [], origin: { kind: 'manual' }, revisions: [], status: 'active',
    createdAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z',
  }

  it('preselects the session plan with 40 px targets and saves into it', async () => {
    await db.sessions.add(SESSION)
    await db.testingPlans.add(PLAN)
    active.current = { activeSession: SESSION, activeDeck: DECK, activeVersion: VERSION }
    render(
      <MemoryRouter initialEntries={['/log/full']}>
        <Routes><Route path="/log/full" element={<FullLogMatch />} /></Routes>
      </MemoryRouter>,
    )

    const group = await screen.findByRole('radiogroup', { name: 'Testing plan' })
    for (const radio of within(group).getAllByRole('radio')) expect(radio.style.minHeight).toBe('40px')
    expect(within(group).getByRole('radio', { name: 'Gardevoir campaign' }).getAttribute('aria-checked')).toBe('true')

    fireEvent.change(screen.getByPlaceholderText('Opponent deck name'), { target: { value: 'Gardevoir ex' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Intentional draw' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save match' }))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/'))
    const [row] = await db.series.toArray()
    expect(row.testingPlanId).toBe('p1')
  })
})
