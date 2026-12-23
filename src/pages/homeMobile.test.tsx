// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import Home from './Home'
import { db } from '../db/database'
import { ARCHETYPE_SEED } from '../data/archetypeSeed'
import { useActiveSession } from '../store/useActiveSession'
import type { Deck, DeckVersion, MatchLog, SeriesRow, Session } from '../types'

/**
 * The dashboard must give a phone the same numbers a desktop gets for the same
 * data (spec §2: mobile is the primary platform, 100% of the functionality).
 */

let desktop = false

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: desktop, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

let n = 0
function game(overrides: Partial<MatchLog> = {}): MatchLog {
  n += 1
  return {
    id: `g${n}`,
    seriesId: `solo-${n}`,
    sessionId: 's1',
    sessionDate: '2026-08-18',
    sessionType: 'league',
    location: 'store',
    myDeck: 'Dragapult',
    myDeckVersion: 'v1.0.0',
    myDeckId: 'd1',
    bestOf: 1,
    opponentDeck: `Opponent ${n}`,
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: '',
    createdAt: `2026-08-18T10:${String(n).padStart(2, '0')}:00.000Z`,
    ...overrides,
  }
}

function seriesRow(id: string, overrides: Partial<SeriesRow> = {}): SeriesRow {
  return {
    id,
    sessionId: 's1',
    bestOf: 3,
    verification: 'verified',
    end: 'abandoned',
    context: {
      sessionId: 's1',
      sessionDate: '2026-08-18',
      sessionType: 'league',
      location: 'store',
      myDeck: 'Dragapult',
      myDeckVersion: 'v1.0.0',
      bestOf: 3,
      opponentDeck: 'Gardevoir ex',
      opponentDeckConfidence: 'certain',
      primaryCause: '',
    },
    createdAt: '2026-08-18T09:00:00.000Z',
    updatedAt: '2026-08-18T09:00:00.000Z',
    ...overrides,
  }
}

const DECK: Deck = { id: 'd1', name: 'Alpha', archetype: '', createdAt: '2026-08-01T00:00:00.000Z' }
const VERSION: DeckVersion = {
  id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', deckCards: [], createdAt: '2026-08-01T00:00:00.000Z',
}

function session(id: string, isActive: boolean): Session {
  return {
    id, type: 'league', location: 'store', sessionDate: '2026-08-18',
    myDeckId: 'd1', myDeckVersionId: 'v1', isActive, createdAt: '2026-08-18T09:00:00.000Z',
  }
}

/** 2 wins and 1 loss, one abandoned match, one decided match whose games are gone, 2 sessions. */
async function seedDashboard() {
  await db.decks.add(DECK)
  await db.sessions.bulkAdd([session('s1', false), session('s2', false)])
  await db.matchLogs.bulkAdd([
    game({ result: 'win', opponentDeck: 'Gardevoir ex' }),
    game({ result: 'loss', opponentDeck: 'Gardevoir ex' }),
    game({ result: 'win', opponentDeck: 'Charizard ex' }),
    game({ seriesId: 'abandoned-1', result: 'loss', opponentDeck: 'Gholdengo ex' }),
  ])
  await db.series.bulkAdd([
    seriesRow('abandoned-1'),
    seriesRow('orphan', { end: 'decided' }),
  ])
}

/**
 * seedDashboard (session s1, 2 wins and 1 loss, 1 abandoned, 1 needing attention) plus a
 * session s2 with different figures: 2 single-game losses, a decided best of three won
 * 2-0, a verified concession with no games (a loss) and an abandoned match.
 * s1 alone: 3 matches, 2-1-0, 67%. s1 + s2: 7 matches, 3-4-0, 43%.
 */
async function seedTwoSessions() {
  await seedDashboard()
  await db.matchLogs.bulkAdd([
    game({ sessionId: 's2', result: 'loss' }),
    game({ sessionId: 's2', result: 'loss' }),
    game({ sessionId: 's2', seriesId: 'bo3-s2', bestOf: 3, gameNumber: 1, result: 'win' }),
    game({ sessionId: 's2', seriesId: 'bo3-s2', bestOf: 3, gameNumber: 2, result: 'win' }),
    game({ sessionId: 's2', seriesId: 'abandoned-2', result: 'loss' }),
  ])
  const s2Context = { ...seriesRow('x').context, sessionId: 's2' }
  await db.series.bulkAdd([
    seriesRow('bo3-s2', { sessionId: 's2', end: 'decided', context: s2Context }),
    seriesRow('concession-s2', { sessionId: 's2', end: 'concession', resultOverride: 'loss', context: s2Context, createdAt: '2026-08-18T11:00:00.000Z' }),
    seriesRow('abandoned-2', { sessionId: 's2', context: s2Context }),
  ])
}

