// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import MatchHistory from './MatchHistory'
import { db } from '../db/database'
import type { MatchLog, SeriesRow } from '../types'

/**
 * Corrections and undo against the real repository and a real (in-memory)
 * database, so the row the page writes and the flag it clears are the real ones.
 */

const layout = vi.hoisted(() => ({ desktop: true }))
vi.mock('../hooks/useIsDesktop', () => ({ useIsDesktop: () => layout.desktop }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: true, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

function game(overrides: Partial<MatchLog> = {}): MatchLog {
  return {
    id: 'g1',
    seriesId: 'bo3',
    gameNumber: 1,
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
    createdAt: '2026-08-18T10:01:00.000Z',
    ...overrides,
  }
}

function successOptions(call = 0) {
  return vi.mocked(toast.success).mock.calls[call][1] as { action: { label: string; onClick: () => void } }
}

async function renderHistory() {
  render(<MemoryRouter><MatchHistory /></MemoryRouter>)
  await waitFor(() => expect(screen.queryByLabelText('Loading history')).toBeNull())
}

beforeEach(async () => {
  layout.desktop = true
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.sessions.clear()])
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.error).mockClear()
})
afterEach(cleanup)

describe('Correcting a suspicious legacy match', () => {
  beforeEach(async () => {
    // A BO3 that stopped at 1-0: the only game is a win, nothing says how it ended.
    await db.matchLogs.put(game())
  })

  it('writes a verified row and clears the flag', async () => {
    await renderHistory()
    expect(screen.getByText('Check this match')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    fireEvent.click(screen.getByLabelText('Ended by time'))
    fireEvent.click(screen.getByRole('button', { name: 'Save correction' }))

    await waitFor(() => expect(screen.queryByText('Check this match')).toBeNull())
    const row = await db.series.get('bo3')
    expect(row?.verification).toBe('verified')
    expect(row?.end).toBe('time')
    expect(screen.queryByText('Legacy · assumed finished')).toBeNull()
  })

  it('restores the legacy state when the fix is undone', async () => {
    await renderHistory()
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    fireEvent.click(screen.getByLabelText('Ended by time'))
    fireEvent.click(screen.getByRole('button', { name: 'Save correction' }))
    await waitFor(() => expect(screen.queryByText('Check this match')).toBeNull())

    expect(successOptions().action.label).toBe('Undo')
    successOptions().action.onClick()

    await waitFor(() => expect(screen.getByText('Check this match')).toBeTruthy())
    expect(await db.series.get('bo3')).toBeUndefined()
    expect(screen.getByText('Legacy · assumed finished')).toBeTruthy()
  })

  it('needs a result before a concession can be saved', async () => {
    await renderHistory()
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    fireEvent.click(screen.getByLabelText('Concession'))

    const save = screen.getByRole('button', { name: 'Save correction' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('I won'))
    expect(save.disabled).toBe(false)
    fireEvent.click(save)

    await waitFor(async () => expect((await db.series.get('bo3'))?.resultOverride).toBe('win'))
  })

  it('shows the reason inline when the repository refuses the fix', async () => {
    await renderHistory()
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    // A 1-0 BO3 has no winner yet, so "decided" is refused.
    fireEvent.click(screen.getByLabelText('Decided by the games'))
    fireEvent.click(screen.getByRole('button', { name: 'Save correction' }))

    await waitFor(() => expect(screen.getByText('A decided match needs a winner')).toBeTruthy())
    expect(await db.series.get('bo3')).toBeUndefined()
  })
})

describe('Removing a stray game while correcting', () => {
  it('deletes only the ticked game', async () => {
    await db.matchLogs.bulkPut([
      game({ id: 'g1', gameNumber: 1, result: 'win' }),
      game({ id: 'g2', gameNumber: 2, result: 'win' }),
      game({ id: 'stray', gameNumber: 2, result: 'loss', createdAt: '2026-08-18T10:09:00.000Z' }),
    ])
    await renderHistory()
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }))
    fireEvent.click(screen.getByLabelText('Decided by the games'))
    fireEvent.click(screen.getByLabelText('Remove game 2 (L)'))
    fireEvent.click(screen.getByRole('button', { name: 'Save correction' }))

    await waitFor(async () => expect((await db.matchLogs.toArray()).map(g => g.id).sort()).toEqual(['g1', 'g2']))
    expect((await db.series.get('bo3'))?.end).toBe('decided')
  })
})

