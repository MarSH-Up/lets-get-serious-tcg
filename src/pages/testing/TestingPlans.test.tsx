// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import TestingPlans from './TestingPlans'
import TestingPlanForm from './TestingPlanForm'
import { SegmentedResultBar } from '../../components/testing/SegmentedResultBar'
import { db } from '../../db/database'
import { ARCHETYPE_SEED } from '../../data/archetypeSeed'
import { assignSeriesToPlan, createPlan, type PlanInput } from '../../db/testingPlanRepo'
import { createSeries, type NewSeriesInput } from '../../db/seriesRepo'
import type { Deck, DeckVersion, Session } from '../../types'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

let desktop = false

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: desktop, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  // Radix Select needs these, and jsdom does not implement them.
  window.HTMLElement.prototype.scrollIntoView = () => {}
  window.HTMLElement.prototype.hasPointerCapture = () => false
  window.HTMLElement.prototype.releasePointerCapture = () => {}
})

const GARDEVOIR = ARCHETYPE_SEED.find(a => a.name === 'Gardevoir ex')!
const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
const OTHER_DECK: Deck = { id: 'd2', name: 'Charizard', archetype: 'Charizard', createdAt: '2026-08-02T00:00:00.000Z' }
const V1: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' }
const V2: DeckVersion = { id: 'v2', deckId: 'd1', versionLabel: 'v1.1.0', createdAt: '2026-08-05T00:00:00.000Z' }
const OTHER_V: DeckVersion = { id: 'ov1', deckId: 'd2', versionLabel: 'v9.0.0', createdAt: '2026-08-02T00:00:00.000Z' }
const SESSION: Session = {
  id: 's1', type: 'testing', location: 'online', sessionDate: '2026-08-18',
  myDeckId: 'd1', myDeckVersionId: 'v1', bestOf: 1, isActive: true, createdAt: '2026-08-18T09:00:00.000Z',
}

const PLAN: PlanInput = {
  name: 'Gardevoir test',
  deckId: 'd1',
  deckVersionId: 'v1',
  hypothesis: 'The new tech beats Gardevoir ex',
  format: 'mixed',
  targets: [{ archetypeId: GARDEVOIR.id, archetypeName: 'Gardevoir ex', targetMatches: 5 }],
  status: 'active',
}

function bo1(planId: string, result: 'win' | 'loss' = 'win'): NewSeriesInput {
  return {
    session: SESSION,
    deck: DECK,
    version: V1,
    context: { opponentDeck: 'Gardevoir ex', opponentArchetypeId: GARDEVOIR.id, opponentDeckConfidence: 'certain', primaryCause: '' },
    bestOf: 1,
    end: 'decided',
    games: [{
      opponentDeck: 'Gardevoir ex', opponentArchetypeId: GARDEVOIR.id, opponentDeckConfidence: 'certain',
      result, firstOrSecond: 'first', setupQuality: 3, brickLevel: 'none', primaryCause: '',
    }],
    testingPlanId: planId,
  }
}

/**
 * Live queries and post-write navigation settle in milliseconds, but on a loaded
 * machine (several suites in parallel) they can take longer than Testing Library's 1 s default.
 */
const SLOW = { timeout: 3000 }

type DeleteToast = { duration: number; action: { label: string; onClick: () => void } }

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/testing" element={<TestingPlans />} />
        <Route path="/testing/new" element={<TestingPlanForm />} />
        <Route path="/testing/from-meta" element={<div>Meta plan builder</div>} />
        <Route path="/testing/:planId/edit" element={<TestingPlanForm />} />
        <Route path="/testing/:planId" element={<div>Plan detail</div>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  )
}

/** The copy's version select stays disabled until the deck's versions have loaded; a disabled trigger never opens. */
async function enabledCopyTrigger(): Promise<HTMLButtonElement> {
  const trigger = screen.getByRole('combobox', { name: 'Version for the copy' }) as HTMLButtonElement
  await waitFor(() => expect(trigger.disabled).toBe(false), SLOW)
  return trigger
}

