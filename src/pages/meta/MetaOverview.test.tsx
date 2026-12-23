// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import { ensurePeriodSeed } from '@/meta/periods'
import { AUTO_SYNC_KEY } from '@/meta/sync/useMetaSync'
import { NOW, held, playTournament, seedArchetypeMappings, tenStandings } from '@/meta/__fixtures__/metaRows'
import type { DiscoveryRun, MetaTournament, SyncJob } from '@/meta/types'
import { toast } from 'sonner'
import { isReadableSnapshot } from '@/meta/snapshotShape'
import { MetaOverview } from './MetaOverview'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

/** When set, queueing a confirmed download rejects (quota, blocked transaction). */
const failing = vi.hoisted(() => ({ downloads: false }))
vi.mock('@/meta/sync/useMetaSync', async importOriginal => {
  const actual = await importOriginal<typeof import('@/meta/sync/useMetaSync')>()
  return {
    ...actual,
    requestDownload: (...args: Parameters<typeof actual.requestDownload>) =>
      failing.downloads ? Promise.reject(new Error('QuotaExceededError')) : actual.requestDownload(...args),
  }
})

/** A discovery run that finished a minute ago, so the overview starts no new one. */
function finishedRun(overrides: Partial<DiscoveryRun> = {}): DiscoveryRun {
  return {
    id: 'run-1', provider: 'limitless-play', startedAt: new Date(NOW.getTime() - 120_000).toISOString(),
    finishedAt: new Date(NOW.getTime() - 60_000).toISOString(), windowFrom: '2026-10-30', pages: 1, seen: 2, added: 2,
    reachedWindowStart: true, error: null, oldestByPage: {}, ...overrides,
  }
}

const INVALID_DECK = 'invalid_payload: 0.deck.id: Invalid input: expected string, received undefined'

/** A standings job that failed for good, as the runner leaves an invalid payload. */
function failedStandings(t: MetaTournament, lastError = INVALID_DECK): SyncJob {
  return {
    id: `limitless-play:${t.id}:standings`, provider: 'limitless-play', endpoint: 'standings', tournamentId: t.id,
    page: null, windowFrom: null, runId: null, status: 'failed', priority: 300, reason: 'recent64', attempts: 1,
    leaseOwner: null, leaseUntil: null, nextAttemptAt: NOW.getTime(), lastError, fetchedAt: null,
    createdAt: NOW.getTime(), updatedAt: NOW.getTime(),
  }
}

/** Standings downloaded, details not yet: the setting, best of and phases are unknown. */
function standingsOnly(index: number): MetaTournament {
  return playTournament(index, 3 + index, { granularity: ['tournamentMetadata', 'standings'] })
}

/** The details job the automatic plan leaves at the back of the queue (window band). */
function queuedDetails(t: MetaTournament): SyncJob {
  return {
    id: `limitless-play:${t.id}:details`, provider: 'limitless-play', endpoint: 'details', tournamentId: t.id,
    page: null, windowFrom: null, runId: null, status: 'pending', priority: 401, reason: 'window', attempts: 0,
    leaseOwner: null, leaseUntil: null, nextAttemptAt: NOW.getTime(), lastError: null, fetchedAt: null,
    createdAt: NOW.getTime(), updatedAt: NOW.getTime(),
  }
}

async function awaitingDetailsCase() {
  localStorage.setItem(AUTO_SYNC_KEY, 'true')
  const [S1, S2] = [standingsOnly(0), standingsOnly(1)]
  await metaDb.tournaments.bulkPut([S1, S2])
  await metaDb.standings.bulkPut([...tenStandings(S1), ...tenStandings(S2)])
  await metaDb.syncJobs.put(queuedDetails(S1))
  await metaDb.discoveryRuns.put(finishedRun())
  renderOverview('/meta?setting=in_person')
  return [S1, S2]
}

async function downloadDetailsNow([S1, S2]: MetaTournament[]) {
  await screen.findByRole('heading', { name: 'Top archetypes' })
  const top = tileOf('Top archetypes')
  await waitFor(() => expect(top.textContent).toContain('2 tournaments waiting for details'))
  expect(top.textContent).toContain('No data')
  await waitFor(() => expect(top.textContent).toContain('1 of 2 queued'))
  expect(top.textContent).toMatch(/details in (under 1 min|~\d+ min)/)

  const now = within(top).getByRole('button', { name: 'Download details now' })
  expect(now.className).toMatch(/min-h-1[01]/)
  fireEvent.click(now)
  const prompt = await within(top).findByRole('region', { name: 'Download details for 2 tournaments?' })
  await waitFor(() => expect(prompt.textContent).toMatch(/2 tournaments · 2 requests · ETA/))
  fireEvent.click(within(prompt).getByRole('button', { name: 'Download' }))
  await waitFor(async () => {
    const jobs = await metaDb.syncJobs.filter(j => j.endpoint === 'details').toArray()
    expect(jobs.map(j => [j.tournamentId, j.reason, j.priority]).sort()).toEqual([[S1.id, 'manual', 1], [S2.id, 'manual', 1]].sort())
  })
  await waitFor(() => expect(top.textContent).toContain('2 of 2 queued'))

  fireEvent.click(within(top).getByRole('button', { name: 'Reset filters' }))
  await waitFor(() => expect(screen.getByTestId('search').textContent).toBe(''))
}

