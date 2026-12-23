// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ImportLog from './ImportLog'
import { db } from '../db/database'
import { SAMPLE_GAME_LOG } from '../utils/__fixtures__/sampleGameLog'
import type { Deck, DeckVersion, PlanFormat, Session, TestingPlan } from '../types'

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

// Desktop by default; the mobile tests flip this to the phone layout.
const viewport = { desktop: true }

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: viewport.desktop, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
const VERSION: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' }
function plan(id: string, format: PlanFormat): TestingPlan {
  return {
    id, name: `Plan ${id}`, deckId: 'd1', deckVersionId: 'v1', deckName: 'Dragapult Dusknoir', versionLabel: 'v1.0.0',
    hypothesis: 'Beats Scrafty', format,
    targets: [{ archetypeId: 'scrafty', archetypeName: 'Mega Scrafty ex', targetMatches: 5 }],
    skillObjectives: [], origin: { kind: 'manual' }, revisions: [], status: 'active',
    createdAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z',
  }
}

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
  viewport.desktop = true
  active.current = { activeSession: null, activeDeck: null, activeVersion: null }
  navigate.mockClear()
  toast.error.mockClear()
  localStorage.setItem('ptcg_live_username', 'PlayerOne')
  await db.open()
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.sessions.clear(), db.testingPlans.clear()])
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

const minHeight = (el: HTMLElement) => parseFloat(el.style.minHeight || '0')

describe('Importing a PTCG Live log on mobile', () => {
  beforeEach(() => { viewport.desktop = false })

  it('has a back header and 16 px gutters', async () => {
    await pasteLog(1)

    expect(screen.getByRole('heading', { name: 'Import PTCG Live log' })).toBeTruthy()
    const back = screen.getByRole('button', { name: 'Back' })
    expect(minHeight(back)).toBeGreaterThanOrEqual(40)
    fireEvent.click(back)
    expect(navigate).toHaveBeenCalledWith(-1)
    expect(screen.getByTestId('import-log-body').style.padding).toBe('16px 16px 0px 16px')
  })

  it('shows setup quality and brick level as wrapping touch targets that fit 390 px', async () => {
    await pasteLog(1)

    for (const name of ['1', '2', '3', '4', '5', 'none', 'mild', 'moderate', 'heavy']) {
      expect(minHeight(screen.getByRole('button', { name }))).toBeGreaterThanOrEqual(40)
    }
    expect(screen.getByTestId('game-fields-0').style.gridTemplateColumns).toBe('1fr')
    expect(screen.getByTestId('brick-options-0').style.gridTemplateColumns).toBe('repeat(2, 1fr)')
  })

  it('stacks the footer so nothing overflows', async () => {
    const s = session(3)
    await db.sessions.add(s)
    active.current = { activeSession: s, activeDeck: DECK, activeVersion: VERSION }
    render(<MemoryRouter><ImportLog /></MemoryRouter>)
    fireEvent.change(screen.getByPlaceholderText(/Paste one game log/), {
      target: { value: `${SAMPLE_GAME_LOG}\n${SAMPLE_GAME_LOG}` },
    })

    const footer = screen.getByTestId('import-footer')
    expect(footer.style.flexWrap).toBe('wrap')
    expect(minHeight(screen.getByPlaceholderText('Round #'))).toBeGreaterThanOrEqual(40)
    expect(minHeight(screen.getByRole('button', { name: 'Cancel' }))).toBeGreaterThanOrEqual(40)
    expect(minHeight(screen.getByRole('button', { name: 'Review and save' }))).toBeGreaterThanOrEqual(40)
  })

  it('keeps the no-username guard usable', () => {
    localStorage.removeItem('ptcg_live_username')
    render(<MemoryRouter><ImportLog /></MemoryRouter>)

    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy()
    const go = screen.getByRole('button', { name: 'Go to Settings' })
    expect(minHeight(go)).toBeGreaterThanOrEqual(40)
    expect(screen.getByTestId('import-log-guard').style.padding).toBe('16px')
    fireEvent.click(go)
    expect(navigate).toHaveBeenCalledWith('/settings')
  })

  it('keeps the no-session guard usable', () => {
    render(<MemoryRouter><ImportLog /></MemoryRouter>)

    const go = screen.getByRole('button', { name: 'New session' })
    expect(minHeight(go)).toBeGreaterThanOrEqual(40)
    expect(screen.getByTestId('import-log-guard').style.padding).toBe('16px')
    fireEvent.click(go)
    expect(navigate).toHaveBeenCalledWith('/create-session')
  })
})

describe('Importing a PTCG Live log on desktop', () => {
  it('keeps the wide page layout', async () => {
    await pasteLog(1)

    expect(screen.getByTestId('import-log-page').style.padding).toBe('24px 32px 60px')
    expect(screen.getByTestId('game-fields-0').style.gridTemplateColumns).toBe('1fr 1fr')
    expect(screen.getByTestId('brick-options-0').style.gridTemplateColumns).toBe('repeat(4, 1fr)')
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
  })
})

describe('Importing a PTCG Live log into a testing plan', () => {
  it('saves the import into the chosen plan', async () => {
    await db.testingPlans.add(plan('p1', 'bo1'))
    await pasteLog(1)
    fireEvent.click(await screen.findByRole('radio', { name: 'Plan p1' }))

    fireEvent.click(screen.getByText('Review and save'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))
    const [row] = await db.series.toArray()
    expect(row.testingPlanId).toBe('p1')
  })

  it('decides compatibility from the pasted games: several logs are one best of three', async () => {
    await db.testingPlans.bulkAdd([plan('one', 'bo1'), plan('three', 'bo3')])
    const s = session(1)
    await db.sessions.add(s)
    active.current = { activeSession: s, activeDeck: DECK, activeVersion: VERSION }
    render(<MemoryRouter><ImportLog /></MemoryRouter>)
    fireEvent.change(screen.getByPlaceholderText(/Paste one game log/), {
      target: { value: `${SAMPLE_GAME_LOG}\n${SAMPLE_GAME_LOG}` },
    })

    await screen.findByRole('radio', { name: 'Plan three' })
    expect(screen.queryByRole('radio', { name: 'Plan one' })).toBeNull()
  })

  it('on a phone, preselects the session plan with 40 px targets and saves into it', async () => {
    viewport.desktop = false
    await db.testingPlans.add(plan('p1', 'mixed'))
    const s = { ...session(1), testingPlanId: 'p1' }
    await db.sessions.add(s)
    active.current = { activeSession: s, activeDeck: DECK, activeVersion: VERSION }
    render(<MemoryRouter><ImportLog /></MemoryRouter>)
    fireEvent.change(screen.getByPlaceholderText(/Paste one game log/), { target: { value: SAMPLE_GAME_LOG } })
    fireEvent.change(screen.getByPlaceholderText('Opponent deck name'), { target: { value: 'Mega Scrafty ex' } })
    fireEvent.click(screen.getByRole('button', { name: '3' }))
    fireEvent.click(screen.getByRole('button', { name: 'none' }))

    const group = await screen.findByRole('radiogroup', { name: 'Testing plan' })
    for (const radio of within(group).getAllByRole('radio')) expect(minHeight(radio)).toBeGreaterThanOrEqual(40)
    expect(within(group).getByRole('radio', { name: 'Plan p1' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByText('Review and save'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))
    const [row] = await db.series.toArray()
    expect(row.testingPlanId).toBe('p1')
  })
})
