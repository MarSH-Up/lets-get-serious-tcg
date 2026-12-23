// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Home from '../pages/Home'
import Stats from '../pages/Stats'
import DeckVersions from '../pages/DeckVersions'
import { db } from '../db/database'
import { ARCHETYPE_SEED } from '../data/archetypeSeed'
import { useActiveSession } from '../store/useActiveSession'
import type { Deck, DeckVersion, MatchLog, MatchResult, SeriesRow, Session } from '../types'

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
    id: `g${n}`,
    seriesId: `solo-${n}`,
    sessionId: 's1',
    sessionDate: '2026-08-18',
    sessionType: 'league',
    location: 'store',
    myDeck: 'Dragapult',
    myDeckVersion: 'v1.0.0',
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

function deck(id: string, name: string): Deck {
  return { id, name, archetype: '', createdAt: '2026-08-01T00:00:00.000Z' }
}

function version(id: string, deckId: string, label = 'v1.0.0'): DeckVersion {
  return {
    id,
    deckId,
    versionLabel: label,
    // A role on one card is what makes the stats panel render.
    deckCards: [{ pokewalletId: 'p1', name: 'Dreepy', setCode: 'TWM', setName: 'TWM', cardNumber: '128', quantity: 4, role: 'starter' }],
    createdAt: '2026-08-01T00:00:00.000Z',
  }
}

function series(results: MatchResult[], extra: Partial<MatchLog> = {}): MatchLog[] {
  const seriesId = `bo3-${n + 1}`
  return results.map((result, i) => game({ seriesId, gameNumber: i + 1, bestOf: 3, result, ...extra }))
}

async function seed(rows: { games?: MatchLog[]; series?: SeriesRow[]; decks?: Deck[]; versions?: DeckVersion[] }) {
  await db.matchLogs.bulkAdd(rows.games ?? [])
  await db.series.bulkAdd(rows.series ?? [])
  await db.decks.bulkAdd(rows.decks ?? [])
  await db.deckVersions.bulkAdd(rows.versions ?? [])
}

beforeEach(async () => {
  n = 0
  // useArchetypes seeds an empty table with a write, which a live query forbids.
  if ((await db.archetypes.count()) === 0) await db.archetypes.bulkAdd(ARCHETYPE_SEED)
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.decks.clear(), db.deckVersions.clear(), db.sessions.clear()])
  useActiveSession.getState().clearSession()
})
afterEach(cleanup)

function renderPage(page: React.ReactElement) {
  return render(<MemoryRouter>{page}</MemoryRouter>)
}

