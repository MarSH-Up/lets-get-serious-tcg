// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import { tournamentHref } from '@/meta/hooks'
import { linkId } from '@/meta/links'
import { ensurePeriodSeed } from '@/meta/periods'
import { enqueueJobs } from '@/meta/sync/jobs'
import type { MetaPairing, MetaTournament } from '@/meta/types'
import type { PairingOutcome } from '@/providers/types'
import { NOW, SWISS, held, playTournament, seedArchetypeMappings, tenStandings } from '@/meta/__fixtures__/metaRows'
import { decklistText } from '@/meta/decklistText'
import type { DecklistEntry } from '@/providers/types'
import { toast } from 'sonner'
import { TournamentDetail } from './TournamentDetail'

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
  await Promise.all([
    db.archetypes.clear(),
    db.archetypeMappings.clear(),
    db.competitivePeriods.clear(),
    db.tournamentPeriodOverrides.clear(),
  ])
  await ensurePeriodSeed()
  await seedArchetypeMappings()
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.error).mockClear()
})

function renderDetail(id: string, search = '') {
  return render(
    <MemoryRouter initialEntries={[`${tournamentHref(id)}${search}`]}>
      <Routes>
        <Route path="/meta/tournaments/:id" element={<TournamentDetail />} />
      </Routes>
    </MemoryRouter>,
  )
}

const A = held(playTournament(0, 3))
const B = playTournament(1, 4)

async function seedHeld(t: MetaTournament = A) {
  await metaDb.tournaments.put(t)
  await metaDb.standings.bulkPut(tenStandings(t))
}

async function openTab(name: string) {
  fireEvent.click(await screen.findByRole('tab', { name }))
  return screen.getByRole('tabpanel')
}

function pairing(t: MetaTournament, round: number, table: number, player1: string, player2: string | null, outcome: PairingOutcome): MetaPairing {
  return {
    id: `${t.id}:1:${round}:${table}`,
    tournamentId: t.id,
    round,
    phase: 1,
    table,
    player1,
    player2,
    outcome,
    provenance: A.provenance,
  }
}

function importTournament(overrides: Partial<MetaTournament> = {}): MetaTournament {
  return playTournament(4, 5, {
    id: 'manual-import:fictional-series:t1',
    provider: 'manual-import',
    externalId: 't1',
    name: 'Fictional Regional 1',
    classification: { setting: 'in_person', official: 'yes', status: 'completed' },
    phases: SWISS,
    hasDecklists: false,
    multideck: false,
    granularity: ['tournamentMetadata', 'standings'],
    pinned: true,
    provenance: { provider: 'manual-import', externalId: 't1', sourceUrl: null, sourceName: 'Fictional Series' },
    ...overrides,
  })
}

const LIST: DecklistEntry[] = [
  { section: 'pokemon', count: 4, set: 'TST', number: '1', name: 'Fictional Mon' },
  { section: 'trainer', count: 4, set: 'TST', number: '101', name: 'Fictional Ball' },
  { section: 'energy', count: 4, set: 'TSE', number: '5', name: 'Basic Fictional Energy' },
]

/** Decklists of player-01 (#1, Zeta), player-02 (unplaced, Zeta), player-06 (#6, Gamma) and player-09 (#9, Alpha). */
async function seedDecklists(): Promise<MetaTournament> {
  const T = held(playTournament(0, 3), ['decklists'])
  await metaDb.tournaments.put(T)
  const standings = tenStandings(T).map(s => (s.player === 'player-02' ? { ...s, placing: null } : s))
  await metaDb.standings.bulkPut(standings)
  await metaDb.decklists.bulkPut(
    ['player-09', 'player-02', 'player-06', 'player-01'].map(player => ({ id: `${T.id}:${player}`, tournamentId: T.id, player, cards: LIST })),
  )
  return T
}

function clipboard(writeText: (text: string) => Promise<void>) {
  const fn = vi.fn(writeText)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: fn }, configurable: true })
  return fn
}