beforeEach(async () => {
  n = 0
  desktop = false
  if ((await db.archetypes.count()) === 0) await db.archetypes.bulkAdd(ARCHETYPE_SEED)
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.decks.clear(), db.deckVersions.clear(), db.sessions.clear()])
  useActiveSession.getState().clearSession()
})
afterEach(cleanup)

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>
}

function renderHome() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

function tile(label: string): string | undefined {
  return screen.getByText(label).nextElementSibling?.textContent ?? undefined
}

function expectDashboard() {
  expect(tile('Matches')).toBe('3')
  expect(tile('Win rate')).toBe('67%')
  expect(tile('Record')).toBe('2–1–0')
  expect(tile('Sessions')).toBe('2')

  expect(screen.getByText('Deck performance')).toBeTruthy()
  expect(screen.getByText('2–1 · 3 matches')).toBeTruthy()

  expect(screen.getByText('Top matchups')).toBeTruthy()
  expect(screen.getByText('Gardevoir ex')).toBeTruthy()
  expect(screen.getByText('1–1 · 2 matches')).toBeTruthy()
  expect(screen.getByText('Charizard ex')).toBeTruthy()
  expect(screen.getByText('1–0 · 1 match')).toBeTruthy()

  expect(screen.getByText('Recent form')).toBeTruthy()
  expect(screen.getAllByText('W')).toHaveLength(2)
  expect(screen.getAllByText('L')).toHaveLength(1)

  expect(screen.getByText('1 match not finished, excluded')).toBeTruthy()
  expect(screen.getByText('1 match needs attention, excluded (see History)')).toBeTruthy()
}

describe('Home without a session on a phone (H1)', () => {
  it('shows the whole dashboard with the same numbers as desktop', async () => {
    await seedDashboard()

    desktop = true
    const view = renderHome()
    await screen.findByText('Dashboard')
    expectDashboard()
    view.unmount()

    desktop = false
    renderHome()
    await screen.findByText('Top matchups')
    expect(screen.queryByText('Dashboard')).toBeNull()
    expectDashboard()
  })

  it('keeps the start button and the navigation buttons next to the dashboard', async () => {
    await seedDashboard()
    renderHome()
    await screen.findByText('Top matchups')
    expect(screen.getByText('Start a session')).toBeTruthy()
    // Bento tiles: every navigation action is a whole-tile link.
    for (const name of ['Match History', 'Deck Versions', 'Export data', 'Stats', 'Settings']) {
      expect(screen.getByRole('link', { name })).toBeTruthy()
    }
  })

  it('opens History from the recent form card with a 40 px target', async () => {
    await seedDashboard()
    renderHome()
    await screen.findByText('Recent form')
    const link = screen.getByRole('button', { name: 'History →' })
    expect(link.className).toContain('min-h-10')
    fireEvent.click(link)
    expect(screen.getByTestId('where').textContent).toBe('/history')
  })

  it('shows the not-finished and attention notes even when no match counts yet', async () => {
    await db.matchLogs.add(game({ seriesId: 'abandoned-1', result: 'loss' }))
    await db.series.bulkAdd([seriesRow('abandoned-1'), seriesRow('orphan', { end: 'decided' })])
    renderHome()
    await screen.findByText('1 match not finished, excluded')
    expect(screen.getByText('1 match needs attention, excluded (see History)')).toBeTruthy()
    expect(screen.getByText('No matches logged yet')).toBeTruthy()
    expect(screen.queryByText('Top matchups')).toBeNull()
  })

  it('says so when there are no opponents to rank', async () => {
    await db.matchLogs.add(game({ result: 'win', opponentDeck: '' }))
    renderHome()
    await screen.findByText('Top matchups')
    expect(screen.getByText('No opponent data yet')).toBeTruthy()
  })
})

