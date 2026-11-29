// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import TestingPlans from './TestingPlans'
import TestingPlanForm from './TestingPlanForm'
import { db } from '../../db/database'
import { ARCHETYPE_SEED } from '../../data/archetypeSeed'
import { createPlan, type PlanInput } from '../../db/testingPlanRepo'
import { exportPlanTemplate } from '../../utils/planJson'
import type { Deck, DeckVersion } from '../../types'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  window.HTMLElement.prototype.scrollIntoView = () => {}
  window.HTMLElement.prototype.hasPointerCapture = () => false
  window.HTMLElement.prototype.releasePointerCapture = () => {}
})

const GARDEVOIR = ARCHETYPE_SEED.find(a => a.name === 'Gardevoir ex')!
const CHARIZARD = ARCHETYPE_SEED.find(a => a.name === 'Charizard ex')!
const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
const TWIN_DECK: Deck = { id: 'd2', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-02T00:00:00.000Z' }
const V1: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' }
const V2: DeckVersion = { id: 'v2', deckId: 'd1', versionLabel: 'v1.1.0', createdAt: '2026-08-05T00:00:00.000Z' }
const TWIN_V2: DeckVersion = { id: 'tv2', deckId: 'd2', versionLabel: 'v1.1.0', createdAt: '2026-08-05T00:00:00.000Z' }

const PLAN: PlanInput = {
  name: 'Gardevoir test',
  deckId: 'd1',
  deckVersionId: 'v2',
  baselineVersionId: 'v1',
  hypothesis: 'The new tech beats Gardevoir ex',
  format: 'bo3',
  targets: [
    { archetypeId: GARDEVOIR.id, archetypeName: 'Gardevoir ex', targetMatches: 5, targetWinRate: 60 },
    { archetypeId: CHARIZARD.id, archetypeName: 'Charizard ex', targetMatches: 3 },
  ],
  status: 'active',
  notes: 'Bring sleeves',
}

function template(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'lgs-testing-plan',
    version: 1,
    name: 'Imported plan',
    deck: { name: 'Dragapult Dusknoir', versionLabel: 'v1.1.0' },
    baselineVersionLabel: 'v1.0.0',
    hypothesis: 'It holds up',
    format: 'bo1',
    targets: [
      { archetypeId: GARDEVOIR.id, archetypeName: 'Gardevoir ex', targetMatches: 4 },
      { archetypeName: 'charizard ex', targetMatches: 2, targetWinRate: 55 },
    ],
    ...overrides,
  }
}

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/testing" element={<TestingPlans />} />
        <Route path="/testing/:planId/edit" element={<TestingPlanForm />} />
        <Route path="/testing/:planId" element={<div>Plan detail</div>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  )
}