async function pickSelect(trigger: HTMLElement, option: string) {
  fireEvent.keyDown(trigger, { key: 'Enter' })
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

beforeEach(async () => {
  desktop = false
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.error).mockClear()
  vi.mocked(toast).mockClear()
  await db.open()
  await Promise.all([
    db.matchLogs.clear(), db.sessions.clear(), db.decks.clear(), db.deckVersions.clear(),
    db.series.clear(), db.testingPlans.clear(), db.archetypes.clear(),
  ])
  await db.archetypes.bulkAdd(ARCHETYPE_SEED)
  await db.decks.bulkAdd([DECK, OTHER_DECK])
  await db.deckVersions.bulkAdd([V1, V2, OTHER_V])
  await db.sessions.add(SESSION)
})

afterEach(cleanup)

describe('SegmentedResultBar', () => {
  it('splits the bar into wins, losses and ties over the target slots', () => {
    render(<SegmentedResultBar wins={2} losses={1} ties={1} total={8} label="Gardevoir ex: 4 of 8" />)
    const bar = screen.getByRole('img', { name: 'Gardevoir ex: 4 of 8' })
    const widths = [...bar.querySelectorAll<HTMLElement>('[data-segment]')].map(s => [s.dataset.segment, s.style.width])
    expect(widths).toEqual([['win', '25%'], ['loss', '12.5%'], ['tie', '12.5%']])
  })

  it('is a full-width empty track with no matches and never overflows past its slots', () => {
    const { rerender } = render(<SegmentedResultBar wins={0} losses={0} ties={0} total={5} label="empty" />)
    expect(screen.getByRole('img', { name: 'empty' }).querySelectorAll('[data-segment]')).toHaveLength(0)
    rerender(<SegmentedResultBar wins={4} losses={0} ties={0} total={2} label="over" />)
    const seg = screen.getByRole('img', { name: 'over' }).querySelector<HTMLElement>('[data-segment]')!
    expect(seg.style.width).toBe('100%')
  })
})

