// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import { ensurePeriodSeed } from '@/meta/periods'
import { NOW, held, pairing, playTournament, seedArchetypeMappings, tenStandings } from '@/meta/__fixtures__/metaRows'
import { toast } from 'sonner'
import { sampleSnapshot } from '@/meta/__fixtures__/snapshot'
import type { MetaSnapshot } from '@/types'
import { SnapshotList } from './SnapshotList'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

/** When set, the built snapshot gets this many extra sources, to reach a size the real data seldom does. */
const bloat = vi.hoisted(() => ({ sources: 0 }))
vi.mock('@/meta/snapshotBuild', async importOriginal => {
  const actual = await importOriginal<typeof import('@/meta/snapshotBuild')>()
  return {
    ...actual,
    buildSnapshot: (...args: Parameters<typeof actual.buildSnapshot>) => {
      const snapshot = actual.buildSnapshot(...args)
      const extra = Array.from({ length: bloat.sources }, (_, i) => ({ ...snapshot.sources[0], externalId: `padding-${i}`, name: `Padding event number ${i}` }))
      return { ...snapshot, sources: [...snapshot.sources, ...extra] }
    },
  }
})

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
  vi.unstubAllGlobals()
  bloat.sources = 0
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
    expect(await screen.findByRole('button', { name: 'Save current meta' })).toBeTruthy()
  })

  it('save from current meta creates one snapshot and opens it', async () => {
    await seedHeld()
    renderList()
    const dialog = await openSheet()
    const name = within(dialog).getByLabelText('Name') as HTMLInputElement
    expect(name.value).toBe('Meta 2026-11-29 · Play · Last 30 days · ≥64 players')
    expect(within(dialog).getByText('Based on 1 of 1 matching tournament')).toBeTruthy()
    expect(within(dialog).getByText('10 entries (10 classified) · 1 valid pairing')).toBeTruthy()
    expect(await within(dialog).findByText(/^About \d+ KB when saved$/)).toBeTruthy()
    expect(within(dialog).queryByText(/Large snapshot/)).toBeNull()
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
      within(dialog).getByText(
        'Some tournaments are live or not fully downloaded; this snapshot will be marked provisional. 1 tournament still has no data.',
      ),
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
    expect(within(dialog).getByText(/Nothing to save: no classified entries/)).toBeTruthy()
    expect(within(dialog).getByRole('link', { name: 'Change the filters on the Meta page' }).getAttribute('href')).toBe('/meta')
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

describe('Saving', () => {
  async function saveButton() {
    const dialog = await openSheet()
    return within(dialog).getByRole('button', { name: /^Save (snapshot|anyway)$/ }) as HTMLButtonElement
  }

  it('the tile is a disabled loading state until the meta has loaded', async () => {
    await seedHeld()
    renderList()
    expect(screen.getByText('Loading meta…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save current meta' })).toBeNull()
    expect(await screen.findByRole('button', { name: 'Save current meta' })).toBeTruthy()
    expect(screen.queryByText('Loading meta…')).toBeNull()
  })

  it('a snapshot over 1 MB warns first and the button reads Save anyway', async () => {
    await seedHeld()
    bloat.sources = 9000
    renderList()
    const save = await saveButton()
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(save.textContent).toBe('Save anyway'))
    const alert = within(dialog).getByRole('alert')
    expect(alert.textContent).toMatch(/^Large snapshot: \d+\.\d MB\. It syncs as one record; narrow the filters to make it smaller\.$/)
    expect(within(dialog).getByText(/^About \d+\.\d MB when saved$/)).toBeTruthy()
    expect(save.disabled).toBe(false)
    expect(await db.metaSnapshots.count()).toBe(0)
    fireEvent.click(save)
    await waitFor(async () => expect(await db.metaSnapshots.count()).toBe(1))
  })

  it('a snapshot under 1 MB shows its size in KB and no warning', async () => {
    await seedHeld()
    renderList()
    const save = await saveButton()
    await waitFor(() => expect(screen.getByText(/^About \d+ KB when saved$/)).toBeTruthy())
    expect(screen.queryByRole('alert')).toBeNull()
    expect(save.textContent).toBe('Save snapshot')
  })

  it('two rapid taps on Save store exactly one snapshot', async () => {
    await seedHeld()
    renderList()
    const save = await saveButton()
    await waitFor(() => expect(save.disabled).toBe(false))
    act(() => {
      save.click()
      save.click()
    })
    await waitFor(() => expect(screen.getByTestId('path').textContent).toMatch(/^\/meta\/snapshots\/./))
    expect(await db.metaSnapshots.count()).toBe(1)
  })

  it('a failed save re-enables Save so it can be retried', async () => {
    await seedHeld()
    renderList()
    const save = await saveButton()
    await waitFor(() => expect(save.disabled).toBe(false))
    const add = vi.spyOn(db.metaSnapshots, 'add').mockRejectedValueOnce(new Error('QuotaExceededError'))
    fireEvent.click(save)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not save the snapshot'))
    await waitFor(() => expect(save.disabled).toBe(false))
    add.mockRestore()
    fireEvent.click(save)
    await waitFor(async () => expect(await db.metaSnapshots.count()).toBe(1))
  })

  it('without crypto.randomUUID the id is a random v4 UUID from getRandomValues', async () => {
    await seedHeld()
    vi.stubGlobal('crypto', { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) })
    expect(typeof crypto.randomUUID).toBe('undefined')
    renderList()
    const save = await saveButton()
    await waitFor(() => expect(save.disabled).toBe(false))
    fireEvent.click(save)
    await waitFor(async () => expect(await db.metaSnapshots.count()).toBe(1))
    const { id } = (await db.metaSnapshots.toArray())[0]
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('Snapshot list on desktop', () => {
  it('shows the same tiles', async () => {
    desktop = true
    await db.metaSnapshots.put(sampleSnapshot())
    renderList()
    expect(await screen.findByRole('link', { name: 'Sample snapshot' })).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Save current meta' })).toBeTruthy()
  })
})

describe('Snapshot list with a damaged row', () => {
  it('shows an unreadable snapshot as such next to the readable ones, and deletes it after a confirmation', async () => {
    await db.metaSnapshots.put(sampleSnapshot())
    await db.metaSnapshots.put({ ...sampleSnapshot({ id: 'broken' }), dataRange: undefined, archetypes: [1] } as unknown as MetaSnapshot)
    renderList()
    expect(await screen.findByText('Sample snapshot')).toBeTruthy()
    const tile = (await screen.findByRole('heading', { name: 'This snapshot cannot be read' })).closest('[data-size]') as HTMLElement
    fireEvent.click(within(tile).getByRole('button', { name: 'Delete' }))
    fireEvent.click(within(tile).getByRole('button', { name: 'Cancel' }))
    expect(await db.metaSnapshots.count()).toBe(2)
    fireEvent.click(within(tile).getByRole('button', { name: 'Delete' }))
    fireEvent.click(within(tile).getByRole('button', { name: 'Delete for good' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'This snapshot cannot be read' })).toBeNull())
    expect((await db.metaSnapshots.toArray()).map(s => s.id)).toEqual(['snap-1'])
  })
})
