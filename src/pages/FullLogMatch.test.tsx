// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import FullLogMatch from './FullLogMatch'
import { db } from '../db/database'
import { createSeries, type NewGame } from '../db/seriesRepo'
import { groupIntoSeries } from '../utils/series'
import type { Archetype, Deck, DeckVersion, MatchLog, PlanFormat, Session, TestingPlan } from '../types'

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
  { id: 'charizard', name: 'Charizard ex', icons: [], source: 'seed', updatedAt: '2026-08-01T00:00:00.000Z' },
]

vi.mock('sonner', () => ({ toast }))
vi.mock('../hooks/useIsDesktop', () => ({ useIsDesktop: () => true }))
vi.mock('../hooks/useArchetypes', () => ({
  useArchetypes: () => ({
    archetypes: ARCHETYPES,
    loading: false,
    refresh: vi.fn(),
    addCustomArchetype: vi.fn(),
    getArchetype: (id?: string) => ARCHETYPES.find(a => a.id === id),
  }),
}))
vi.mock('../store/useActiveSession', () => ({ useActiveSession: () => active.current }))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => navigate }
})

beforeAll(() => {
  // Radix Select needs these, and jsdom does not implement them.
  window.HTMLElement.prototype.scrollIntoView = () => {}
  window.HTMLElement.prototype.hasPointerCapture = () => false
  window.HTMLElement.prototype.releasePointerCapture = () => {}
})

const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
const VERSION: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' }
const SESSION: Session = {
  id: 's1',
  type: 'league_cup',
  location: 'store',
  sessionDate: '2026-08-18',
  myDeckId: 'd1',
  myDeckVersionId: 'v1',
  bestOf: 3,
  isActive: true,
  createdAt: '2026-08-18T09:00:00.000Z',
}

/** A BO1 log from a past session, with a deck that is not the one in play today. */
const OLD_LOG: MatchLog = {
  id: 'old-log',
  seriesId: 'old-series',
  sessionId: 'session-from-june',
  sessionDate: '2026-06-01',
  sessionType: 'regional',
  location: 'Buenos Aires Regional',
  myDeck: 'Charizard ex',
  myDeckVersion: 'v2.1.0',
  bestOf: 1,
  opponentDeck: 'Gardevoir ex',
  opponentDeckConfidence: 'certain',
  result: 'loss',
  firstOrSecond: 'second',
  setupQuality: 2,
  brickLevel: 'moderate',
  primaryCause: 'setup_brick',
  avoidableLoss: false,
  createdAt: '2026-06-01T14:00:00.000Z',
}

function newGame(overrides: Partial<NewGame> = {}): NewGame {
  return {
    opponentDeck: 'Gardevoir ex',
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: '',
    ...overrides,
  }
}

function plan(id: string, format: PlanFormat = 'bo3'): TestingPlan {
  return {
    id, name: `Plan ${id}`, deckId: 'd1', deckVersionId: 'v1', deckName: 'Dragapult Dusknoir', versionLabel: 'v1.0.0',
    hypothesis: 'Beats Gardevoir', format,
    targets: [{ archetypeId: 'gardevoir', archetypeName: 'Gardevoir ex', targetMatches: 5 }],
    skillObjectives: [], origin: { kind: 'manual' }, revisions: [], status: 'active',
    createdAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z',
  }
}

async function seedSeries(games: NewGame[], scope: 'game' | 'series' = 'game', testingPlanId?: string) {
  return createSeries({
    session: SESSION,
    deck: DECK,
    version: VERSION,
    context: { opponentDeck: 'Gardevoir ex', opponentArchetypeId: 'gardevoir', opponentDeckConfidence: 'certain', primaryCause: '' },
    bestOf: 3,
    end: 'decided',
    assessmentScope: scope,
    games,
    testingPlanId,
  })
}

