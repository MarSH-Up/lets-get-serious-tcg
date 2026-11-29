// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import { DEFAULT_FILTERS } from '@/meta/filters'
import { useFilteredMeta, useNow } from '@/meta/hooks'
import { ensurePeriodSeed } from '@/meta/periods'
import { isQueuePaused } from '@/meta/sync/jobs'
import type { DiscoveryRun, MetaTournament, SyncJob } from '@/meta/types'
import { NOW, held, playTournament, seedArchetypeMappings, tenStandings } from '@/meta/__fixtures__/metaRows'
import { toast } from 'sonner'
import { CoveragePanel } from './CoveragePanel'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

/** When set, the queue writes behind the panel's buttons reject (quota, blocked transaction). */
const failing = vi.hoisted(() => ({ writes: false }))
function guard<A extends unknown[], R>(fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return (...args) => (failing.writes ? Promise.reject(new Error('QuotaExceededError')) : fn(...args))
}
vi.mock('@/meta/sync/jobs', async importOriginal => {
  const actual = await importOriginal<typeof import('@/meta/sync/jobs')>()
  return { ...actual, setQueuePaused: guard(actual.setQueuePaused), retryFailed: guard(actual.retryFailed) }
})
vi.mock('@/meta/sync/useMetaSync', async importOriginal => {
  const actual = await importOriginal<typeof import('@/meta/sync/useMetaSync')>()
  return { ...actual, startDiscovery: guard(actual.startDiscovery) }
})

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  await Promise.all(metaDb.tables.map(t => t.clear()))
  await Promise.all([db.archetypes.clear(), db.archetypeMappings.clear(), db.competitivePeriods.clear()])
  await ensurePeriodSeed()
  await seedArchetypeMappings()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.mocked(toast.error).mockClear()
  failing.writes = false
})

function Harness() {
  const meta = useFilteredMeta(DEFAULT_FILTERS)
  return meta ? <CoveragePanel open onOpenChange={() => {}} meta={meta} /> : null
}

function renderPanel() {
  return render(
    <MemoryRouter>
      <Harness />
    </MemoryRouter>,
  )
}

function hhmm(ms: number): string {
  const at = new Date(ms)
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
}

/** The value printed next to a figure's label. */
function figure(panel: HTMLElement, label: string): string {
  return within(panel).getByText(label, { selector: 'dt' }).nextElementSibling?.textContent ?? ''
}

const A = held(playTournament(0, 3), ['decklists'])
const B = playTournament(1, 4)

function failedJob(t: MetaTournament): SyncJob {
  return {
    id: `limitless-play:${t.id}:standings`, provider: 'limitless-play', endpoint: 'standings', tournamentId: t.id,
    page: null, windowFrom: null, runId: null, status: 'failed', priority: 300, reason: 'recent64', attempts: 5,
    leaseOwner: null, leaseUntil: null, nextAttemptAt: NOW.getTime(), lastError: 'HTTP 500', fetchedAt: null,
    createdAt: NOW.getTime(), updatedAt: NOW.getTime(),
  }
}

function run(overrides: Partial<DiscoveryRun>): DiscoveryRun {
  return {
    id: 'run-1', provider: 'limitless-play', startedAt: new Date(NOW.getTime() - 120_000).toISOString(), finishedAt: null,
    windowFrom: '2026-10-30', pages: 1, seen: 2, added: 2, reachedWindowStart: false, error: null, oldestByPage: {},
    ...overrides,
  }
}

