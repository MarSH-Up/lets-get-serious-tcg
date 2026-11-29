// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { db } from '@/db/database'
import { saveSnapshot } from '@/db/snapshotRepo'
import { clearProviderCache, metaDb } from '@/meta/db'
import { setUserMapping } from '@/meta/archetypeSync'
import { useMetaDataset } from '@/meta/dataset'
import { DEFAULT_FILTERS } from '@/meta/filters'
import { ensurePeriodSeed } from '@/meta/periods'
import { buildSnapshot } from '@/meta/snapshotBuild'
import { NOW, held, pairing, playTournament, seedArchetypeMappings, tenStandings } from '@/meta/__fixtures__/metaRows'
import { sampleSnapshot } from '@/meta/__fixtures__/snapshot'
import type { MetaSnapshot, TestingPlan } from '@/types'
import { toast } from 'sonner'
import { SnapshotDetail } from './SnapshotDetail'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

let desktop = false
beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: desktop, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

beforeEach(async () => {
  desktop = false
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  await Promise.all(metaDb.tables.map(t => t.clear()))
  await Promise.all(db.tables.map(t => t.clear()))
  await ensurePeriodSeed()
  await seedArchetypeMappings()
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.mocked(toast.error).mockClear()
})

/** The list row (or table row) of one archetype, found by its name. */
function rowOf(name: string): HTMLElement {
  return screen.getByText(name).closest('li, tr') as HTMLElement
}

function renderDetail(id = 'snap-1') {
  return render(
    <MemoryRouter initialEntries={[`/meta/snapshots/${id}`]}>
      <Routes>
        <Route path="/meta/snapshots" element={<p>Snapshot list page</p>} />
        <Route path="/meta/snapshots/:id" element={<SnapshotDetail />} />
      </Routes>
    </MemoryRouter>,
  )
}

async function seedSample(overrides: Partial<MetaSnapshot> = {}) {
  await db.metaSnapshots.put(sampleSnapshot(overrides))
}

function metaPlan(id: string, name: string, snapshotId: string): TestingPlan {
  const at = NOW.toISOString()
  return {
    id, name, deckId: 'deck-1', deckVersionId: 'v-1', deckName: 'Deck', versionLabel: 'v1', hypothesis: '', format: 'bo3',
    targets: [], skillObjectives: [], revisions: [], status: 'active', createdAt: at, updatedAt: at,
    origin: {
      kind: 'meta', snapshotId, strategy: 'share',
      params: { budget: 10, topN: null, minShare: 0, minPerTarget: 1, allocation: [] },
      methodology: sampleSnapshot().methodology,
    },
  }
}

/** A snapshot saved through the real builder from seeded lgs-meta rows, as the app saves it. */
async function saveRealSnapshot(): Promise<MetaSnapshot> {
  const t = held(playTournament(0, 3))
  const pending = playTournament(1, 4)
  await metaDb.tournaments.bulkPut([t, pending])
  await metaDb.standings.bulkPut(tenStandings(t))
  await metaDb.pairings.bulkPut([pairing(t, 1, 1, 6, 'player1Win'), pairing(t, 2, 1, 6, 'player2Win'), pairing(t, 3, 1, 2, 'player1Win'), pairing(t, 4, 3, null, 'player1Win')])
  const { result } = renderHook(() => useMetaDataset(DEFAULT_FILTERS))
  await waitFor(() => expect(result.current).toBeDefined())
  const snapshot = buildSnapshot({
    id: 'real-1',
    name: 'Built for real',
    createdAt: '2026-11-29T12:00:00.000Z',
    dataset: result.current!,
    archetypes: await db.archetypes.toArray(),
    periods: await db.competitivePeriods.toArray(),
  })
  await saveSnapshot(snapshot)
  cleanup()
  return snapshot
}

