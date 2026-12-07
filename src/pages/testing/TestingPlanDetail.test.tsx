// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import TestingPlanDetail from './TestingPlanDetail'
import { planLogUrl, startPlanSession } from './planSession'
import { db } from '../../db/database'
import { createPlan, updatePlan, type PlanInput, type PlanOriginDraft } from '../../db/testingPlanRepo'
import { createSeries, type NewSeriesInput } from '../../db/seriesRepo'
import { useActiveSession } from '../../store/useActiveSession'
import { sampleSnapshot } from '../../meta/__fixtures__/snapshot'
import type { Archetype, Deck, DeckVersion, MetaSnapshot, Session, TestingPlan } from '../../types'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

const DECK: Deck = { id: 'd1', name: 'Dragapult', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
const V1: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' }
const V2: DeckVersion = { id: 'v2', deckId: 'd1', versionLabel: 'v2.0.0', createdAt: '2026-08-02T00:00:00.000Z' }
const ARCHETYPES: Archetype[] = [
  { id: 'a1', name: 'Gardevoir ex', icons: [], source: 'custom', updatedAt: '2026-08-01T00:00:00.000Z' },
  { id: 'a2', name: 'Charizard ex', icons: [], source: 'custom', updatedAt: '2026-08-01T00:00:00.000Z' },
  { id: 'a3', name: 'Lost Box', icons: [], source: 'custom', updatedAt: '2026-08-01T00:00:00.000Z' },
]

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: 's1',
    type: 'testing',
    location: 'store',
    sessionDate: '2026-08-18',
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    bestOf: 1,
    isActive: true,
    createdAt: '2026-08-18T09:00:00.000Z',
    ...overrides,
  }
}

function planInput(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    name: 'Gardevoir test',
    deckId: 'd1',
    deckVersionId: 'v1',
    hypothesis: 'Two Counter Catcher beat Gardevoir',
    format: 'bo1',
    targets: [
      { archetypeId: 'a1', archetypeName: 'Gardevoir ex', targetMatches: 5 },
      { archetypeId: 'a2', archetypeName: 'Charizard ex', targetMatches: 3 },
    ],
    status: 'active',
    ...overrides,
  }
}

function bo1(s: Session, testingPlanId: string, archetypeId: string, name: string): NewSeriesInput {
  return {
    session: s,
    deck: DECK,
    version: V1,
    context: { opponentDeck: name, opponentArchetypeId: archetypeId, opponentDeckConfidence: 'certain', primaryCause: '' },
    bestOf: 1,
    end: 'decided',
    testingPlanId,
    games: [{
      opponentDeck: name,
      opponentArchetypeId: archetypeId,
      opponentDeckConfidence: 'certain',
      result: 'win',
      firstOrSecond: 'first',
      setupQuality: 3,
      brickLevel: 'none',
      primaryCause: '',
    }],
  }
}

function setViewport(desktop: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: desktop, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname + location.search}</div>
}

function renderDetail(plan: TestingPlan) {
  return render(
    <MemoryRouter initialEntries={[`/testing/${plan.id}`]}>
      <Routes>
        <Route path="/testing/:planId" element={<TestingPlanDetail />} />
        <Route path="/quick-log" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  )
}

/**
 * Live queries settle in milliseconds, but on a loaded machine (several suites
 * in parallel) they can take longer than Testing Library's 1 s default.
 */
const SLOW = { timeout: 3000 }

async function row(name: string): Promise<HTMLElement> {
  return screen.findByRole('group', { name }, SLOW)
}

function today(): string {
  return new Date().toISOString().split('T')[0]
}

beforeEach(async () => {
  setViewport(false)
  await db.open()
  await Promise.all([
    db.matchLogs.clear(), db.sessions.clear(), db.decks.clear(), db.deckVersions.clear(),
    db.series.clear(), db.testingPlans.clear(), db.archetypes.clear(), db.metaSnapshots.clear(),
  ])
  await db.decks.add(DECK)
  await db.deckVersions.bulkAdd([V1, V2])
  await db.archetypes.bulkAdd(ARCHETYPES)
  useActiveSession.getState().clearSession()
})