async function decklistsCase() {
  const T = await seedDecklists()
  const write = clipboard(() => Promise.resolve())
  renderDetail(T.id)
  const panel = await openTab('Decklists')
  await within(panel).findByRole('button', { name: /player-01/ })
  const rows = () => within(panel).getAllByRole('button', { name: /player-\d\d/ })
  expect(rows().map(r => /player-\d\d/.exec(r.textContent ?? '')?.[0])).toEqual(['player-01', 'player-06', 'player-09', 'player-02'])
  expect(rows()[0].textContent).toContain('#1 · Official record 3-3-0')
  expect(rows()[3].textContent).toContain('Unplaced · Official record 3-3-0')

  const filter = within(panel).getByLabelText('Archetype') as HTMLSelectElement
  expect(filter.className).toMatch(/min-h-1[01]/)
  expect([...filter.options].map(o => o.textContent)).toEqual(['All (4)', 'Zeta Box (2)', 'Alpha Control (1)', 'Gamma Toolbox (1)'])
  fireEvent.change(filter, { target: { value: [...filter.options][1].value } })
  expect(rows().map(r => /player-\d\d/.exec(r.textContent ?? '')?.[0])).toEqual(['player-01', 'player-02'])

  fireEvent.click(rows()[0])
  const copy = within(panel).getByRole('button', { name: 'Copy list' })
  expect(copy.className).toMatch(/min-h-1[01]/)
  fireEvent.click(copy)
  await waitFor(() => expect(write).toHaveBeenCalledWith(decklistText(LIST)))
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Decklist copied'))
}

