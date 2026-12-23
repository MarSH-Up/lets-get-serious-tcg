// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import QuickLogMatch from './QuickLogMatch'
import { db } from '../db/database'
import { groupIntoSeries } from '../utils/series'
import { planProgress } from '../stats/planStats'
import type { Deck, DeckVersion, PlanFormat, Session, TestingPlan } from '../types'

const { navigate, toast, active, view } = vi.hoisted(() => ({
  view: { desktop: true },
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
vi.mock('../hooks/useIsDesktop', () => ({ useIsDesktop: () => view.desktop }))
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
function session(bestOf: 1 | 3 | undefined, overrides: Partial<Session> = {}): Session {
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
    ...overrides,
  }
}

function plan(id: string, format: PlanFormat, overrides: Partial<TestingPlan> = {}): TestingPlan {
  return {
    id,
    name: `Plan ${id}`,
    deckId: 'd1',
    deckVersionId: 'v1',
    deckName: 'Dragapult Dusknoir',
    versionLabel: 'v1.0.0',
    hypothesis: 'Beats Gardevoir',
    format,
    targets: [{ archetypeId: 'gardevoir', archetypeName: 'Gardevoir ex', targetMatches: 5 }],
    skillObjectives: [],
    origin: { kind: 'manual' },
    revisions: [],
    status: 'active',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  }
}

function renderAt(s: Session, url = '/quick-log') {
  active.current = { activeSession: s, activeDeck: DECK, activeVersion: VERSION }
  render(<MemoryRouter initialEntries={[url]}><QuickLogMatch /></MemoryRouter>)
}

function planRadio(name: string) {
  return screen.getByRole('radio', { name })
}

async function waitForPlan(name: string) {
  return waitFor(() => expect(planRadio(name)).toBeTruthy())
}

function checked(name: string) {
  return planRadio(name).getAttribute('aria-checked') === 'true'
}

function playBO1Win() {
  fireEvent.click(screen.getByText('Win'))
  fireEvent.click(screen.getByText('Went first'))
  chooseSetupAndBrick()
}

async function saveAndRead(returnTo = '/') {
  fireEvent.click(screen.getByText('Save match'))
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(returnTo))
  const rows = await db.series.toArray()
  expect(rows).toHaveLength(1)
  return rows[0]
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
  view.desktop = true
  navigate.mockClear()
  toast.success.mockClear()
  toast.error.mockClear()
  await db.open()
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.sessions.clear(), db.testingPlans.clear()])
})

afterEach(cleanup)

beforeAll(() => {
  // Radix Select needs these, and jsdom does not implement them.
  window.HTMLElement.prototype.scrollIntoView = () => {}
  window.HTMLElement.prototype.hasPointerCapture = () => false
  window.HTMLElement.prototype.releasePointerCapture = () => {}
})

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

  it('treats a BO1 tie as decided by its one game', async () => {
    await start(1)
    fireEvent.click(screen.getByText('Tie'))

    expect(screen.getByText('Decided')).toBeTruthy()
    expect(screen.queryByRole('radio', { name: 'Ended by time' })).toBeNull()
    // A tie is not a win, so the diagnosis is asked.
    expect(screen.getByText('Primary cause')).toBeTruthy()
  })
})

