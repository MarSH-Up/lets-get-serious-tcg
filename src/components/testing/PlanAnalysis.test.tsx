// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { PlanAnalysis } from './PlanAnalysis'
import DeckVersions from '../../pages/DeckVersions'
import { db } from '../../db/database'
import { assignSeriesToPlan, createPlan, updatePlan, type PlanInput } from '../../db/testingPlanRepo'
import { createSeries } from '../../db/seriesRepo'
import { useActiveSession } from '../../store/useActiveSession'
import type {
  Archetype, BrickLevel, Deck, DeckVersion, MatchLog, MatchResult, SeriesEnd, Session, SetupQuality, TestingPlan,
} from '../../types'

/** The plan Analysis tab and the plan verdicts under DeckVersions, on a phone first, then desktop. */

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }))

const DECK: Deck = { id: 'd1', name: 'Dragapult', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
const V0: DeckVersion = { id: 'v0', deckId: 'd1', versionLabel: 'v0.9.0', createdAt: '2026-07-01T00:00:00.000Z' }
const V1: DeckVersion = {
  id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', hypothesis: 'More draw fixes the opening',
  hypothesisVerdict: 'rejected', createdAt: '2026-08-01T00:00:00.000Z',
}
const ARCHETYPES: Archetype[] = [
  { id: 'a1', name: 'Gardevoir ex', icons: [], source: 'custom', updatedAt: '2026-08-01T00:00:00.000Z' },
  { id: 'a2', name: 'Charizard ex', icons: [], source: 'custom', updatedAt: '2026-08-01T00:00:00.000Z' },
  { id: 'a3', name: 'Lost Box', icons: [], source: 'custom', updatedAt: '2026-08-01T00:00:00.000Z' },
]
const NAMES: Record<string, string> = { a1: 'Gardevoir ex', a2: 'Charizard ex', a3: 'Lost Box' }

function setViewport(desktop: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: desktop, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

function planInput(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    name: 'Gardevoir test',
    deckId: 'd1',
    deckVersionId: 'v1',
    baselineVersionId: 'v0',
    hypothesis: 'Two Counter Catcher beat Gardevoir',
    format: 'mixed',
    targets: [
      { archetypeId: 'a1', archetypeName: 'Gardevoir ex', targetMatches: 2 },
      { archetypeId: 'a2', archetypeName: 'Charizard ex', targetMatches: 1 },
    ],
    status: 'active',
    ...overrides,
  }
}

async function addSession(id: string, version: DeckVersion, sessionDate = '2026-08-18', bestOf: 1 | 3 = 1): Promise<Session> {
  const s: Session = {
    id, type: 'testing', location: 'store', sessionDate, myDeckId: 'd1', myDeckVersionId: version.id,
    bestOf, isActive: false, createdAt: `${sessionDate}T09:00:00.000Z`,
  }
  await db.sessions.add(s)
  return s
}

interface MatchSpec {
  session: Session
  version: DeckVersion
  archetypeId: string
  results: MatchResult[]
  plan?: TestingPlan
  first?: ('first' | 'second')[]
  cause?: string
  setup?: SetupQuality
  brick?: BrickLevel
  end?: SeriesEnd
  scope?: 'game' | 'series'
}

async function logMatch(m: MatchSpec) {
  const name = NAMES[m.archetypeId]
  const bestOf = m.results.length > 1 || m.session.bestOf === 3 ? 3 : 1
  return createSeries({
    session: m.session,
    deck: DECK,
    version: m.version,
    context: { opponentDeck: name, opponentArchetypeId: m.archetypeId, opponentDeckConfidence: 'certain', primaryCause: m.cause ?? '' },
    bestOf,
    end: m.end ?? 'decided',
    assessmentScope: m.scope,
    testingPlanId: m.plan?.id,
    games: m.results.map((result, i) => ({
      opponentDeck: name,
      opponentArchetypeId: m.archetypeId,
      opponentDeckConfidence: 'certain',
      result,
      firstOrSecond: m.first?.[i] ?? 'first',
      setupQuality: m.setup ?? 3,
      brickLevel: m.brick ?? 'none',
      primaryCause: m.cause ?? '',
    })),
  })
}

/** Reads the plan live, like TestingPlanDetail, so a saved verdict shows up. */
function LiveAnalysis({ id }: { id: string }) {
  const plan = useLiveQuery(() => db.testingPlans.get(id), [id])
  return plan ? <PlanAnalysis plan={plan} /> : null
}

function renderAnalysis(plan: TestingPlan) {
  return render(<MemoryRouter><LiveAnalysis id={plan.id} /></MemoryRouter>)
}

async function figure(name: string): Promise<HTMLElement> {
  return screen.findByRole('group', { name })
}

async function freshPlan(id: string): Promise<TestingPlan> {
  const plan = await db.testingPlans.get(id)
  if (!plan) throw new Error('plan missing')
  return plan
}

beforeEach(async () => {
  setViewport(false)
  await db.open()
  await Promise.all([
    db.matchLogs.clear(), db.sessions.clear(), db.decks.clear(), db.deckVersions.clear(),
    db.series.clear(), db.testingPlans.clear(), db.archetypes.clear(),
  ])
  await db.decks.add(DECK)
  await db.deckVersions.bulkAdd([V0, V1])
  await db.archetypes.bulkAdd(ARCHETYPES)
  useActiveSession.getState().clearSession()
})

afterEach(cleanup)

describe('Plan analysis on a phone', () => {
  it('zero data shows No data everywhere, never 0%', async () => {
    const plan = await createPlan(planInput())
    renderAnalysis(plan)

    const names = ['Overall', 'Gardevoir ex matchup', 'Charizard ex matchup', 'Going first', 'Going second',
      'Setup and bricks', 'Top loss causes', 'Baseline on targets', 'Baseline all matchups']
    for (const name of names) {
      const group = await figure(name)
      expect(within(group).getAllByText('No data').length).toBeGreaterThan(0)
      expect(group.textContent).not.toMatch(/\d+%/)
    }
    expect(screen.getByText('No baseline data')).toBeTruthy()
    expect(screen.queryByText('small sample')).toBeNull()
  })

  it('completion and evidence shown separately', async () => {
    const plan = await createPlan(planInput())
    const s = await addSession('s1', V1)
    await logMatch({ session: s, version: V1, archetypeId: 'a1', results: ['win'], plan })
    await logMatch({ session: s, version: V1, archetypeId: 'a1', results: ['win'], plan })
    await logMatch({ session: s, version: V1, archetypeId: 'a2', results: ['loss'], plan })
    renderAnalysis(plan)

    const completion = await figure('Completion')
    const evidence = await figure('Evidence')
    expect(completion.textContent).toContain('100%')
    expect(completion.textContent).toContain('3/3 target matches')
    expect(evidence.textContent).toContain('2 of 2')
    expect(evidence.textContent).toContain('matchups under 10 matches')
    expect(screen.getByText('Plan 100% complete · evidence: 2 of 2 matchups under 10 matches')).toBeTruthy()
    // A complete plan is still a small sample, and nothing decides the verdict for the user.
    for (const name of ['Gardevoir ex matchup', 'Charizard ex matchup']) {
      expect(within(await figure(name)).getByText('small sample')).toBeTruthy()
    }
    const verdict = await figure('Plan verdict')
    for (const button of within(verdict).getAllByRole('button')) {
      expect(button.getAttribute('aria-pressed')).toBe('false')
    }
    expect((await freshPlan(plan.id)).verdict).toBeUndefined()
  })

  it('baseline missing message', async () => {
    const plan = await createPlan(planInput({ baselineVersionId: undefined }))
    renderAnalysis(plan)

    const baseline = await figure('Baseline')
    expect(within(baseline).getByText('No baseline set')).toBeTruthy()
    expect(within(baseline).queryByRole('radiogroup')).toBeNull()
  })

  it('setting plan verdict does not change the version verdict', async () => {
    const plan = await createPlan(planInput())
    renderAnalysis(plan)

    const verdict = await figure('Plan verdict')
    expect(within(verdict).getByText('Plan verdict')).toBeTruthy()
    fireEvent.click(within(verdict).getByRole('button', { name: 'Held up' }))

    await waitFor(async () => expect((await freshPlan(plan.id)).verdict).toBe('confirmed'))
    expect((await db.deckVersions.get('v1'))?.hypothesisVerdict).toBe('rejected')
    await waitFor(() => expect(within(verdict).getByRole('button', { name: 'Held up' }).getAttribute('aria-pressed')).toBe('true'))

    fireEvent.click(within(verdict).getByRole('button', { name: 'Held up' }))
    await waitFor(async () => expect((await freshPlan(plan.id)).verdict).toBeUndefined())
    expect((await db.deckVersions.get('v1'))?.hypothesisVerdict).toBe('rejected')
  })

  it('saves verdict notes and conclusions from the verdict tile with touch-sized controls', async () => {
    const plan = await createPlan(planInput())
    renderAnalysis(plan)

    const verdict = await figure('Plan verdict')
    const tile = verdict.closest('[data-size]') as HTMLElement
    const notes = within(tile).getByLabelText('Verdict notes') as HTMLTextAreaElement
    const conclusions = within(tile).getByLabelText('Conclusions') as HTMLTextAreaElement
    const save = within(tile).getByRole('button', { name: 'Save notes' }) as HTMLButtonElement
    expect(save.style.minHeight).toBe('40px')
    expect(save.disabled).toBe(true)

    fireEvent.change(notes, { target: { value: 'Gardevoir went 4-1, the tech did its job' } })
    fireEvent.change(conclusions, { target: { value: 'Keep two Counter Catcher' } })
    expect(save.disabled).toBe(false)
    fireEvent.click(save)

    await waitFor(async () => expect(await freshPlan(plan.id)).toMatchObject({
      verdictNotes: 'Gardevoir went 4-1, the tech did its job', conclusions: 'Keep two Counter Catcher',
    }))
    await waitFor(() => expect(save.disabled).toBe(true))

    fireEvent.change(notes, { target: { value: '  ' } })
    fireEvent.click(save)
    await waitFor(async () => expect((await freshPlan(plan.id)).verdictNotes).toBeUndefined())
    expect((await freshPlan(plan.id)).conclusions).toBe('Keep two Counter Catcher')
  })

  it('shows every figure with its n and denominator', async () => {
    const plan = await createPlan(planInput({ targets: [
      { archetypeId: 'a1', archetypeName: 'Gardevoir ex', targetMatches: 4 },
      { archetypeId: 'a2', archetypeName: 'Charizard ex', targetMatches: 2 },
    ] }))
    const s = await addSession('s1', V1)
    await logMatch({ session: s, version: V1, archetypeId: 'a1', results: ['win'], plan, first: ['first'], setup: 4 })
    await logMatch({ session: s, version: V1, archetypeId: 'a1', results: ['loss'], plan, first: ['second'], cause: 'Prized Dreepy', brick: 'heavy', setup: 1 })
    await logMatch({ session: s, version: V1, archetypeId: 'a1', results: ['tie'], plan, first: ['second'], cause: 'Prized Dreepy' })
    await logMatch({ session: s, version: V1, archetypeId: 'a3', results: ['loss'], plan, first: ['first'], cause: 'Slow start' })
    const bo3 = await addSession('s2', V1, '2026-08-19', 3)
    await logMatch({ session: bo3, version: V1, archetypeId: 'a2', results: ['win', 'loss', 'win'], plan, first: ['first', 'second', 'first'], scope: 'series' })
    renderAnalysis(plan)

    const overall = await figure('Overall')
    expect(overall.textContent).toContain('40% (12–77%, n=5)')
    expect(overall.textContent).toContain('2-2-1 · 5 matches')
    expect(overall.textContent).toContain('Tie rate 20% · 1 of 5 matches')
    expect(within(overall).getByText('small sample')).toBeTruthy()

    const gardevoir = await figure('Gardevoir ex matchup')
    expect(gardevoir.textContent).toContain('1-1-1')
    expect(gardevoir.textContent).toContain('3/4')
    expect(gardevoir.textContent).toContain('33% (6–79%, n=3)')
    expect(gardevoir.textContent).toContain('Tie rate 33% · 1 of 3 matches')
    expect((await figure('Off-plan matchup')).textContent).toContain('0-1-0')

    expect((await figure('Going first')).textContent).toContain('3 wins of 4 games')
    expect((await figure('Going second')).textContent).toContain('0 wins of 3 games')

    const setup = await figure('Setup and bricks')
    expect(setup.textContent).toContain('Average setup 2.8 of 5 · 4 games')
    expect(setup.textContent).toContain('Brick rate 25% · 1 of 4 games')
    expect(setup.textContent).toContain('Average setup 3.0 of 5 · 1 series')
    expect(setup.textContent).toContain('Brick rate 0% · 0 of 1 series')

    const causes = await figure('Top loss causes')
    expect(causes.textContent).toContain('Per match · 3 matches not won')
    expect(causes.textContent).toContain('Prized Dreepy2 of 3')
    expect(causes.textContent).toContain('Slow start1 of 3')

    expect(screen.getByText('Intervals are descriptive and assume independent matches.')).toBeTruthy()
  })

  it('names logged loss causes with the labels of the log form, keeping free text as typed', async () => {
    const plan = await createPlan(planInput({ targets: [{ archetypeId: 'a1', archetypeName: 'Gardevoir ex', targetMatches: 4 }] }))
    const s = await addSession('s1', V1)
    await logMatch({ session: s, version: V1, archetypeId: 'a1', results: ['loss'], plan, cause: 'setup_brick' })
    await logMatch({ session: s, version: V1, archetypeId: 'a1', results: ['loss'], plan, cause: 'setup_brick' })
    await logMatch({ session: s, version: V1, archetypeId: 'a1', results: ['loss'], plan, cause: 'outpaced' })
    await logMatch({ session: s, version: V1, archetypeId: 'a1', results: ['loss'], plan, cause: 'Prized Dreepy' })
    renderAnalysis(plan)

    const causes = await figure('Top loss causes')
    expect(causes.textContent).toContain('Setup brick2 of 4')
    expect(causes.textContent).toContain('Opponent was faster1 of 4')
    expect(causes.textContent).toContain('Prized Dreepy1 of 4')
    expect(causes.textContent).not.toContain('setup_brick')
    expect(causes.textContent).not.toContain('outpaced')
  })

  it('footnotes count retroactive, not finalized, legacy-assumed and needs-attention matches', async () => {
    const legacy: MatchLog = {
      id: 'old', seriesId: 'old', sessionId: 's0', sessionDate: '2026-08-10', sessionType: 'testing', location: 'store',
      myDeck: 'Dragapult', myDeckVersion: 'v1.0.0', myDeckId: 'd1', myDeckVersionId: 'v1', bestOf: 1,
      opponentDeck: 'Gardevoir ex', opponentArchetypeId: 'a1', opponentDeckConfidence: 'certain', result: 'win',
      firstOrSecond: 'first', setupQuality: 3, brickLevel: 'none', primaryCause: '', createdAt: '2026-08-10T10:00:00.000Z',
    }
    await db.matchLogs.add(legacy)
    const plan = await createPlan(planInput())
    await assignSeriesToPlan('old', plan.id)
    const s = await addSession('s1', V1)
    await logMatch({ session: s, version: V1, archetypeId: 'a1', results: ['loss'], plan, end: 'abandoned' })
    const { row } = await logMatch({ session: s, version: V1, archetypeId: 'a2', results: ['win'], plan })
    // A second game on a best of one: the row and games disagree.
    await db.matchLogs.add({ ...legacy, id: 'extra', seriesId: row.id, createdAt: '2026-08-18T11:00:00.000Z' })
    renderAnalysis(plan)

    expect(await screen.findByText('1 match added retroactively, counted')).toBeTruthy()
    expect(screen.getByText('1 match not finalized, excluded')).toBeTruthy()
    expect(screen.getByText('1 match counted on a legacy assumption, never verified')).toBeTruthy()
    expect(screen.getByText('1 match needs attention, excluded (see History)')).toBeTruthy()
  })

  it('compares with the baseline, filtered by format and date, adjusted only with enough coverage', async () => {
    const plan = await createPlan(planInput())
    const s = await addSession('s1', V1)
    for (const result of ['win', 'win', 'loss'] as const) {
      await logMatch({ session: s, version: V1, archetypeId: 'a1', results: [result], plan })
    }
    const old1 = await addSession('b1', V0, '2026-07-10')
    for (const result of ['win', 'loss', 'loss'] as const) {
      await logMatch({ session: old1, version: V0, archetypeId: 'a1', results: [result] })
    }
    await logMatch({ session: old1, version: V0, archetypeId: 'a3', results: ['win'] })
    const old3 = await addSession('b3', V0, '2026-07-20', 3)
    await logMatch({ session: old3, version: V0, archetypeId: 'a1', results: ['win', 'win'] })
    renderAnalysis(plan)

    const baseline = await figure('Baseline')
    expect(within(baseline).getByText(/v0\.9\.0/)).toBeTruthy()
    const onTargets = await figure('Baseline on targets')
    expect(onTargets.textContent).toContain('2-2-0 · 4 matches')
    expect(onTargets.textContent).toContain('50% (15–85%, n=4)')
    expect((await figure('Baseline all matchups')).textContent).toContain('3-2-0 · 5 matches')
    const perTarget = await figure('Baseline per matchup')
    expect(perTarget.textContent).toContain('Gardevoir ex')
    expect(perTarget.textContent).toContain('Charizard ex')

    // Gardevoir has 3+ matches on both sides and carries 2/3 of the plan's weight.
    const adjusted = await figure('Matchup-adjusted comparison')
    expect(adjusted.textContent).toContain('This version 67% · baseline 50%')
    expect(adjusted.textContent).toContain('Covers 67% of the plan')
    expect(adjusted.textContent).toContain('Descriptive (historical, not causal), no interval')
    expect(adjusted.textContent).toContain('Without enough data: Charizard ex (0 here, 0 baseline)')

    fireEvent.click(within(baseline).getByRole('radio', { name: 'BO3' }))
    await waitFor(() => expect(onTargets.textContent).toContain('1-0-0 · 1 match'))
    expect(within(baseline).getByRole('radio', { name: 'BO3' }).getAttribute('aria-checked')).toBe('true')
    const hidden = await figure('Matchup-adjusted comparison')
    expect(hidden.textContent).toContain('Shown when matchups with at least 3 matches on both sides cover 50% of the plan (now 0%)')
    expect(hidden.textContent).not.toContain('This version')

    fireEvent.click(within(baseline).getByRole('radio', { name: 'All' }))
    fireEvent.change(within(baseline).getByLabelText('From'), { target: { value: '2026-07-15' } })
    await waitFor(() => expect(onTargets.textContent).toContain('1-0-0 · 1 match'))
    fireEvent.change(within(baseline).getByLabelText('From'), { target: { value: '' } })
    fireEvent.change(within(baseline).getByLabelText('To'), { target: { value: '2026-07-01' } })
    await waitFor(() => expect(within(baseline).getByText('No baseline data')).toBeTruthy())
  })

  it('sets this version on targets beside the baseline on targets, leaving off-plan matches out', async () => {
    const plan = await createPlan(planInput())
    const s = await addSession('s1', V1)
    await logMatch({ session: s, version: V1, archetypeId: 'a1', results: ['win'], plan })
    await logMatch({ session: s, version: V1, archetypeId: 'a2', results: ['loss'], plan })
    await logMatch({ session: s, version: V1, archetypeId: 'a3', results: ['win'], plan })
    const old = await addSession('b1', V0, '2026-07-10')
    await logMatch({ session: old, version: V0, archetypeId: 'a1', results: ['loss'] })
    renderAnalysis(plan)

    const here = await figure('This version on targets')
    expect(here.textContent).toContain('1-1-0 · 2 matches')
    expect((await figure('Overall')).textContent).toContain('2-1-0 · 3 matches')
    expect((await figure('Baseline on targets')).textContent).toContain('0-1-0 · 1 match')
  })

  it('lays figures out as bento tiles with touch-sized filters and verdict buttons', async () => {
    const plan = await createPlan(planInput())
    renderAnalysis(plan)

    const overall = await figure('Overall')
    const tiles = Array.from(document.querySelectorAll('[data-size]'))
    expect(overall.closest('[data-size]')).toBe(tiles[0])
    expect(tiles[0].getAttribute('data-size')).toBe('2x2')
    expect((await figure('Completion')).closest('[data-size]')?.getAttribute('data-size')).toBe('1x1')
    expect((await figure('Evidence')).closest('[data-size]')?.getAttribute('data-size')).toBe('1x1')
    expect((await figure('Gardevoir ex matchup')).closest('[data-size]')?.getAttribute('data-size')).toBe('2x1')
    const grid = tiles[0].parentElement as HTMLElement
    expect(grid.className).toContain('grid-cols-2')

    const baseline = await figure('Baseline')
    const controls = [
      ...within(baseline).getAllByRole('radio'),
      within(baseline).getByLabelText('From'),
      within(baseline).getByLabelText('To'),
      ...within(await figure('Plan verdict')).getAllByRole('button'),
    ]
    for (const control of controls) expect(parseInt(control.style.minHeight, 10)).toBeGreaterThanOrEqual(40)
  })

  it('wraps long matchup names instead of cutting them off', async () => {
    const plan = await createPlan(planInput())
    renderAnalysis(plan)

    const name = within(await figure('Gardevoir ex matchup')).getByText('Gardevoir ex')
    expect(name.className).not.toContain('truncate')
    expect(name.className).toContain('break-words')
  })

  it('flags legacy-assumed, not finalized and needs-attention matches in the baseline', async () => {
    const legacy: MatchLog = {
      id: 'old', seriesId: 'old', sessionId: 'b0', sessionDate: '2026-07-05', sessionType: 'testing', location: 'store',
      myDeck: 'Dragapult', myDeckVersion: 'v0.9.0', myDeckId: 'd1', myDeckVersionId: 'v0', bestOf: 1,
      opponentDeck: 'Gardevoir ex', opponentArchetypeId: 'a1', opponentDeckConfidence: 'certain', result: 'win',
      firstOrSecond: 'first', setupQuality: 3, brickLevel: 'none', primaryCause: '', createdAt: '2026-07-05T10:00:00.000Z',
    }
    await db.matchLogs.add(legacy)
    const old = await addSession('b1', V0, '2026-07-10')
    await logMatch({ session: old, version: V0, archetypeId: 'a1', results: ['loss'], end: 'abandoned' })
    const { row } = await logMatch({ session: old, version: V0, archetypeId: 'a2', results: ['win'] })
    // A second game on a best of one: the row and games disagree.
    await db.matchLogs.add({ ...legacy, id: 'extra', seriesId: row.id, createdAt: '2026-07-10T11:00:00.000Z' })
    const plan = await createPlan(planInput())
    renderAnalysis(plan)

    const baseline = await figure('Baseline')
    expect(within(baseline).getByText('Baseline: 1 match counted on a legacy assumption, never verified')).toBeTruthy()
    expect(within(baseline).getByText('Baseline: 1 match not finalized, excluded')).toBeTruthy()
    expect(within(baseline).getByText('Baseline: 1 match needs attention, excluded (see History)')).toBeTruthy()
    expect((await figure('Baseline all matchups')).textContent).toContain('1-0-0 · 1 match')
  })

  it('shows no baseline flags when every baseline match is verified', async () => {
    const old = await addSession('b1', V0, '2026-07-10')
    await logMatch({ session: old, version: V0, archetypeId: 'a1', results: ['win'] })
    const plan = await createPlan(planInput())
    renderAnalysis(plan)

    const baseline = await figure('Baseline')
    expect(within(baseline).queryByText(/^Baseline: /)).toBeNull()
  })
})

describe('Plan analysis on desktop', () => {
  it('adds density: four grid columns instead of two', async () => {
    setViewport(true)
    const plan = await createPlan(planInput())
    renderAnalysis(plan)

    const overall = await figure('Overall')
    const grid = overall.closest('[data-size]')?.parentElement as HTMLElement
    expect(grid.className).toContain('grid-cols-4')
    expect(grid.className).not.toContain('grid-cols-2')
    expect(screen.getByText('Intervals are descriptive and assume independent matches.')).toBeTruthy()
  })
})

describe('Plan verdicts under DeckVersions', () => {
  async function openDeck() {
    render(<MemoryRouter><DeckVersions /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: /Dragapult/ }))
  }

  for (const desktop of [false, true]) {
    it(`DeckVersions lists plan verdicts under the version (${desktop ? 'desktop' : 'phone'})`, async () => {
      setViewport(desktop)
      const plan = await createPlan(planInput())
      await updatePlan(plan.id, { verdict: 'confirmed' })
      await createPlan(planInput({ name: 'Charizard check', baselineVersionId: undefined }))
      await openDeck()

      const plans = await screen.findByRole('list', { name: 'Testing plans for v1.0.0' })
      const items = within(plans).getAllByRole('listitem')
      expect(items).toHaveLength(2)
      const gardevoir = items.find(i => i.textContent?.includes('Gardevoir test')) as HTMLElement
      expect(gardevoir.textContent).toContain('Active')
      expect(gardevoir.textContent).toContain('Held up')
      expect(within(gardevoir).getByRole('link', { name: 'Gardevoir test' }).getAttribute('href')).toBe(`/testing/${plan.id}`)
      const charizard = items.find(i => i.textContent?.includes('Charizard check')) as HTMLElement
      expect(charizard.textContent).toContain('No verdict')
      expect(screen.queryByRole('list', { name: 'Testing plans for v0.9.0' })).toBeNull()

      // The list sits under the version verdict, and setting that verdict leaves the plan verdict alone.
      const versionVerdict = screen.getByRole('group', { name: 'Verdict' })
      expect(versionVerdict.compareDocumentPosition(plans) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      fireEvent.click(within(versionVerdict).getByRole('button', { name: 'Not enough data' }))
      await waitFor(async () => expect((await db.deckVersions.get('v1'))?.hypothesisVerdict).toBe('inconclusive'))
      expect((await freshPlan(plan.id)).verdict).toBe('confirmed')
    })
  }

  it('gives plan links a 40 px touch target on a phone', async () => {
    await createPlan(planInput())
    await openDeck()
    const link = await screen.findByRole('link', { name: 'Gardevoir test' })
    expect(parseInt(link.style.minHeight, 10)).toBeGreaterThanOrEqual(40)
  })

  it('keeps 40 px verdict buttons on a phone and the compact pills on desktop', async () => {
    for (const desktop of [false, true]) {
      setViewport(desktop)
      await openDeck()
      const verdict = await screen.findByRole('group', { name: 'Verdict' })
      for (const button of within(verdict).getAllByRole('button')) {
        if (desktop) expect(button.style.minHeight).toBe('')
        else expect(parseInt(button.style.minHeight, 10)).toBeGreaterThanOrEqual(40)
      }
      cleanup()
    }
  })
})