describe('Deleting a verified match and undoing it', () => {
  it('restores the row and every game', async () => {
    const row: SeriesRow = {
      id: 'bo3',
      sessionId: 's1',
      bestOf: 3,
      verification: 'verified',
      end: 'decided',
      context: {
        sessionId: 's1', sessionDate: '2026-08-18', sessionType: 'league', location: 'Local league',
        myDeck: 'Dragapult Dusknoir', myDeckVersion: 'v1.0.0', bestOf: 3,
        opponentDeck: 'Gardevoir ex', opponentDeckConfidence: 'certain', primaryCause: '',
      },
      createdAt: '2026-08-18T10:00:00.000Z',
      updatedAt: '2026-08-18T10:00:00.000Z',
    }
    const games = [game({ id: 'g1', gameNumber: 1 }), game({ id: 'g2', gameNumber: 2 })]
    await db.series.put(row)
    await db.matchLogs.bulkPut(games)

    await renderHistory()
    fireEvent.click(screen.getByText('Gardevoir ex'))
    fireEvent.click(screen.getByText('Delete match'))
    fireEvent.click(screen.getByText('Delete'))

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(await db.series.get('bo3')).toBeUndefined()
    expect(await db.matchLogs.count()).toBe(0)

    successOptions().action.onClick()

    await waitFor(async () => expect(await db.matchLogs.count()).toBe(2))
    expect(await db.series.get('bo3')).toEqual(row)
    expect((await db.matchLogs.toArray()).map(g => g.id).sort()).toEqual(['g1', 'g2'])
  })
})

function orphanRow(overrides: Partial<SeriesRow> = {}): SeriesRow {
  return {
    id: 'orphan',
    sessionId: 's1',
    bestOf: 3,
    verification: 'verified',
    end: 'decided',
    context: {
      sessionId: 's1', sessionDate: '2026-08-18', sessionType: 'league', location: 'Local league',
      myDeck: 'Dragapult Dusknoir', myDeckVersion: 'v1.0.0', bestOf: 3,
      opponentDeck: 'Gardevoir ex', opponentDeckConfidence: 'certain', primaryCause: '',
    },
    createdAt: '2026-08-18T10:00:00.000Z',
    updatedAt: '2026-08-18T10:00:00.000Z',
    ...overrides,
  }
}

describe('A match whose games no longer match its record', () => {
  // An older build deleted the games of a decided match and left its row behind.
  for (const desktop of [true, false]) {
    describe(desktop ? 'desktop' : 'mobile', () => {
      beforeEach(async () => {
        layout.desktop = desktop
        await db.series.put(orphanRow())
      })

      it('says why in visible text, not only in a tooltip', async () => {
        await renderHistory()
        expect(screen.getByText('Check this match')).toBeTruthy()
        expect(screen.getByText(/do not match how this match ended/)).toBeTruthy()
        expect(screen.getByText(/left out of your stats/)).toBeTruthy()
      })

      it('excludes it from the record and says it needs attention', async () => {
        await renderHistory()
        expect(screen.getByText('0 matches · 0 games · 1 days')).toBeTruthy()
        expect(screen.getByText('1 match needs attention, excluded (see History)')).toBeTruthy()
      })

      it('can be deleted from the row and the delete undone', async () => {
        await renderHistory()
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
        expect(screen.getByText('Delete this match?')).toBeTruthy()
        expect(await db.series.get('orphan')).toBeDefined()
        fireEvent.click(within(screen.getByText('Delete this match?').parentElement as HTMLElement).getByRole('button', { name: 'Delete' }))

        await waitFor(() => expect(toast.success).toHaveBeenCalled())
        expect(await db.series.get('orphan')).toBeUndefined()
        await waitFor(() => expect(screen.queryByText('Check this match')).toBeNull())

        successOptions().action.onClick()
        await waitFor(() => expect(screen.getByText('Check this match')).toBeTruthy())
        expect((await db.series.get('orphan'))?.end).toBe('decided')
      })
    })
  }

  it('flags a decided best of three left with one game', async () => {
    await db.series.put(orphanRow({ id: 'bo3' }))
    await db.matchLogs.put(game())
    await renderHistory()
    expect(screen.getByText(/do not match how this match ended/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Fix' })).toBeNull()
  })
})
