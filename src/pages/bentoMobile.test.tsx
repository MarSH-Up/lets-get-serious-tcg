// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import Home from './Home'
import Stats from './Stats'
import { db } from '../db/database'
import { ARCHETYPE_SEED } from '../data/archetypeSeed'
import { useActiveSession } from '../store/useActiveSession'
import type { Deck, DeckVersion, MatchLog, Session } from '../types'

/**
 * Mobile screens use the bento layout (spec §2): a two-column grid of tiles,
 * the most important figure largest and first, every action a whole tile.
 */

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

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

const DECK: Deck = { id: 'd1', name: 'Alpha', archetype: '', createdAt: '2026-08-01T00:00:00.000Z' }
const VERSION: DeckVersion = {
  id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', deckCards: [], createdAt: '2026-08-01T00:00:00.000Z',
}
const SESSION: Session = {
  id: 's1', type: 'league', location: 'store', sessionDate: '2026-08-18',
  myDeckId: 'd1', myDeckVersionId: 'v1', isActive: true, createdAt: '2026-08-18T09:00:00.000Z',
}

/** 2 wins and 1 loss in session s1: 3 matches, 2–1–0, 67%. */
async function seedThreeMatches() {
  await db.decks.add(DECK)
  await db.sessions.add({ ...SESSION, isActive: false })
  await db.matchLogs.bulkAdd([
    game({ result: 'win', opponentDeck: 'Gardevoir ex' }),
    game({ result: 'loss', opponentDeck: 'Gardevoir ex' }),
    game({ result: 'win', opponentDeck: 'Charizard ex' }),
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

function renderAt(page: React.ReactElement, path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={path} element={page} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

function tileOf(text: string): HTMLElement {
  return screen.getByText(text).closest('[data-size]') as HTMLElement
}

function expectLinks(links: Array<[string, string]>) {
  for (const [name, href] of links) {
    const link = screen.getByRole('link', { name })
    expect(link.getAttribute('href')).toBe(href)
    expect(link.getAttribute('data-size')).toBeTruthy()
  }
}

const CELLS: Record<string, number> = { '1x1': 1, '2x1': 2, '2x2': 4 }

/** The grid holding the Meta tile fills every row: its tiles add up to an even number of cells. */
function expectMetaTileInFullRows() {
  const meta = screen.getByRole('link', { name: 'Meta' })
  expect(meta.className).toContain('min-h-[104px]')
  expect(meta.querySelector('svg')).not.toBeNull()
  const tiles = [...(meta.parentElement as HTMLElement).children].filter(el => el.hasAttribute('data-size'))
  const cells = tiles.reduce((sum, el) => sum + CELLS[el.getAttribute('data-size') ?? ''], 0)
  expect(cells % 2).toBe(0)
}

describe('Home without a session, bento on a phone', () => {
  it('opens Meta from its tile, with or without matches, without leaving a gap in the grid', async () => {
    renderAt(<Home />)
    await screen.findByText('No matches logged yet')
    expectMetaTileInFullRows()
    cleanup()

    await seedThreeMatches()
    renderAt(<Home />)
    await screen.findByText('Top matchups')
    expectMetaTileInFullRows()
    fireEvent.click(screen.getByRole('link', { name: 'Meta' }))
    expect(screen.getByTestId('where').textContent).toBe('/meta')
  })

  it('makes the win rate the 2×2 hero with the same figures as before', async () => {
    await seedThreeMatches()
    renderAt(<Home />)
    await screen.findByText('Top matchups')
    const hero = tileOf('Win rate')
    expect(hero.getAttribute('data-size')).toBe('2x2')
    expect(within(hero).getByText('67%')).toBeTruthy()
    expect(within(hero).getByText('3 matches, all time')).toBeTruthy()
    for (const [label, value] of [['Matches', '3'], ['Record', '2–1–0'], ['Sessions', '1']]) {
      expect(tileOf(label).getAttribute('data-size')).toBe('1x1')
      expect(screen.getByText(label).nextElementSibling?.textContent).toBe(value)
    }
  })

  it('shows deck performance, top matchups and recent form as wide tiles', async () => {
    await seedThreeMatches()
    renderAt(<Home />)
    await screen.findByText('Top matchups')
    for (const title of ['Deck performance', 'Top matchups', 'Recent form']) {
      expect(tileOf(title).getAttribute('data-size')).toBe('2x1')
    }
  })

  it('offers every action as a whole-tile link, Testing Lab included', async () => {
    await seedThreeMatches()
    renderAt(<Home />)
    await screen.findByText('Top matchups')
    expectLinks([
      ['Start a session', '/create-session'],
      ['Stats', '/stats'],
      ['Match History', '/history'],
      ['Deck Versions', '/decks'],
      ['Testing Lab', '/testing'],
      ['Meta', '/meta'],
      ['Import game log', '/import-log'],
      ['Export data', '/export'],
      ['Settings', '/settings'],
    ])
  })

  it('opens the Testing Lab from its tile', async () => {
    await seedThreeMatches()
    renderAt(<Home />)
    fireEvent.click(await screen.findByRole('link', { name: 'Testing Lab' }))
    expect(screen.getByTestId('where').textContent).toBe('/testing')
  })

  it('keeps every action, Stats included, when no match is logged yet', async () => {
    renderAt(<Home />)
    await screen.findByText('No matches logged yet')
    expect(screen.queryByText('Win rate')).toBeNull()
    expectLinks([
      ['Start a session', '/create-session'],
      ['Stats', '/stats'],
      ['Match History', '/history'],
      ['Deck Versions', '/decks'],
      ['Testing Lab', '/testing'],
      ['Meta', '/meta'],
      ['Import game log', '/import-log'],
      ['Export data', '/export'],
      ['Settings', '/settings'],
    ])
  })
})

describe('Home with an active session, bento on a phone', () => {
  beforeEach(() => {
    useActiveSession.getState().setActiveSession(SESSION, DECK, VERSION)
  })

  it('puts the session figures in their own group with the win rate as the hero', async () => {
    await seedThreeMatches()
    renderAt(<Home />)
    await screen.findByText('Log next match')
    const group = screen.getByRole('group', { name: 'This session' })
    const hero = within(group).getByText('Win rate').closest('[data-size]') as HTMLElement
    expect(hero.getAttribute('data-size')).toBe('2x2')
    expect(within(hero).getByText('67%')).toBeTruthy()
    expect(within(group).getByText('Logged').nextElementSibling?.textContent).toBe('3')
    expect(within(group).getByText('Record').nextElementSibling?.textContent).toBe('2–1–0')
  })

  it('makes logging the next match a wide primary tile', async () => {
    await seedThreeMatches()
    renderAt(<Home />)
    const cta = await screen.findByRole('link', { name: 'Log next match' })
    expect(cta.getAttribute('href')).toBe('/full-log')
    expect(cta.getAttribute('data-size')).toBe('2x1')
    expect(within(cta).getByText('league · match 4')).toBeTruthy()
  })

  it('offers every action as a tile, Testing Lab included', async () => {
    renderAt(<Home />)
    await screen.findByText('Log next match')
    expectLinks([
      ['Quick log', '/quick-log'],
      ['History', '/history'],
      ['Decks', '/decks'],
      ['Stats', '/stats'],
      ['Testing Lab', '/testing'],
      ['Meta', '/meta'],
      ['Import game log', '/import-log'],
      ['Export', '/export'],
      ['Settings', '/settings'],
      ['New session', '/create-session'],
    ])
    expect(screen.getByRole('button', { name: 'End session' }).getAttribute('data-size')).toBe('1x1')
    expectMetaTileInFullRows()
  })

  it('ends the session from its tile', async () => {
    await db.sessions.add(SESSION)
    renderAt(<Home />)
    fireEvent.click(await screen.findByRole('button', { name: 'End session' }))
    await waitFor(() => expect(useActiveSession.getState().activeSession).toBeNull())
    expect((await db.sessions.get('s1'))?.isActive).toBe(false)
  })
})

/**
 * 4 matches, 5 games: a best of three won 2-0 (first, then second) and a loss
 * going second against Gardevoir ex in league; two wins going first against
 * Charizard ex online. Overall 3–1–0, 75%.
 */
async function seedStats() {
  await db.matchLogs.bulkAdd([
    game({ seriesId: 'bo3', bestOf: 3, gameNumber: 1, result: 'win', firstOrSecond: 'first', opponentDeck: 'Gardevoir ex' }),
    game({ seriesId: 'bo3', bestOf: 3, gameNumber: 2, result: 'win', firstOrSecond: 'second', opponentDeck: 'Gardevoir ex' }),
    game({ result: 'loss', firstOrSecond: 'second', opponentDeck: 'Gardevoir ex', primaryCause: 'misplay' }),
    game({ sessionType: 'online', result: 'win', opponentDeck: 'Charizard ex' }),
    game({ sessionType: 'online', result: 'win', opponentDeck: 'Charizard ex' }),
  ])
}

describe('Stats, bento on a phone', () => {
  it('leads with the match win rate as the 2×2 hero', async () => {
    await seedStats()
    renderAt(<Stats />)
    await screen.findByText('4 matches · 5 games')
    const hero = tileOf('Win rate')
    expect(hero.getAttribute('data-size')).toBe('2x2')
    expect(screen.getByText('Win rate').nextElementSibling?.textContent).toBe('75%')
    expect(within(hero).getByText('3–1–0 · 4 matches')).toBeTruthy()
  })

  it('colours the hero by its value: a losing record is never green', async () => {
    await db.matchLogs.bulkAdd([
      game({ result: 'win' }),
      game({ result: 'loss' }),
      game({ result: 'loss' }),
      game({ result: 'loss' }),
    ])
    renderAt(<Stats />)
    await screen.findByText('4 matches · 4 games')
    const hero = tileOf('Win rate')
    const value = screen.getByText('Win rate').nextElementSibling as HTMLElement
    expect(value.textContent).toBe('25%')
    expect(value.className).toContain('text-lgs-loss')
    expect(value.className).not.toContain('text-lgs-win')
    expect(hero.className).not.toContain('bg-lgs-win')
  })

  it('keeps a winning hero green in its text only, on the default tile', async () => {
    await seedStats()
    renderAt(<Stats />)
    await screen.findByText('4 matches · 5 games')
    const value = screen.getByText('Win rate').nextElementSibling as HTMLElement
    expect(value.className).toContain('text-lgs-win')
    expect(tileOf('Win rate').className).not.toContain('bg-lgs-win')
  })

  it('shows going first and going second as two tiles with their game counts', async () => {
    await seedStats()
    renderAt(<Stats />)
    await screen.findByText('4 matches · 5 games')
    const first = tileOf('Going first')
    const second = tileOf('Going second')
    expect(first.getAttribute('data-size')).toBe('1x1')
    expect(screen.getByText('Going first').nextElementSibling?.textContent).toBe('100%')
    expect(within(first).getByText('3–0 · 3 games')).toBeTruthy()
    expect(screen.getByText('Going second').nextElementSibling?.textContent).toBe('50%')
    expect(within(second).getByText('1–1 · 2 games')).toBeTruthy()
  })

  it('renders every section as a wide tile with the same numbers', async () => {
    await seedStats()
    renderAt(<Stats />)
    await screen.findByText('4 matches · 5 games')
    for (const title of ['Win rate by setup quality', 'Win rate by brick level', 'Loss attribution (1 losses)', 'Matchup breakdown', 'Performance by session type']) {
      expect(tileOf(title).getAttribute('data-size')).toBe('2x1')
    }
    const causes = tileOf('Loss attribution (1 losses)')
    expect(within(causes).getByText('Pilot error')).toBeTruthy()
    const matchups = tileOf('Matchup breakdown')
    expect(within(matchups).getByText('1–1 · 2 matches')).toBeTruthy()
    expect(within(matchups).getByText('2–0 · 2 matches')).toBeTruthy()
    const types = tileOf('Performance by session type')
    expect(within(types).getByText('1–1')).toBeTruthy()
    expect(within(types).getByText('2–0')).toBeTruthy()
  })

  it('leaves the desktop layout without tiles', async () => {
    desktop = true
    await seedStats()
    const { container } = renderAt(<Stats />)
    await screen.findByText('4 matches · 5 games across all sessions')
    expect(container.querySelector('[data-size]')).toBeNull()
    expect(screen.queryByText('Win rate')).toBeNull()
  })
})