describe('Home', () => {
  it('all-time record is unchanged for legacy data', async () => {
    // Six legacy single-game matches: 3 wins, 2 losses, 1 tie.
    const results: MatchResult[] = ['win', 'win', 'win', 'loss', 'loss', 'tie']
    await seed({ games: results.map(result => game({ result })) })
    renderPage(<Home />)
    await screen.findByText('3–2–1')
  })

  it('groups deck performance by deck id, labeling unknown ids as unlinked', async () => {
    await seed({
      decks: [deck('d1', 'Alpha')],
      games: [
        game({ myDeck: 'Old Alpha Name', myDeckId: 'd1', result: 'win' }),
        game({ myDeck: 'Alpha', myDeckId: 'd1', result: 'loss' }),
        game({ myDeck: 'Ghost', myDeckId: 'gone', result: 'win' }),
      ],
    })
    renderPage(<Home />)
    await screen.findByText('Alpha')
    expect(screen.getByText('1–1 · 2 matches')).toBeTruthy()
    expect(screen.getByText('Ghost (unlinked)')).toBeTruthy()
    expect(screen.queryByText('Old Alpha Name')).toBeNull()
  })

  it('discloses matches that were not finished', async () => {
    await seed({
      games: [game({ result: 'win' }), game({ seriesId: 'abandoned-1', result: 'loss' })],
      series: [seriesRow('abandoned-1')],
    })
    renderPage(<Home />)
    await screen.findByText('1 match not finished, excluded')
  })

  it('leaves out a decided match whose games are gone and says it needs attention', async () => {
    await seed({
      games: [game({ result: 'win' })],
      series: [seriesRow('orphan', { end: 'decided' })],
    })
    renderPage(<Home />)
    await screen.findByText('1 match needs attention, excluded (see History)')
    expect(screen.getByText('1–0–0')).toBeTruthy()
  })

  it('streak counts matches, not games', async () => {
    const session: Session = {
      id: 's1', type: 'league', location: 'store', sessionDate: '2026-08-18',
      myDeckId: 'd1', myDeckVersionId: 'v1', isActive: true, createdAt: '2026-08-18T09:00:00.000Z',
    }
    useActiveSession.getState().setActiveSession(session, deck('d1', 'Alpha'), version('v1', 'd1'))
    await seed({
      games: [game({ result: 'loss' }), ...series(['win', 'win'])],
    })
    renderPage(<Home />)
    await screen.findByText('1-win streak')
  })

  it('session record ignores series rows from other sessions', async () => {
    const session: Session = {
      id: 's1', type: 'league', location: 'store', sessionDate: '2026-08-18',
      myDeckId: 'd1', myDeckVersionId: 'v1', isActive: true, createdAt: '2026-08-18T09:00:00.000Z',
    }
    useActiveSession.getState().setActiveSession(session, deck('d1', 'Alpha'), version('v1', 'd1'))
    const otherContext = { ...seriesRow('x').context, sessionId: 's2' }
    await seed({
      games: [game({ result: 'win' }), game({ sessionId: 's2', seriesId: 'other-decided', result: 'loss' })],
      series: [
        // A concession with no games and a decided match, both in another session.
        seriesRow('other-concession', { sessionId: 's2', end: 'concession', resultOverride: 'loss', context: otherContext, createdAt: '2026-08-18T11:00:00.000Z' }),
        seriesRow('other-decided', { sessionId: 's2', bestOf: 1, end: 'decided', context: { ...otherContext, bestOf: 1 } }),
      ],
    })
    renderPage(<Home />)
    await screen.findByText('1-win streak')
    expect(screen.getByText('league · match 2')).toBeTruthy()
  })
})

describe('DeckVersions', () => {
  async function openAllDecks() {
    await screen.findAllByRole('button', { name: /Dragapult/ })
    for (const button of screen.getAllByRole('button', { name: /Dragapult/ })) fireEvent.click(button)
  }

  it('isolates versions with the same label across decks', async () => {
    await seed({
      decks: [deck('dA', 'Dragapult'), deck('dB', 'Dragapult')],
      versions: [version('vA', 'dA'), version('vB', 'dB')],
      games: [
        game({ myDeckId: 'dA', myDeckVersionId: 'vA', result: 'win' }),
        game({ myDeckId: 'dA', myDeckVersionId: 'vA', result: 'loss' }),
        game({ myDeckId: 'dB', myDeckVersionId: 'vB', result: 'win' }),
      ],
    })
    renderPage(<DeckVersions />)
    await openAllDecks()
    expect(screen.getAllByText('Deck stats · 2 matches')).toHaveLength(1)
    expect(screen.getAllByText('Deck stats · 1 match')).toHaveLength(1)
  })

  it('shows match win rate with n, not game win rate', async () => {
    await seed({
      decks: [deck('dA', 'Dragapult')],
      versions: [version('vA', 'dA')],
      games: series(['win', 'loss', 'win'], { myDeckId: 'dA', myDeckVersionId: 'vA' }),
    })
    renderPage(<DeckVersions />)
    await openAllDecks()
    expect(screen.getByText('100%')).toBeTruthy()
    expect(screen.getByText('1 match')).toBeTruthy()
    expect(screen.queryByText('67%')).toBeNull()
  })

  it('says no data instead of 0% when a version has no matches', async () => {
    await seed({ decks: [deck('dA', 'Dragapult')], versions: [version('vA', 'dA')] })
    renderPage(<DeckVersions />)
    await openAllDecks()
    expect(screen.getByText('No data')).toBeTruthy()
    expect(screen.queryByText('0%')).toBeNull()
  })

  it('excludes abandoned matches and says so', async () => {
    await seed({
      decks: [deck('dA', 'Dragapult')],
      versions: [version('vA', 'dA')],
      games: [
        game({ myDeckId: 'dA', myDeckVersionId: 'vA', result: 'win' }),
        game({ seriesId: 'abandoned-1', myDeckId: 'dA', myDeckVersionId: 'vA', result: 'loss' }),
      ],
      series: [seriesRow('abandoned-1', { myDeckId: 'dA', myDeckVersionId: 'vA' })],
    })
    renderPage(<DeckVersions />)
    await openAllDecks()
    expect(screen.getByText('1 match not finished, excluded')).toBeTruthy()
    expect(screen.getByText('100%')).toBeTruthy()
  })
})

