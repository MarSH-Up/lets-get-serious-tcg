// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import { tournamentHref } from '@/meta/hooks'
import { ensurePeriodSeed } from '@/meta/periods'
import { enqueueJobs } from '@/meta/sync/jobs'
import { AUTO_SYNC_KEY, requestDownload } from '@/meta/sync/useMetaSync'
import { toast } from 'sonner'
import { NOW, held, playTournament, seedArchetypeMappings } from '@/meta/__fixtures__/metaRows'
import { TournamentExplorer } from './TournamentExplorer'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/meta/sync/useMetaSync', async importOriginal => {
  const actual = await importOriginal<typeof import('@/meta/sync/useMetaSync')>()
  return { ...actual, requestDownload: vi.fn(actual.requestDownload) }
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
  vi.mocked(toast.error).mockClear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  await Promise.all(metaDb.tables.map(t => t.clear()))
  await Promise.all([db.archetypes.clear(), db.archetypeMappings.clear(), db.competitivePeriods.clear()])
  await ensurePeriodSeed()
  await seedArchetypeMappings()
  localStorage.clear()
  localStorage.setItem(AUTO_SYNC_KEY, 'true')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function renderExplorer(path = '/meta/tournaments') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/meta/tournaments" element={<TournamentExplorer />} />
      </Routes>
    </MemoryRouter>,
  )
}

const SOURCE_URL = 'https://play.limitlesstcg.com/tournament/6b09cc81ada8eea1c94d4083'
const A = held(playTournament(0, 3, {
  classification: { setting: 'online', official: 'no', status: 'unknown' },
  provenance: { provider: 'limitless-play', externalId: '6b09cc81ada8eea1c94d4083', sourceUrl: SOURCE_URL, sourceName: 'Limitless Play' },
}))
const B = playTournament(1, 4)
const C = playTournament(2, 5)

const rowOf = (name: string) => screen.getByText(name).closest('[data-tournament]') as HTMLElement