function renderEditScreen(id = 'old-log') {
  return render(
    <MemoryRouter initialEntries={[`/history/${id}/edit`]}>
      <Routes>
        <Route path="/history/:id/edit" element={<FullLogMatch />} />
      </Routes>
    </MemoryRouter>,
  )
}

function renderNewLog() {
  return render(
    <MemoryRouter initialEntries={['/log/full']}>
      <Routes>
        <Route path="/log/full" element={<FullLogMatch />} />
      </Routes>
    </MemoryRouter>,
  )
}

async function waitForLoaded(opponent = 'Gardevoir ex') {
  await waitFor(() => expect(screen.getByDisplayValue(opponent)).toBeTruthy())
}

function typeOpponent(name: string) {
  fireEvent.change(screen.getByPlaceholderText('Opponent deck name'), { target: { value: name } })
}

/** Setup and pilot score both use 1-5 buttons; setup comes first on the page. */
function chooseSetupAndBrick() {
  fireEvent.click(screen.getAllByRole('button', { name: '3' })[0])
  fireEvent.click(screen.getAllByRole('button', { name: 'None' })[0])
}

function playGame(card: number, result: 'WIN' | 'LOSS', order: 'WENT FIRST' | 'WENT SECOND' = 'WENT FIRST') {
  const edit = screen.getAllByRole('button', { name: 'EDIT' })[card - 1]
  fireEvent.click(edit)
  const done = screen.getByRole('button', { name: 'DONE' })
  const gameCard = done.parentElement!.parentElement as HTMLElement
  fireEvent.click(within(gameCard).getByText(result))
  fireEvent.click(within(gameCard).getByText(order))
  fireEvent.click(done)
}

async function pickSelect(trigger: HTMLElement, option: string) {
  fireEvent.keyDown(trigger, { key: 'Enter' })
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

async function dump() {
  const [series, matchLogs] = await Promise.all([db.series.toArray(), db.matchLogs.toArray()])
  return { series, matchLogs: [...matchLogs].sort((a, b) => a.id.localeCompare(b.id)) }
}

beforeEach(async () => {
  navigate.mockClear()
  toast.success.mockClear()
  toast.error.mockClear()
  active.current = { activeSession: null, activeDeck: null, activeVersion: null }
  await db.open()
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.sessions.clear(), db.testingPlans.clear()])
  await db.sessions.add(SESSION)
})

afterEach(cleanup)