afterEach(cleanup)

describe('planLogUrl', () => {
  it('prefills plan, archetype and result for a BO1', () => {
    expect(planLogUrl('p1', 'a1', 'win', 1)).toBe('/quick-log?plan=p1&archetype=a1&result=win')
  })

  it('leaves the result out for a BO3, which opens the series flow', () => {
    expect(planLogUrl('p1', 'a1', null, 3)).toBe('/quick-log?plan=p1&archetype=a1')
    expect(planLogUrl('p1', 'a1', 'loss', 3)).toBe('/quick-log?plan=p1&archetype=a1')
  })
})

describe('Testing plan detail on a phone', () => {
  it('compatible session navigates to prefilled QuickLog URL', async () => {
    const plan = await createPlan(planInput())
    const active = session()
    await db.sessions.add(active)
    useActiveSession.getState().setActiveSession(active, DECK, V1)
    renderDetail(plan)

    fireEvent.click(within(await row('Gardevoir ex')).getByRole('button', { name: 'Win' }))

    await waitFor(() => expect(screen.getByTestId('location').textContent)
      .toBe(`/quick-log?plan=${plan.id}&archetype=a1&result=win`), SLOW)
  })

  it('no session opens the start sheet', async () => {
    const plan = await createPlan(planInput())
    renderDetail(plan)

    fireEvent.click(within(await row('Charizard ex')).getByRole('button', { name: 'Loss' }))

    const dialog = await screen.findByRole('dialog', { name: 'Start a testing session for this plan' }, SLOW)
    expect(within(dialog).getByText(/No session is active/)).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Start session' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'End current session and start' })).toBeNull()
    expect(screen.queryByTestId('location')).toBeNull()
  })

  it('other-version session explains and offers to end it', async () => {
    const plan = await createPlan(planInput())
    const other = session({ myDeckVersionId: 'v2' })
    await db.sessions.add(other)
    useActiveSession.getState().setActiveSession(other, DECK, V2)
    renderDetail(plan)

    fireEvent.click(within(await row('Gardevoir ex')).getByRole('button', { name: 'Tie' }))

    const dialog = await screen.findByRole('dialog', { name: 'Start a testing session for this plan' }, SLOW)
    expect(within(dialog).getByText(/The active session uses Dragapult v2\.0\.0; this plan tests Dragapult v1\.0\.0/)).toBeTruthy()
    // Start stays disabled until the remembered location has loaded; tap only once the form is ready.
    const location = within(dialog).getByLabelText('Location') as HTMLInputElement
    await waitFor(() => expect(location.value).toBe('store'), SLOW)
    fireEvent.click(within(dialog).getByRole('button', { name: 'End current session and start' }))

    await waitFor(() => expect(screen.getByTestId('location').textContent)
      .toBe(`/quick-log?plan=${plan.id}&archetype=a1&result=tie`), SLOW)
    expect((await db.sessions.get('s1'))?.isActive).toBe(false)
  })

  it('other-format session explains the format', async () => {
    const plan = await createPlan(planInput({ format: 'bo3' }))
    const bo1Session = session({ bestOf: 1 })
    await db.sessions.add(bo1Session)
    useActiveSession.getState().setActiveSession(bo1Session, DECK, V1)
    renderDetail(plan)

    fireEvent.click(within(await row('Gardevoir ex')).getByRole('button', { name: 'Log BO3' }))

    const dialog = await screen.findByRole('dialog', { name: 'Start a testing session for this plan' }, SLOW)
    expect(within(dialog).getByText(/The active session is BO1; this match needs BO3/)).toBeTruthy()
  })

  it('starting creates a testing session with the plan as default', async () => {
    const plan = await createPlan(planInput())
    await db.sessions.add(session({ id: 'old', location: 'Card Shop', isActive: false }))
    renderDetail(plan)

    fireEvent.click(within(await row('Gardevoir ex')).getByRole('button', { name: 'Win' }))
    const dialog = await screen.findByRole('dialog', { name: 'Start a testing session for this plan' }, SLOW)
    const location = within(dialog).getByLabelText('Location') as HTMLInputElement
    await waitFor(() => expect(location.value).toBe('Card Shop'), SLOW)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start session' }))

    await waitFor(() => expect(screen.getByTestId('location').textContent)
      .toBe(`/quick-log?plan=${plan.id}&archetype=a1&result=win`), SLOW)
    const created = (await db.sessions.toArray()).find(s => s.id !== 'old')
    expect(created).toMatchObject({
      type: 'testing',
      location: 'Card Shop',
      sessionDate: today(),
      myDeckId: 'd1',
      myDeckVersionId: 'v1',
      bestOf: 1,
      testingPlanId: plan.id,
      isActive: true,
    })
    expect(useActiveSession.getState().activeSession?.id).toBe(created?.id)
    expect(useActiveSession.getState().activeVersion?.id).toBe('v1')
  })

  it('mixed plans ask BO1 or BO3 in the sheet', async () => {
    const plan = await createPlan(planInput({ format: 'mixed' }))
    renderDetail(plan)

    fireEvent.click(within(await row('Gardevoir ex')).getByRole('button', { name: 'Log BO3' }))
    const dialog = await screen.findByRole('dialog', { name: 'Start a testing session for this plan' }, SLOW)
    const bo3 = within(dialog).getByRole('radio', { name: 'BO3' })
    expect(bo3.getAttribute('aria-checked')).toBe('true')
    fireEvent.change(within(dialog).getByLabelText('Location'), { target: { value: 'Home' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start session' }))

    await waitFor(() => expect(screen.getByTestId('location').textContent)
      .toBe(`/quick-log?plan=${plan.id}&archetype=a1`), SLOW)
    expect((await db.sessions.toArray())[0]).toMatchObject({ bestOf: 3, location: 'Home' })
  })

  it('deleted version disables logging', async () => {
    const plan = await createPlan(planInput())
    await db.deckVersions.delete('v1')
    renderDetail(plan)

    expect(await screen.findByText('This version was deleted; logging is closed for this plan', undefined, SLOW)).toBeTruthy()
    const gardevoir = await row('Gardevoir ex')
    for (const name of ['Win', 'Loss', 'Tie']) {
      expect((within(gardevoir).getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true)
    }
  })

  it('a plan that is not active closes logging', async () => {
    const plan = await createPlan(planInput({ status: 'completed' }))
    renderDetail(plan)

    expect(await screen.findByText('This plan is completed; logging is closed for this plan', undefined, SLOW)).toBeTruthy()
    expect((within(await row('Gardevoir ex')).getByRole('button', { name: 'Win' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('progress updates live when a series is added', async () => {
    const plan = await createPlan(planInput())
    const s = session({ isActive: false })
    await db.sessions.add(s)
    renderDetail(plan)

    const gardevoir = await row('Gardevoir ex')
    await waitFor(() => expect(within(gardevoir).getByText('0/5')).toBeTruthy(), SLOW)
    expect(within(gardevoir).getByText('No data')).toBeTruthy()
    expect(screen.getByText('0%')).toBeTruthy()

    await createSeries(bo1(s, plan.id, 'a1', 'Gardevoir ex'))

    await waitFor(() => expect(within(gardevoir).getByText('1/5')).toBeTruthy(), SLOW)
    expect(within(gardevoir).getByText('1-0-0')).toBeTruthy()
    expect(within(gardevoir).queryByText('No data')).toBeNull()
    expect(screen.getByText('13%')).toBeTruthy()
  })

  it('shows an off-plan row only when there are off-plan matches', async () => {
    const plan = await createPlan(planInput())
    const s = session({ isActive: false })
    await db.sessions.add(s)
    renderDetail(plan)
    await row('Gardevoir ex')
    expect(screen.queryByRole('group', { name: 'Off-plan' })).toBeNull()

    await createSeries(bo1(s, plan.id, 'a3', 'Lost Box'))

    const offPlan = await row('Off-plan')
    expect(within(offPlan).getByText('1-0-0')).toBeTruthy()
    expect(within(offPlan).queryByRole('button')).toBeNull()
  })

  it('lays matchups out as bento tiles under a hero progress tile, with touch-sized actions', async () => {
    const plan = await createPlan(planInput())
    renderDetail(plan)

    const gardevoir = await row('Gardevoir ex')
    expect(gardevoir.closest('[data-size]')?.getAttribute('data-size')).toBe('2x1')
    const hero = screen.getByText('Overall progress').closest('[data-size]') as HTMLElement
    expect(hero.getAttribute('data-size')).toBe('2x2')
    const tiles = Array.from(document.querySelectorAll('[data-size]'))
    expect(tiles[0]).toBe(hero)
    for (const name of ['Win', 'Loss', 'Tie']) {
      const button = within(gardevoir).getByRole('button', { name })
      expect(parseInt(button.style.minHeight, 10)).toBeGreaterThanOrEqual(40)
    }
    expect(within(gardevoir).getByRole('img', { name: /0 wins, 0 losses, 0 ties of 5/ })).toBeTruthy()
    expect(screen.getByText('Dragapult · v1.0.0')).toBeTruthy()
    expect(screen.getByText('Two Counter Catcher beat Gardevoir')).toBeTruthy()
  })

  it('BO3 plans show Log BO3 instead of Win, Loss and Tie', async () => {
    const plan = await createPlan(planInput({ format: 'bo3' }))
    renderDetail(plan)

    const gardevoir = await row('Gardevoir ex')
    expect(within(gardevoir).getByRole('button', { name: 'Log BO3' })).toBeTruthy()
    expect(within(gardevoir).queryByRole('button', { name: 'Win' })).toBeNull()
  })

  it('switches between the Testing and Analysis tabs by touch', async () => {
    const plan = await createPlan(planInput())
    renderDetail(plan)

    const testing = await screen.findByRole('tab', { name: 'Testing' }, SLOW)
    expect(testing.getAttribute('aria-selected')).toBe('true')
    fireEvent.click(screen.getByRole('tab', { name: 'Analysis' }))

    expect(screen.getByRole('tab', { name: 'Analysis' }).getAttribute('aria-selected')).toBe('true')
    expect(await screen.findByText('Intervals are descriptive and assume independent matches.')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Gardevoir ex' })).toBeNull()
  })

  it('says so when the plan does not exist', async () => {
    renderDetail({ id: 'missing' } as TestingPlan)
    expect(await screen.findByText('Plan not found', undefined, SLOW)).toBeTruthy()
  })
})

describe('Testing plan detail on desktop', () => {
  it('adds density: four grid columns instead of two', async () => {
    setViewport(true)
    const plan = await createPlan(planInput())
    renderDetail(plan)

    const gardevoir = await row('Gardevoir ex')
    const grid = gardevoir.closest('[data-size]')?.parentElement as HTMLElement
    expect(grid.className).toContain('grid-cols-4')
    expect(grid.className).not.toContain('grid-cols-2')
  })
})

describe('startPlanSession', () => {
  it('ends the active session and makes the new one active', async () => {
    const plan = await createPlan(planInput({ format: 'bo3' }))
    await db.sessions.add(session())

    const created = await startPlanSession(plan, '  Online  ')

    expect(created).toMatchObject({ type: 'testing', bestOf: 3, location: 'Online', testingPlanId: plan.id, isActive: true })
    expect((await db.sessions.get('s1'))?.isActive).toBe(false)
    expect(useActiveSession.getState().activeSession?.id).toBe(created.id)
  })

  it('refuses an empty location and a deleted version', async () => {
    const plan = await createPlan(planInput())
    await expect(startPlanSession(plan, ' ')).rejects.toThrow('Add a location')
    await db.deckVersions.delete('v1')
    await expect(startPlanSession(plan, 'Home')).rejects.toThrow('This version was deleted')
    expect(await db.sessions.count()).toBe(0)
  })
})

describe('plan origin card', () => {
  const ORIGIN: PlanOriginDraft = {
    kind: 'meta',
    snapshotId: 'snap-1',
    strategy: 'share',
    params: {
      budget: 8,
      topN: 4,
      minShare: 0.02,
      minPerTarget: 1,
      allocation: [{ archetypeId: 'a1', matches: 5 }, { archetypeId: 'a2', matches: 3 }],
    },
  }

  async function metaPlan(): Promise<TestingPlan> {
    await db.metaSnapshots.add(sampleSnapshot({ name: 'Weekly meta' }))
    return createPlan(planInput(), ORIGIN)
  }

  it('meta plan shows snapshot, strategy and methodology', async () => {
    const plan = await metaPlan()
    renderDetail(plan)

    const saved = new Date('2026-11-29T12:00:00.000Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    const link = await screen.findByRole('link', { name: `From snapshot Weekly meta · saved ${saved}` }, SLOW)
    expect(link.getAttribute('href')).toBe('/meta/snapshots/snap-1')
    expect(screen.getByText('By meta share · budget 8 matches')).toBeTruthy()
    const { methodology } = sampleSnapshot()
    for (const value of [methodology.statsDefinitions, methodology.aggregationRules, methodology.exclusionRules, methodology.allocationAlgorithm, methodology.mappingSet]) {
      expect(screen.getByText(value)).toBeTruthy()
    }
    expect(screen.queryByText('Targets edited after allocation')).toBeNull()
  })

  it('plan whose snapshot is missing says so', async () => {
    const plan = await metaPlan()
    await db.metaSnapshots.delete('snap-1')
    renderDetail(plan)

    expect(await screen.findByText('Snapshot missing (deleted, or not synced to this device yet)', {}, SLOW)).toBeTruthy()
    expect(screen.queryByRole('link', { name: /From snapshot/ })).toBeNull()
    expect(screen.getByText('By meta share · budget 8 matches')).toBeTruthy()
    expect(screen.getByText(sampleSnapshot().methodology.mappingSet)).toBeTruthy()
    expect((await db.testingPlans.get(plan.id))?.origin.kind).toBe('meta')
  })

  it('a plan whose stored snapshot cannot be read treats it as missing', async () => {
    const plan = await metaPlan()
    await db.metaSnapshots.put({ id: 'snap-1', name: 'Damaged', createdAt: '2026-11-29T12:00:00.000Z' } as unknown as MetaSnapshot)
    renderDetail(plan)
    expect(await screen.findByText('Snapshot missing (deleted, or not synced to this device yet)', {}, SLOW)).toBeTruthy()
    expect(screen.queryByRole('link', { name: /From snapshot/ })).toBeNull()
    expect(screen.getByText('By meta share · budget 8 matches')).toBeTruthy()
  })

  it('reads the same after the snapshot is renamed or its data changes elsewhere', async () => {
    const plan = await metaPlan()
    await db.metaSnapshots.update('snap-1', { methodology: { ...sampleSnapshot().methodology, statsDefinitions: 'later/2' } })
    renderDetail(plan)

    expect(await screen.findByText(sampleSnapshot().methodology.statsDefinitions, {}, SLOW)).toBeTruthy()
    expect(screen.queryByText('later/2')).toBeNull()
  })

  it('edited targets are flagged', async () => {
    const plan = await metaPlan()
    await updatePlan(plan.id, { targets: [{ archetypeId: 'a1', archetypeName: 'Gardevoir ex', targetMatches: 6 }, { archetypeId: 'a2', archetypeName: 'Charizard ex', targetMatches: 3 }] })
    renderDetail(plan)

    expect(await screen.findByText('Targets edited after allocation', {}, SLOW)).toBeTruthy()
  })

  it('manual plan shows no origin card', async () => {
    const plan = await createPlan(planInput())
    renderDetail(plan)

    await row('Gardevoir ex')
    expect(screen.queryByText('Where these targets came from')).toBeNull()
  })
})