describe('Tournament explorer', () => {
  it('lists newest first, then the bigger event, on mobile and desktop and in both groups', async () => {
    const rows = [
      playTournament(0, 8),
      playTournament(1, 2, { players: 70 }),
      playTournament(2, 20),
      playTournament(3, 2, { players: 200 }),
      playTournament(4, 5),
    ]
    await metaDb.tournaments.bulkPut(rows)
    const expected = ['Fictional Cup 4', 'Fictional Cup 2', 'Fictional Cup 5', 'Fictional Cup 1', 'Fictional Cup 3']
    const names = (group: HTMLElement) =>
      within(group).getAllByRole('link').filter(a => a.getAttribute('href')?.startsWith('/meta/tournaments/')).map(a => a.textContent)

    renderExplorer()
    await screen.findByText('Fictional Cup 1')
    expect(names(screen.getByRole('list', { name: 'Matching tournaments' }))).toEqual(expected)

    cleanup()
    desktop = true
    renderExplorer()
    expect(names(await screen.findByRole('table', { name: 'Matching tournaments' }))).toEqual(expected)

    cleanup()
    desktop = false
    renderExplorer('/meta/tournaments?setting=online')
    expect(names(await screen.findByRole('list', { name: 'Awaiting details' }))).toEqual(expected)
  })

  it('stacked tiles on mobile, table on desktop', async () => {
    await metaDb.tournaments.bulkPut([A, B])
    renderExplorer()
    await screen.findByText('Fictional Cup 1')
    expect(screen.queryByRole('table')).toBeNull()
    const list = screen.getByRole('list', { name: 'Matching tournaments' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    const link = within(rowOf('Fictional Cup 1')).getByRole('link', { name: 'Fictional Cup 1' })
    expect(link.getAttribute('href')).toBe(tournamentHref(A.id))
    const checkbox = within(rowOf('Fictional Cup 2')).getByRole('checkbox', { name: 'Select Fictional Cup 2' })
    expect(checkbox.closest('label')?.className).toContain('min-h-10')

    cleanup()
    desktop = true
    renderExplorer()
    const table = await screen.findByRole('table')
    const headers = within(table).getAllByRole('columnheader').map(h => h.textContent)
    expect(headers).toEqual(expect.arrayContaining(['Name', 'Date', 'Players', 'Setting', 'Status', 'Downloads', 'Source']))
    expect(within(table).getByRole('link', { name: 'Fictional Cup 2' }).getAttribute('href')).toBe(tournamentHref(B.id))
    expect(within(table).getAllByRole('row')).toHaveLength(3)
  })

  it('detail links keep the filter query so the way back shows the same list', async () => {
    await metaDb.tournaments.bulkPut([A, B])
    renderExplorer('/meta/tournaments?min=64')
    await screen.findByText('Fictional Cup 1')
    const link = within(rowOf('Fictional Cup 1')).getByRole('link', { name: 'Fictional Cup 1' })
    expect(link.getAttribute('href')).toBe(`${tournamentHref(A.id)}?min=64`)
  })

  it('awaiting-details group listed', async () => {
    await metaDb.tournaments.bulkPut([A, B])
    renderExplorer('/meta/tournaments?setting=online')
    const awaiting = await screen.findByRole('list', { name: 'Awaiting details' })
    expect(within(awaiting).getByText('Fictional Cup 2')).toBeTruthy()
    const matching = screen.getByRole('list', { name: 'Matching tournaments' })
    expect(within(matching).getByText('Fictional Cup 1')).toBeTruthy()
    expect(within(matching).queryByText('Fictional Cup 2')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Awaiting details' })).toBeTruthy()
  })

  it('download badges reflect held / queued / missing', async () => {
    await metaDb.tournaments.bulkPut([A, B])
    await enqueueJobs([{ provider: 'limitless-play', endpoint: 'standings', tournamentId: B.id, page: null, reason: 'window' }], NOW.getTime())
    renderExplorer()
    await screen.findByText('Fictional Cup 1')
    const a = rowOf('Fictional Cup 1')
    expect(within(a).getByText('Standings: held')).toBeTruthy()
    expect(within(a).getByText('Details: held')).toBeTruthy()
    expect(within(a).getByText('Pairings: held')).toBeTruthy()
    const b = rowOf('Fictional Cup 2')
    await waitFor(() => expect(within(b).getByText('Standings: queued')).toBeTruthy())
    expect(within(b).getByText('Details: missing')).toBeTruthy()
    expect(within(b).getByText('Pairings: missing')).toBeTruthy()
  })

  it('multi-select shows requests and ETA, then enqueues manual jobs', async () => {
    await metaDb.tournaments.bulkPut([A, B, C])
    renderExplorer()
    await screen.findByText('Fictional Cup 2')
    fireEvent.click(within(rowOf('Fictional Cup 2')).getByRole('checkbox'))
    fireEvent.click(within(rowOf('Fictional Cup 3')).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Download 2 selected' }))

    const prompt = await screen.findByRole('region', { name: 'Download 2 selected tournaments?' })
    await waitFor(() => expect(prompt.textContent).toMatch(/2 tournaments · 6 requests · ETA under 1 min/))
    expect(await metaDb.syncJobs.filter(j => j.priority === 0).count()).toBe(0)
    expect(await metaDb.syncJobs.count()).toBe(0)

    fireEvent.click(within(prompt).getByRole('button', { name: 'Download' }))
    await waitFor(async () => expect(await metaDb.syncJobs.count()).toBe(6))
    const jobs = await metaDb.syncJobs.toArray()
    expect(jobs.every(j => j.reason === 'manual')).toBe(true)
    expect(jobs.filter(j => j.priority === 0).map(j => j.id).sort()).toEqual(
      [`limitless-play:${B.id}:standings`, `limitless-play:${C.id}:standings`].sort(),
    )
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Download 2 selected tournaments?' })).toBeNull())
  })

  it('a failed download shows an error and keeps the selection', async () => {
    vi.mocked(requestDownload).mockRejectedValueOnce(new Error('write failed'))
    await metaDb.tournaments.bulkPut([A, B, C])
    renderExplorer()
    await screen.findByText('Fictional Cup 2')
    fireEvent.click(within(rowOf('Fictional Cup 2')).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Download 1 selected' }))
    const prompt = await screen.findByRole('region', { name: 'Download 1 selected tournament?' })
    await waitFor(() => expect(prompt.textContent).toMatch(/1 tournament · 3 requests/))
    fireEvent.click(within(prompt).getByRole('button', { name: 'Download' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not queue the download'))
    expect((within(rowOf('Fictional Cup 2')).getByRole('checkbox') as HTMLInputElement).checked).toBe(true)
    expect(await metaDb.syncJobs.count()).toBe(0)
  })

  it('source link targets the provider page in a new tab', async () => {
    await metaDb.tournaments.bulkPut([A])
    renderExplorer()
    await screen.findByText('Fictional Cup 1')
    const source = within(rowOf('Fictional Cup 1')).getByRole('link', { name: /Source/ })
    expect(source.getAttribute('href')).toBe(SOURCE_URL)
    expect(source.getAttribute('target')).toBe('_blank')
    expect(source.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('desktop: the source link stays on one line', async () => {
    desktop = true
    await metaDb.tournaments.bulkPut([A])
    renderExplorer()
    const table = await screen.findByRole('table', { name: 'Matching tournaments' })
    const source = within(table).getByRole('link', { name: /Source/ })
    expect(source.className).toContain('whitespace-nowrap')
    expect(source.closest('td')?.className).toContain('whitespace-nowrap')
  })
})