describe('Home while the series rows load (skeleton)', () => {
  it('shows a skeleton with no numbers instead of a blank screen, on a phone', async () => {
    await seedDashboard()
    const { container } = renderHome()
    // The live queries have not resolved on the first render.
    expect(screen.getByLabelText('Loading home')).toBeTruthy()
    expect(container.textContent).not.toMatch(/\d/)
    expect(container.textContent).not.toContain('Start a session')
    await waitFor(() => expect(screen.queryByLabelText('Loading home')).toBeNull())
    expect(tile('Matches')).toBe('3')
  })

  it('also shows it on desktop', async () => {
    desktop = true
    renderHome()
    expect(screen.getByLabelText('Loading home')).toBeTruthy()
    await waitFor(() => expect(screen.queryByLabelText('Loading home')).toBeNull())
  })
})

function valuesIn(container: HTMLElement | null | undefined, labels: string[]): Record<string, string | undefined> {
  const scope = within(container as HTMLElement)
  return Object.fromEntries(labels.map(label => [label, scope.getByText(label).nextElementSibling?.textContent ?? undefined]))
}

function sessionCard(): HTMLElement {
  return screen.getByText('Logged').parentElement?.parentElement as HTMLElement
}

function allTimeCard(): HTMLElement {
  return screen.getByText('All-time').parentElement as HTMLElement
}

describe('Home with an active session, two sessions logged', () => {
  beforeEach(() => {
    useActiveSession.getState().setActiveSession(session('s1', true), DECK, VERSION)
  })

  async function expectSessionOnly() {
    // Session figures: only s1 (2-1-0), never the s2 loss, win, concession or abandoned match.
    expect(valuesIn(sessionCard(), ['Win rate', 'Logged', 'Record'])).toEqual({ 'Win rate': '67%', Logged: '3', Record: '2–1–0' })
    expect(screen.getByText('1-win streak')).toBeTruthy()
    expect(screen.getByText('league · match 4')).toBeTruthy()
    expect(screen.getByText('1 match not finished, excluded')).toBeTruthy()
    expect(screen.getByText('1 match needs attention, excluded (see History)')).toBeTruthy()
    expect(screen.queryByText('2 matches not finished, excluded')).toBeNull()
    // All-time: s1 + s2, 3-4-0 over 7 matches.
    expect(valuesIn(allTimeCard(), ['Matches', 'Win rate', 'Wins', 'Losses'])).toEqual({ Matches: '7', 'Win rate': '43%', Wins: '3', Losses: '4' })
  }

  it('phone: session figures cover only the active session, all-time covers both', async () => {
    await seedTwoSessions()
    renderHome()
    await screen.findByText('Log next match')
    await expectSessionOnly()
    expect(screen.getByText('Last 3 matches')).toBeTruthy()
    expect(screen.getAllByText('W')).toHaveLength(2)
    expect(screen.getAllByText('L')).toHaveLength(1)
  })

  it('desktop: the same split between session and all-time', async () => {
    await seedTwoSessions()
    desktop = true
    renderHome()
    await screen.findByText("You're up next.")
    await expectSessionOnly()
    expect(screen.getByText('Last 3 matches')).toBeTruthy()
  })
})

describe('Home with no session, two sessions logged', () => {
  it('shows s1 + s2 in the dashboard, with the same numbers on phone and desktop', async () => {
    await seedTwoSessions()
    const expectBoth = () => {
      expect(tile('Matches')).toBe('7')
      expect(tile('Win rate')).toBe('43%')
      expect(tile('Record')).toBe('3–4–0')
      expect(screen.getByText('2 matches not finished, excluded')).toBeTruthy()
      expect(screen.getByText('1 match needs attention, excluded (see History)')).toBeTruthy()
    }
    desktop = true
    const view = renderHome()
    await screen.findByText('Dashboard')
    expectBoth()
    view.unmount()
    desktop = false
    renderHome()
    await screen.findByText('Top matchups')
    expectBoth()
  })
})

describe('Home touch targets on a phone (H4)', () => {
  it('makes the About button 40 px without a session', async () => {
    renderHome()
    await screen.findByText('Start a session')
    expect(screen.getByRole('button', { name: 'About this app' }).className).toContain('w-10 h-10')
  })

  it('makes the About button and the Settings link 40 px in a session', async () => {
    useActiveSession.getState().setActiveSession(session('s1', true), DECK, VERSION)
    renderHome()
    await screen.findByText('Log next match')
    expect(screen.getByRole('button', { name: 'About this app' }).className).toContain('w-10 h-10')
    // Settings is now a whole bento tile, well above 40 px.
    expect(screen.getByRole('link', { name: 'Settings' }).className).toContain('min-h-[104px]')
  })
})
