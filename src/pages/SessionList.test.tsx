// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import SessionList from './SessionList'
import type { MatchLog, SeriesRow, Session } from '../types'

const deleteSession = vi.fn()
const restoreSession = vi.fn()
const clearSession = vi.fn()

const LEAGUE: Session = {
  id: 'league', type: 'league_cup', location: 'Local League Cup', sessionDate: '2026-08-20',
  myDeckId: 'd1', myDeckVersionId: 'v1', bestOf: 3, isActive: false, createdAt: '2026-08-20T10:00:00.000Z',
}
const EMPTY: Session = {
  id: 'empty', type: 'testing', location: 'Home', sessionDate: '2026-08-01',
  myDeckId: 'd1', myDeckVersionId: 'v1', isActive: false, createdAt: '2026-08-01T10:00:00.000Z',
}

let n = 0
function game(sessionId: string, seriesId: string, result: MatchLog['result']): MatchLog {
  n += 1
  return {
    id: `m${n}`, seriesId, sessionId, sessionDate: '2026-08-20', sessionType: 'league_cup',
    location: 'Local League Cup', myDeck: 'Gardevoir ex', myDeckVersion: 'v1.0.0', bestOf: 3,
    opponentDeck: 'Charizard ex', opponentDeckConfidence: 'certain', result,
    firstOrSecond: 'first', setupQuality: 4, brickLevel: 'none', primaryCause: '',
    createdAt: `2026-08-20T10:0${n}:00.000Z`,
  }
}

let activeSessionId: string | null = null
let seriesRowsFixture: SeriesRow[] = []