describe('DeckVersions needs attention', () => {
  it('leaves out a decided match whose games are gone and says so', async () => {
    await seed({
      decks: [deck('dA', 'Dragapult')],
      versions: [version('vA', 'dA')],
      games: [game({ myDeckId: 'dA', myDeckVersionId: 'vA', result: 'win' })],
      series: [seriesRow('orphan', { end: 'decided', myDeckId: 'dA', myDeckVersionId: 'vA' })],
    })
    renderPage(<DeckVersions />)
    await screen.findAllByRole('button', { name: /Dragapult/ })
    for (const button of screen.getAllByRole('button', { name: /Dragapult/ })) fireEvent.click(button)
    expect(screen.getByText('1 match needs attention, excluded (see History)')).toBeTruthy()
    expect(screen.getByText('100%')).toBeTruthy()
  })
})

describe('Stats', () => {
  it('session type performance is match-level', async () => {
    await seed({
      games: [
        ...series(['win', 'win'], { sessionType: 'league', opponentDeck: 'Gardevoir ex' }),
        game({ sessionType: 'league', result: 'loss', opponentDeck: 'Gholdengo ex' }),
        game({ sessionType: 'online', result: 'win', opponentDeck: 'Charizard ex' }),
        game({ sessionType: 'online', result: 'win', opponentDeck: 'Charizard ex' }),
      ],
    })
    renderPage(<Stats />)
    const card = (await screen.findByText('Performance by session type')).parentElement as HTMLElement
    // Two matches (a 2-0 and a loss), not three games at 67%.
    expect(within(card).getByText('1–1')).toBeTruthy()
    expect(within(card).getByText('50%')).toBeTruthy()
    expect(within(card).getByText('2–0')).toBeTruthy()
  })

  it('excludes abandoned matches and says so', async () => {
    await seed({
      games: [game({ result: 'win' }), game({ seriesId: 'abandoned-1', result: 'loss' })],
      series: [seriesRow('abandoned-1')],
    })
    renderPage(<Stats />)
    await waitFor(() => expect(screen.getByText('1 match not finished, excluded')).toBeTruthy())
  })

  it('leaves out a decided match whose games are gone and says it needs attention', async () => {
    await seed({
      games: [game({ result: 'win' })],
      series: [seriesRow('orphan', { end: 'decided' })],
    })
    renderPage(<Stats />)
    await waitFor(() => expect(screen.getByText('1 match needs attention, excluded (see History)')).toBeTruthy())
  })

  it('counts a best-of-three answer logged once per series as one series', async () => {
    const rowId = 'bo3-series'
    await seed({
      games: [
        game({ seriesId: rowId, gameNumber: 1, bestOf: 3, result: 'win', setupQuality: 5 }),
        game({ seriesId: rowId, gameNumber: 2, bestOf: 3, result: 'win', setupQuality: 5 }),
      ],
      series: [seriesRow(rowId, { end: 'decided', assessmentScope: 'series' })],
    })
    renderPage(<Stats />)
    const card = (await screen.findByText('Win rate by setup quality')).parentElement as HTMLElement
    expect(within(card).getByText('Counts are series.')).toBeTruthy()
  })
})