describe('Plan list (mobile)', () => {
  it('lists plans by status', async () => {
    await createPlan(PLAN)
    await createPlan({ ...PLAN, name: 'Finished plan', status: 'completed' })
    await createPlan({ ...PLAN, name: 'Old plan', status: 'archived' })
    renderAt('/testing')

    const active = await screen.findByRole('region', { name: 'Active' })
    expect(within(active).getByText('Gardevoir test')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Completed' })).getByText('Finished plan')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Archived' })).getByText('Old plan')).toBeTruthy()
    expect(within(active).queryByText('Finished plan')).toBeNull()
  })

  it('empty state invites creating a plan', async () => {
    renderAt('/testing')
    expect(await screen.findByText('No testing plans yet')).toBeTruthy()
    const link = screen.getByRole('link', { name: 'Create your first plan' })
    expect(link.getAttribute('href')).toBe('/testing/new')
    expect(screen.queryByRole('region', { name: 'Active' })).toBeNull()
  })

  it('card shows No data with zero matches', async () => {
    await createPlan(PLAN)
    renderAt('/testing')
    const card = await screen.findByRole('link', { name: /Gardevoir test/ })
    expect(within(card).getByText('No data')).toBeTruthy()
    expect(within(card).getByText('0/5')).toBeTruthy()
    expect(within(card).getByText('0%')).toBeTruthy()
    expect(within(card).getByText('5 pending')).toBeTruthy()
    expect(within(card).getByText('Dragapult Dusknoir · v1.0.0')).toBeTruthy()
    expect(within(card).getByText('The new tech beats Gardevoir ex')).toBeTruthy()
  })

  it('card derives progress, record and win rate from the logged series', async () => {
    const plan = await createPlan(PLAN)
    await createSeries(bo1(plan.id, 'win'))
    await createSeries(bo1(plan.id, 'loss'))
    renderAt('/testing')
    const card = await screen.findByRole('link', { name: /Gardevoir test/ })
    await waitFor(() => expect(within(card).getByText('2/5')).toBeTruthy())
    expect(within(card).getByText('40%')).toBeTruthy()
    expect(within(card).getByText('1-1-0')).toBeTruthy()
    expect(within(card).getByText(/^50% \(/)).toBeTruthy()
    expect(within(card).getByText('3 pending')).toBeTruthy()
    expect(within(card).getByRole('img', { name: 'Gardevoir ex: 2 of 5 matches' })).toBeTruthy()
    expect(within(card).queryByText('No data')).toBeNull()
  })

  it('target names follow the live catalog, as on the plan detail', async () => {
    await createPlan(PLAN)
    await db.archetypes.put({ ...GARDEVOIR, name: 'Gardevoir ex (renamed)' })
    renderAt('/testing')
    const card = await screen.findByRole('link', { name: /Gardevoir test/ })
    await waitFor(() => expect(within(card).getByText('Gardevoir ex (renamed)')).toBeTruthy())
    expect(within(card).getByRole('img', { name: 'Gardevoir ex (renamed): 0 of 5 matches' })).toBeTruthy()
  })

  it('lays plans out as bento tiles, the first active plan largest, with the new-plan link in reach', async () => {
    await createPlan(PLAN)
    await createPlan({ ...PLAN, name: 'Second plan' })
    renderAt('/testing')
    await screen.findByRole('link', { name: /Second plan/ })
    const sizes = screen.getAllByRole('link').filter(l => l.hasAttribute('data-size')).map(l => l.getAttribute('data-size'))
    expect(sizes.sort()).toEqual(['2x1', '2x2'])
    expect(screen.getByRole('link', { name: 'New plan' }).getAttribute('href')).toBe('/testing/new')
  })

  it('From meta opens the builder', async () => {
    renderAt('/testing')
    const link = await screen.findByRole('link', { name: 'From meta' })
    expect(link.getAttribute('href')).toBe('/testing/from-meta')
    fireEvent.click(link)
    expect(await screen.findByText('Meta plan builder')).toBeTruthy()
    expect(screen.getByTestId('where').textContent).toBe('/testing/from-meta')
  })

  it('header actions wrap on a phone and stay touchable', async () => {
    renderAt('/testing')
    const actions = (await screen.findByRole('link', { name: 'From meta' })).parentElement as HTMLElement
    expect(actions.className).toContain('flex-wrap')
    expect(actions.className).not.toContain('shrink-0')
    for (const name of ['Import template', 'From meta', 'New plan']) {
      expect(screen.getByRole(name === 'Import template' ? 'button' : 'link', { name }).className).toContain('h-11')
    }
  })

  it('opens the plan detail from its card', async () => {
    const plan = await createPlan(PLAN)
    renderAt('/testing')
    const card = await screen.findByRole('link', { name: /Gardevoir test/ })
    expect(card.getAttribute('href')).toBe(`/testing/${plan.id}`)
  })
})