vi.mock('../hooks/useSessions', () => ({
  useSessions: () => ({
    sessions: [LEAGUE, EMPTY],
    // One best-of-three won 2-1, plus a straight loss.
    matches: [
      game('league', 'bo3', 'win'), game('league', 'bo3', 'loss'), game('league', 'bo3', 'win'),
      game('league', 'solo', 'loss'),
    ],
    seriesRows: seriesRowsFixture,
    loading: false,
    deleteSession,
    restoreSession,
    endSession: vi.fn(),
    refresh: vi.fn(),
  }),
}))
vi.mock('../store/useActiveSession', () => ({
  useActiveSession: () => ({
    activeSession: activeSessionId ? { id: activeSessionId } : null,
    clearSession,
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

afterEach(cleanup)

function setViewport(desktop: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: desktop, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

function emptySessionRow(id: string, end: 'abandoned' | 'decided'): SeriesRow {
  return {
    id, sessionId: 'empty', bestOf: 1, verification: 'verified', end,
    context: {
      sessionId: 'empty', sessionDate: '2026-08-01', sessionType: 'testing', location: 'Home',
      myDeck: 'Gardevoir ex', myDeckVersion: 'v1.0.0', bestOf: 1,
      opponentDeck: 'Charizard ex', opponentDeckConfidence: 'certain', primaryCause: '',
    },
    createdAt: '2026-08-01T10:00:00.000Z', updatedAt: '2026-08-01T10:00:00.000Z',
  }
}

function renderList() {
  return render(<MemoryRouter><SessionList /></MemoryRouter>)
}

describe('Sessions list', () => {
  beforeEach(() => {
    n = 0
    setViewport(true)
    activeSessionId = null
    seriesRowsFixture = []
    deleteSession.mockReset()
    deleteSession.mockResolvedValue({ session: LEAGUE, games: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }, { id: 'm4' }] })
    restoreSession.mockReset()
    clearSession.mockReset()
    vi.mocked(toast.success).mockClear()
  })

  it('lists every session, newest first', () => {
    renderList()
    expect(screen.getByText('2026-08-20')).toBeTruthy()
    expect(screen.getByText('2026-08-01')).toBeTruthy()
  })

  it('counts matches rather than games, so a best-of-three counts once', () => {
    renderList()
    expect(screen.getByText('2 matches · 4 games')).toBeTruthy()
  })

  it('says No data, not nothing logged, when every match of a session was abandoned', () => {
    seriesRowsFixture = [{
      id: 'gone', sessionId: 'empty', bestOf: 1, verification: 'verified', end: 'abandoned',
      context: {
        sessionId: 'empty', sessionDate: '2026-08-01', sessionType: 'testing', location: 'Home',
        myDeck: 'Gardevoir ex', myDeckVersion: 'v1.0.0', bestOf: 1,
        opponentDeck: 'Charizard ex', opponentDeckConfidence: 'certain', primaryCause: '',
      },
      createdAt: '2026-08-01T10:00:00.000Z', updatedAt: '2026-08-01T10:00:00.000Z',
    }]
    renderList()
    expect(screen.getByText('No data')).toBeTruthy()
    expect(screen.queryByText('nothing logged')).toBeNull()
  })

  it('says plainly when a session has nothing logged', () => {
    renderList()
    expect(screen.getByText('nothing logged')).toBeTruthy()
  })

  it('states how much will be destroyed before deleting', () => {
    renderList()
    fireEvent.click(screen.getAllByText('Delete')[0])
    expect(screen.getByText(/Delete this session and the 2 matches logged in it \(4 games\)\?/)).toBeTruthy()
  })

  it('does not delete until the confirmation is accepted', () => {
    renderList()
    fireEvent.click(screen.getAllByText('Delete')[0])
    expect(deleteSession).not.toHaveBeenCalled()
  })

  it('deletes the session and its games once confirmed', async () => {
    renderList()
    fireEvent.click(screen.getAllByText('Delete')[0])
    // Opening the confirmation hides that row's trigger, so the first
    // remaining "Delete" is the confirmation's own.
    fireEvent.click(screen.getAllByText('Delete')[0])
    await waitFor(() => expect(deleteSession).toHaveBeenCalledWith('league'))
  })

  it('offers an undo that puts the session and its games back', async () => {
    renderList()
    fireEvent.click(screen.getAllByText('Delete')[0])
    // Opening the confirmation hides that row's trigger, so the first
    // remaining "Delete" is the confirmation's own.
    fireEvent.click(screen.getAllByText('Delete')[0])

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    const options = vi.mocked(toast.success).mock.calls[0][1] as { action?: { label: string; onClick: () => void } }
    expect(options.action?.label).toBe('Undo')
    options.action!.onClick()
    expect(restoreSession).toHaveBeenCalledWith(expect.objectContaining({ session: LEAGUE }))
  })

  it('warns when the session being deleted is the live one, and stops logging into it', async () => {
    activeSessionId = 'league'
    renderList()
    expect(screen.getByText('Live')).toBeTruthy()

    fireEvent.click(screen.getAllByText('Delete')[0])
    expect(screen.getByText(/session you are logging into right now/)).toBeTruthy()

    // Opening the confirmation hides that row's trigger, so the first
    // remaining "Delete" is the confirmation's own.
    fireEvent.click(screen.getAllByText('Delete')[0])
    await waitFor(() => expect(clearSession).toHaveBeenCalled())
  })

  it('offers a shorter confirmation for a session with nothing in it', () => {
    renderList()
    fireEvent.click(screen.getAllByText('Delete')[1])
    expect(screen.getByText('Delete this empty session?')).toBeTruthy()
  })
})

describe('Sessions list on a phone (N2, Y6)', () => {
  beforeEach(() => {
    n = 0
    setViewport(false)
    activeSessionId = null
    seriesRowsFixture = []
    deleteSession.mockReset()
    deleteSession.mockResolvedValue({ session: LEAGUE, games: [] })
    vi.mocked(toast.success).mockClear()
  })

  it('has a header with a back control and the title, at least 40 px tall', () => {
    renderList()
    const back = screen.getByRole('button', { name: 'Back' })
    expect(back.style.minHeight).toBe('40px')
    expect(screen.getByRole('heading', { name: 'Sessions' })).toBeTruthy()
  })

  it('uses 16 px side gutters', () => {
    renderList()
    const page = screen.getByRole('heading', { name: 'Sessions' }).closest('header')?.parentElement as HTMLElement
    expect(page.style.padding).toMatch(/^0(px)? 16px/)
  })

  it('keeps the New session action at least 40 px tall', () => {
    renderList()
    expect(screen.getByRole('button', { name: '+ New session' }).style.minHeight).toBe('40px')
  })

  it('gives Delete, its confirmation and Cancel at least 40 px each', () => {
    renderList()
    const trigger = screen.getAllByRole('button', { name: 'Delete' })[0]
    expect(trigger.style.minHeight).toBe('40px')
    fireEvent.click(trigger)
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    // The first remaining Delete is the confirmation's own: the row's trigger is hidden while confirming.
    const confirm = screen.getAllByRole('button', { name: 'Delete' })[0]
    expect(cancel.style.minHeight).toBe('40px')
    expect(confirm.style.minHeight).toBe('40px')
    expect(confirm.textContent).toBe('Delete')
  })

  it('still deletes only after the confirmation, and Cancel backs out', () => {
    renderList()
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0])
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(deleteSession).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
  })

  it('stacks the row so figures do not squeeze beside the actions', () => {
    renderList()
    const row = screen.getByText('2026-08-20').closest('[data-session-row]')?.querySelector('[data-session-main]') as HTMLElement
    expect(row.style.flexDirection).toBe('column')
  })
})

describe.each([['desktop', true], ['phone', false]] as const)('Sessions list exclusion note on %s (N2)', (_name, desktop) => {
  beforeEach(() => {
    n = 0
    setViewport(desktop)
    activeSessionId = null
    seriesRowsFixture = []
  })

  it('says how many matches were left out because they were not finished', () => {
    seriesRowsFixture = [emptySessionRow('a', 'abandoned'), emptySessionRow('b', 'abandoned')]
    renderList()
    expect(screen.getByText('2 matches not finished, excluded')).toBeTruthy()
  })

  it('says how many need attention, in the same words as Home', () => {
    seriesRowsFixture = [emptySessionRow('c', 'decided')]
    renderList()
    expect(screen.getByText('1 match needs attention, excluded (see History)')).toBeTruthy()
  })

  it('says nothing when nothing was left out', () => {
    renderList()
    expect(screen.queryByText(/excluded/)).toBeNull()
  })
})
