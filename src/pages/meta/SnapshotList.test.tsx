// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import { ensurePeriodSeed } from '@/meta/periods'
import { NOW, held, pairing, playTournament, seedArchetypeMappings, tenStandings } from '@/meta/__fixtures__/metaRows'
import { sampleSnapshot } from '@/meta/__fixtures__/snapshot'
import { SnapshotList } from './SnapshotList'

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
})

function Where() {
  const { pathname } = useLocation()
  return <output data-testid="path">{pathname}</output>
}

function renderList() {
  return render(
    <MemoryRouter initialEntries={['/meta/snapshots']}>
      <Routes>
        <Route path="/meta/snapshots" element={<SnapshotList />} />
        <Route path="/meta/snapshots/:id" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

/** One fully downloaded tournament with ten classified entries and one valid pairing. */
async function seedHeld() {
  const t = held(playTournament(0, 3))
  await metaDb.tournaments.put(t)
  await metaDb.standings.bulkPut(tenStandings(t))
  await metaDb.pairings.put(pairing(t, 1, 1, 6, 'player1Win'))
}

/** A second tournament with only its list row: nothing downloaded, so the meta is provisional. */
async function seedPending() {
  await metaDb.tournaments.put(playTournament(1, 4))
}

async function openSheet() {
  fireEvent.click(await screen.findByRole('button', { name: 'Save current meta' }))
  return screen.findByRole('dialog')
}

describe('Snapshot list on a phone', () => {
  it('empty state', async () => {
    renderList()
    expect(await screen.findByText('No snapshots yet')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save current meta' })).toBeTruthy()
  })

  it('save from current meta creates one snapshot and opens it', async () => {
    await seedHeld()
    renderList()
    const dialog = await openSheet()
    const name = within(dialog).getByLabelText('Name') as HTMLInputElement
    expect(name.value).toBe('Meta 2026-11-29 · Play · Last 30 days · ≥64 players')
    expect(within(dialog).getByText('1 tournament · 10 entries (10 classified) · 1 valid pairing')).toBeTruthy()
    expect(within(dialog).queryByText(/marked provisional/)).toBeNull()
    fireEvent.change(name, { target: { value: 'Weekly meta' } })
    const save = within(dialog).getByRole('button', { name: 'Save snapshot' }) as HTMLButtonElement
    await waitFor(() => expect(save.disabled).toBe(false))
    fireEvent.click(save)
    await waitFor(async () => expect(await db.metaSnapshots.count()).toBe(1))
    const saved = (await db.metaSnapshots.toArray())[0]
    expect(saved.name).toBe('Weekly meta')
    expect(saved.archetypes.map(a => a.nameAtTime)).toEqual(['Zeta Box', 'Gamma Toolbox', 'Alpha Control'])
    await waitFor(() => expect(screen.getByTestId('path').textContent).toBe(`/meta/snapshots/${saved.id}`))
  })

  it('lists saved snapshots newest first with a link to each', async () => {
    await db.metaSnapshots.bulkPut([
      sampleSnapshot({ id: 'snap-old', name: 'Older one', createdAt: '2026-11-01T12:00:00.000Z' }),
      sampleSnapshot({ id: 'snap-new', name: 'Newer one', createdAt: '2026-11-28T12:00:00.000Z' }),
    ])
    renderList()
    const links = await screen.findAllByRole('link')
    expect(links.map(l => l.getAttribute('href'))).toEqual(['/meta/snapshots/snap-new', '/meta/snapshots/snap-old'])
    const tile = screen.getByRole('link', { name: 'Newer one' })
    expect(tile.textContent).toContain('2026-11-28')
    expect(tile.textContent).toContain('4 tournaments')
    expect(tile.textContent).toContain('Play · Last 30 days · ≥64 players')
    expect(screen.queryByText('No snapshots yet')).toBeNull()
  })

  it('provisional warning and badge', async () => {
    await seedHeld()
    await seedPending()
    await db.metaSnapshots.put(sampleSnapshot({ id: 'snap-p', name: 'Provisional one' }))
    renderList()
    const badge = await screen.findByText('Provisional')
    expect(badge).toBeTruthy()
    const dialog = await openSheet()
    expect(
      within(dialog).getByText('Some tournaments are live or not fully downloaded; this snapshot will be marked provisional'),
    ).toBeTruthy()
  })

  it('a complete snapshot carries no provisional badge', async () => {
    await db.metaSnapshots.put(
      sampleSnapshot({
        coverage: { ...sampleSnapshot().coverage, pairingTournamentsWithData: 4, provisional: false },
      }),
    )
    renderList()
    await screen.findByRole('link', { name: 'Sample snapshot' })
    expect(screen.queryByText('Provisional')).toBeNull()
  })

  it('nothing classified disables Save', async () => {
    await metaDb.tournaments.put(held(playTournament(0, 3)))
    renderList()
    const dialog = await openSheet()
    expect(within(dialog).getByText('Nothing to save: no classified entries')).toBeTruthy()
    const save = within(dialog).getByRole('button', { name: 'Save snapshot' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.click(save)
    expect(await db.metaSnapshots.count()).toBe(0)
  })

  it('a blank name cannot be saved', async () => {
    await seedHeld()
    renderList()
    const dialog = await openSheet()
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: '   ' } })
    expect((within(dialog).getByRole('button', { name: 'Save snapshot' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('never writes to the meta store or queues a download', async () => {
    await seedHeld()
    const jobs = await metaDb.syncJobs.count()
    renderList()
    await openSheet()
    expect(await metaDb.syncJobs.count()).toBe(jobs)
  })
})

describe('Snapshot list on desktop', () => {
  it('shows the same tiles', async () => {
    desktop = true
    await db.metaSnapshots.put(sampleSnapshot())
    renderList()
    expect(await screen.findByRole('link', { name: 'Sample snapshot' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save current meta' })).toBeTruthy()
  })
})