describe('Tournament detail', () => {
  it("decodes ids containing ':'", async () => {
    await seedHeld()
    expect(tournamentHref(A.id)).toBe(`/meta/tournaments/${encodeURIComponent(A.id)}`)
    expect(tournamentHref(A.id)).not.toContain(':')
    renderDetail(A.id)
    expect(await screen.findByRole('heading', { level: 1, name: 'Fictional Cup 1' })).toBeTruthy()
  })

  it('← Tournaments keeps the filter query string', async () => {
    await seedHeld()
    renderDetail(A.id, '?min=128')
    const back = await screen.findByRole('link', { name: '← Tournaments' })
    expect(back.getAttribute('href')).toBe('/meta/tournaments?min=128')
  })

  it('unknown id shows Tournament not found', async () => {
    renderDetail('limitless-play:nope')
    expect(await screen.findByText('Tournament not found')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'All tournaments' }).getAttribute('href')).toBe('/meta/tournaments')
  })

  it('standings labeled Official record', async () => {
    await seedHeld()
    renderDetail(A.id)
    const panel = await openTab('Standings')
    expect(within(panel).queryByRole('table')).toBeNull()
    const first = (await within(panel).findByText('player-01')).closest('li') as HTMLElement
    expect(within(first).getByText('Official record 3-3-0')).toBeTruthy()
    expect(within(first).getByText('Zeta Box')).toBeTruthy()
    expect(within(first).getByText('#1')).toBeTruthy()
  })

  it('standings table on desktop', async () => {
    desktop = true
    await seedHeld()
    renderDetail(A.id)
    const panel = await openTab('Standings')
    const table = await within(panel).findByRole('table')
    const headers = within(table).getAllByRole('columnheader').map(h => h.textContent)
    expect(headers).toEqual(['Placing', 'Player', 'Archetype', 'Official record W-L-T'])
    expect(within(table).getAllByRole('row')).toHaveLength(11)
  })

  it('metagame table on desktop shows shares with one decimal', async () => {
    desktop = true
    await seedHeld()
    renderDetail(A.id)
    const panel = await openTab('Metagame')
    const table = await within(panel).findByRole('table')
    const zeta = (await within(table).findByText('Zeta Box')).closest('tr') as HTMLElement
    expect(within(zeta).getByText('50.0%')).toBeTruthy()
  })

  it('metagame shares with denominators and change mapping writes a user mapping', async () => {
    await seedHeld()
    renderDetail(A.id)
    const panel = await openTab('Metagame')
    const zeta = (await within(panel).findByText('Zeta Box')).closest('li') as HTMLElement
    expect(within(zeta).getByText('50.0%')).toBeTruthy()
    expect(within(zeta).getByText('5 of 10 entries')).toBeTruthy()
    expect(within(zeta).getByText('Official record 15-15-0')).toBeTruthy()

    const alpha = within(panel).getByText('Alpha Control').closest('li') as HTMLElement
    fireEvent.click(within(alpha).getByRole('button', { name: 'Change mapping' }))
    const picker = await screen.findByRole('dialog', { name: 'Change mapping' })
    fireEvent.click(await within(picker).findByRole('button', { name: 'Gamma Toolbox' }))
    await waitFor(async () => {
      const mapping = await db.archetypeMappings.get('limitless-play:ext-alpha')
      expect(mapping?.mappedBy).toBe('user')
      expect(mapping?.archetypeId).toBe('ext-gamma')
    })
    await waitFor(() => expect(within(screen.getByRole('tabpanel')).queryByText('Alpha Control')).toBeNull())
  })

  it('aggregate-only imports show aggregate counts from the dataset', async () => {
    const X = importTournament({ granularity: ['tournamentMetadata', 'aggregateMetagameCounts', 'aggregateMatchupCounts'], players: 10 })
    const ext = (id: string) => ({ provider: 'manual-import' as const, externalId: id, name: id === 'ext-zeta' ? 'Zeta Box' : 'Gamma Toolbox', icons: [] })
    await metaDb.tournaments.put(X)
    await metaDb.aggregateMeta.bulkPut([
      { id: `${X.id}:0`, tournamentId: X.id, archetype: ext('ext-zeta'), entries: 6 },
      { id: `${X.id}:1`, tournamentId: X.id, archetype: ext('ext-gamma'), entries: 4 },
    ])
    await metaDb.aggregateMatchups.put({ id: `${X.id}:0`, tournamentId: X.id, a: ext('ext-zeta'), b: ext('ext-gamma'), wins: 7, losses: 5, ties: 1 })
    await db.archetypeMappings.bulkPut(['ext-zeta', 'ext-gamma'].map(e => ({
      id: `manual-import:${e}`, provider: 'manual-import' as const, externalId: e, archetypeId: e, mappedBy: 'auto' as const,
      createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
    })))
    renderDetail(X.id)
    const panel = await openTab('Metagame')
    expect((await within(panel).findAllByText('Aggregate counts from the dataset')).length).toBeGreaterThan(0)
    const zeta = (await within(panel).findByText('Zeta Box')).closest('li') as HTMLElement
    expect(within(zeta).getByText('6 of 10 entries')).toBeTruthy()
    expect(within(panel).getByText('Zeta Box vs Gamma Toolbox')).toBeTruthy()
    expect(within(panel).getByText('7-5-1')).toBeTruthy()
  })

  it('pairings grouped by round with bye and double loss labeled and exclusions counted', async () => {
    await seedHeld()
    await metaDb.pairings.bulkPut([
      pairing(A, 1, 1, 'player-01', 'player-02', 'player1Win'),
      pairing(A, 1, 2, 'player-03', 'player-04', 'doubleLoss'),
      pairing(A, 1, 3, 'player-05', null, 'bye'),
      pairing(A, 1, 4, 'player-06', null, 'bye'),
      pairing(A, 2, 1, 'player-01', 'player-03', 'player2Win'),
      pairing(A, 2, 2, 'player-07', null, 'bye'),
      pairing(A, 2, 3, 'player-08', null, 'bye'),
      pairing(A, 2, 4, 'player-09', 'player-10', 'unknown'),
    ])
    renderDetail(A.id)
    const panel = await openTab('Pairings')
    const round1 = await within(panel).findByRole('region', { name: 'Round 1' })
    const round2 = within(panel).getByRole('region', { name: 'Round 2' })
    expect(within(round1).getAllByText('Bye')).toHaveLength(2)
    expect(within(round2).getAllByText('Bye')).toHaveLength(2)
    expect(within(round1).getByText('Double loss')).toBeTruthy()
    expect(within(round2).getByText('Unknown outcome')).toBeTruthy()
    expect(within(round1).getByText('player-01 won')).toBeTruthy()
    expect(within(round2).getByText('player-03 won')).toBeTruthy()
    const summary = within(panel).getByText(/valid of/)
    expect(summary.textContent).toContain('2 valid of 8 pairings')
    expect(summary.textContent).toContain('4 byes')
    expect(summary.textContent).toContain('1 double loss')
    expect(summary.textContent).toContain('1 unknown outcome')
  })

  it('decklists false → Not provided by this source', async () => {
    await seedHeld({ ...A, hasDecklists: false })
    renderDetail(A.id)
    const panel = await openTab('Decklists')
    expect(within(panel).getByText('Not provided by this source')).toBeTruthy()
  })

  it('decklists expand to cards', async () => {
    const T = held(playTournament(0, 3), ['decklists'])
    await seedHeld(T)
    await metaDb.decklists.put({
      id: `${T.id}:player-01`, tournamentId: T.id, player: 'player-01',
      cards: [{ section: 'pokemon', count: 4, set: 'TST', number: '1', name: 'Fictional Mon' }],
    })
    renderDetail(T.id)
    const panel = await openTab('Decklists')
    const toggle = await within(panel).findByRole('button', { name: /player-01/ })
    expect(within(panel).queryByText('4 Fictional Mon')).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(within(panel).getByText('4 Fictional Mon')).toBeTruthy()
  })

  it('decklist rows show placing and official record, unplaced last, filter by archetype and copy a list (phone)', async () => {
    await decklistsCase()
  })

  it('desktop: the same decklist rows, filter and copy', async () => {
    desktop = true
    await decklistsCase()
  })

  async function standingsLinkCase() {
    const T = await seedDecklists()
    renderDetail(T.id)
    const panel = await openTab('Standings')
    const link = await within(panel).findByRole('button', { name: 'View decklist of player-06' })
    expect(link.className).toMatch(/min-h-1[01]/)
    expect(within(panel).queryByRole('button', { name: 'View decklist of player-03' })).toBeNull()
    expect(within(panel).getByText('player-03')).toBeTruthy()
    fireEvent.click(link)
    expect(screen.getByRole('tab', { name: 'Decklists' }).getAttribute('aria-selected')).toBe('true')
    const lists = screen.getByRole('tabpanel')
    const row = within(lists).getByRole('button', { name: /player-06/ })
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(within(lists).getAllByText('4 Fictional Mon')).toHaveLength(1)
    expect(document.activeElement).toBe(row)
  }

  it('standings: a player name with a decklist opens it on the Decklists tab (phone)', async () => {
    await standingsLinkCase()
  })

  it('standings: a player name with a decklist opens it on the Decklists tab (desktop)', async () => {
    desktop = true
    await standingsLinkCase()
  })

  it('standings: a player without a decklist stays plain text', async () => {
    const T = await seedDecklists()
    renderDetail(T.id)
    const panel = await openTab('Standings')
    await within(panel).findByRole('button', { name: 'View decklist of player-01' })
    expect(within(panel).getAllByRole('button', { name: /View decklist of/ })).toHaveLength(4)
    expect(within(panel).queryByRole('button', { name: 'View decklist of player-10' })).toBeNull()
  })

  it('standings: a tournament without decklists has no such buttons', async () => {
    await seedHeld()
    renderDetail(A.id)
    const panel = await openTab('Standings')
    await within(panel).findByText('player-01')
    expect(within(panel).queryAllByRole('button', { name: /View decklist of/ })).toHaveLength(0)
  })

  it('standings: the archetype filter does not hide the target decklist', async () => {
    const T = await seedDecklists()
    renderDetail(T.id)
    let panel = await openTab('Decklists')
    const filter = await within(panel).findByLabelText('Archetype') as HTMLSelectElement
    fireEvent.change(filter, { target: { value: [...filter.options][1].value } })
    expect(within(panel).queryByRole('button', { name: /player-06/ })).toBeNull()
    panel = await openTab('Standings')
    fireEvent.click(await within(panel).findByRole('button', { name: 'View decklist of player-06' }))
    panel = screen.getByRole('tabpanel')
    expect((within(panel).getByLabelText('Archetype') as HTMLSelectElement).value).toBe('all')
    expect(within(panel).getByRole('button', { name: /player-06/ }).getAttribute('aria-expanded')).toBe('true')
  })

  it('a decklist that cannot be copied says so', async () => {
    const T = await seedDecklists()
    clipboard(() => Promise.reject(new Error('denied')))
    renderDetail(T.id)
    const panel = await openTab('Decklists')
    fireEvent.click(await within(panel).findByRole('button', { name: /player-01/ }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Copy list' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not copy the decklist'))
  })

  it('top cut tab only with a top-cut phase', async () => {
    await seedHeld()
    renderDetail(A.id)
    await screen.findByRole('tab', { name: 'Standings' })
    expect(screen.queryByRole('tab', { name: 'Top cut' })).toBeNull()
    cleanup()

    const C = { ...A, phases: [...SWISS, { phase: 2, type: 'SINGLE_ELIMINATION', rounds: 3, mode: 'BO3' }] }
    await seedHeld(C)
    renderDetail(C.id)
    const panel = await openTab('Top cut')
    expect(within(panel).getByText('Top 8')).toBeTruthy()
    expect(within(panel).getByText('player-08')).toBeTruthy()
    expect(within(panel).queryByText('player-09')).toBeNull()
  })

  it('standings not downloaded → Download enqueues manual standings', async () => {
    await metaDb.tournaments.put(B)
    renderDetail(B.id)
    const panel = await openTab('Standings')
    expect(within(panel).getByText('Not downloaded yet')).toBeTruthy()
    expect(await metaDb.syncJobs.count()).toBe(0)
    fireEvent.click(within(panel).getByRole('button', { name: 'Download' }))
    await waitFor(async () => expect(await metaDb.syncJobs.count()).toBe(1))
    const job = await metaDb.syncJobs.get(`limitless-play:${B.id}:standings`)
    expect(job?.reason).toBe('manual')
    expect(job?.priority).toBe(0)
    await waitFor(() => expect(within(screen.getByRole('tabpanel')).getByText('Queued')).toBeTruthy())
  })

  it('queued shows Queued', async () => {
    await metaDb.tournaments.put(B)
    await enqueueJobs([{ provider: 'limitless-play', endpoint: 'pairings', tournamentId: B.id, page: null, reason: 'window' }], NOW.getTime())
    renderDetail(B.id)
    const panel = await openTab('Pairings')
    expect(await within(panel).findByText('Queued')).toBeTruthy()
  })

  it('import without pairings level → Not available for this dataset', async () => {
    const X = importTournament()
    await seedHeld(X)
    renderDetail(X.id)
    const panel = await openTab('Pairings')
    expect(within(panel).getByText('Not available for this dataset')).toBeTruthy()
    expect(within(panel).queryByRole('button', { name: 'Download' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
  })

  it('period override set and cleared', async () => {
    await seedHeld()
    renderDetail(A.id)
    await screen.findByText('Standard (H, I, J) · inferred')
    expect(screen.queryByRole('button', { name: 'Clear override' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    const sheet = await screen.findByRole('dialog', { name: 'Change period' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Standard (G, H, I)' }))
    await waitFor(async () => expect((await db.tournamentPeriodOverrides.get(A.id))?.periodId).toBe('standard-2025-ghi'))
    expect(await screen.findByText('Standard (G, H, I) · set by you')).toBeTruthy()
    expect(screen.queryByText('Standard (H, I, J) · inferred')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Clear override' }))
    await waitFor(async () => expect(await db.tournamentPeriodOverrides.get(A.id)).toBeUndefined())
    expect(await screen.findByText('Standard (H, I, J) · inferred')).toBeTruthy()
  })

  it('link suggestion confirmed shows Also in', async () => {
    const X = importTournament()
    await seedHeld()
    await metaDb.tournaments.put(X)
    await metaDb.tournamentLinks.put({
      id: linkId(A.id, X.id), a: [A.id, X.id].sort()[0], b: [A.id, X.id].sort()[1],
      status: 'suggested', score: 0.9, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
    })
    renderDetail(A.id)
    const suggestion = await screen.findByRole('region', { name: 'Possibly the same event' })
    expect(within(suggestion).getByText('Fictional Regional 1')).toBeTruthy()
    expect(within(suggestion).getByRole('button', { name: 'Not the same' })).toBeTruthy()
    fireEvent.click(within(suggestion).getByRole('button', { name: 'Confirm' }))
    await waitFor(async () => expect((await metaDb.tournamentLinks.get(linkId(A.id, X.id)))?.status).toBe('confirmed'))
    const also = await screen.findByText(/Also in:/)
    const link = within(also.closest('p') as HTMLElement).getByRole('link', { name: 'Fictional Regional 1' })
    expect(link.getAttribute('href')).toBe(tournamentHref(X.id))
    expect(screen.queryByRole('region', { name: 'Possibly the same event' })).toBeNull()
  })

  it('following an Also in link starts the other tournament fresh: Standings tab, no Refresh queued', async () => {
    const other = held({ ...playTournament(1, 4), name: 'Fictional Cup 2' })
    await seedHeld()
    await seedHeld(other)
    await metaDb.tournamentLinks.put({
      id: linkId(A.id, other.id), a: [A.id, other.id].sort()[0], b: [A.id, other.id].sort()[1],
      status: 'confirmed', score: 0.9, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
    })
    renderDetail(A.id)
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }))
    expect(await screen.findByText('Refresh queued')).toBeTruthy()
    await openTab('Pairings')
    fireEvent.click(screen.getByRole('link', { name: 'Fictional Cup 2' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Fictional Cup 2' })).toBeTruthy()
    expect(screen.queryByText('Refresh queued')).toBeNull()
    expect((screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.getByRole('tab', { name: 'Standings' }).getAttribute('aria-selected')).toBe('true')
  })

  it('refresh of a completed tournament enqueues forced manual jobs', async () => {
    await seedHeld()
    const done = ['standings', 'details', 'pairings'] as const
    await enqueueJobs(done.map(endpoint => ({ provider: 'limitless-play' as const, endpoint, tournamentId: A.id, page: null, reason: 'window' as const })), NOW.getTime())
    await metaDb.syncJobs.toCollection().modify({ status: 'done', fetchedAt: NOW.toISOString() })
    renderDetail(A.id)
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh' }))
    await waitFor(async () => {
      const jobs = await metaDb.syncJobs.toArray()
      expect(jobs).toHaveLength(3)
      expect(jobs.every(j => j.status === 'pending' && j.reason === 'manual')).toBe(true)
    })
  })

  it('a live tournament can be refreshed and its metagame reads provisional', async () => {
    const live = held(playTournament(0, 0.5))
    await seedHeld(live)
    renderDetail(live.id)
    await screen.findByRole('heading', { level: 1, name: 'Fictional Cup 1' })
    expect(screen.getByText('Live')).toBeTruthy()
    const panel = await openTab('Metagame')
    expect(within(panel).getByText(/Provisional/).textContent).toContain('still running')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(async () => expect(await metaDb.syncJobs.where('tournamentId').equals(live.id).count()).toBe(3))
    expect(await screen.findByText('Refresh queued')).toBeTruthy()
  })

  it('a completed tournament metagame is not provisional', async () => {
    await seedHeld()
    renderDetail(A.id)
    const panel = await openTab('Metagame')
    await within(panel).findAllByText(/of 10 entries/)
    expect(within(panel).queryByText(/Provisional/)).toBeNull()
  })
})