describe('Plan list (desktop)', () => {
  it('shows the same sections as a dense grid of cards, not bento tiles', async () => {
    desktop = true
    await createPlan(PLAN)
    await createPlan({ ...PLAN, name: 'Old plan', status: 'archived' })
    renderAt('/testing')
    const active = await screen.findByRole('region', { name: 'Active' })
    expect(within(active).getByText('Gardevoir test')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Archived' })).getByText('Old plan')).toBeTruthy()
    expect(document.querySelector('[data-size]')).toBeNull()
    expect(screen.getByRole('link', { name: 'New plan' }).getAttribute('href')).toBe('/testing/new')
  })
})

async function fillBasics() {
  fireEvent.change(screen.getByLabelText('Plan name'), { target: { value: 'Tech test' } })
  await pickSelect(screen.getByRole('combobox', { name: 'Deck' }), 'Dragapult Dusknoir')
  await pickSelect(screen.getByRole('combobox', { name: 'Version under test' }), 'v1.0.0')
  fireEvent.change(screen.getByLabelText('Hypothesis'), { target: { value: 'It beats Gardevoir' } })
}

async function pickTarget(index: number, typed: string, name: string) {
  const inputs = screen.getAllByPlaceholderText('Opponent deck name')
  fireEvent.change(inputs[index], { target: { value: typed } })
  fireEvent.click(await screen.findByRole('button', { name }))
}

describe('Plan form', () => {
  it('creates a plan with targets from the archetype search', async () => {
    renderAt('/testing/new')
    await screen.findByLabelText('Plan name')
    await fillBasics()
    await pickTarget(0, 'Gardev', 'Gardevoir ex')
    fireEvent.change(screen.getByLabelText('Target matches 1'), { target: { value: '6' } })
    fireEvent.change(screen.getByLabelText('Target win rate 1'), { target: { value: '60' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))

    const [plan] = await waitFor(async () => {
      const rows = await db.testingPlans.toArray()
      expect(rows).toHaveLength(1)
      return rows
    }, SLOW)
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/testing/${plan.id}`), SLOW)
    expect(plan).toMatchObject({
      name: 'Tech test', deckId: 'd1', deckVersionId: 'v1', deckName: 'Dragapult Dusknoir', versionLabel: 'v1.0.0',
      hypothesis: 'It beats Gardevoir', format: 'mixed', status: 'active',
      targets: [{ archetypeId: GARDEVOIR.id, archetypeName: 'Gardevoir ex', targetMatches: 6, targetWinRate: 60 }],
    })
  })

  it('form shows validation errors', async () => {
    renderAt('/testing/new')
    await screen.findByLabelText('Plan name')
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('Give the plan a name')).toBeTruthy()
    expect(within(alert).getByText('Write the hypothesis')).toBeTruthy()
    expect(within(alert).getByText('Pick a deck')).toBeTruthy()
    expect(await db.testingPlans.count()).toBe(0)

    await fillBasics()
    fireEvent.click(screen.getByRole('button', { name: 'Add target' }))
    await pickTarget(0, 'Gardev', 'Gardevoir ex')
    await pickTarget(1, 'Gardev', 'Gardevoir ex')
    fireEvent.change(screen.getByLabelText('Target matches 1'), { target: { value: '2.5' } })
    fireEvent.change(screen.getByLabelText('Target matches 2'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    await waitFor(() => expect(within(screen.getByRole('alert')).getByText('Each archetype can be a target only once')).toBeTruthy())
    expect(within(screen.getByRole('alert')).getByText('Target matches must be a whole number of at least 1')).toBeTruthy()
    expect(await db.testingPlans.count()).toBe(0)
  })

  it('refuses a baseline equal to the version under test', async () => {
    renderAt('/testing/new')
    await screen.findByLabelText('Plan name')
    await fillBasics()
    await pickTarget(0, 'Gardev', 'Gardevoir ex')
    fireEvent.change(screen.getByLabelText('Target matches 1'), { target: { value: '3' } })
    await pickSelect(screen.getByRole('combobox', { name: 'Baseline version' }), 'v1.1.0')
    await pickSelect(screen.getByRole('combobox', { name: 'Version under test' }), 'v1.1.0')
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    expect(await within(await screen.findByRole('alert')).findByText('The baseline must differ from the version under test')).toBeTruthy()
    expect(await db.testingPlans.count()).toBe(0)
  })

  it('offers only other versions of the same deck as baseline', async () => {
    renderAt('/testing/new')
    await screen.findByLabelText('Plan name')
    await pickSelect(screen.getByRole('combobox', { name: 'Deck' }), 'Dragapult Dusknoir')
    await pickSelect(screen.getByRole('combobox', { name: 'Version under test' }), 'v1.0.0')
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Baseline version' }), { key: 'Enter' })
    const options = (await screen.findAllByRole('option', undefined, SLOW)).map(o => o.textContent)
    expect(options).toEqual(['No baseline', 'v1.1.0'])
  })

  it('reports a stored baseline from another deck', async () => {
    const plan = await createPlan(PLAN)
    await db.testingPlans.update(plan.id, { baselineVersionId: 'ov1' })
    renderAt(`/testing/${plan.id}/edit`)
    await screen.findByLabelText('Plan name')
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    expect(await within(await screen.findByRole('alert')).findByText('The baseline must be a version of the same deck')).toBeTruthy()
  })

  it('deck and version locked once the plan has matches', async () => {
    const plan = await createPlan(PLAN)
    await createSeries(bo1(plan.id))
    renderAt(`/testing/${plan.id}/edit`)
    expect(await screen.findByText('Locked: this plan has matches. Duplicate it to test another version.')).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: 'Deck' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Version under test' })).toBeNull()
    expect(screen.getByText('Dragapult Dusknoir')).toBeTruthy()
    expect(screen.getByText('v1.0.0')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Hypothesis'), { target: { value: 'A sharper idea' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    // Saving an edit returns to the plan, not the list.
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/testing/${plan.id}`), SLOW)
    const saved = await db.testingPlans.get(plan.id)
    expect(saved).toMatchObject({ hypothesis: 'A sharper idea', deckId: 'd1', deckVersionId: 'v1' })
    expect(saved?.revisions).toHaveLength(1)
  })

  it('still saves a locked plan whose version was deleted', async () => {
    const plan = await createPlan(PLAN)
    await createSeries(bo1(plan.id))
    await db.deckVersions.delete('v1')
    renderAt(`/testing/${plan.id}/edit`)
    expect(await screen.findByText('Locked: this plan has matches. Duplicate it to test another version.')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Hypothesis'), { target: { value: 'Still worth testing' } })
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Version list was cleaned up' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))

    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/testing/${plan.id}`), SLOW)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(await db.testingPlans.get(plan.id)).toMatchObject({
      hypothesis: 'Still worth testing', notes: 'Version list was cleaned up', deckVersionId: 'v1', versionLabel: 'v1.0.0',
    })
  })

  it('does not show the lock note while the plan has no matches', async () => {
    const plan = await createPlan(PLAN)
    renderAt(`/testing/${plan.id}/edit`)
    await screen.findByLabelText('Plan name')
    expect(screen.queryByText(/Locked: this plan has matches/)).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Deck' })).toBeTruthy()
  })

  it('shows a compact Edited history from the revisions', async () => {
    const plan = await createPlan(PLAN)
    await db.testingPlans.update(plan.id, {
      revisions: [{ at: '2026-08-20T10:00:00.000Z', field: 'hypothesis', previous: 'Old idea' }],
    })
    renderAt(`/testing/${plan.id}/edit`)
    const edited = await screen.findByText(/^Edited 1 time/)
    expect(edited.tagName).toBe('SUMMARY')
    expect(edited.className).toContain('min-h-11')
    expect(edited.className).toContain('items-center')
    fireEvent.click(edited)
    expect(screen.getByText(/Hypothesis was: Old idea/)).toBeTruthy()
  })

  it('has no Edited history on a plan never edited', async () => {
    const plan = await createPlan(PLAN)
    renderAt(`/testing/${plan.id}/edit`)
    await screen.findByLabelText('Plan name')
    expect(screen.queryByText(/^Edited/)).toBeNull()
  })

  it('changes the status: complete, archive, reactivate', async () => {
    const plan = await createPlan(PLAN)
    renderAt(`/testing/${plan.id}/edit`)
    await screen.findByLabelText('Plan name')
    expect(screen.queryByRole('button', { name: 'Reactivate' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Complete' }))
    await waitFor(async () => expect((await db.testingPlans.get(plan.id))?.status).toBe('completed'), SLOW)
    fireEvent.click(await screen.findByRole('button', { name: 'Archive' }))
    await waitFor(async () => expect((await db.testingPlans.get(plan.id))?.status).toBe('archived'), SLOW)
    fireEvent.click(await screen.findByRole('button', { name: 'Reactivate' }))
    await waitFor(async () => expect((await db.testingPlans.get(plan.id))?.status).toBe('active'), SLOW)
  })

  it('duplicate for another version', async () => {
    const plan = await createPlan(PLAN)
    renderAt(`/testing/${plan.id}/edit`)
    await screen.findByLabelText('Plan name')
    const duplicate = screen.getByRole('button', { name: 'Duplicate for another version' }) as HTMLButtonElement
    expect(duplicate.disabled).toBe(true)

    await pickSelect(await enabledCopyTrigger(), 'v1.1.0')
    expect(duplicate.disabled).toBe(false)
    fireEvent.click(duplicate)

    await waitFor(async () => expect(await db.testingPlans.count()).toBe(2), SLOW)
    const copy = (await db.testingPlans.toArray()).find(p => p.id !== plan.id)!
    expect(copy).toMatchObject({ deckVersionId: 'v2', versionLabel: 'v1.1.0', status: 'active', name: 'Gardevoir test (copy)' })
    // The form navigates only after its write resolves, so the copy can exist before the URL changes.
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/testing/${copy.id}/edit`), SLOW)
  })

  it('offers only other versions of the deck to duplicate for', async () => {
    const plan = await createPlan(PLAN)
    renderAt(`/testing/${plan.id}/edit`)
    await screen.findByLabelText('Plan name')
    fireEvent.keyDown(await enabledCopyTrigger(), { key: 'Enter' })
    expect((await screen.findAllByRole('option', undefined, SLOW)).map(o => o.textContent)).toEqual(['v1.1.0'])
  })

  it('delete offers undo that restores the plan', async () => {
    const plan = await createPlan(PLAN)
    const { row } = await createSeries(bo1(plan.id))
    renderAt(`/testing/${plan.id}/edit`)
    await screen.findByLabelText('Plan name')
    fireEvent.click(screen.getByRole('button', { name: 'Delete plan' }))

    await waitFor(async () => expect(await db.testingPlans.get(plan.id)).toBeUndefined(), SLOW)
    expect((await db.series.get(row.id))?.testingPlanId).toBeUndefined()
    expect(await db.matchLogs.count()).toBe(1)
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/testing'), SLOW)

    const [message, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, DeleteToast]
    expect(message).toBe('Plan deleted')
    expect(options.duration).toBe(10000)
    expect(options.action.label).toBe('Undo')
    options.action.onClick()

    await waitFor(async () => expect((await db.testingPlans.get(plan.id))?.name).toBe('Gardevoir test'), SLOW)
    expect((await db.series.get(row.id))?.testingPlanId).toBe(plan.id)
    expect(vi.mocked(toast)).not.toHaveBeenCalled()
  })

  it('undoing a delete says how many matches stayed in their new plan', async () => {
    const plan = await createPlan(PLAN)
    const other = await createPlan({ ...PLAN, name: 'Other plan' })
    const { row: moved } = await createSeries(bo1(plan.id))
    await createSeries(bo1(plan.id))
    renderAt(`/testing/${plan.id}/edit`)
    await screen.findByLabelText('Plan name')
    fireEvent.click(screen.getByRole('button', { name: 'Delete plan' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled(), SLOW)

    await assignSeriesToPlan(moved.id, other.id)
    const [, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, DeleteToast]
    options.action.onClick()

    await waitFor(() => expect(vi.mocked(toast)).toHaveBeenCalledWith('Plan restored. 1 match stayed in its new plan'), SLOW)
    expect((await db.series.get(moved.id))?.testingPlanId).toBe(other.id)
  })

  it('tells the user when undoing a delete fails', async () => {
    const plan = await createPlan(PLAN)
    renderAt(`/testing/${plan.id}/edit`)
    await screen.findByLabelText('Plan name')
    fireEvent.click(screen.getByRole('button', { name: 'Delete plan' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled(), SLOW)

    const put = vi.spyOn(db.testingPlans, 'put').mockRejectedValueOnce(new Error('disk full'))
    const [, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, DeleteToast]
    options.action.onClick()

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not restore the plan'), SLOW)
    put.mockRestore()
  })

  it('says so when the plan does not exist', async () => {
    renderAt('/testing/ghost/edit')
    expect(await screen.findByText('Plan not found')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Back to Testing Lab' }).getAttribute('href')).toBe('/testing')
  })

  it('sections are bento tiles on mobile and a constrained column on desktop', async () => {
    const { unmount } = renderAt('/testing/new')
    await screen.findByLabelText('Plan name')
    expect(document.querySelectorAll('[data-size]').length).toBeGreaterThanOrEqual(4)
    unmount()
    desktop = true
    renderAt('/testing/new')
    await screen.findByLabelText('Plan name')
    expect(screen.getByRole('button', { name: 'Save plan' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Deck' })).toBeTruthy()
  })
})