/** A spent request budget: 40 requests in the last minute, so the next one is free in 4:00. */
async function spentBudget() {
  const requests = Array.from({ length: 40 }, (_, i) => NOW.getTime() - 60_000 + i * 1000)
  await metaDb.rateBudget.put({ id: 'limitless-play', requests, pausedUntil: null, lastSuccessAt: null, last429At: null })
}

async function downloadInProgress() {
  localStorage.setItem(AUTO_SYNC_KEY, 'true')
  const S2 = standingsOnly(1)
  await metaDb.tournaments.bulkPut([A, S2])
  await metaDb.standings.bulkPut([...tenStandings(A), ...tenStandings(S2)])
  await metaDb.syncJobs.put(queuedDetails(S2))
  await metaDb.discoveryRuns.put(finishedRun())
  await spentBudget()
  renderOverview()
  const tile = await screen.findByRole('button', { name: 'Coverage' })
  await waitFor(() => expect(tile.textContent).toContain('Standings 2 of 2 · details 1 of 2 · pairings 1 of 2'))
  await waitFor(() => expect(tile.textContent).toContain('Waiting for the request limit · resumes in 4:00'))
}

/** An action tile: an icon chip, then a title and a subtitle that each stay on one line. */
function expectActionTile(name: string, kind: 'button' | 'link', size = '1x1') {
  const tile = screen.getByRole(kind, { name })
  expect(tile.getAttribute('data-size')).toBe(size)
  expect(tile.querySelector('svg[aria-hidden], [aria-hidden] svg')).not.toBeNull()
  const title = within(tile).getByText(name)
  expect(title.className).toContain('truncate')
  expect(title.className).toContain('whitespace-nowrap')
  const sub = title.nextElementSibling as HTMLElement
  expect(sub.className).toContain('truncate')
  expect(tile.className).toMatch(/hover:/)
  expect(tile.className).toMatch(/active:/)
  return tile
}

/** The M4 entry tiles, in order after Tournaments: title, subtitle and route. */
const ENTRY_TILES: Array<[string, string, string]> = [
  ['Matchups', 'Valid pairing record', '/meta/matchups'],
  ['Trends', 'Share by week', '/meta/trends'],
  ['You vs the field', 'Benchmark', '/meta/benchmark'],
  ['Snapshots', 'Frozen meta', '/meta/snapshots'],
]

function entryTiles(): HTMLElement[] {
  return ENTRY_TILES.map(([title, sub, href]) => {
    const tile = expectActionTile(title, 'link')
    expect(tile.getAttribute('href')).toBe(href)
    expect(within(tile).getByText(sub)).toBeTruthy()
    return tile
  })
}

/** Unanswered first-download question while the filters also reach beyond what is downloaded. */
async function oneDownloadPromptAtATime() {
  await metaDb.tournaments.bulkPut([playTournament(0, 3), playTournament(1, 4, { players: 40 })])
  await metaDb.discoveryRuns.put(finishedRun())
  renderOverview('/meta?min=32')
  const consent = await screen.findByRole('region', { name: 'Download the default meta?' })
  await waitFor(() => expect(within(consent).getByRole('button', { name: 'Start' }).hasAttribute('disabled')).toBe(false))
  expect(screen.queryByRole('region', { name: /not downloaded/ })).toBeNull()
  fireEvent.click(within(consent).getByRole('button', { name: 'Not now' }))
  expect(await screen.findByRole('region', { name: '2 matching tournaments not downloaded' })).toBeTruthy()
  expect(screen.queryByRole('region', { name: 'Download the default meta?' })).toBeNull()
}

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
  await Promise.all([db.archetypes.clear(), db.archetypeMappings.clear(), db.competitivePeriods.clear()])
  await ensurePeriodSeed()
  await seedArchetypeMappings()
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.mocked(toast.error).mockClear()
  failing.downloads = false
})

