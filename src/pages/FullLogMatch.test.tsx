// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import FullLogMatch from './FullLogMatch'
import type { MatchLog } from '../types'

const updateMatch = vi.fn().mockResolvedValue(undefined)
const createMatch = vi.fn().mockResolvedValue(undefined)
const deleteMatch = vi.fn().mockResolvedValue({ id: 'old-log' })
const restoreMatches = vi.fn()
const navigate = vi.fn()
const getMatch = vi.fn()

/** A log from a past session, with a deck that is not the one in play today. */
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

vi.mock('../hooks/useMatches', () => ({
  useMatches: () => ({
    matches: [],
    loading: false,
    createMatch,
    updateMatch,
    deleteMatch,
    restoreMatches,
    getMatch,
    newSeriesId: () => 'new-series',
  }),
}))
vi.mock('../hooks/useIsDesktop', () => ({ useIsDesktop: () => true }))
vi.mock('../hooks/useArchetypes', () => ({
  useArchetypes: () => ({
    archetypes: [],
    loading: false,
    refresh: vi.fn(),
    addCustomArchetype: vi.fn(),
    getArchetype: () => undefined,
  }),
}))
// No session is active — the case that used to blank out the log's deck.
vi.mock('../store/useActiveSession', () => ({
  useActiveSession: () => ({ activeSession: null, activeDeck: null, activeVersion: null }),
}))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => navigate }
})

afterEach(cleanup)

function renderEditScreen() {
  return render(
    <MemoryRouter initialEntries={['/history/old-log/edit']}>
      <Routes>
        <Route path="/history/:id/edit" element={<FullLogMatch />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('Editing a log from a past session', () => {
  beforeEach(() => {
    updateMatch.mockClear()
    createMatch.mockClear()
    deleteMatch.mockClear()
    navigate.mockClear()
    getMatch.mockReset()
    getMatch.mockResolvedValue(OLD_LOG)
  })

  it('loads the stored values into the form', async () => {
    renderEditScreen()
    await waitFor(() => expect(screen.getByDisplayValue('Gardevoir ex')).toBeTruthy())
  })

  it('shows which date and deck the log belongs to', async () => {
    renderEditScreen()
    await waitFor(() => {
      expect(screen.getByText(/2026-06-01 · Charizard ex v2\.1\.0/)).toBeTruthy()
    })
  })

  it('never rewrites the deck, date or session of the log it is editing', async () => {
    renderEditScreen()
    await waitFor(() => expect(screen.getByDisplayValue('Gardevoir ex')).toBeTruthy())

    fireEvent.click(screen.getByText('Update match'))

    await waitFor(() => expect(updateMatch).toHaveBeenCalled())
    const [id, patch] = updateMatch.mock.calls[0]
    expect(id).toBe('old-log')
    // The bug: these used to be overwritten from the active session, blanking
    // out the deck and moving the log to today when no session was running.
    expect(patch).not.toHaveProperty('myDeck')
    expect(patch).not.toHaveProperty('myDeckVersion')
    expect(patch).not.toHaveProperty('sessionId')
    expect(patch).not.toHaveProperty('sessionDate')
    expect(patch).not.toHaveProperty('sessionType')
    expect(patch).not.toHaveProperty('location')
  })

  it('still saves the fields the form actually edits', async () => {
    renderEditScreen()
    await waitFor(() => expect(screen.getByDisplayValue('Gardevoir ex')).toBeTruthy())

    fireEvent.click(screen.getByText('Update match'))

    await waitFor(() => expect(updateMatch).toHaveBeenCalled())
    const patch = updateMatch.mock.calls[0][1]
    expect(patch.opponentDeck).toBe('Gardevoir ex')
    expect(patch.result).toBe('loss')
    expect(patch.setupQuality).toBe(2)
    expect(patch.brickLevel).toBe('moderate')
    expect(patch.primaryCause).toBe('setup_brick')
  })

  it('never creates a new log while editing', async () => {
    renderEditScreen()
    await waitFor(() => expect(screen.getByDisplayValue('Gardevoir ex')).toBeTruthy())
    fireEvent.click(screen.getByText('Update match'))
    await waitFor(() => expect(updateMatch).toHaveBeenCalled())
    expect(createMatch).not.toHaveBeenCalled()
  })

  it('deletes the log after a confirmation', async () => {
    renderEditScreen()
    await waitFor(() => expect(screen.getByDisplayValue('Gardevoir ex')).toBeTruthy())

    fireEvent.click(screen.getByText('Delete log'))
    expect(screen.getByText('Delete this game permanently?')).toBeTruthy()
    fireEvent.click(screen.getByText('Delete'))

    await waitFor(() => expect(deleteMatch).toHaveBeenCalledWith('old-log'))
    expect(navigate).toHaveBeenCalledWith('/history')
  })

  it('saves a lost game that carries no loss diagnosis', async () => {
    // A game dropped inside a won series is stored with an empty primaryCause,
    // because the diagnosis describes the match. Editing it must not demand one.
    getMatch.mockResolvedValueOnce({ ...OLD_LOG, primaryCause: '', avoidableLoss: undefined })
    renderEditScreen()
    await waitFor(() => expect(screen.getByDisplayValue('Gardevoir ex')).toBeTruthy())

    fireEvent.click(screen.getByText('Update match'))

    await waitFor(() => expect(updateMatch).toHaveBeenCalled())
    expect(navigate).toHaveBeenCalledWith('/history')
  })

  it('does not delete until the confirmation is accepted', async () => {
    renderEditScreen()
    await waitFor(() => expect(screen.getByDisplayValue('Gardevoir ex')).toBeTruthy())
    fireEvent.click(screen.getByText('Delete log'))
    expect(deleteMatch).not.toHaveBeenCalled()
  })
})