describe('Snapshot detail on a phone', () => {
  it('shows frozen shares with one decimal and denominators', async () => {
    await seedSample()
    renderDetail()
    expect(await screen.findByRole('heading', { name: 'Sample snapshot' })).toBeTruthy()
    const dragapult = rowOf('Dragapult ex')
    expect(dragapult.textContent).toContain('40.0%')
    expect(dragapult.textContent).toContain('40 of 100 entries')
    expect(dragapult.textContent).toContain('Official record 130-100-10')
    expect(rowOf('Gardevoir ex').textContent).toContain('30.0%')
    expect(screen.getByText('Frozen: later downloads and mappings do not change it')).toBeTruthy()
    expect(screen.getByText('Saved 2026-11-29')).toBeTruthy()
  })

  it('coverage names its basis, counts and provisional state', async () => {
    await seedSample()
    renderDetail()
    const coverage = (await screen.findByRole('heading', { name: 'Coverage' })).closest('[data-size]') as HTMLElement
    expect(coverage.textContent).toContain('Based on 4 of 4 matching tournaments')
    expect(coverage.textContent).toContain('110 entries (100 classified)')
    expect(coverage.textContent).toContain('32 valid pairings of 38')
    expect(coverage.textContent).toContain('Provisional')
  })

  it('exclusions read with unprefixed and prefixed keys, unknown keys as raw text', async () => {
    await seedSample({
      coverage: {
        ...sampleSnapshot().coverage,
        exclusions: { bye: 2, 'pairing.doubleLoss': 1, 'aggregate.mirror': 4, 'share.unclassified': 10, 'future.thing': 7, 'pairing.unknownOutcome': 0 },
      },
    })
    renderDetail()
    fireEvent.click(await screen.findByRole('button', { name: 'Excluded from the counts' }))
    const list = screen.getByRole('list', { name: 'Exclusions' })
    expect(within(list).getByText('Byes').parentElement?.textContent).toContain('2')
    expect(within(list).getByText('Double losses').parentElement?.textContent).toContain('1')
    expect(within(list).getByText('Mirror rows in aggregate matchups').parentElement?.textContent).toContain('4')
    expect(within(list).getByText('Entries with no archetype').parentElement?.textContent).toContain('10')
    expect(within(list).getByText('future.thing').parentElement?.textContent).toContain('7')
    expect(within(list).queryByText('Pairings with an unknown outcome')).toBeNull()
  })

  it('methodology lists versions, period, mapping set, data range and sources', async () => {
    await seedSample({ period: { id: 'standard-2026-hij', name: 'Standard 2026 HIJ', version: 3 } })
    renderDetail()
    const m = (await screen.findByRole('heading', { name: 'Methodology' })).closest('[data-size]') as HTMLElement
    const s = sampleSnapshot()
    for (const value of [s.methodology.statsDefinitions, s.methodology.aggregationRules, s.methodology.exclusionRules, s.methodology.allocationAlgorithm, s.methodology.mappingSet]) {
      expect(m.textContent).toContain(value)
    }
    expect(m.textContent).toContain('Standard 2026 HIJ (standard-2026-hij) v3')
    expect(m.textContent).toContain('2026-10-30 to 2026-11-29')
    expect(m.textContent).toContain('First event 2026-11-08 · last event 2026-11-26')
    expect(m.textContent).toContain('4 sources')
    expect(within(m).queryByText('Fictional Cup 1')).toBeNull()
    fireEvent.click(within(m).getByRole('button', { name: '4 sources' }))
    expect(within(m).getByText('Fictional Cup 1').parentElement?.textContent).toContain('2026-11-08')
  })

  it('no period reads as none', async () => {
    await seedSample()
    renderDetail()
    const m = (await screen.findByRole('heading', { name: 'Methodology' })).closest('[data-size]') as HTMLElement
    expect(m.textContent).toContain('Period: none')
  })

  it('links to matrix, benchmark and plan builder carry the id', async () => {
    await seedSample()
    renderDetail()
    expect((await screen.findByRole('link', { name: 'Matchup matrix' })).getAttribute('href')).toBe('/meta/matchups?snapshot=snap-1')
    expect(screen.getByRole('link', { name: 'Benchmark' }).getAttribute('href')).toBe('/meta/benchmark?snapshot=snap-1')
    expect(screen.getByRole('link', { name: 'Plan from this snapshot' }).getAttribute('href')).toBe('/testing/from-meta?snapshot=snap-1')
  })

  it('lists the plans that use it', async () => {
    await seedSample()
    await db.testingPlans.put(metaPlan('plan-1', 'Anti-Dragapult plan', 'snap-1'))
    await db.testingPlans.put(metaPlan('plan-2', 'Other snapshot plan', 'snap-other'))
    renderDetail()
    const link = await screen.findByRole('link', { name: 'Anti-Dragapult plan' })
    expect(link.getAttribute('href')).toBe('/testing/plan-1')
    expect(screen.queryByText('Other snapshot plan')).toBeNull()
  })

  it('says when no plan uses it', async () => {
    await seedSample()
    renderDetail()
    expect(await screen.findByText('No plan uses this snapshot yet')).toBeTruthy()
  })

  it('delete refused while a plan uses it', async () => {
    await seedSample()
    await db.testingPlans.put(metaPlan('plan-1', 'Anti-Dragapult plan', 'snap-1'))
    renderDetail()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete snapshot' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Used by: Anti-Dragapult plan. Delete or change those plans first.'))
    expect(await db.metaSnapshots.count()).toBe(1)
    expect(screen.queryByText('Snapshot list page')).toBeNull()
  })

  it('delete needs a confirmation and Cancel keeps the snapshot', async () => {
    await seedSample()
    renderDetail()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete snapshot' }))
    expect(await db.metaSnapshots.count()).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(await db.metaSnapshots.count()).toBe(1)
  })

  it('delete when unused returns to the list', async () => {
    await seedSample()
    renderDetail()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete snapshot' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Snapshot list page')).toBeTruthy()
    expect(await db.metaSnapshots.count()).toBe(0)
  })

  it('unknown id', async () => {
    renderDetail('nope')
    expect(await screen.findByText('Snapshot not found')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'All snapshots' }).getAttribute('href')).toBe('/meta/snapshots')
  })

  it('snapshot detail ignores later remaps, renames and a cleared cache', async () => {
    await seedSample()
    await db.archetypes.put({ id: 'dragapult-ex', name: 'Dragapult ex', icons: ['dragapult'], source: 'custom', updatedAt: NOW.toISOString() })
    const first = renderDetail()
    await screen.findByText('Dragapult ex')
    const before = first.container.textContent
    cleanup()

    await db.archetypes.put({ id: 'dragapult-ex', name: 'Renamed Dragapult', icons: [], source: 'custom', updatedAt: NOW.toISOString() })
    await Promise.all(metaDb.tables.map(t => t.clear()))
    const second = renderDetail()
    await screen.findByText('Dragapult ex')
    expect(second.container.textContent).toBe(before)
    expect(screen.queryByText('Renamed Dragapult')).toBeNull()
  })

  it('a snapshot built by the real builder reads the same after remaps, renames and a cleared cache', async () => {
    const real = await saveRealSnapshot()
    expect(real.coverage.exclusions['pairing.bye']).toBe(1)
    expect(real.dataRange.firstEvent).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    const first = renderDetail('real-1')
    await screen.findByText('Zeta Box')
    const zeta = rowOf('Zeta Box')
    expect(zeta.textContent).toContain('50.0%')
    expect(zeta.textContent).toContain('5 of 10 entries')
    fireEvent.click(screen.getByRole('button', { name: 'Excluded from the counts' }))
    expect(screen.getByText('Byes').parentElement?.textContent).toContain('1')
    expect(screen.getByText(/First event \d{4}-\d{2}-\d{2} · last event \d{4}-\d{2}-\d{2}/)).toBeTruthy()
    const before = first.container.textContent
    cleanup()

    await db.archetypes.put({ id: 'ext-zeta', name: 'Zeta Renamed', icons: [], source: 'custom', updatedAt: NOW.toISOString() })
    await setUserMapping('limitless-play', 'ext-zeta', 'ext-gamma', NOW.toISOString())
    await clearProviderCache('limitless-play')
    await Promise.all(metaDb.tables.map(t => t.clear()))
    const second = renderDetail('real-1')
    await screen.findByText('Zeta Box')
    fireEvent.click(screen.getByRole('button', { name: 'Excluded from the counts' }))
    expect(second.container.textContent).toBe(before)
    expect(screen.queryByText('Zeta Renamed')).toBeNull()
  })

  it('never writes to either database', async () => {
    await seedSample()
    renderDetail()
    await screen.findByRole('heading', { name: 'Sample snapshot' })
    expect(await metaDb.syncJobs.count()).toBe(0)
    expect(await db.metaSnapshots.count()).toBe(1)
  })
})

describe('Snapshot detail on desktop', () => {
  it('desktop table', async () => {
    desktop = true
    await seedSample()
    renderDetail()
    const table = await screen.findByRole('table', { name: 'Archetypes' })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(5)
    expect(rows[1].textContent).toContain('Dragapult ex')
    expect(rows[1].textContent).toContain('40.0%')
    expect(rows[1].textContent).toContain('40 of 100 entries')
    expect(rows[1].textContent).toContain('130-100-10')
    expect(screen.getByRole('link', { name: 'Matchup matrix' })).toBeTruthy()
  })
})