function Where() {
  const { search } = useLocation()
  return <output data-testid="search">{search}</output>
}

function SnapshotPage() {
  const { pathname } = useLocation()
  return <p data-testid="snapshot-page">{pathname}</p>
}

function renderOverview(path = '/meta') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/meta" element={<><MetaOverview /><Where /></>} />
        <Route path="/meta/snapshots/:id" element={<SnapshotPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

const A = held(playTournament(0, 3))
const B = playTournament(1, 4)

async function seedTwo() {
  await metaDb.tournaments.bulkPut([A, B])
  await metaDb.standings.bulkPut(tenStandings(A))
}

const nonDiscoveryJobs = () => metaDb.syncJobs.filter(j => j.endpoint !== 'discovery').toArray()
const tileOf = (heading: string) => screen.getByRole('heading', { name: heading }).closest('[data-size]') as HTMLElement

describe('Meta overview on a phone', () => {
  it('top archetypes show share with denominators', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await seedTwo()
    renderOverview()
    await screen.findByText('Alpha Control')
    const top = tileOf('Top archetypes')
    expect(top.getAttribute('data-size')).toBe('2x2')
    const alpha = within(top).getByText('Alpha Control').closest('li') as HTMLElement
    expect(within(alpha).getByText('20.0%')).toBeTruthy()
    expect(within(alpha).getByText('2 of 10 entries')).toBeTruthy()
    expect(within(top).getByText('50.0%')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()

    fireEvent.click(within(top).getByRole('button', { name: 'All archetypes' }))
    const all = await screen.findByRole('dialog', { name: 'All archetypes' })
    const gamma = (await within(all).findByText('Gamma Toolbox')).closest('li') as HTMLElement
    expect(within(gamma).getByText('30.0%')).toBeTruthy()
  })

  it('n = 0 shows No data, never 0%', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await metaDb.tournaments.bulkPut([B])
    renderOverview()
    await screen.findByText(/Based on 0 of 1 matching tournament/)
    expect(within(tileOf('Top archetypes')).getByText('No data')).toBeTruthy()
    expect(screen.queryByText(/(^|\D)0%/)).toBeNull()
  })

  it('coverage tile says Based on 1 of 2 matching tournaments · 1 pending', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await seedTwo()
    renderOverview()
    const tile = await screen.findByRole('button', { name: 'Coverage' })
    await waitFor(() => expect(tile.textContent).toContain('Based on 1 of 2 matching tournaments · 1 pending'))
    expect(tile.textContent).toContain('Provisional')
    expect(tile.getAttribute('data-size')).toBe('2x1')

    fireEvent.click(tile)
    expect(await screen.findByRole('dialog', { name: 'Coverage' })).toBeTruthy()
  })

  it('first visit asks before the default download', async () => {
    await metaDb.tournaments.bulkPut([playTournament(0, 3), playTournament(1, 4)])
    await metaDb.discoveryRuns.put(finishedRun())
    renderOverview()
    const prompt = await screen.findByRole('region', { name: 'Download the default meta?' })
    expect(prompt.textContent).toContain('Play, last 30 days, ≥64 players')
    await waitFor(() => expect(prompt.textContent).toMatch(/2 tournaments · 6 requests · ETA under 1 min/))
    expect(await metaDb.syncJobs.count()).toBe(0)

    fireEvent.click(within(prompt).getByRole('button', { name: 'Start' }))
    await waitFor(async () => expect(await nonDiscoveryJobs()).toHaveLength(6))
    expect(localStorage.getItem(AUTO_SYNC_KEY)).toBe('true')
    expect(new Set((await nonDiscoveryJobs()).map(j => j.endpoint))).toEqual(new Set(['standings', 'details', 'pairings']))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Download the default meta?' })).toBeNull())
  })

  it('fresh device: Start waits for discovery, so consent is never given against an empty estimate', async () => {
    renderOverview()
    const prompt = await screen.findByRole('region', { name: 'Download the default meta?' })
    await waitFor(async () => expect(await metaDb.discoveryRuns.count()).toBe(1))
    await waitFor(() => expect(prompt.textContent).toContain('Finding tournaments…'))
    expect(prompt.textContent).not.toMatch(/0 tournaments/)
    expect(within(prompt).getByRole('button', { name: 'Start' }).hasAttribute('disabled')).toBe(true)
    expect(within(prompt).getByRole('button', { name: 'Not now' }).hasAttribute('disabled')).toBe(false)

    const [run] = await metaDb.discoveryRuns.toArray()
    await metaDb.tournaments.bulkPut([playTournament(0, 3), playTournament(1, 4)])
    // As the discovery handler does: the run finishes, then its job completes.
    await metaDb.discoveryRuns.update(run.id, { finishedAt: NOW.toISOString(), reachedWindowStart: true, pages: 1 })
    await metaDb.syncJobs.filter(j => j.endpoint === 'discovery').modify({ status: 'done' })
    await waitFor(() => expect(prompt.textContent).toMatch(/2 tournaments · 6 requests · ETA under 1 min/))
    const start = within(prompt).getByRole('button', { name: 'Start' })
    await waitFor(() => expect(start.hasAttribute('disabled')).toBe(false))
    fireEvent.click(start)
    await waitFor(async () => expect(await nonDiscoveryJobs()).toHaveLength(6))
  })

  it('a failed discovery offers Retry instead of Start', async () => {
    await metaDb.discoveryRuns.put(finishedRun({ error: 'Limitless Play discovery request failed with status 500', reachedWindowStart: false }))
    renderOverview()
    const prompt = await screen.findByRole('region', { name: 'Download the default meta?' })
    await waitFor(() => expect(prompt.textContent).toContain('Could not find tournaments'))
    expect(within(prompt).getByRole('button', { name: 'Start' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(within(prompt).getByRole('button', { name: 'Retry' }))
    await waitFor(async () => expect(await metaDb.syncJobs.filter(j => j.endpoint === 'discovery').count()).toBe(1))
    await waitFor(() => expect(prompt.textContent).toContain('Finding tournaments…'))
  })

  it('with downloads paused and no finished discovery, Start stays disabled and says why', async () => {
    await metaDb.syncState.put({ id: 'queue', paused: true, updatedAt: NOW.getTime() })
    renderOverview()
    const prompt = await screen.findByRole('region', { name: 'Download the default meta?' })
    await waitFor(() => expect(prompt.textContent).toContain('Downloads are paused'))
    expect(within(prompt).getByRole('button', { name: 'Start' }).hasAttribute('disabled')).toBe(true)
    expect(await metaDb.syncJobs.count()).toBe(0)

    // A failed run while paused: resuming comes first, a Retry could not start anything.
    await metaDb.discoveryRuns.put(finishedRun({ error: 'Limitless Play discovery request failed with status 500' }))
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(prompt.textContent).toContain('Downloads are paused')
    expect(within(prompt).queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('declining the first download keeps asking nothing and downloads nothing', async () => {
    await metaDb.tournaments.bulkPut([playTournament(0, 3)])
    renderOverview()
    const prompt = await screen.findByRole('region', { name: 'Download the default meta?' })
    fireEvent.click(within(prompt).getByRole('button', { name: 'Not now' }))
    expect(localStorage.getItem(AUTO_SYNC_KEY)).toBe('false')
    await screen.findByRole('region', { name: '1 matching tournament not downloaded' })
    expect(screen.queryByRole('region', { name: 'Download the default meta?' })).toBeNull()
    expect(await nonDiscoveryJobs()).toHaveLength(0)
  })

  it('a download that cannot be queued says so, from the first-download and the filter prompts', async () => {
    await metaDb.tournaments.bulkPut([playTournament(0, 3), playTournament(1, 4, { players: 40 })])
    await metaDb.discoveryRuns.put(finishedRun())
    failing.downloads = true
    renderOverview('/meta?min=32')
    const first = await screen.findByRole('region', { name: 'Download the default meta?' })
    await waitFor(() => expect(within(first).getByRole('button', { name: 'Start' }).hasAttribute('disabled')).toBe(false))
    fireEvent.click(within(first).getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not queue the download'))
    vi.mocked(toast.error).mockClear()

    const extra = await screen.findByRole('region', { name: '1 matching tournament not downloaded' })
    await waitFor(() => expect(within(extra).getByRole('button', { name: 'Download' }).hasAttribute('disabled')).toBe(false))
    fireEvent.click(within(extra).getByRole('button', { name: 'Download' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not queue the download'))
    expect(await nonDiscoveryJobs()).toHaveLength(0)
  })

  it('widening filters asks before downloading; narrowing deletes nothing', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    const C = playTournament(2, 5, { players: 40 })
    const D = playTournament(3, 60)
    await metaDb.tournaments.bulkPut([A, held(B), C, D])
    await metaDb.standings.bulkPut([...tenStandings(A), ...tenStandings(held(B))])
    renderOverview()
    const coverage = await screen.findByRole('button', { name: 'Coverage' })
    await waitFor(() => expect(coverage.textContent).toContain('Based on 2 of 2 matching tournaments'))
    const before = { tournaments: await metaDb.tournaments.count(), standings: await metaDb.standings.count() }
    expect(screen.queryByRole('region', { name: /not downloaded/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    const sheet = await screen.findByRole('dialog', { name: 'Filters' })
    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Minimum players' })).getByRole('button', { name: '32' }))
    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Date' })).getByRole('button', { name: '90 days' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }))

    const prompt = await screen.findByRole('region', { name: '2 matching tournaments not downloaded' })
    await waitFor(() => expect(prompt.textContent).toMatch(/2 tournaments · 6 requests · ETA/))
    expect(await nonDiscoveryJobs()).toHaveLength(0)

    fireEvent.click(within(prompt).getByRole('button', { name: 'Download' }))
    await waitFor(async () => expect(await nonDiscoveryJobs()).toHaveLength(6))
    const ids = new Set((await nonDiscoveryJobs()).map(j => j.tournamentId))
    expect(ids).toEqual(new Set([C.id, D.id]))

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Filters' })).getByRole('button', { name: 'Reset' }))
    await waitFor(() => expect(screen.getByTestId('search').textContent).toBe(''))
    expect({ tournaments: await metaDb.tournaments.count(), standings: await metaDb.standings.count() }).toEqual(before)
    expect(await nonDiscoveryJobs()).toHaveLength(6)
  })

  it('official without imports shows Source not configured with an import action', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await seedTwo()
    renderOverview('/meta?src=official')
    await screen.findByRole('heading', { name: 'Source not configured' })
    const tile = tileOf('Source not configured')
    expect(tile.getAttribute('data-size')).toBe('2x2')
    expect(tile.textContent).toContain('Official events are not downloaded automatically. Import a dataset to see them.')
    expect(screen.queryByRole('heading', { name: 'Top archetypes' })).toBeNull()
    expect(screen.queryByText(/Based on/)).toBeNull()

    fireEvent.click(within(tile).getByRole('button', { name: 'Import official dataset' }))
    expect(await screen.findByRole('dialog', { name: 'Import official results' })).toBeTruthy()
  })

  it('official without imports switches to the Limitless Play data in one tap', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await seedTwo()
    renderOverview('/meta?src=official')
    await screen.findByRole('heading', { name: 'Source not configured' })
    const show = within(tileOf('Source not configured')).getByRole('button', { name: 'Show Limitless Play data' })
    expect(show.className).toMatch(/min-h-1[01]/)
    fireEvent.click(show)
    await waitFor(() => expect(screen.getByTestId('search').textContent).not.toContain('src=official'))
    expect(await screen.findByRole('heading', { name: 'Top archetypes' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Source not configured' })).toBeNull()
  })

  it('filter sheet writes URL params', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    renderOverview()
    const search = () => screen.getByTestId('search').textContent ?? ''
    fireEvent.click(await screen.findByRole('button', { name: 'Filters' }))
    const sheet = await screen.findByRole('dialog', { name: 'Filters' })
    for (const button of within(sheet).getAllByRole('button')) {
      if (button.textContent === 'Close') continue
      expect(button.className).toMatch(/min-h-1[01]/)
    }
    const min = within(sheet).getByRole('group', { name: 'Minimum players' })
    fireEvent.click(within(min).getByRole('button', { name: '128' }))
    await waitFor(() => expect(search()).toContain('min=128'))
    expect(within(min).getByRole('button', { name: '128' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(within(min).getByRole('button', { name: 'Custom' }))
    fireEvent.change(within(sheet).getByLabelText('Custom minimum players'), { target: { value: '200' } })
    await waitFor(() => expect(search()).toContain('min=200'))

    const date = within(sheet).getByRole('group', { name: 'Date' })
    fireEvent.click(within(date).getByRole('button', { name: 'Current season' }))
    await waitFor(() => expect(search()).toContain('date=season'))

    fireEvent.click(within(date).getByRole('button', { name: 'Custom' }))
    fireEvent.change(within(sheet).getByLabelText('From'), { target: { value: '2026-11-01' } })
    fireEvent.change(within(sheet).getByLabelText('To'), { target: { value: '2026-11-20' } })
    await waitFor(() => expect(search()).toContain('date=custom'))
    expect(search()).toContain('from=2026-11-01')
    expect(search()).toContain('to=2026-11-20')

    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Source' })).getByRole('button', { name: 'All' }))
    await waitFor(() => expect(search()).toContain('src=all'))
    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Setting' })).getByRole('button', { name: 'Online' }))
    await waitFor(() => expect(search()).toContain('setting=online'))
    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Best of' })).getByRole('button', { name: 'BO3' }))
    await waitFor(() => expect(search()).toContain('bo=bo3'))
    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Phase' })).getByRole('button', { name: 'Top cut' }))
    await waitFor(() => expect(search()).toContain('phase=top_cut'))
    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Status' })).getByRole('button', { name: 'Live' }))
    await waitFor(() => expect(search()).toMatch(/status=(completed%2Clive|live%2Ccompleted)/))
    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Period' })).getByRole('button', { name: 'Any' }))
    await waitFor(() => expect(search()).toContain('period=any'))
  })

  it('a window widened while discovery runs is discovered once that run finishes', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await metaDb.tournaments.bulkPut([held(B)])
    renderOverview()
    await waitFor(async () => expect(await metaDb.discoveryRuns.count()).toBe(1))
    const [first] = await metaDb.discoveryRuns.toArray()
    expect(first.windowFrom).toBe('2026-10-30')

    fireEvent.click(await screen.findByRole('button', { name: 'Filters' }))
    const sheet = await screen.findByRole('dialog', { name: 'Filters' })
    fireEvent.click(within(within(sheet).getByRole('group', { name: 'Date' })).getByRole('button', { name: '90 days' }))
    await waitFor(() => expect(screen.getByTestId('search').textContent).toContain('date=90d'))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(await metaDb.discoveryRuns.count()).toBe(1)

    await metaDb.syncJobs.filter(j => j.endpoint === 'discovery').modify({ status: 'done' })
    await metaDb.discoveryRuns.update(first.id, { finishedAt: NOW.toISOString(), reachedWindowStart: true })
    await waitFor(async () => expect(await metaDb.discoveryRuns.count()).toBe(2))
    const second = (await metaDb.discoveryRuns.toArray()).find(r => r.id !== first.id)
    expect(second?.windowFrom).toBe('2026-08-31')
  })

  it('an invalid-payload failure reads as a reason behind the Sync tile and Retry re-queues it', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await metaDb.tournaments.bulkPut([B])
    await metaDb.syncJobs.put(failedStandings(B))
    renderOverview()
    const sync = await screen.findByRole('button', { name: 'Sync' })
    await waitFor(() => expect(sync.textContent).toContain('1 failed · see why and retry'))

    fireEvent.click(sync)
    const panel = await screen.findByRole('dialog', { name: 'Coverage' })
    const failed = await within(panel).findByRole('list', { name: 'Failed downloads' })
    await waitFor(() => expect(failed.textContent).toContain('Fictional Cup 2'))
    expect(failed.textContent).toContain('Limitless Play sent data this app could not read')
    expect(failed.textContent).toContain('0.deck.id')
    const retry = within(panel).getByRole('button', { name: 'Retry failed downloads' })
    expect(retry.className).toMatch(/min-h-1[01]/)
    fireEvent.click(retry)
    await waitFor(async () => expect((await metaDb.syncJobs.get(failedStandings(B).id))?.status).toBe('pending'))
    expect((await metaDb.syncJobs.get(failedStandings(B).id))?.attempts).toBe(0)
  })

  it('filters waiting on details say why there is no data and can download the details now', async () => {
    const ts = await awaitingDetailsCase()
    await downloadDetailsNow(ts)
  })

  it('filters that match no tournament say so and offer Reset filters', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await seedTwo()
    renderOverview('/meta?min=1000')
    await screen.findByRole('heading', { name: 'Top archetypes' })
    const top = tileOf('Top archetypes')
    await waitFor(() => expect(top.textContent).toContain('No tournaments match these filters'))
    expect(top.textContent).not.toContain('waiting for details')
    fireEvent.click(within(top).getByRole('button', { name: 'Reset filters' }))
    await waitFor(() => expect(screen.getByTestId('search').textContent).toBe(''))
  })

  it('a running download shows progress per endpoint and the request-limit wait on the Coverage tile', async () => {
    await downloadInProgress()
  })

  it('organizer filter names an organizer when any stored tournament has its name, named ones first', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await metaDb.tournaments.bulkPut([
      playTournament(0, 3, { organizerId: '1031' }),
      playTournament(1, 3, { organizerId: '1031', organizerName: 'Fictional Org' }),
      playTournament(2, 3, { organizerId: '42' }),
      playTournament(3, 3, { organizerId: '7', organizerName: 'Zeta Events' }),
      playTournament(4, 3, { organizerId: '1031' }),
    ])
    renderOverview()
    fireEvent.click(await screen.findByRole('button', { name: 'Filters' }))
    const sheet = await screen.findByRole('dialog', { name: 'Filters' })
    const select = within(sheet).getByLabelText('Organizer') as HTMLSelectElement
    await waitFor(() => expect(select.options.length).toBe(4))
    expect([...select.options].map(o => o.textContent)).toEqual(['Any', 'Fictional Org', 'Zeta Events', 'Organizer 42'])
  })

  it('action tiles share one two-column grid with icons and one-line titles', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await seedTwo()
    renderOverview()
    await screen.findByRole('button', { name: 'Sync' })
    const sync = expectActionTile('Sync', 'button', '2x1')
    const tiles = [
      sync,
      expectActionTile('Filters', 'button'),
      expectActionTile('Tournaments', 'link'),
      ...entryTiles(),
      expectActionTile('Import official data', 'button'),
      expectActionTile('Periods', 'button'),
    ]
    const grid = sync.parentElement as HTMLElement
    expect(grid.className).toContain('grid-cols-2')
    for (const tile of tiles) expect(tile.parentElement).toBe(grid)
  })

  it('entry tiles link to matchups, trends, benchmark and snapshots', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await seedTwo()
    renderOverview()
    await screen.findByRole('link', { name: 'Matchups' })
    const tiles = entryTiles()
    const tournaments = screen.getByRole('link', { name: 'Tournaments' })
    expect(tournaments.nextElementSibling).toBe(tiles[0])
  })

  it('Save snapshot freezes the meta shown and opens the saved snapshot', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await seedTwo()
    renderOverview()
    const top = await waitFor(() => tileOf('Top archetypes'))
    const open = await within(top).findByRole('button', { name: 'Save snapshot' })
    expect(open.className).toMatch(/min-h-1[01]/)
    fireEvent.click(open)
    const sheet = await screen.findByRole('dialog', { name: 'Save snapshot' })
    const save = await within(sheet).findByRole('button', { name: 'Save snapshot' })
    await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false))
    fireEvent.click(save)
    const page = await screen.findByTestId('snapshot-page')
    const [saved] = await db.metaSnapshots.toArray()
    expect(saved).toBeDefined()
    expect(page.textContent).toBe(`/meta/snapshots/${saved.id}`)
    expect(saved.coverage.classifiedEntries).toBeGreaterThan(0)
    // What the app saves always passes the shape a restore requires.
    expect(isReadableSnapshot(saved)).toBe(true)
  })

  it('no Save snapshot action while nothing is classified', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await metaDb.tournaments.bulkPut([B])
    renderOverview()
    await waitFor(() => tileOf('Top archetypes'))
    expect(screen.queryByRole('button', { name: 'Save snapshot' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Snapshots' })).toBeTruthy()
  })

  it('shows one download prompt at a time: the first-download question, then the filter one', async () => {
    await oneDownloadPromptAtATime()
  })

  it('the first-download count says how many of its tournaments the meta figures do not count yet', async () => {
    const live = playTournament(1, 0, { date: new Date(NOW.getTime() - 2 * 3_600_000).toISOString() })
    await metaDb.tournaments.bulkPut([playTournament(0, 3), live])
    await metaDb.discoveryRuns.put(finishedRun())
    renderOverview()
    const prompt = await screen.findByRole('region', { name: 'Download the default meta?' })
    await waitFor(() => expect(prompt.textContent).toMatch(/2 tournaments · 6 requests/))
    expect(prompt.textContent).toContain('Includes 1 tournament the meta figures do not count yet (still live, or outside the current period or the 30-day window).')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Coverage' }).textContent).toContain('Based on 0 of 1 matching tournament'))
  })

  it('rate-limit pause is shown with its resume time', async () => {
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    const until = NOW.getTime() + 4 * 60_000
    await metaDb.rateBudget.put({ id: 'limitless-play', requests: [], pausedUntil: until, lastSuccessAt: null, last429At: NOW.getTime() })
    await metaDb.tournaments.bulkPut([B])
    await metaDb.syncJobs.put({
      id: `limitless-play:${B.id}:standings`, provider: 'limitless-play', endpoint: 'standings', tournamentId: B.id,
      page: null, windowFrom: null, runId: null, status: 'pending', priority: 300, reason: 'recent64', attempts: 0,
      leaseOwner: null, leaseUntil: null, nextAttemptAt: until, lastError: null, fetchedAt: null,
      createdAt: NOW.getTime(), updatedAt: NOW.getTime(),
    })
    renderOverview()
    const at = new Date(until)
    const hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
    const tile = await screen.findByRole('button', { name: 'Sync' })
    await waitFor(() => expect(tile.textContent).toContain(`Paused by the rate limit until ${hhmm}`))
  })
})

describe('Meta overview on desktop', () => {
  it('desktop: one download prompt at a time', async () => {
    desktop = true
    await oneDownloadPromptAtATime()
  })
  it('desktop: eight equal action tiles in one four-column grid, title kept with its summary', async () => {
    desktop = true
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await seedTwo()
    renderOverview()
    await screen.findByRole('button', { name: 'Sync' })
    const tiles = [
      expectActionTile('Sync', 'button'),
      expectActionTile('Tournaments', 'link'),
      ...entryTiles(),
      expectActionTile('Import official data', 'button'),
      expectActionTile('Periods', 'button'),
    ]
    const grid = tiles[0].parentElement as HTMLElement
    expect(grid.className).toContain('grid-cols-4')
    for (const tile of tiles) expect(tile.parentElement).toBe(grid)
    const page = screen.getByRole('heading', { level: 1, name: 'Meta' }).closest('header')?.parentElement as HTMLElement
    // One column: a grid here lets the full-width tile create a second column and squeeze the tile rows.
    expect(page.className).toContain('flex-col')
    expect(screen.queryByRole('button', { name: 'Filters' })).toBeNull()
  })
  it('desktop: entry tiles and Save snapshot', async () => {
    desktop = true
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await seedTwo()
    renderOverview()
    await screen.findByRole('link', { name: 'Matchups' })
    entryTiles()
    const top = await waitFor(() => tileOf('Top archetypes'))
    fireEvent.click(await within(top).findByRole('button', { name: 'Save snapshot' }))
    expect(await screen.findByRole('dialog', { name: 'Save snapshot' })).toBeTruthy()
  })
  it('desktop: the Coverage tile shows download progress and the request-limit wait', async () => {
    desktop = true
    await downloadInProgress()
  })
  it('desktop: official without imports offers the import and the Limitless Play data', async () => {
    desktop = true
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await seedTwo()
    renderOverview('/meta?src=official')
    await screen.findByRole('heading', { name: 'Source not configured' })
    const tile = tileOf('Source not configured')
    expect(within(tile).getByRole('button', { name: 'Import official dataset' })).toBeTruthy()
    fireEvent.click(within(tile).getByRole('button', { name: 'Show Limitless Play data' }))
    expect(await screen.findByRole('heading', { name: 'Top archetypes' })).toBeTruthy()
  })
  it('desktop: filters waiting on details explain the empty result and download the details now', async () => {
    desktop = true
    const ts = await awaitingDetailsCase()
    await downloadDetailsNow(ts)
  })
  it('desktop: the Sync tile leads to the failure reason and Retry re-queues it', async () => {
    desktop = true
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await metaDb.tournaments.bulkPut([B])
    await metaDb.syncJobs.put(failedStandings(B))
    renderOverview()
    const sync = await screen.findByRole('button', { name: 'Sync' })
    await waitFor(() => expect(sync.textContent).toContain('1 failed · see why and retry'))

    fireEvent.click(sync)
    const panel = await screen.findByRole('dialog', { name: 'Coverage' })
    const failed = await within(panel).findByRole('list', { name: 'Failed downloads' })
    await waitFor(() => expect(failed.textContent).toContain('Fictional Cup 2'))
    expect(failed.textContent).toContain('Limitless Play sent data this app could not read')
    expect(failed.textContent).toContain('0.deck.id')
    const retry = within(panel).getByRole('button', { name: 'Retry failed downloads' })
    expect(retry.className).toMatch(/min-h-1[01]/)
    fireEvent.click(retry)
    await waitFor(async () => expect((await metaDb.syncJobs.get(failedStandings(B).id))?.status).toBe('pending'))
    expect((await metaDb.syncJobs.get(failedStandings(B).id))?.attempts).toBe(0)
  })
  it('desktop renders the same figures', async () => {
    desktop = true
    localStorage.setItem(AUTO_SYNC_KEY, 'true')
    await seedTwo()
    renderOverview()
    const table = await screen.findByRole('table')
    await within(table).findByText('Alpha Control')
    const alpha = within(table).getByText('Alpha Control').closest('tr') as HTMLElement
    expect(within(alpha).getByText('20.0%')).toBeTruthy()
    expect(within(alpha).getByText('2 of 10 entries')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Coverage' }).textContent).toContain('Based on 1 of 2 matching tournaments · 1 pending')
    expect(screen.getByRole('group', { name: 'Source' })).toBeTruthy()
    expect(screen.getByText('classified 100%')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sync' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Tournaments' }).getAttribute('href')).toBe('/meta/tournaments')
    expect(screen.queryByRole('heading', { name: 'Source not configured' })).toBeNull()
  })
})