describe('Quick log into a testing plan', () => {
  it('QuickLog prefills plan, archetype and result from the URL', async () => {
    await db.testingPlans.add(plan('p1', 'bo1'))
    const s = session(1)
    await db.sessions.add(s)
    renderAt(s, '/quick-log?plan=p1&archetype=gardevoir&result=win')

    await waitForPlan('Plan p1')
    expect(checked('Plan p1')).toBe(true)
    expect((screen.getByPlaceholderText('Opponent deck name') as HTMLInputElement).value).toBe('Gardevoir ex')

    // The user still fills the required fields.
    fireEvent.click(screen.getByText('Save match'))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(await db.series.count()).toBe(0)

    fireEvent.click(screen.getByText('Went first'))
    chooseSetupAndBrick()
    const row = await saveAndRead('/testing/p1')
    expect(navigate).not.toHaveBeenCalledWith('/')
    expect(row.testingPlanId).toBe('p1')
    expect(row.context.opponentArchetypeId).toBe('gardevoir')
    expect(row.context.opponentDeck).toBe('Gardevoir ex')
    const [game] = await db.matchLogs.toArray()
    expect(game.result).toBe('win')
  })

  it('changing archetype to a non-target still saves into the plan', async () => {
    const target = plan('p1', 'bo1')
    await db.testingPlans.add(target)
    const s = session(1)
    await db.sessions.add(s)
    renderAt(s, '/quick-log?plan=p1&archetype=gardevoir&result=loss')
    await waitForPlan('Plan p1')

    fireEvent.change(screen.getByPlaceholderText('Opponent deck name'), { target: { value: 'Charizard ex' } })
    fireEvent.click(screen.getByText('Win'))
    fireEvent.click(screen.getByText('Went first'))
    chooseSetupAndBrick()
    const row = await saveAndRead('/testing/p1')

    expect(row.testingPlanId).toBe('p1')
    expect(row.context.opponentArchetypeId).toBeUndefined()
    const progress = planProgress(target, groupIntoSeries(await db.matchLogs.toArray(), [row]))
    expect(progress.offPlan.n).toBe(1)
    expect(progress.targets[0].completed).toBe(0)
  })

  it('session default plan is preselected and can be cleared', async () => {
    await db.testingPlans.add(plan('p1', 'bo1'))
    const s = session(1, { testingPlanId: 'p1' })
    await db.sessions.add(s)
    renderAt(s)
    await waitForPlan('Plan p1')
    expect(checked('Plan p1')).toBe(true)
    expect(checked('No plan')).toBe(false)

    fireEvent.click(planRadio('No plan'))
    expect(checked('No plan')).toBe(true)
    expect(checked('Plan p1')).toBe(false)
  })

  it('saves into the session default plan when nothing else is chosen', async () => {
    await db.testingPlans.add(plan('p1', 'bo1'))
    const s = session(1, { testingPlanId: 'p1' })
    await db.sessions.add(s)
    renderAt(s)
    await waitForPlan('Plan p1')
    fireEvent.change(screen.getByPlaceholderText('Opponent deck name'), { target: { value: 'Gardevoir ex' } })
    playBO1Win()

    expect((await saveAndRead()).testingPlanId).toBe('p1')
  })

  it('explicit No plan overrides the session default', async () => {
    await db.testingPlans.add(plan('p1', 'bo1'))
    const s = session(1, { testingPlanId: 'p1' })
    await db.sessions.add(s)
    renderAt(s)
    await waitForPlan('Plan p1')
    fireEvent.click(planRadio('No plan'))

    // A live change re-renders the picker; the explicit choice is never re-filled from the session.
    await db.testingPlans.add(plan('p2', 'mixed'))
    await waitForPlan('Plan p2')
    expect(checked('No plan')).toBe(true)

    fireEvent.change(screen.getByPlaceholderText('Opponent deck name'), { target: { value: 'Gardevoir ex' } })
    playBO1Win()
    const row = await saveAndRead()
    expect(row.testingPlanId).toBeUndefined()
    expect('testingPlanId' in row).toBe(false)
  })

  it('mixed plan: both BO1 and BO3 series are accepted', async () => {
    await db.testingPlans.add(plan('mixed', 'mixed'))
    const bo1 = session(1, { testingPlanId: 'mixed' })
    await db.sessions.add(bo1)
    renderAt(bo1)
    await waitForPlan('Plan mixed')
    fireEvent.change(screen.getByPlaceholderText('Opponent deck name'), { target: { value: 'Gardevoir ex' } })
    playBO1Win()
    expect((await saveAndRead()).testingPlanId).toBe('mixed')

    cleanup()
    navigate.mockClear()
    await db.series.clear()
    const bo3 = session(3, { id: 's3', testingPlanId: 'mixed' })
    await db.sessions.add(bo3)
    renderAt(bo3)
    await waitForPlan('Plan mixed')
    expect(checked('Plan mixed')).toBe(true)
    fireEvent.change(screen.getByPlaceholderText('Opponent deck name'), { target: { value: 'Gardevoir ex' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'WIN' })[0])
    fireEvent.click(screen.getAllByRole('button', { name: 'FIRST' })[0])
    fireEvent.click(screen.getAllByRole('button', { name: 'WIN' })[1])
    fireEvent.click(screen.getAllByRole('button', { name: 'SECOND' })[1])
    chooseSetupAndBrick()
    const row = await saveAndRead()
    expect(row).toMatchObject({ bestOf: 3, testingPlanId: 'mixed' })
  })

  it('a best of three logged from a plan returns to the plan', async () => {
    await db.testingPlans.add(plan('p3', 'bo3'))
    const s = session(3)
    await db.sessions.add(s)
    renderAt(s, '/quick-log?plan=p3&archetype=gardevoir')
    await waitForPlan('Plan p3')

    fireEvent.click(screen.getAllByRole('button', { name: 'WIN' })[0])
    fireEvent.click(screen.getAllByRole('button', { name: 'FIRST' })[0])
    fireEvent.click(screen.getAllByRole('button', { name: 'WIN' })[1])
    fireEvent.click(screen.getAllByRole('button', { name: 'SECOND' })[1])
    chooseSetupAndBrick()
    const row = await saveAndRead('/testing/p3')
    expect(row).toMatchObject({ bestOf: 3, testingPlanId: 'p3' })
    expect(navigate).not.toHaveBeenCalledWith('/')
  })

  it('a session without bestOf decides compatibility from the form\'s own BO1 mode', async () => {
    await db.testingPlans.bulkAdd([plan('one', 'bo1'), plan('three', 'bo3'), plan('mixed', 'mixed')])
    const s = session(undefined)
    await db.sessions.add(s)
    renderAt(s)

    await waitForPlan('Plan one')
    expect(planRadio('Plan mixed')).toBeTruthy()
    expect(screen.queryByRole('radio', { name: 'Plan three' })).toBeNull()
  })

  it('offers only active plans for the session version', async () => {
    await db.testingPlans.bulkAdd([
      plan('mine', 'bo1'),
      plan('other', 'bo1', { deckVersionId: 'v2' }),
      plan('done', 'bo1', { status: 'completed' }),
    ])
    const s = session(1)
    await db.sessions.add(s)
    renderAt(s)

    await waitForPlan('Plan mine')
    expect(screen.queryByRole('radio', { name: 'Plan other' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Plan done' })).toBeNull()
  })

  it('shows no picker when no plan accepts the session', async () => {
    const s = session(1)
    await db.sessions.add(s)
    renderAt(s)
    await screen.findByText('Save match')
    expect(screen.queryByRole('radiogroup', { name: 'Testing plan' })).toBeNull()
  })
})

describe('Quick log into a testing plan on a phone', () => {
  beforeEach(() => { view.desktop = false })

  it('prefills from the URL, offers 40 px plan targets and saves into the plan', async () => {
    await db.testingPlans.add(plan('p1', 'bo1'))
    const s = session(1)
    await db.sessions.add(s)
    renderAt(s, '/quick-log?plan=p1&archetype=gardevoir&result=win')

    await waitForPlan('Plan p1')
    const group = screen.getByRole('radiogroup', { name: 'Testing plan' })
    for (const radio of within(group).getAllByRole('radio')) expect(radio.style.minHeight).toBe('40px')
    expect(checked('Plan p1')).toBe(true)
    expect((screen.getByPlaceholderText('Opponent deck name') as HTMLInputElement).value).toBe('Gardevoir ex')

    fireEvent.click(screen.getByRole('button', { name: /WENT FIRST/ }))
    chooseSetupAndBrick()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    // Logging from the Testing Lab goes back to the plan, not Home.
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/testing/p1'))
    expect(navigate).not.toHaveBeenCalledWith('/')
    const [row] = await db.series.toArray()
    expect(row.testingPlanId).toBe('p1')
    const [game] = await db.matchLogs.toArray()
    expect(game.result).toBe('win')
  })

  it('Cancel goes back to the plan it was opened from', async () => {
    await db.testingPlans.add(plan('p1', 'bo1'))
    const s = session(1)
    await db.sessions.add(s)
    renderAt(s, '/quick-log?plan=p1&archetype=gardevoir&result=win')
    await waitForPlan('Plan p1')

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(navigate).toHaveBeenCalledWith('/testing/p1')
  })
})
