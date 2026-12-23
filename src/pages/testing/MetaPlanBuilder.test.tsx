// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { MetaPlanBuilder } from './MetaPlanBuilder'
import TestingPlanForm from './TestingPlanForm'
import { db } from '../../db/database'
import { sampleSnapshot } from '../../meta/__fixtures__/snapshot'
import type { Deck, DeckVersion, MetaSnapshot } from '../../types'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

let desktop = false

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: desktop, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  // Radix Select (the plan form) needs these, and jsdom does not implement them.
  window.HTMLElement.prototype.scrollIntoView = () => {}
  window.HTMLElement.prototype.hasPointerCapture = () => false
  window.HTMLElement.prototype.releasePointerCapture = () => {}
})

const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
const V1: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' }

/** Live queries can take longer than Testing Library's 1 s default when suites run in parallel. */
const SLOW = { timeout: 3000 }

function Where() {
  const location = useLocation()
  return <div data-testid="where">{location.pathname + location.search}</div>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/testing/from-meta" element={<MetaPlanBuilder />} />
        <Route path="/testing/new" element={<TestingPlanForm />} />
        <Route path="/testing/:planId" element={<div>Plan detail</div>} />
        <Route path="/meta/snapshots" element={<div>Snapshot list</div>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  )
}

function allocatedList(): number[] {
  return screen.getAllByLabelText('Allocated matches').map(el => Number(el.textContent))
}

function row(name: string): HTMLElement {
  return within(screen.getByRole('list', { name: 'Candidates' })).getByText(name).closest('li') as HTMLElement
}

