// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import MatchHistory from './MatchHistory'
import type { MatchLog } from '../types'
import { UndoConflictError, type Mutation } from '../db/seriesRepo'

const mutation = {
  before: { seriesId: 'bo3', row: null, games: [{ id: 'g1' }, { id: 'g2' }, { id: 'g3' }] },
  after: { seriesId: 'bo3', row: null, games: [] },
} as unknown as Mutation
const deleteSeries = vi.fn().mockResolvedValue(mutation)
const undo = vi.fn().mockResolvedValue(undefined)

let seeded: MatchLog[] = []
vi.mock('../hooks/useMatches', () => ({
  useMatches: () => ({ matches: seeded, loading: false, deleteSeries, undo }),
}))
vi.mock('../hooks/useIsDesktop', () => ({ useIsDesktop: () => true }))
// The Toaster lives in App, so assert on the toast the page raises.
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

let n = 0
function game(overrides: Partial<MatchLog> = {}): MatchLog {
  n += 1
  return {
    id: `m${n}`,
    sessionId: 's1',
    sessionDate: '2026-08-18',
    sessionType: 'league',
    location: 'Local league',
    myDeck: 'Dragapult Dusknoir',
    myDeckVersion: 'v1.0.0',
    bestOf: 3,
    opponentDeck: 'Gardevoir ex',
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 4,
    brickLevel: 'none',
    primaryCause: '',
    createdAt: `2026-08-18T10:0${n}:00.000Z`,
    ...overrides,
  }
}

afterEach(cleanup)

function renderHistory() {
  return render(<MemoryRouter><MatchHistory /></MemoryRouter>)
}

describe('History with a best-of-three', () => {
  beforeEach(() => {
    n = 0
    deleteSeries.mockClear()
    undo.mockReset()
    undo.mockResolvedValue(undefined)
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
    // One BO3 won 2-1 — the bug was that this showed up as three separate logs.
    seeded = [
      game({ id: 'g1', seriesId: 'bo3', gameNumber: 1, result: 'win' }),
      game({ id: 'g2', seriesId: 'bo3', gameNumber: 2, result: 'loss' }),
      game({ id: 'g3', seriesId: 'bo3', gameNumber: 3, result: 'win' }),
    ]
  })

  it('shows the three games as a single match entry', () => {
    renderHistory()
    expect(screen.getAllByText('Gardevoir ex')).toHaveLength(1)
  })

  it('shows the series record rather than the individual games', () => {
    renderHistory()
    expect(screen.getByText('2–1')).toBeTruthy()
  })

  it('counts the match once in the totals, not three times', () => {
    renderHistory()
    // Header reads "1 matches · 3 games · 1 days"
    expect(screen.getByText(/1 matches · 3 games/)).toBeTruthy()
    // Win rate is 100% (one series won), not 67% (two games of three)
    const winRateCard = screen.getByText('Win rate').parentElement!
    expect(within(winRateCard).getByText('100')).toBeTruthy()
  })

  it('counts the day header as one win, not two wins and a loss', () => {
    renderHistory()
    expect(screen.getByText('1W')).toBeTruthy()
    expect(screen.getByText('0L')).toBeTruthy()
  })

  it('reveals each game only after expanding the match', () => {
    renderHistory()
    expect(screen.queryByText('G1')).toBeNull()
    fireEvent.click(screen.getByText('Gardevoir ex'))
    expect(screen.getByText('G1')).toBeTruthy()
    expect(screen.getByText('G2')).toBeTruthy()
    expect(screen.getByText('G3')).toBeTruthy()
  })

  it('deletes the whole match, all three games, from one confirmation', async () => {
    renderHistory()
    fireEvent.click(screen.getByText('Gardevoir ex'))
    fireEvent.click(screen.getByText('Delete match'))
    expect(screen.getByText(/Delete all 3 games\?/)).toBeTruthy()
    fireEvent.click(screen.getByText('Delete'))
    expect(deleteSeries).toHaveBeenCalledWith('bo3')
  })

  it('offers an undo so a mis-click does not destroy the match', async () => {
    renderHistory()
    fireEvent.click(screen.getByText('Gardevoir ex'))
    fireEvent.click(screen.getByText('Delete match'))
    fireEvent.click(screen.getByText('Delete'))

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    const options = vi.mocked(toast.success).mock.calls[0][1] as { action?: { label: string; onClick: () => void } }
    expect(options.action?.label).toBe('Undo')

    options.action!.onClick()
    expect(undo).toHaveBeenCalledWith(mutation)
  })

  it('explains when the match changed and undo is no longer possible', async () => {
    undo.mockRejectedValue(new UndoConflictError())
    renderHistory()
    fireEvent.click(screen.getByText('Gardevoir ex'))
    fireEvent.click(screen.getByText('Delete match'))
    fireEvent.click(screen.getByText('Delete'))

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    const options = vi.mocked(toast.success).mock.calls[0][1] as { action?: { label: string; onClick: () => void } }
    options.action!.onClick()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This match changed since; undo is no longer possible'))
  })
})

describe('History with best-of-one logs', () => {
  beforeEach(() => {
    n = 0
    seeded = [
      game({ id: 'a', seriesId: 'sa', bestOf: 1, gameNumber: undefined, result: 'win', opponentDeck: 'Charizard ex' }),
      game({ id: 'b', seriesId: 'sb', bestOf: 1, gameNumber: undefined, result: 'loss', opponentDeck: 'Miraidon ex' }),
    ]
  })

  it('lists each BO1 as its own match', () => {
    renderHistory()
    expect(screen.getByText('Charizard ex')).toBeTruthy()
    expect(screen.getByText('Miraidon ex')).toBeTruthy()
    expect(screen.getByText(/2 matches · 2 games/)).toBeTruthy()
  })

  it('does not show a series record for a single game', () => {
    renderHistory()
    expect(screen.queryByText('1–0')).toBeNull()
  })
})

describe('History with logs from before series tracking existed', () => {
  beforeEach(() => {
    n = 0
    // No seriesId: these must stay visible rather than being merged by guesswork.
    seeded = [game({ id: 'old1', seriesId: undefined }), game({ id: 'old2', seriesId: undefined })]
  })

  it('keeps unmigrated logs listed separately', () => {
    renderHistory()
    expect(screen.getAllByText('Gardevoir ex')).toHaveLength(2)
  })
})
