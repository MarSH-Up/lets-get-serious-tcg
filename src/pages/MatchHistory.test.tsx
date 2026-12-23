// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, within, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import MatchHistory from './MatchHistory'
import type { MatchLog, SeriesRow, Session, TestingPlan } from '../types'
import { UndoConflictError, undo as repoUndo, type Mutation } from '../db/seriesRepo'
import { db } from '../db/database'
import { sampleReview } from '../ai/reviews/__fixtures__/review'

// Review starting is paused in the app; the flag is off here unless a test turns it on.
const features = vi.hoisted(() => ({ paused: false }))
vi.mock('@/constants/features', () => ({
  get AI_REVIEW_PAUSED() {
    return features.paused
  },
}))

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
let desktop = true
vi.mock('../hooks/useIsDesktop', () => ({ useIsDesktop: () => desktop }))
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

beforeEach(async () => {
  await Promise.all([db.series.clear(), db.sessions.clear()])
})
afterEach(cleanup)

// History shows a loading state until both live queries answer.
async function renderHistory() {
  const view = render(<MemoryRouter><MatchHistory /></MemoryRouter>)
  await waitFor(() => expect(screen.queryByLabelText('Loading history')).toBeNull())
  return view
}

function seriesRow(overrides: Partial<SeriesRow> = {}): SeriesRow {
  return {
    id: 'row1',
    sessionId: 's1',
    bestOf: 1,
    verification: 'verified',
    end: 'intentional_draw',
    resultOverride: 'tie',
    context: {
      sessionId: 's1',
      sessionDate: '2026-08-18',
      sessionType: 'league',
      location: 'Local league',
      myDeck: 'Dragapult Dusknoir',
      myDeckVersion: 'v1.0.0',
      bestOf: 1,
      opponentDeck: 'Charizard ex',
      opponentDeckConfidence: 'certain',
      primaryCause: '',
    },
    createdAt: '2026-08-18T11:00:00.000Z',
    updatedAt: '2026-08-18T11:00:00.000Z',
    ...overrides,
  }
}

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: 'sess1',
    type: 'league',
    location: 'Local league',
    sessionDate: '2026-08-18',
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    isActive: true,
    createdAt: '2026-08-18T09:00:00.000Z',
    ...overrides,
  }
}

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: true, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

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

  it('shows the three games as a single match entry', async () => {
    await renderHistory()
    expect(screen.getAllByText('Gardevoir ex')).toHaveLength(1)
  })

  it('shows the series record rather than the individual games', async () => {
    await renderHistory()
    expect(screen.getByText('2–1')).toBeTruthy()
  })

  it('counts the match once in the totals, not three times', async () => {
    await renderHistory()
    // Header reads "1 matches · 3 games · 1 days"
    expect(screen.getByText(/1 matches · 3 games/)).toBeTruthy()
    // Win rate is 100% (one series won), not 67% (two games of three)
    const winRateCard = screen.getByText('Win rate').parentElement!
    expect(within(winRateCard).getByText('100')).toBeTruthy()
  })

  it('counts the day header as one win, not two wins and a loss', async () => {
    await renderHistory()
    expect(screen.getByText('1W')).toBeTruthy()
    expect(screen.getByText('0L')).toBeTruthy()
  })

  it('reveals each game only after expanding the match', async () => {
    await renderHistory()
    expect(screen.queryByText('G1')).toBeNull()
    fireEvent.click(screen.getByText('Gardevoir ex'))
    expect(screen.getByText('G1')).toBeTruthy()
    expect(screen.getByText('G2')).toBeTruthy()
    expect(screen.getByText('G3')).toBeTruthy()
  })

  it('deletes the whole match, all three games, from one confirmation', async () => {
    await renderHistory()
    fireEvent.click(screen.getByText('Gardevoir ex'))
    fireEvent.click(screen.getByText('Delete match'))
    expect(screen.getByText(/Delete all 3 games\?/)).toBeTruthy()
    fireEvent.click(screen.getByText('Delete'))
    expect(deleteSeries).toHaveBeenCalledWith('bo3')
  })

  it('offers an undo so a mis-click does not destroy the match', async () => {
    await renderHistory()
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
    await renderHistory()
    fireEvent.click(screen.getByText('Gardevoir ex'))
    fireEvent.click(screen.getByText('Delete match'))
    fireEvent.click(screen.getByText('Delete'))

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    const options = vi.mocked(toast.success).mock.calls[0][1] as { action?: { label: string; onClick: () => void } }
    options.action!.onClick()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This match changed since; undo is no longer possible'))
  })
})