describe('CoveragePanel', () => {
  it('coverage panel lists every figure, retries failed jobs, pauses and resumes', async () => {
    const lastSuccess = new Date(NOW.getTime() - 10 * 60_000).toISOString()
    await metaDb.tournaments.bulkPut([A, B])
    await metaDb.standings.bulkPut(tenStandings(A))
    await metaDb.syncJobs.put(failedJob(B))
    await metaDb.rateBudget.put({
      id: 'limitless-play', requests: [NOW.getTime() - 3000, NOW.getTime() - 2000, NOW.getTime() - 1000],
      pausedUntil: null, lastSuccessAt: lastSuccess, last429At: null,
    })
    await metaDb.discoveryRuns.put(run({ finishedAt: NOW.toISOString(), reachedWindowStart: true }))
    renderPanel()
    const panel = await screen.findByRole('dialog', { name: 'Coverage' })
    await waitFor(() => expect(figure(panel, 'Discovered')).toBe('2'))
    expect(figure(panel, 'Matching filters')).toBe('2')
    expect(figure(panel, 'Awaiting details')).toBe('0')
    expect(figure(panel, 'Standings downloaded')).toBe('1 of 2')
    expect(figure(panel, 'Details downloaded')).toBe('1 of 2')
    expect(figure(panel, 'Pairings downloaded')).toBe('1 of 2')
    expect(figure(panel, 'Decklists available')).toBe('1 of 2')
    expect(figure(panel, 'Pending requests')).toBe('0')
    expect(figure(panel, 'Rate limit')).toBe('3 / 40 per 5 min')
    expect(figure(panel, 'ETA')).toBe('now')
    expect(figure(panel, 'Last success')).toBe(hhmm(Date.parse(lastSuccess)))
    expect(figure(panel, 'Discovery')).toBe('Reached the window start')

    const failed = within(panel).getByRole('list', { name: 'Failed downloads' })
    await waitFor(() => expect(failed.textContent).toContain('Fictional Cup 2'))
    expect(failed.textContent).toContain('standings')
    expect(failed.textContent).toContain('HTTP 500')
    fireEvent.click(within(panel).getByRole('button', { name: 'Retry failed downloads' }))
    await waitFor(async () => expect((await metaDb.syncJobs.get(failedJob(B).id))?.status).toBe('pending'))
    await waitFor(() => expect(figure(panel, 'Pending requests')).toBe('1'))
    expect(within(panel).queryByRole('list', { name: 'Failed downloads' })).toBeNull()

    fireEvent.click(within(panel).getByRole('button', { name: 'Pause downloads' }))
    await waitFor(async () => expect(await isQueuePaused()).toBe(true))
    expect((await metaDb.syncJobs.get(failedJob(B).id))?.status).toBe('paused')
    fireEvent.click(await within(panel).findByRole('button', { name: 'Resume downloads' }))
    await waitFor(async () => expect(await isQueuePaused()).toBe(false))
    expect(await within(panel).findByRole('button', { name: 'Pause downloads' })).toBeTruthy()
  })

  it('shows an incomplete discovery and retries it after a terminal failure', async () => {
    await metaDb.tournaments.bulkPut([B])
    await metaDb.discoveryRuns.put(run({ finishedAt: new Date(NOW.getTime() - 60_000).toISOString(), error: 'HTTP 500' }))
    renderPanel()
    const panel = await screen.findByRole('dialog', { name: 'Coverage' })
    await waitFor(() => expect(figure(panel, 'Discovery')).toContain('Incomplete'))
    expect(figure(panel, 'Discovery')).toContain('HTTP 500')
    fireEvent.click(within(panel).getByRole('button', { name: 'Retry discovery' }))
    await waitFor(async () => expect(await metaDb.syncJobs.filter(j => j.endpoint === 'discovery').count()).toBe(1))
  })

  it('shows the rate-limit pause with its resume time', async () => {
    const until = NOW.getTime() + 150_000
    await metaDb.rateBudget.put({ id: 'limitless-play', requests: [], pausedUntil: until, lastSuccessAt: null, last429At: NOW.getTime() })
    renderPanel()
    const panel = await screen.findByRole('dialog', { name: 'Coverage' })
    await waitFor(() => expect(figure(panel, 'Rate limit')).toBe(`0 / 40 per 5 min · paused until ${hhmm(until)} (~3 min left)`))
    expect(figure(panel, 'Last success')).toBe('Never')
  })

  it('clear downloaded data keeps imported datasets', async () => {
    const pinned: MetaTournament = {
      ...playTournament(4, 2),
      id: 'manual-import:fictional:1', provider: 'manual-import', externalId: '1', pinned: true, importId: 'imp-1',
      classification: { setting: 'in_person', official: 'yes', status: 'completed' },
    }
    await metaDb.tournaments.bulkPut([A, B, pinned])
    await metaDb.standings.bulkPut(tenStandings(A))
    await metaDb.officialImports.put({
      id: 'imp-1', importedAt: NOW.toISOString(), sourceName: 'Fictional dataset', sourceUrl: null,
      granularity: ['tournamentMetadata'], tournamentIds: [pinned.id], document: {},
    })
    const personal = await db.archetypes.count()
    renderPanel()
    const panel = await screen.findByRole('dialog', { name: 'Coverage' })
    fireEvent.click(await within(panel).findByRole('button', { name: 'Clear downloaded data' }))
    const confirm = within(panel).getByRole('alert')
    expect(confirm.textContent).toContain('pauses downloads first')
    expect(confirm.textContent).toContain('Imported official datasets')
    expect(confirm.textContent).toContain('personal data')
    expect(await metaDb.tournaments.count()).toBe(3)

    fireEvent.click(within(confirm).getByRole('button', { name: 'Clear' }))
    await waitFor(async () => expect(await metaDb.tournaments.count()).toBe(1))
    expect(await isQueuePaused()).toBe(true)
    expect(await metaDb.tournaments.get(pinned.id)).toBeDefined()
    expect(await metaDb.officialImports.count()).toBe(1)
    expect(await metaDb.standings.count()).toBe(0)
    expect(await db.archetypes.count()).toBe(personal)
  })

  it('a failing pause, retry or clear says so instead of failing silently', async () => {
    await metaDb.tournaments.bulkPut([A, B])
    await metaDb.syncJobs.put(failedJob(B))
    await metaDb.discoveryRuns.put(run({ finishedAt: new Date(NOW.getTime() - 60_000).toISOString(), error: 'HTTP 500' }))
    renderPanel()
    const panel = await screen.findByRole('dialog', { name: 'Coverage' })
    await within(panel).findByRole('list', { name: 'Failed downloads' })
    failing.writes = true

    fireEvent.click(within(panel).getByRole('button', { name: 'Pause downloads' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not pause downloads'))
    fireEvent.click(within(panel).getByRole('button', { name: 'Retry failed downloads' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not retry the failed downloads'))
    fireEvent.click(within(panel).getByRole('button', { name: 'Retry discovery' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not start discovery'))
    fireEvent.click(within(panel).getByRole('button', { name: 'Clear downloaded data' }))
    fireEvent.click(within(within(panel).getByRole('alert')).getByRole('button', { name: 'Clear' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not clear downloaded data'))
    expect(await metaDb.tournaments.count()).toBe(2)
    expect(within(within(panel).getByRole('alert')).getByRole('button', { name: 'Clear' })).toBeTruthy()
  })

  it('ticks a clock while visible and stops it on unmount', async () => {
    const setSpy = vi.spyOn(globalThis, 'setInterval')
    const clearSpy = vi.spyOn(globalThis, 'clearInterval')
    const { unmount } = renderPanel()
    await screen.findByRole('dialog', { name: 'Coverage' })
    const call = setSpy.mock.calls.findIndex(([, ms]) => ms === 1000)
    expect(call).toBeGreaterThanOrEqual(0)
    const id = setSpy.mock.results[call].value
    unmount()
    expect(clearSpy).toHaveBeenCalledWith(id)
  })
})

describe('useNow', () => {
  it('advances on its interval and stops when disabled', () => {
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(NOW)
    const { result, rerender } = renderHook(({ on }) => useNow(1000, on), { initialProps: { on: true } })
    expect(result.current).toBe(NOW.getTime())
    act(() => vi.advanceTimersByTime(3000))
    expect(result.current).toBe(NOW.getTime() + 3000)
    rerender({ on: false })
    act(() => vi.advanceTimersByTime(3000))
    expect(result.current).toBe(NOW.getTime() + 3000)
  })
})
