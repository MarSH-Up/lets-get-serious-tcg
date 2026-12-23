// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import MatchHistory from './MatchHistory'
import Stats from './Stats'
import Home from './Home'
import DeckVersions from './DeckVersions'
import { SeriesEndField } from '../components/SeriesEndField'
import { db } from '../db/database'
import { ARCHETYPE_SEED } from '../data/archetypeSeed'
import { useActiveSession } from '../store/useActiveSession'
import type { Deck, DeckVersion, MatchLog } from '../types'

/**
 * Mobile is the primary platform: every M1 screen is rendered here at the
 * phone layout (useIsDesktop false), which is where the parity gaps were.
 */

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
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

const DECK: Deck = { id: 'dA', name: 'Dragapult', archetype: '', createdAt: '2026-08-01T00:00:00.000Z' }
const VERSION: DeckVersion = {
  id: 'vA', deckId: 'dA', versionLabel: 'v1.0.0',
  deckCards: [{ pokewalletId: 'p1', name: 'Dreepy', setCode: 'TWM', setName: 'TWM', cardNumber: '128', quantity: 4, role: 'starter' }],
  createdAt: '2026-08-01T00:00:00.000Z',
}

// A best of three that stopped at 1-0, logged with an old build round 3, so every chip shows.
function undecidedLegacyBo3(): MatchLog {
  return game({ id: 'legacy', seriesId: 'bo3', bestOf: 3, gameNumber: 1, roundNumber: 3, opponentDeck: 'Gardevoir ex' })
}

beforeEach(async () => {
  n = 0
  if ((await db.archetypes.count()) === 0) await db.archetypes.bulkAdd(ARCHETYPE_SEED)
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.decks.clear(), db.deckVersions.clear(), db.sessions.clear()])
  useActiveSession.getState().clearSession()
})
afterEach(cleanup)

function renderPage(page: React.ReactElement) {
  return render(<MemoryRouter>{page}</MemoryRouter>)
}

async function renderHistory() {
  renderPage(<MatchHistory />)
  await waitFor(() => expect(screen.queryByLabelText('Loading history')).toBeNull())
}

describe('History row on a phone', () => {
  beforeEach(async () => {
    await db.matchLogs.put(undecidedLegacyBo3())
  })

  it('lets the chip line wrap instead of overflowing (Y1)', async () => {
    await renderHistory()
    const chipLine = screen.getByText('Check this match').parentElement as HTMLElement
    expect(chipLine.style.flexWrap).toBe('wrap')
    expect(chipLine.style.minWidth).toMatch(/^0(px)?$/)
  })

  it('shows why the match is flagged as text (Y2)', async () => {
    await renderHistory()
    expect(screen.getByText(/Best of 3 without a winner/)).toBeTruthy()
  })

  it('gives Fix a 40 px touch target (Y3)', async () => {
    await renderHistory()
    expect(screen.getByRole('button', { name: 'Fix' }).style.minHeight).toBe('40px')
  })
})

describe('Fix dialog on a phone (Y4)', () => {
  beforeEach(async () => {
    await db.matchLogs.put(undecidedLegacyBo3())
  })

  it('scrolls within the viewport so Save stays reachable', async () => {
    await renderHistory()
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.className).toContain('max-h-[90dvh]')
    expect(dialog.className).toContain('overflow-y-auto')
    expect(within(dialog).getByRole('button', { name: 'Save correction' })).toBeTruthy()
  })

  it('has option rows at least 40 px tall', async () => {
    await renderHistory()
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    const option = (await screen.findByLabelText('Ended by time')).closest('label') as HTMLElement
    expect(option.className).toContain('min-h-10')
  })

  it('repeats why the match is flagged at the top of the dialog', async () => {
    await renderHistory()
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Best of 3 without a winner/)).toBeTruthy()
  })
})

describe('Stats header on a phone (S1)', () => {
  it('shows the match count next to the game count', async () => {
    const seriesId = 'bo3-won'
    await db.matchLogs.bulkAdd([
      game({ seriesId, bestOf: 3, gameNumber: 1, result: 'win' }),
      game({ seriesId, bestOf: 3, gameNumber: 2, result: 'win' }),
      game({ result: 'loss' }),
    ])
    renderPage(<Stats />)
    await screen.findByText('2 matches · 3 games')
  })
})

describe('How it ended on a phone (L2)', () => {
  it('gives every option a 40 px touch target', () => {
    render(<SeriesEndField bestOf={3} games={['win']} value="concession" override={null} onChange={() => {}} />)
    const options = screen.getAllByRole('radio')
    expect(options.length).toBeGreaterThan(5)
    for (const option of options) expect(option.style.minHeight).toBe('40px')
  })
})

describe('Deck stats on a phone (D4)', () => {
  it('uses readable 12 px text for the M1 lines', async () => {
    await db.decks.add(DECK)
    await db.deckVersions.add(VERSION)
    await db.matchLogs.bulkAdd([
      game({ myDeckId: 'dA', myDeckVersionId: 'vA', result: 'win' }),
      game({ seriesId: 'gone', myDeckId: 'dA', myDeckVersionId: 'vA', result: 'loss' }),
    ])
    await db.series.add({
      id: 'gone', sessionId: 's1', myDeckId: 'dA', myDeckVersionId: 'vA', bestOf: 1, verification: 'verified', end: 'abandoned',
      context: {
        sessionId: 's1', sessionDate: '2026-08-18', sessionType: 'league', location: 'store',
        myDeck: 'Dragapult', myDeckVersion: 'v1.0.0', bestOf: 1,
        opponentDeck: 'Gardevoir ex', opponentDeckConfidence: 'certain', primaryCause: '',
      },
      createdAt: '2026-08-18T09:00:00.000Z', updatedAt: '2026-08-18T09:00:00.000Z',
    })
    renderPage(<DeckVersions />)
    fireEvent.click(await screen.findByRole('button', { name: /Dragapult/ }))
    for (const text of ['Win rate', '1 match', '1–0', '1 match not finished, excluded']) {
      expect((screen.getByText(text) as HTMLElement).style.fontSize).toBe('12px')
    }
  })
})

describe('Home without a session on a phone (H1b)', () => {
  it('shows deck performance grouped by deck id, labeling unknown ids as unlinked', async () => {
    await db.decks.add({ ...DECK, name: 'Alpha', id: 'd1' })
    await db.matchLogs.bulkAdd([
      game({ myDeck: 'Old Alpha Name', myDeckId: 'd1', result: 'win' }),
      game({ myDeck: 'Alpha', myDeckId: 'd1', result: 'loss' }),
      game({ myDeck: 'Ghost', myDeckId: 'gone', result: 'win' }),
    ])
    renderPage(<Home />)
    await screen.findByText('Deck performance')
    expect(screen.getByText('Alpha')).toBeTruthy()
    expect(screen.getByText('1–1 · 2 matches')).toBeTruthy()
    expect(screen.getByText('Ghost (unlinked)')).toBeTruthy()
    expect(screen.queryByText('Old Alpha Name')).toBeNull()
    // The start button stays the first thing on the screen.
    expect(screen.getByText('Start a session')).toBeTruthy()
  })
})