describe('History when a delete or an undo fails', () => {
  async function deleteTheMatch() {
    await renderHistory()
    fireEvent.click(screen.getByText('Gardevoir ex'))
    fireEvent.click(screen.getByText('Delete match'))
    fireEvent.click(screen.getByText('Delete'))
  }

  beforeEach(() => {
    n = 0
    deleteSeries.mockReset()
    deleteSeries.mockResolvedValue(mutation)
    undo.mockReset()
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
    seeded = [
      game({ id: 'g1', seriesId: 'bo3', gameNumber: 1, result: 'win' }),
      game({ id: 'g2', seriesId: 'bo3', gameNumber: 2, result: 'win' }),
    ]
  })

  it('shows a generic toast when undo fails for another reason, without an unhandled rejection', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    undo.mockRejectedValue(new Error('IDB exploded: secret internals'))
    await deleteTheMatch()

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    const options = vi.mocked(toast.success).mock.calls[0][1] as { action?: { onClick: () => void } }
    options.action!.onClick()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not undo that change'))
    await new Promise(resolve => setTimeout(resolve, 0))
    process.off('unhandledRejection', unhandled)
    expect(unhandled).not.toHaveBeenCalled()
    expect(vi.mocked(toast.error).mock.calls.flat().join(' ')).not.toContain('secret')
  })

  it('uses the conflict error message when the match changed', async () => {
    undo.mockRejectedValue(new UndoConflictError('Changed elsewhere'))
    await deleteTheMatch()

    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    const options = vi.mocked(toast.success).mock.calls[0][1] as { action?: { onClick: () => void } }
    options.action!.onClick()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Changed elsewhere'))
  })

  it('shows a toast when the delete itself fails, for example a double delete', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    deleteSeries.mockRejectedValue(new Error('Match not found'))
    await deleteTheMatch()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not delete the match'))
    await new Promise(resolve => setTimeout(resolve, 0))
    process.off('unhandledRejection', unhandled)
    expect(unhandled).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe('History legacy status and suspicion', () => {
  beforeEach(() => {
    n = 0
  })

  it('marks legacy series', async () => {
    seeded = [
      game({ id: 'g1', seriesId: 'bo3', gameNumber: 1, result: 'win' }),
      game({ id: 'g2', seriesId: 'bo3', gameNumber: 2, result: 'loss' }),
      game({ id: 'g3', seriesId: 'bo3', gameNumber: 3, result: 'win' }),
    ]
    await renderHistory()
    expect(screen.getByText('Legacy · assumed finished')).toBeTruthy()
    expect(screen.queryByText('Check this match')).toBeNull()
  })

  it('flags a 1-0 legacy BO3 and offers a fix', async () => {
    seeded = [game({ id: 'g1', seriesId: 'bo3', gameNumber: 1, result: 'win' })]
    await renderHistory()
    expect(screen.getByText('Check this match')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Fix' })).toBeTruthy()
  })

  it('does not show the legacy label on a verified series', async () => {
    seeded = [game({ id: 'g1', seriesId: 'row1', bestOf: 1, result: 'win' })]
    await db.series.put(seriesRow({ end: 'decided', resultOverride: undefined }))
    await renderHistory()
    expect(screen.queryByText('Legacy · assumed finished')).toBeNull()
    expect(screen.queryByText('Check this match')).toBeNull()
  })

  it('marks an abandoned series as not finalized', async () => {
    seeded = [game({ id: 'g1', seriesId: 'row1', bestOf: 1, result: 'win' })]
    await db.series.put(seriesRow({ end: 'abandoned', resultOverride: undefined }))
    await renderHistory()
    expect(screen.getByText('Not finalized')).toBeTruthy()
  })
})

describe('History statistics ignore unfinished matches', () => {
  beforeEach(() => {
    n = 0
  })

  function abandonedRow(overrides: Partial<SeriesRow> = {}): SeriesRow {
    return seriesRow({ id: 'gone', end: 'abandoned', resultOverride: undefined, ...overrides })
  }

  it('counts one finished win and one abandoned match as 1 match at 100%', async () => {
    seeded = [
      game({ id: 'w', seriesId: 'won', bestOf: 1, result: 'win', opponentDeck: 'Miraidon ex' }),
      game({ id: 'x', seriesId: 'gone', bestOf: 1, result: 'loss', opponentDeck: 'Charizard ex' }),
    ]
    await db.series.put(abandonedRow())
    await renderHistory()

    expect(screen.getByText(/1 matches · 2 games/)).toBeTruthy()
    const winRateCard = screen.getByText('Win rate').parentElement!
    expect(within(winRateCard).getByText('100')).toBeTruthy()
    expect(screen.getByText('1W')).toBeTruthy()
    expect(screen.getByText('0L')).toBeTruthy()
    // Still listed, with its chip.
    expect(screen.getByText('Charizard ex')).toBeTruthy()
    expect(screen.getByText('Not finalized')).toBeTruthy()
  })

  it('does not count an abandoned series without games as a tie', async () => {
    seeded = [game({ id: 'w', seriesId: 'won', bestOf: 1, result: 'win' })]
    await db.series.put(abandonedRow())
    await renderHistory()

    expect(screen.getByText('0T')).toBeTruthy()
    expect(screen.getByText(/1 matches · 1 games/)).toBeTruthy()
  })

  it('shows No data instead of a rate when every match is unfinished', async () => {
    seeded = []
    await db.series.put(abandonedRow())
    await renderHistory()

    expect(screen.getByText('No data')).toBeTruthy()
    expect(screen.getByText(/0 matches · 0 games/)).toBeTruthy()
    expect(screen.getByText('Charizard ex')).toBeTruthy()
  })
})

describe('History with a series that has no games', () => {
  beforeEach(() => {
    n = 0
    seeded = []
  })

  it('renders once with its context', async () => {
    await db.series.put(seriesRow())
    await renderHistory()
    expect(screen.getAllByText('Charizard ex')).toHaveLength(1)
    expect(screen.getByText('ID')).toBeTruthy()
    expect(screen.getByText(/1 matches · 0 games/)).toBeTruthy()
  })

  it('tags a concession and an administrative result', async () => {
    await db.series.bulkPut([
      seriesRow({ id: 'c', end: 'concession', resultOverride: 'win', createdAt: '2026-08-18T11:00:00.000Z' }),
      seriesRow({ id: 'a', end: 'administrative', resultOverride: 'loss', createdAt: '2026-08-18T10:00:00.000Z' }),
    ])
    await renderHistory()
    expect(screen.getByText('Concession')).toBeTruthy()
    expect(screen.getByText('Admin')).toBeTruthy()
  })

  it('does not crash when clicked', async () => {
    await db.series.put(seriesRow())
    await renderHistory()
    fireEvent.click(screen.getByText('Charizard ex'))
    expect(screen.getAllByText('Charizard ex')).toHaveLength(1)
  })
})

describe('History with more than one active session', () => {
  beforeEach(() => {
    n = 0
    seeded = []
  })

  it('shows the banner and ends only the older sessions on request', async () => {
    await db.sessions.bulkPut([
      session({ id: 'old', createdAt: '2026-08-18T08:00:00.000Z' }),
      session({ id: 'mid', createdAt: '2026-08-18T09:00:00.000Z' }),
      session({ id: 'new', createdAt: '2026-08-18T10:00:00.000Z' }),
    ])
    await renderHistory()
    await waitFor(() => expect(screen.getByText(/3 sessions are marked active/)).toBeTruthy())
    // Nothing is ended on its own.
    expect((await db.sessions.toArray()).every(s => s.isActive)).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'End the other 2' }))

    await waitFor(async () => {
      const active = (await db.sessions.toArray()).filter(s => s.isActive).map(s => s.id)
      expect(active).toEqual(['new'])
    })
    await waitFor(() => expect(screen.queryByText(/sessions are marked active/)).toBeNull())
  })

  it('stays hidden with a single active session', async () => {
    await db.sessions.bulkPut([session({ id: 'a' }), session({ id: 'b', isActive: false })])
    await renderHistory()
    expect(screen.queryByText(/sessions are marked active/)).toBeNull()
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

  it('lists each BO1 as its own match', async () => {
    await renderHistory()
    expect(screen.getByText('Charizard ex')).toBeTruthy()
    expect(screen.getByText('Miraidon ex')).toBeTruthy()
    expect(screen.getByText(/2 matches · 2 games/)).toBeTruthy()
  })

  it('does not show a series record for a single game', async () => {
    await renderHistory()
    expect(screen.queryByText('1–0')).toBeNull()
  })
})

describe('History with logs from before series tracking existed', () => {
  beforeEach(() => {
    n = 0
    // No seriesId: these must stay visible rather than being merged by guesswork.
    seeded = [game({ id: 'old1', seriesId: undefined }), game({ id: 'old2', seriesId: undefined })]
  })

  it('keeps unmigrated logs listed separately', async () => {
    await renderHistory()
    expect(screen.getAllByText('Gardevoir ex')).toHaveLength(2)
  })
})

function testingPlan(overrides: Partial<TestingPlan> = {}): TestingPlan {
  return {
    id: 'p1', name: 'Gardevoir campaign', deckId: 'd1', deckVersionId: 'v1', deckName: 'Dragapult Dusknoir',
    versionLabel: 'v1.0.0', hypothesis: 'Beats Gardevoir', format: 'bo1',
    targets: [{ archetypeId: 'gardevoir', archetypeName: 'Gardevoir ex', targetMatches: 5 }],
    skillObjectives: [], origin: { kind: 'manual' }, revisions: [], status: 'active',
    // Created after the logs below, so adding them is retroactive.
    createdAt: '2026-08-20T00:00:00.000Z', updatedAt: '2026-08-20T00:00:00.000Z',
    ...overrides,
  }
}

type ToastOptions = { action: { label: string; onClick: () => void } }

function lastToastOptions(): ToastOptions {
  const calls = vi.mocked(toast.success).mock.calls
  return calls[calls.length - 1][1] as ToastOptions
}

describe('History plan membership', () => {
  // A legacy BO1 played with the plan's version: no series row yet.
  const legacy = () => game({ id: 'solo', seriesId: 'solo-series', bestOf: 1, myDeckId: 'd1', myDeckVersionId: 'v1' })

  beforeEach(async () => {
    n = 0
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
    // Membership undo runs against the real database.
    undo.mockReset()
    undo.mockImplementation(repoUndo)
    await Promise.all([db.matchLogs.clear(), db.testingPlans.clear()])
    seeded = [legacy()]
    await db.matchLogs.bulkAdd(seeded)
  })
  afterEach(async () => {
    await Promise.all([db.matchLogs.clear(), db.testingPlans.clear()])
  })

  it('History add to plan tags retroactive', async () => {
    await db.testingPlans.add(testingPlan())
    await renderHistory()

    fireEvent.click(await screen.findByRole('button', { name: 'Add to plan…' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('radio', { name: 'Gardevoir campaign' }).getAttribute('aria-checked')).toBe('true')
    expect(within(dialog).getByText(/tagged as added retroactively/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add to plan' }))

    await waitFor(async () => expect((await db.series.get('solo-series'))?.testingPlanId).toBe('p1'))
    const row = await db.series.get('solo-series')
    expect(row?.verification).toBe('legacy_assumed')
    expect(row?.addedToPlanAt).toBeTruthy()
    expect(await screen.findByText('Added retroactively')).toBeTruthy()
    expect(screen.getByText('Plan · Gardevoir campaign')).toBeTruthy()

    const options = lastToastOptions()
    expect(options.action.label).toBe('Undo')
    options.action.onClick()
    await waitFor(async () => expect(await db.series.get('solo-series')).toBeUndefined())
  })

  it('does not call a match retroactive when it was played after the plan was created', async () => {
    await db.testingPlans.add(testingPlan({ createdAt: '2026-08-01T00:00:00.000Z' }))
    await renderHistory()

    fireEvent.click(await screen.findByRole('button', { name: 'Add to plan…' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByText(/retroactively/)).toBeNull()
  })

  it('History remove from plan clears it', async () => {
    await db.testingPlans.add(testingPlan())
    const row: SeriesRow = {
      ...seriesRow({ id: 'solo-series', bestOf: 1, end: 'decided', resultOverride: undefined }),
      myDeckId: 'd1', myDeckVersionId: 'v1', testingPlanId: 'p1', addedToPlanAt: '2026-08-21T00:00:00.000Z',
    }
    await db.series.add(row)
    await renderHistory()

    fireEvent.click(await screen.findByRole('button', { name: 'Remove from plan' }))

    await waitFor(async () => expect((await db.series.get('solo-series'))?.testingPlanId).toBeUndefined())
    expect((await db.series.get('solo-series'))?.addedToPlanAt).toBeUndefined()
    await waitFor(() => expect(screen.queryByText('Plan · Gardevoir campaign')).toBeNull())

    const options = lastToastOptions()
    expect(options.action.label).toBe('Undo')
    options.action.onClick()
    await waitFor(async () => expect((await db.series.get('solo-series'))?.testingPlanId).toBe('p1'))
  })

  it('flags a plan that is not on this device as missing and clears the link', async () => {
    await db.testingPlans.add(testingPlan())
    await db.series.add({
      ...seriesRow({ id: 'solo-series', bestOf: 1, end: 'decided', resultOverride: undefined }),
      myDeckId: 'd1', myDeckVersionId: 'v1', testingPlanId: 'deleted-elsewhere',
    })
    await renderHistory()

    expect(await screen.findByText('Plan missing')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add to plan…' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Clear plan link' }))
    await waitFor(async () => expect((await db.series.get('solo-series'))?.testingPlanId).toBeUndefined())
    expect(lastToastOptions().action.label).toBe('Undo')
  })

  it('offers no plan that would refuse the match', async () => {
    await db.testingPlans.bulkAdd([
      testingPlan({ id: 'other-version', deckVersionId: 'v2' }),
      testingPlan({ id: 'bo3-only', format: 'bo3' }),
      testingPlan({ id: 'archived', status: 'archived' }),
    ])
    await renderHistory()
    await screen.findByText('Gardevoir ex')
    expect(screen.queryByRole('button', { name: 'Add to plan…' })).toBeNull()
  })
})

describe('History review entry points', () => {
  const LOG = 'Turn # 1 - player-01\'s Turn'

  function ReviewTarget() {
    const { id } = useParams<{ id: string }>()
    return <p>{`review of ${id}`}</p>
  }

  async function renderWithRoutes() {
    render(
      <MemoryRouter initialEntries={['/history']}>
        <Routes>
          <Route path="/history" element={<MatchHistory />} />
          <Route path="/history/:id/review" element={<ReviewTarget />} />
        </Routes>
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.queryByLabelText('Loading history')).toBeNull())
  }

  beforeEach(() => {
    n = 0
    seeded = [
      game({ id: 'solo', seriesId: 'bo1', bestOf: 1, gameNumber: undefined, opponentDeck: 'Charizard ex', gameLog: LOG }),
      game({ id: 'g1', seriesId: 'bo3', gameNumber: 1, result: 'win' }),
      game({ id: 'g2', seriesId: 'bo3', gameNumber: 2, result: 'loss', gameLog: LOG }),
    ]
  })
  afterEach(() => { desktop = true })

  it.each([['desktop', true], ['mobile', false]])(
    'a game with an imported log offers Review and navigates to its review (%s)',
    async (_layout, isDesktop) => {
      desktop = isDesktop
      await renderWithRoutes()
      fireEvent.click(screen.getByRole('button', { name: 'Review with AI' }))
      expect(await screen.findByText('review of solo')).toBeTruthy()
      cleanup()

      await renderWithRoutes()
      fireEvent.click(screen.getByText('Gardevoir ex'))
      expect(screen.getAllByRole('button', { name: 'Review with AI' })).toHaveLength(2)
      fireEvent.click(within(screen.getByText('G2').closest('div') as HTMLElement).getByRole('button', { name: 'Review with AI' }))
      expect(await screen.findByText('review of g2')).toBeTruthy()
    },
  )

  it('a game without a log has no Review action', async () => {
    seeded = [
      game({ id: 'solo', seriesId: 'bo1', bestOf: 1, gameNumber: undefined, opponentDeck: 'Charizard ex' }),
      game({ id: 'g1', seriesId: 'bo3', gameNumber: 1, result: 'win', gameLog: '   ' }),
      game({ id: 'g2', seriesId: 'bo3', gameNumber: 2, result: 'loss' }),
    ]
    await renderWithRoutes()
    fireEvent.click(screen.getByText('Gardevoir ex'))
    expect(screen.getByText('G1')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Review with AI' })).toBeNull()
  })
})

describe('History while AI review is paused', () => {
  const LOG = 'Turn # 1 - player-01\'s Turn'

  function ReviewTarget() {
    const { id } = useParams<{ id: string }>()
    return <p>{`review of ${id}`}</p>
  }

  async function renderWithRoutes() {
    render(
      <MemoryRouter initialEntries={['/history']}>
        <Routes>
          <Route path="/history" element={<MatchHistory />} />
          <Route path="/history/:id/review" element={<ReviewTarget />} />
        </Routes>
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.queryByLabelText('Loading history')).toBeNull())
  }

  beforeEach(async () => {
    n = 0
    features.paused = true
    await db.aiReviews.clear()
    seeded = [
      game({ id: 'solo', seriesId: 'bo1', bestOf: 1, gameNumber: undefined, opponentDeck: 'Charizard ex', gameLog: LOG }),
      game({ id: 'g1', seriesId: 'bo3', gameNumber: 1, result: 'win', gameLog: LOG }),
      game({ id: 'g2', seriesId: 'bo3', gameNumber: 2, result: 'loss' }),
    ]
  })
  afterEach(async () => {
    features.paused = false
    desktop = true
    await db.aiReviews.clear()
  })

  it('while AI review is paused, a game with a log and no stored review offers no Review action', async () => {
    await renderWithRoutes()
    fireEvent.click(screen.getByText('Gardevoir ex'))
    expect(screen.getByText('G1')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /review/i })).toBeNull()
  })

  it.each([['desktop', true], ['mobile', false]])(
    'while paused, a game with a stored review offers View review and navigates to it (%s)',
    async (_layout, isDesktop) => {
      desktop = isDesktop
      // g2 has no log any more: the stored review is what counts.
      await db.aiReviews.bulkAdd([
        sampleReview({ id: 'r-solo', gameId: 'solo' }),
        sampleReview({ id: 'r-g2', gameId: 'g2', inputHash: 'hash-g2' }),
      ])
      await renderWithRoutes()
      fireEvent.click(await screen.findByRole('button', { name: 'View review' }))
      expect(await screen.findByText('review of solo')).toBeTruthy()
      cleanup()

      await renderWithRoutes()
      fireEvent.click(screen.getByText('Gardevoir ex'))
      // The BO1 and G2 only: G1 has a log but no stored review.
      await waitFor(() => expect(screen.getAllByRole('button', { name: 'View review' })).toHaveLength(2))
      expect(screen.queryByRole('button', { name: 'Review with AI' })).toBeNull()
      fireEvent.click(within(screen.getByText('G2').closest('div') as HTMLElement).getByRole('button', { name: 'View review' }))
      expect(await screen.findByText('review of g2')).toBeTruthy()
    },
  )
})