async function openImport(text?: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Import template' }))
  const dialog = await screen.findByRole('dialog')
  if (text !== undefined) {
    fireEvent.change(within(dialog).getByLabelText('Or paste the template'), { target: { value: text } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Review template' }))
  }
  return dialog
}

const counts = async () => ({
  decks: await db.decks.count(),
  versions: await db.deckVersions.count(),
  archetypes: await db.archetypes.count(),
  plans: await db.testingPlans.count(),
})

beforeEach(async () => {
  vi.mocked(toast.success).mockClear()
  await db.open()
  await Promise.all([
    db.matchLogs.clear(), db.sessions.clear(), db.decks.clear(), db.deckVersions.clear(),
    db.series.clear(), db.testingPlans.clear(), db.archetypes.clear(),
  ])
  await db.archetypes.bulkAdd(ARCHETYPE_SEED)
  await db.decks.bulkAdd([DECK])
  await db.deckVersions.bulkAdd([V1, V2])
})

afterEach(cleanup)

describe('Import template (plan list, mobile)', () => {
  it('opens a scrollable dialog with touch-sized controls', async () => {
    renderAt('/testing')
    const dialog = await openImport()

    expect(dialog.className).toContain('max-h-[90dvh]')
    expect(dialog.className).toContain('overflow-y-auto')
    for (const control of within(dialog).getAllByRole('button')) expect(control.className).toMatch(/\bh-11\b/)
    expect((within(dialog).getByLabelText('Or paste the template') as HTMLTextAreaElement)).toBeTruthy()
  })

  it('shows a review draft with the version preselected on a unique match and nothing saved yet', async () => {
    renderAt('/testing')
    const dialog = await openImport(JSON.stringify(template()))

    const version = await within(dialog).findByLabelText('Version under test') as HTMLSelectElement
    expect(version.value).toBe('v2')
    expect((within(dialog).getByLabelText('Baseline version') as HTMLSelectElement).value).toBe('v1')
    expect((within(dialog).getByLabelText('Gardevoir ex') as HTMLSelectElement).value).toBe(GARDEVOIR.id)
    expect((within(dialog).getByLabelText('charizard ex') as HTMLSelectElement).value).toBe(CHARIZARD.id)
    expect(await db.testingPlans.count()).toBe(0)
  })

  it('creates the plan only after confirming, without creating decks, versions or archetypes', async () => {
    renderAt('/testing')
    const before = await counts()
    const dialog = await openImport(JSON.stringify(template({ notes: 'Bring sleeves' })))
    await within(dialog).findByLabelText('Version under test')
    fireEvent.change(within(dialog).getByLabelText('Plan name'), { target: { value: 'My copy' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create plan' }))

    await waitFor(async () => expect(await db.testingPlans.count()).toBe(1))
    const [plan] = await db.testingPlans.toArray()
    expect(plan).toMatchObject({
      name: 'My copy', deckId: 'd1', deckVersionId: 'v2', baselineVersionId: 'v1', deckName: 'Dragapult Dusknoir',
      versionLabel: 'v1.1.0', format: 'bo1', hypothesis: 'It holds up', notes: 'Bring sleeves', status: 'active',
    })
    expect(plan.targets).toEqual([
      { archetypeId: GARDEVOIR.id, archetypeName: 'Gardevoir ex', targetMatches: 4 },
      { archetypeId: CHARIZARD.id, archetypeName: 'Charizard ex', targetMatches: 2, targetWinRate: 55 },
    ])
    expect({ ...(await counts()), plans: 0 }).toEqual({ ...before, plans: 0 })
    expect(screen.getByTestId('where').textContent).toBe(`/testing/${plan.id}`)
    expect(toast.success).toHaveBeenCalledWith('Plan imported')
  })

  it('ambiguous version yields no preselection and creating is refused until one is picked', async () => {
    await db.decks.add(TWIN_DECK)
    await db.deckVersions.add(TWIN_V2)
    renderAt('/testing')
    const dialog = await openImport(JSON.stringify(template()))

    const version = await within(dialog).findByLabelText('Version under test') as HTMLSelectElement
    expect(version.value).toBe('')
    expect(within(dialog).getByText(/More than one version matches/)).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Create plan' }))
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Pick the version to test')
    expect(await db.testingPlans.count()).toBe(0)

    fireEvent.change(version, { target: { value: 'tv2' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create plan' }))
    await waitFor(async () => expect(await db.testingPlans.count()).toBe(1))
    expect((await db.testingPlans.toArray())[0].deckId).toBe('d2')
  })

  it('offers every version and creates nothing when no version matches the template', async () => {
    renderAt('/testing')
    const dialog = await openImport(JSON.stringify(template({ deck: { name: 'Charizard', versionLabel: 'v9' } })))

    const version = await within(dialog).findByLabelText('Version under test') as HTMLSelectElement
    expect(version.value).toBe('')
    expect(within(dialog).getByText(/No version matches/)).toBeTruthy()
    expect(within(version).getAllByRole('option')).toHaveLength(3)
    expect(await counts()).toMatchObject({ decks: 1, versions: 2, plans: 0 })
  })

  it('unknown archetype requires a pick and never creates one', async () => {
    renderAt('/testing')
    const before = await counts()
    const dialog = await openImport(JSON.stringify(template({
      targets: [{ archetypeName: 'Mystery deck', targetMatches: 2 }],
    })))

    const target = await within(dialog).findByLabelText('Mystery deck') as HTMLSelectElement
    expect(target.value).toBe('')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create plan' }))
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Pick an archetype for every target')
    expect(await db.testingPlans.count()).toBe(0)

    fireEvent.change(target, { target: { value: GARDEVOIR.id } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create plan' }))
    await waitFor(async () => expect(await db.testingPlans.count()).toBe(1))
    expect((await db.testingPlans.toArray())[0].targets[0].archetypeName).toBe('Gardevoir ex')
    expect((await counts()).archetypes).toBe(before.archetypes)
  })

  it('refuses two targets picked as the same archetype', async () => {
    renderAt('/testing')
    const dialog = await openImport(JSON.stringify(template()))
    await within(dialog).findByLabelText('Version under test')
    fireEvent.change(within(dialog).getByLabelText('charizard ex'), { target: { value: GARDEVOIR.id } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create plan' }))

    expect((await within(dialog).findByRole('alert')).textContent).toContain('Each archetype can be a target only once')
    expect(await db.testingPlans.count()).toBe(0)
  })

  it('invalid template shows a readable error and saves nothing', async () => {
    renderAt('/testing')
    const dialog = await openImport('{ nope')
    expect((await within(dialog).findByRole('alert')).textContent).toContain('not valid JSON')

    fireEvent.change(within(dialog).getByLabelText('Or paste the template'), {
      target: { value: JSON.stringify(template({ targets: [{ archetypeName: 'Gardevoir ex', targetMatches: 1.5 }] })) },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Review template' }))
    await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toMatch(/not valid.*targetMatches/))
    expect(await db.testingPlans.count()).toBe(0)
  })

  it('reads a template from a chosen file', async () => {
    renderAt('/testing')
    const dialog = await openImport()
    const file = new File([JSON.stringify(template())], 'plan.json', { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: () => Promise.resolve(JSON.stringify(template())) })
    fireEvent.change(within(dialog).getByLabelText('Template file'), { target: { files: [file] } })

    expect(await within(dialog).findByLabelText('Version under test')).toBeTruthy()
    expect(await db.testingPlans.count()).toBe(0)
  })

  it('cancel and back save nothing', async () => {
    renderAt('/testing')
    const dialog = await openImport(JSON.stringify(template()))
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Back' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await db.testingPlans.count()).toBe(0)
  })
})

describe('Export template (plan edit)', () => {
  it('downloads the template without internal ids or results', async () => {
    const plan = await createPlan({ ...PLAN })
    let blob: Blob | undefined
    const create = vi.fn((b: Blob) => { blob = b; return 'blob:plan' })
    const revoke = vi.fn()
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    renderAt(`/testing/${plan.id}/edit`)
    fireEvent.click(await screen.findByRole('button', { name: 'Export template' }))

    expect(click).toHaveBeenCalled()
    const text = await new Promise<string>(resolve => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.readAsText(blob!)
    })
    const written = JSON.parse(text)
    expect(written).toEqual(exportPlanTemplate(plan))
    expect(JSON.stringify(written)).not.toContain(plan.id)
    expect(written.deck).toEqual({ name: 'Dragapult Dusknoir', versionLabel: 'v1.1.0' })
    expect(revoke).toHaveBeenCalledWith('blob:plan')
    click.mockRestore()
  })

  it('is not offered on a new plan', async () => {
    render(
      <MemoryRouter initialEntries={['/testing/new']}>
        <Routes><Route path="/testing/new" element={<TestingPlanForm />} /></Routes>
      </MemoryRouter>,
    )
    await screen.findByText('New plan')
    expect(screen.queryByRole('button', { name: 'Export template' })).toBeNull()
  })
})
