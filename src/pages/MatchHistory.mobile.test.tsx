// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import MatchHistory from './MatchHistory'
import { db } from '../db/database'
import type { MatchLog, SeriesRow, TestingPlan } from '../types'

/**
 * History on a phone (useIsDesktop false): expanded game lines and the inline
 * destructive confirms must fit 390 px and be touch sized.
 */

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

function game(overrides: Partial<MatchLog> = {}): MatchLog {
  return {
    id: 'g1', seriesId: 'bo3', gameNumber: 1, sessionId: 's1', sessionDate: '2026-08-18',
    sessionType: 'league', location: 'Local league', myDeck: 'Dragapult Dusknoir', myDeckVersion: 'v1.0.0',
    bestOf: 3, opponentDeck: 'Gardevoir ex', opponentDeckConfidence: 'certain', result: 'win',
    firstOrSecond: 'first', setupQuality: 4, brickLevel: 'none', primaryCause: '',
    createdAt: '2026-08-18T10:01:00.000Z', ...overrides,
  }
}

// An older build deleted the games of a decided match and left its row behind.
function orphanRow(): SeriesRow {
  return {
    id: 'orphan', sessionId: 's1', myDeckId: 'd1', myDeckVersionId: 'v1', bestOf: 3,
    verification: 'verified', end: 'decided',
    context: {
      sessionId: 's1', sessionDate: '2026-08-18', sessionType: 'league', location: 'Local league',
      myDeck: 'Dragapult Dusknoir', myDeckVersion: 'v1.0.0', bestOf: 3,
      opponentDeck: 'Gardevoir ex', opponentDeckConfidence: 'certain', primaryCause: '',
    },
    createdAt: '2026-08-18T10:00:00.000Z', updatedAt: '2026-08-18T10:00:00.000Z',
  }
}

async function renderHistory() {
  render(<MemoryRouter><MatchHistory /></MemoryRouter>)
  await waitFor(() => expect(screen.queryByLabelText('Loading history')).toBeNull())
}

beforeEach(async () => {
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.error).mockClear()
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.sessions.clear(), db.testingPlans.clear()])
})
afterEach(cleanup)

describe('Expanded best of three on a phone (Y5)', () => {
  beforeEach(async () => {
    await db.matchLogs.bulkAdd([
      game({ id: 'g1', gameNumber: 1, result: 'win' }),
      game({ id: 'g2', gameNumber: 2, result: 'loss', primaryCause: 'bad_draw', setupQuality: 2, brickLevel: 'moderate', firstOrSecond: 'second' }),
      game({ id: 'g3', gameNumber: 3, result: 'win' }),
    ])
  })

  it('wraps each game line, drops the desktop indent and keeps EDIT a 40 px target', async () => {
    await renderHistory()
    fireEvent.click(screen.getByText('3 games ▸'))
    const edits = screen.getAllByText('EDIT →')
    expect(edits).toHaveLength(3)
    for (const edit of edits) {
      const line = edit.closest('button') as HTMLElement
      expect(line.style.flexWrap).toBe('wrap')
      expect(parseInt(line.style.paddingLeft, 10)).toBeLessThanOrEqual(16)
      expect(line.style.minHeight).toBe('40px')
    }
  })
})

describe('Delete match confirm on a phone (Y6)', () => {
  beforeEach(async () => {
    await db.matchLogs.bulkAdd([
      game({ id: 'g1', gameNumber: 1, result: 'win' }),
      game({ id: 'g2', gameNumber: 2, result: 'win' }),
    ])
  })

  it('gives Delete match, Cancel and Delete 40 px targets in a wrapping, spaced row', async () => {
    await renderHistory()
    fireEvent.click(screen.getByText('2 games ▸'))
    expect(screen.getByRole('button', { name: 'Delete match' }).style.minHeight).toBe('40px')
    fireEvent.click(screen.getByRole('button', { name: 'Delete match' }))
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    const confirm = screen.getByRole('button', { name: 'Delete' })
    expect(cancel.style.minHeight).toBe('40px')
    expect(confirm.style.minHeight).toBe('40px')
    const row = cancel.parentElement as HTMLElement
    expect(row.style.flexWrap).toBe('wrap')
    expect(parseInt(row.style.gap, 10)).toBeGreaterThanOrEqual(8)
  })
})