function setNumber(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

async function pickSelect(trigger: HTMLElement, option: string) {
  fireEvent.keyDown(trigger, { key: 'Enter' })
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

beforeEach(async () => {
  desktop = false
  await db.open()
  await Promise.all([
    db.metaSnapshots.clear(), db.testingPlans.clear(), db.decks.clear(), db.deckVersions.clear(), db.series.clear(), db.archetypes.clear(),
  ])
  await db.decks.add(DECK)
  await db.deckVersions.add(V1)
})

afterEach(cleanup)

describe('Meta plan builder (mobile)', () => {
  it('empty state links to snapshots', async () => {
    renderAt('/testing/from-meta')

    expect(await screen.findByText('No snapshots yet. Save one from the meta first.', {}, SLOW)).toBeTruthy()
    const link = screen.getByRole('link', { name: 'Open snapshots' })
    expect(link.getAttribute('href')).toBe('/meta/snapshots')
    fireEvent.click(link)
    expect(await screen.findByText('Snapshot list')).toBeTruthy()
  })

  it('share strategy preview sums to the budget', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')

    await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    expect(allocatedList().reduce((a, b) => a + b, 0)).toBe(30)
    expect(screen.getByText('Σ 30 of 30 matches')).toBeTruthy()
    expect(within(row('Dragapult ex')).getByText('Share 40.0%')).toBeTruthy()
    expect(within(row('Dragapult ex')).getByText('Weighted')).toBeTruthy()

    setNumber('Budget in matches', '10')
    expect(screen.getByText('Σ 10 of 10 matches')).toBeTruthy()
    expect(allocatedList().reduce((a, b) => a + b, 0)).toBe(10)
  })

  it('top N and minimum share leave archetypes out of the allocation', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)

    fireEvent.click(screen.getByRole('radio', { name: '6' }))
    setNumber('Minimum share %', '15')
    expect(within(row("N's Zoroark ex")).getByText('Below threshold')).toBeTruthy()
    expect(within(row("N's Zoroark ex")).getByLabelText('Allocated matches').textContent).toBe('0')
    expect(screen.getByText('Σ 30 of 30 matches')).toBeTruthy()
  })

  it('unknown matchup shows No data and gets the minimum', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)

    fireEvent.click(screen.getByRole('radio', { name: 'By matchup difficulty' }))
    expect((screen.getByLabelText("Your deck's archetype") as HTMLSelectElement).value).toBe('dragapult-ex')

    const zoroark = row("N's Zoroark ex")
    expect(within(zoroark).getByText('No data')).toBeTruthy()
    expect(within(zoroark).getByText('Unknown matchup')).toBeTruthy()
    expect(within(zoroark).getByLabelText('Allocated matches').textContent).toBe('1')
    expect(within(row('Gardevoir ex')).getByText(/^60.* · n = 20$/)).toBeTruthy()
    expect(screen.getByText('Σ 30 of 30 matches')).toBeTruthy()

    fireEvent.click(screen.getByRole('radio', { name: 'Leave out' }))
    expect(within(row("N's Zoroark ex")).getByLabelText('Allocated matches').textContent).toBe('0')
  })

  it('mirror cell shows its match count as the sample', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)

    fireEvent.click(screen.getByRole('radio', { name: 'By matchup difficulty' }))
    expect(within(row('Dragapult ex')).getByText(/^Mirror .* · n = 4$/)).toBeTruthy()
  })

  it('infeasible budget explains and disables Continue', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)

    setNumber('Budget in matches', '3')
    expect(screen.getByRole('alert').textContent).toBe('A budget of 3 matches cannot give 4 archetypes their minimum of 1 each (4 needed).')
    expect(screen.queryByText(/^Σ/)).toBeNull()
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true)

    setNumber('Budget in matches', '')
    expect(screen.getByRole('alert').textContent).toBe('The budget must be a whole number of matches, at least 1.')
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('a minimum that is not a whole number explains itself and disables Continue', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)

    setNumber('Minimum matches per target', '1.5')
    expect(screen.getByRole('alert').textContent).toBe('Minimum matches per target must be a whole number, 0 or more.')
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('infeasible rows show a dash, never 0 matches', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)

    setNumber('Budget in matches', '3')
    expect(screen.getAllByLabelText('Allocated matches').map(el => el.textContent)).toEqual(['-', '-', '-', '-'])
  })

  it('empty minimum share explains itself and disables Continue', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)

    setNumber('Minimum share %', '')
    expect(screen.getByRole('alert').textContent).toBe('Minimum share must be a percentage from 0 to 100.')
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('all unknown matchups with the minimum policy explain the zero weight and give no minimum note', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)

    fireEvent.click(screen.getByRole('radio', { name: 'By matchup difficulty' }))
    setNumber('Minimum matches per cell', '1000')
    expect(screen.getByRole('alert').textContent).toBe('No archetype has a weight to share the remaining 26 matches.')
    expect(screen.queryByText(/got only the minimum/)).toBeNull()
    expect(screen.getAllByLabelText('Allocated matches').map(el => el.textContent)).toEqual(['-', '-', '-', '-'])
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('hints that the deck archetype must be the user\'s own', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)

    fireEvent.click(screen.getByRole('radio', { name: 'By matchup difficulty' }))
    expect(screen.getByText('Starts as the most played archetype in this snapshot. Change it to the archetype of your own deck.')).toBeTruthy()
  })

  it('a weighted cell with fewer than 10 matches is a small sample', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)

    fireEvent.click(screen.getByRole('radio', { name: 'By matchup difficulty' }))
    setNumber('Minimum matches per cell', '4')
    expect(within(row('Charizard ex')).getByText('Small sample')).toBeTruthy()
    expect(within(row('Gardevoir ex')).queryByText('Small sample')).toBeNull()
    expect(within(row("N's Zoroark ex")).queryByText('Small sample')).toBeNull()
  })

  it('an unknown snapshot in the link says so and the URL names the snapshot shown', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta?snapshot=gone')

    await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    expect(screen.getByText('Snapshot not found, showing the newest one')).toBeTruthy()
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/testing/from-meta?snapshot=snap-1'))
  })

  it('a known snapshot in the link shows no notice', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta?snapshot=snap-1')

    await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    expect(screen.queryByText('Snapshot not found, showing the newest one')).toBeNull()
  })

  it('a snapshot that disappears before Save leaves a manual plan with the typed targets', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByLabelText('Plan name', {}, SLOW)

    fireEvent.change(screen.getByLabelText('Plan name'), { target: { value: 'Meta week' } })
    await pickSelect(screen.getByRole('combobox', { name: 'Deck' }), 'Dragapult Dusknoir')
    await pickSelect(screen.getByRole('combobox', { name: 'Version under test' }), 'v1.0.0')
    fireEvent.change(screen.getByLabelText('Hypothesis'), { target: { value: 'The list holds up against the field' } })
    fireEvent.change(screen.getByLabelText('Target matches 1'), { target: { value: '7' } })
    await db.metaSnapshots.delete('snap-1')

    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    const alert = await screen.findByRole('alert', {}, SLOW)
    expect(alert.textContent).toContain('The snapshot behind these targets no longer exists')
    expect(await db.testingPlans.count()).toBe(0)
    expect((screen.getByLabelText('Target matches 1') as HTMLInputElement).value).toBe('7')

    fireEvent.click(within(alert).getByRole('button', { name: 'Save as manual plan' }))
    const [plan] = await waitFor(async () => {
      const rows = await db.testingPlans.toArray()
      expect(rows).toHaveLength(1)
      return rows
    }, SLOW)
    expect(plan.origin).toEqual({ kind: 'manual' })
    expect(plan.targets[0].targetMatches).toBe(7)
    expect(plan.targets).toHaveLength(4)
  })

  it('a damaged newest snapshot is skipped: the newest readable one opens and only readable ones are listed', async () => {
    await db.metaSnapshots.bulkAdd([
      sampleSnapshot({ id: 'snap-old', name: 'Older meta', createdAt: '2026-11-01T12:00:00.000Z' }),
      { id: 'snap-bad', name: 'Damaged meta', createdAt: '2026-11-25T12:00:00.000Z' } as unknown as MetaSnapshot,
      { ...sampleSnapshot({ id: 'snap-bad-cell', name: 'Bad cell', createdAt: '2026-11-26T12:00:00.000Z' }), matchupCells: [{ a: 'x', b: 'y', L: 1, T: 0, n: 1 }] } as unknown as MetaSnapshot,
    ])
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    const select = screen.getByLabelText('Snapshot') as HTMLSelectElement
    expect(select.value).toBe('snap-old')
    expect([...select.options].map(o => o.value)).toEqual(['snap-old'])
  })

  it('a link to a damaged snapshot reads as not found and opens the newest readable one', async () => {
    await db.metaSnapshots.bulkAdd([
      sampleSnapshot({ id: 'snap-old', name: 'Older meta', createdAt: '2026-11-01T12:00:00.000Z' }),
      { id: 'snap-bad', name: 'Damaged meta', createdAt: '2026-11-25T12:00:00.000Z' } as unknown as MetaSnapshot,
    ])
    renderAt('/testing/from-meta?snapshot=snap-bad')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    expect((screen.getByLabelText('Snapshot') as HTMLSelectElement).value).toBe('snap-old')
    expect(screen.getByRole('status').textContent).toBe('Snapshot not found, showing the newest one')
  })

  it('only damaged snapshots: no blank page, it says none can be read and links to the snapshots', async () => {
    await db.metaSnapshots.add({ id: 'snap-bad', name: 'Damaged meta', createdAt: '2026-11-25T12:00:00.000Z' } as unknown as MetaSnapshot)
    renderAt('/testing/from-meta')
    expect(await screen.findByText('No snapshot here can be read. Open the snapshots to delete the damaged ones.', {}, SLOW)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open snapshots' }).getAttribute('href')).toBe('/meta/snapshots')
  })

  it('the Provisional warning uses the same flag as the snapshot pages: a pairing gap is provisional too', async () => {
    const base = sampleSnapshot()
    // Saved flag off, but only 3 of 4 tournaments had pairings.
    await db.metaSnapshots.add(sampleSnapshot({ coverage: { ...base.coverage, provisional: false } }))
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    expect(screen.getByText(/^Provisional/)).toBeTruthy()
  })

  it('the back arrow returns to where the builder was opened from, the snapshot included', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    render(
      <MemoryRouter initialEntries={['/meta/snapshots/snap-1', '/testing/from-meta?snapshot=snap-1']} initialIndex={1}>
        <Routes>
          <Route path="/testing/from-meta" element={<MetaPlanBuilder />} />
          <Route path="/meta/snapshots/:id" element={<div>Snapshot page</div>} />
        </Routes>
        <Where />
      </MemoryRouter>,
    )
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByText('Snapshot page')).toBeTruthy()
    expect(screen.getByTestId('where').textContent).toBe('/meta/snapshots/snap-1')
  })

  it('opened directly, the back arrow leads to the Testing Lab', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    expect(screen.getByRole('link', { name: 'Back to Testing Lab' }).getAttribute('href')).toBe('/testing')
  })

  it('opened directly, the back arrow stays the Testing Lab link after another snapshot is picked', async () => {
    await db.metaSnapshots.bulkAdd([
      sampleSnapshot({ id: 'snap-old', name: 'Older meta', createdAt: '2026-11-01T12:00:00.000Z' }),
      sampleSnapshot({ id: 'snap-new', name: 'Newer meta', createdAt: '2026-11-20T12:00:00.000Z' }),
    ])
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    fireEvent.change(screen.getByLabelText('Snapshot'), { target: { value: 'snap-old' } })
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/testing/from-meta?snapshot=snap-old'))
    expect(screen.getByRole('link', { name: 'Back to Testing Lab' }).getAttribute('href')).toBe('/testing')
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
  })

  it('opened directly on a missing snapshot link, the back arrow stays the Testing Lab link', async () => {
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta?snapshot=gone')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/testing/from-meta?snapshot=snap-1'))
    expect(screen.getByRole('link', { name: 'Back to Testing Lab' }).getAttribute('href')).toBe('/testing')
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
  })

  it('a provisional snapshot carries a warning, and the query parameter picks the snapshot', async () => {
    const base = sampleSnapshot()
    await db.metaSnapshots.bulkAdd([
      sampleSnapshot({ id: 'snap-old', name: 'Older meta', createdAt: '2026-11-01T12:00:00.000Z', coverage: { ...base.coverage, provisional: true } }),
      sampleSnapshot({
        id: 'snap-new', name: 'Newer meta', createdAt: '2026-11-20T12:00:00.000Z',
        coverage: { ...base.coverage, pairingTournamentsWithData: base.coverage.tournaments, provisional: false },
      }),
    ])
    renderAt('/testing/from-meta?snapshot=snap-old')

    await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    expect((screen.getByLabelText('Snapshot') as HTMLSelectElement).value).toBe('snap-old')
    expect(screen.getByText(/^Provisional/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Snapshot'), { target: { value: 'snap-new' } })
    await waitFor(() => expect((screen.getByLabelText('Snapshot') as HTMLSelectElement).value).toBe('snap-new'))
    expect(screen.queryByText(/^Provisional/)).toBeNull()
  })

  it('Continue opens the form with targets and banner, Save stores origin meta', async () => {
    await db.metaSnapshots.add(sampleSnapshot({ name: 'Weekly meta' }))
    renderAt('/testing/from-meta')
    await screen.findByRole('list', { name: 'Candidates' }, SLOW)

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    await screen.findByLabelText('Plan name', {}, SLOW)
    expect(screen.getByTestId('where').textContent).toBe('/testing/new')
    expect(screen.getByRole('note').textContent)
      .toBe('Targets from snapshot Weekly meta. Edit them freely; the original allocation is kept with the plan.')
    expect(screen.getAllByLabelText(/^Target matches \d+$/)).toHaveLength(4)

    fireEvent.change(screen.getByLabelText('Plan name'), { target: { value: 'Meta week' } })
    await pickSelect(screen.getByRole('combobox', { name: 'Deck' }), 'Dragapult Dusknoir')
    await pickSelect(screen.getByRole('combobox', { name: 'Version under test' }), 'v1.0.0')
    fireEvent.change(screen.getByLabelText('Hypothesis'), { target: { value: 'The list holds up against the field' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))

    const [plan] = await waitFor(async () => {
      const rows = await db.testingPlans.toArray()
      expect(rows).toHaveLength(1)
      return rows
    }, SLOW)
    expect(plan.origin.kind).toBe('meta')
    if (plan.origin.kind !== 'meta') throw new Error('expected a meta origin')
    expect(plan.origin.snapshotId).toBe('snap-1')
    expect(plan.origin.strategy).toBe('share')
    expect(plan.origin.params.allocation).toHaveLength(4)
    expect(plan.origin.methodology).toEqual(sampleSnapshot().methodology)
    expect(plan.targets.map(t => t.targetMatches)).toEqual(plan.origin.params.allocation.map(a => a.matches))
  })

  it('the plan form without builder state stays unchanged', async () => {
    renderAt('/testing/new')
    await screen.findByLabelText('Plan name', {}, SLOW)
    expect(screen.queryByRole('note')).toBeNull()
    expect(screen.getAllByLabelText(/^Target matches \d+$/)).toHaveLength(1)
  })
})

describe('Meta plan builder (desktop)', () => {
  it('desktop layout', async () => {
    desktop = true
    await db.metaSnapshots.add(sampleSnapshot())
    renderAt('/testing/from-meta')

    const list = await screen.findByRole('list', { name: 'Candidates' }, SLOW)
    const grid = list.closest('[data-size]')?.parentElement as HTMLElement
    expect(grid.className).toContain('grid-cols-4')
    expect(grid.className).not.toContain('grid-cols-2')
    expect(screen.getByText('Σ 30 of 30 matches')).toBeTruthy()
  })
})