describe('Editing a log from a past session', () => {
  beforeEach(async () => {
    // No session is active — the case that used to blank out the log's deck.
    await db.matchLogs.add(OLD_LOG)
  })

  it('loads the stored values into the form', async () => {
    renderEditScreen()
    await waitForLoaded()
  })

  it('shows which date and deck the log belongs to', async () => {
    renderEditScreen()
    await waitFor(() => {
      expect(screen.getByText(/2026-06-01 · Charizard ex v2\.1\.0/)).toBeTruthy()
    })
  })

  it('never rewrites the deck, date or session of the log it is editing', async () => {
    renderEditScreen()
    await waitForLoaded()
    fireEvent.change(screen.getByPlaceholderText('Any additional notes'), { target: { value: 'misread the board' } })

    fireEvent.click(screen.getByText('Update match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))
    const stored = await db.matchLogs.get('old-log')
    expect(stored).toEqual({ ...OLD_LOG, notes: 'misread the board' })
  })

  it('never creates a new log or series row while editing', async () => {
    renderEditScreen()
    await waitForLoaded()
    fireEvent.click(screen.getByText('Update match'))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))
    expect(await db.matchLogs.count()).toBe(1)
    expect(await db.series.count()).toBe(0)
  })

  it('saves a lost game that carries no loss diagnosis', async () => {
    // A game dropped inside a won series is stored with an empty primaryCause,
    // because the diagnosis describes the match. Editing it must not demand one.
    await db.matchLogs.put({ ...OLD_LOG, primaryCause: '', avoidableLoss: undefined })
    renderEditScreen()
    await waitForLoaded()

    fireEvent.click(screen.getByText('Update match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('shows a generic toast when saving fails for a reason other than validation', async () => {
    renderEditScreen()
    await waitForLoaded()
    fireEvent.change(screen.getByPlaceholderText('Any additional notes'), { target: { value: 'misread the board' } })
    db.close()
    try {
      fireEvent.click(screen.getByText('Update match'))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not save the match'))
      expect(navigate).not.toHaveBeenCalled()
    } finally {
      await db.open()
    }
  })

  it('shows a generic toast when deleting fails for a reason other than validation', async () => {
    renderEditScreen()
    await waitForLoaded()
    fireEvent.click(screen.getByText('Delete log'))
    db.close()
    try {
      fireEvent.click(screen.getByText('Delete'))
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not delete the log'))
      expect(navigate).not.toHaveBeenCalled()
    } finally {
      await db.open()
    }
  })

  it('does not delete until the confirmation is accepted', async () => {
    renderEditScreen()
    await waitForLoaded()
    fireEvent.click(screen.getByText('Delete log'))
    expect(await db.matchLogs.count()).toBe(1)
  })

  it('deletes the log after a confirmation and undo puts it back', async () => {
    renderEditScreen()
    await waitForLoaded()

    fireEvent.click(screen.getByText('Delete log'))
    expect(screen.getByText('Delete this game permanently?')).toBeTruthy()
    fireEvent.click(screen.getByText('Delete'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))
    expect(await db.matchLogs.count()).toBe(0)

    const [, options] = toast.success.mock.calls[0]
    await options.action.onClick()
    await waitFor(async () => expect(await db.matchLogs.get('old-log')).toEqual(OLD_LOG))
  })

  it('shows a generic toast, without throwing, when the undo fails unexpectedly', async () => {
    renderEditScreen()
    await waitForLoaded()
    fireEvent.click(screen.getByText('Delete log'))
    fireEvent.click(screen.getByText('Delete'))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))

    const [, options] = toast.success.mock.calls[0]
    db.close()
    try {
      options.action.onClick()
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not undo that change'))
    } finally {
      await db.open()
    }
  })

  it('refuses the undo when the match changed since', async () => {
    renderEditScreen()
    await waitForLoaded()
    fireEvent.click(screen.getByText('Delete log'))
    fireEvent.click(screen.getByText('Delete'))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))

    // Another device writes a game into the same series meanwhile.
    await db.matchLogs.add({ ...OLD_LOG, id: 'synced-game' })
    const [, options] = toast.success.mock.calls[0]
    await options.action.onClick()

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('This match changed since; undo is no longer possible')
    })
    expect(await db.matchLogs.get('old-log')).toBeUndefined()
  })
})