describe('Delete on a match that needs attention (phone)', () => {
  beforeEach(async () => {
    await db.series.put(orphanRow())
  })

  it('asks for the same confirmation as Delete match before removing anything', async () => {
    await renderHistory()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Delete this match?')).toBeTruthy()
    expect(await db.series.get('orphan')).toBeDefined()
    expect(toast.success).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Delete this match?')).toBeNull()
    expect(await db.series.get('orphan')).toBeDefined()
  })

  it('deletes after confirming and keeps the undo', async () => {
    await renderHistory()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const confirmRow = screen.getByText('Delete this match?').parentElement as HTMLElement
    fireEvent.click(within(confirmRow).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(await db.series.get('orphan')).toBeUndefined()
    const options = vi.mocked(toast.success).mock.calls[0][1] as { action: { label: string; onClick: () => void } }
    expect(options.action.label).toBe('Undo')
    options.action.onClick()
    await waitFor(async () => expect(await db.series.get('orphan')).toBeDefined())
  })
})

describe('Plan membership on a phone', () => {
  const PLAN: TestingPlan = {
    id: 'p1', name: 'Gardevoir campaign', deckId: 'd1', deckVersionId: 'v1', deckName: 'Dragapult Dusknoir',
    versionLabel: 'v1.0.0', hypothesis: 'Beats Gardevoir', format: 'mixed',
    targets: [{ archetypeId: 'gardevoir', archetypeName: 'Gardevoir ex', targetMatches: 5 }],
    skillObjectives: [], origin: { kind: 'manual' }, revisions: [], status: 'active',
    createdAt: '2026-08-20T00:00:00.000Z', updatedAt: '2026-08-20T00:00:00.000Z',
  }

  beforeEach(async () => {
    await db.testingPlans.add(PLAN)
    await db.matchLogs.add(game({ id: 'solo', seriesId: 'solo', bestOf: 1, myDeckId: 'd1', myDeckVersionId: 'v1' }))
  })

  it('adds and removes with touch-sized buttons, each with an undo', async () => {
    await renderHistory()

    const add = await screen.findByRole('button', { name: 'Add to plan…' })
    expect(add.style.minHeight).toBe('40px')
    fireEvent.click(add)
    const dialog = await screen.findByRole('dialog')
    const option = within(dialog).getByRole('radio', { name: 'Gardevoir campaign' })
    expect(option.style.minHeight).toBe('40px')
    expect(within(dialog).getByText(/tagged as added retroactively/)).toBeTruthy()
    const confirm = within(dialog).getByRole('button', { name: 'Add to plan' })
    expect(confirm.style.minHeight).toBe('40px')
    expect(within(dialog).getByRole('button', { name: 'Cancel' }).style.minHeight).toBe('40px')
    fireEvent.click(confirm)

    const remove = await screen.findByRole('button', { name: 'Remove from plan' })
    expect(remove.style.minHeight).toBe('40px')
    expect((await db.series.get('solo'))?.testingPlanId).toBe('p1')
    expect(screen.getByText('Added retroactively')).toBeTruthy()

    fireEvent.click(remove)
    await screen.findByRole('button', { name: 'Add to plan…' })
    expect((await db.series.get('solo'))?.testingPlanId).toBeUndefined()

    // Undo the removal: back in the plan.
    const calls = vi.mocked(toast.success).mock.calls
    const options = calls[calls.length - 1][1] as { action: { label: string; onClick: () => void } }
    expect(options.action.label).toBe('Undo')
    options.action.onClick()
    await screen.findByRole('button', { name: 'Remove from plan' })
  })

  function soloRow(overrides: Partial<SeriesRow> = {}): SeriesRow {
    return { ...orphanRow(), id: 'solo', bestOf: 1, context: { ...orphanRow().context, bestOf: 1 }, ...overrides }
  }

  it('shows a plan that is not on this device as missing, with a touch-sized clear action and undo', async () => {
    await db.series.add(soloRow({ testingPlanId: 'gone', addedToPlanAt: '2026-08-21T00:00:00.000Z' }))
    await renderHistory()

    expect(await screen.findByText('Plan missing')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add to plan…' })).toBeNull()
    const clear = screen.getByRole('button', { name: 'Clear plan link' })
    expect(clear.style.minHeight).toBe('40px')
    fireEvent.click(clear)

    await waitFor(async () => expect((await db.series.get('solo'))?.testingPlanId).toBeUndefined())
    expect((await db.series.get('solo'))?.addedToPlanAt).toBeUndefined()
    await screen.findByRole('button', { name: 'Add to plan…' })
    expect(screen.queryByText('Plan missing')).toBeNull()

    const calls = vi.mocked(toast.success).mock.calls
    const options = calls[calls.length - 1][1] as { duration: number; action: { label: string; onClick: () => void } }
    expect(options.duration).toBe(10000)
    expect(options.action.label).toBe('Undo')
    options.action.onClick()
    await screen.findByText('Plan missing')
    expect((await db.series.get('solo'))?.testingPlanId).toBe('gone')
  })

  it('tags retroactive only a match explicitly added to the plan, like the plan figures', async () => {
    // Logged into the plan (no addedToPlanAt), with a creation time before the plan's.
    await db.series.add(soloRow({ testingPlanId: 'p1' }))
    await renderHistory()

    expect(await screen.findByText('Plan · Gardevoir campaign')).toBeTruthy()
    expect(screen.queryByText('Added retroactively')).toBeNull()
  })
})
