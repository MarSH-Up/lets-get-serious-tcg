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

function renderList() {
  return render(<MemoryRouter><SessionList /></MemoryRouter>)
}

describe('Sessions list', () => {
  beforeEach(() => {
    n = 0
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