describe('Editing a game of a series', () => {
  it('editing a game keeps identity and series row', async () => {
    const { row, games } = await seedSeries([newGame(), newGame()])
    const target = games[1]
    renderEditScreen(target.id)
    await waitForLoaded()

    fireEvent.change(screen.getByPlaceholderText('Any additional notes'), { target: { value: 'kept Boss for the last prize' } })
    fireEvent.click(screen.getByText('Update match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))
    expect(await db.series.get(row.id)).toEqual(row)
    expect(await db.matchLogs.get(target.id)).toEqual({ ...target, notes: 'kept Boss for the last prize' })
    expect(await db.matchLogs.get(games[0].id)).toEqual(games[0])
  })

  it('changing the archetype from G2 updates the whole series', async () => {
    const { row, games } = await seedSeries([newGame(), newGame()])
    renderEditScreen(games[1].id)
    await waitForLoaded()
    expect(screen.getAllByText(/applies to the whole match/i).length).toBeGreaterThan(0)

    typeOpponent('Chariz')
    fireEvent.click(await screen.findByText('Charizard ex'))
    fireEvent.click(screen.getByText('Update match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))
    const stored = await db.matchLogs.where('seriesId').equals(row.id).toArray()
    expect(stored).toHaveLength(2)
    for (const g of stored) {
      expect(g.opponentArchetypeId).toBe('charizard')
      expect(g.opponentDeck).toBe('Charizard ex')
      expect(g.sessionId).toBe('s1')
      expect(g.myDeckVersionId).toBe('v1')
    }
    const storedRow = await db.series.get(row.id)
    expect(storedRow?.context.opponentArchetypeId).toBe('charizard')
    expect(storedRow?.context.opponentDeck).toBe('Charizard ex')
    expect(storedRow?.end).toBe('decided')
  })

  it('refuses a result that leaves a decided match undecided and writes nothing', async () => {
    const { games } = await seedSeries([newGame({ result: 'win' }), newGame({ result: 'win' })])
    const before = await dump()
    renderEditScreen(games[1].id)
    await waitForLoaded()

    fireEvent.click(screen.getByText('Loss'))
    fireEvent.click(screen.getByText('Update match'))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('This change leaves the match undecided. Change how it ended first.')
    })
    expect(navigate).not.toHaveBeenCalled()
    expect(await dump()).toEqual(before)
  })

  it('refuses to delete a game that decided the match and says why', async () => {
    const { games } = await seedSeries([newGame({ result: 'win' }), newGame({ result: 'win' })])
    const before = await dump()
    renderEditScreen(games[0].id)
    await waitForLoaded()

    fireEvent.click(screen.getByText('Delete log'))
    fireEvent.click(screen.getByText('Delete'))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        'Deleting this game leaves the match undecided. Delete the whole match from History instead.',
      )
    })
    expect(navigate).not.toHaveBeenCalled()
    expect(await dump()).toEqual(before)
  })

  it('edits a series-scoped setup on every game of the match', async () => {
    const { row, games } = await seedSeries([newGame(), newGame()], 'series')
    renderEditScreen(games[0].id)
    await waitForLoaded()

    const setupLabel = screen.getByText('Setup quality')
    expect(setupLabel.parentElement?.textContent).toMatch(/applies to the whole match/i)
    fireEvent.click(screen.getAllByRole('button', { name: '1' })[0])
    fireEvent.click(screen.getByText('Update match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))
    const stored = await db.matchLogs.where('seriesId').equals(row.id).toArray()
    expect(stored.map(g => g.setupQuality)).toEqual([1, 1])
  })
})

describe('Plan membership while editing', () => {
  it('FullLog edit keeps plan membership', async () => {
    await db.testingPlans.add(plan('p1'))
    const { row, games } = await seedSeries([newGame(), newGame()], 'game', 'p1')
    renderEditScreen(games[0].id)
    await waitForLoaded()
    // Editing one game never offers to change the plan.
    expect(screen.queryByRole('radiogroup', { name: 'Testing plan' })).toBeNull()

    fireEvent.change(screen.getByPlaceholderText('Any additional notes'), { target: { value: 'misplayed turn 2' } })
    typeOpponent('Chariz')
    fireEvent.click(await screen.findByText('Charizard ex'))
    fireEvent.click(screen.getByText('Update match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/history'))
    const stored = await db.series.get(row.id)
    expect(stored?.testingPlanId).toBe('p1')
    expect(stored?.addedToPlanAt).toBe(row.addedToPlanAt)
    expect(stored?.context.opponentArchetypeId).toBe('charizard')
  })
})

describe('Logging a new match', () => {
  beforeEach(() => {
    active.current = { activeSession: SESSION, activeDeck: DECK, activeVersion: VERSION }
  })

  it('saves one series row and its games together', async () => {
    renderNewLog()
    typeOpponent('Gardevoir ex')
    playGame(1, 'WIN')
    playGame(2, 'LOSS', 'WENT SECOND')
    fireEvent.click(screen.getByRole('radio', { name: 'Ended by time' }))
    chooseSetupAndBrick()
    await pickSelect(screen.getByText('Select…').closest('button')!, 'Setup brick')
    fireEvent.click(screen.getByRole('button', { name: 'NO' }))

    fireEvent.click(screen.getByText('Save match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/'))
    const rows = await db.series.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0].end).toBe('time')
    expect(rows[0].assessmentScope).toBe('series')
    const games = await db.matchLogs.toArray()
    expect(games).toHaveLength(2)
    expect(games.every(g => g.seriesId === rows[0].id)).toBe(true)
    const [series] = groupIntoSeries(games, rows)
    expect(series.result).toBe('tie')
  })

  it('asks how an undecided match ended before saving', async () => {
    renderNewLog()
    typeOpponent('Gardevoir ex')
    playGame(1, 'WIN')
    chooseSetupAndBrick()

    fireEvent.click(screen.getByText('Save match'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Choose how the match ended'))
    expect(await db.series.count()).toBe(0)
  })

  it('shows Decided once the games decide the match', async () => {
    renderNewLog()
    playGame(1, 'WIN')
    playGame(2, 'WIN')
    expect(screen.getByText('Decided')).toBeTruthy()
    expect(screen.queryByRole('radio', { name: 'Ended by time' })).toBeNull()
  })

  it('intentional draw with no games', async () => {
    renderNewLog()
    typeOpponent('Gardevoir ex')
    fireEvent.click(screen.getByRole('radio', { name: 'Intentional draw' }))

    fireEvent.click(screen.getByText('Save match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/'))
    const rows = await db.series.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0].end).toBe('intentional_draw')
    expect(rows[0].resultOverride).toBe('tie')
    expect(await db.matchLogs.count()).toBe(0)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('records a concession with its result and the games played before it', async () => {
    renderNewLog()
    typeOpponent('Gardevoir ex')
    playGame(1, 'LOSS')
    fireEvent.click(screen.getByRole('radio', { name: 'Concession' }))
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Match result' })).getByRole('radio', { name: 'Win' }))
    chooseSetupAndBrick()

    fireEvent.click(screen.getByText('Save match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/'))
    const [row] = await db.series.toArray()
    expect(row.end).toBe('concession')
    expect(row.resultOverride).toBe('win')
    expect(await db.matchLogs.count()).toBe(1)
  })

  it('logs into the plan chosen in the picker', async () => {
    await db.testingPlans.add(plan('p1'))
    renderNewLog()
    fireEvent.click(await screen.findByRole('radio', { name: 'Plan p1' }))
    typeOpponent('Gardevoir ex')
    playGame(1, 'WIN')
    playGame(2, 'WIN')
    chooseSetupAndBrick()

    fireEvent.click(screen.getByText('Save match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/'))
    const [row] = await db.series.toArray()
    expect(row.testingPlanId).toBe('p1')
  })

  it('explicit No plan overrides the session default', async () => {
    await db.testingPlans.add(plan('p1'))
    active.current = { activeSession: { ...SESSION, testingPlanId: 'p1' }, activeDeck: DECK, activeVersion: VERSION }
    renderNewLog()
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Plan p1' }).getAttribute('aria-checked')).toBe('true'))
    fireEvent.click(screen.getByRole('radio', { name: 'No plan' }))
    typeOpponent('Gardevoir ex')
    fireEvent.click(screen.getByRole('radio', { name: 'Intentional draw' }))

    fireEvent.click(screen.getByText('Save match'))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/'))
    const [row] = await db.series.toArray()
    expect(row.testingPlanId).toBeUndefined()
  })

  it('surfaces repository validation errors', async () => {
    // The session in the store no longer exists in the database.
    await db.sessions.clear()
    renderNewLog()
    typeOpponent('Gardevoir ex')
    playGame(1, 'WIN')
    playGame(2, 'WIN')
    chooseSetupAndBrick()

    fireEvent.click(screen.getByText('Save match'))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The session no longer exists'))
    expect(navigate).not.toHaveBeenCalled()
  })
})
