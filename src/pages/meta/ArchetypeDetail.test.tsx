// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ArchetypeShareList } from '@/components/meta/ArchetypeShareList'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import { decklistText } from '@/meta/decklistText'
import { metaShare } from '@/meta/metaStats'
import { archetypeHref } from '@/meta/paths'
import { ensurePeriodSeed } from '@/meta/periods'
import { NOW, held, pairing, playTournament, seedArchetypeMappings, standing, tenStandings } from '@/meta/__fixtures__/metaRows'
import type { MetaDecklist, MetaStanding, MetaTournament } from '@/meta/types'
import type { DecklistEntry } from '@/providers/types'
import { toast } from 'sonner'
import { ArchetypeDetail } from './ArchetypeDetail'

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
  await Promise.all([db.archetypes.clear(), db.archetypeMappings.clear(), db.competitivePeriods.clear()])
  await ensurePeriodSeed()
  await seedArchetypeMappings()
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function renderDetail(id: string) {
  return render(
    <MemoryRouter initialEntries={[archetypeHref(id)]}>
      <Routes>
        <Route path="/meta/archetypes/:id" element={<ArchetypeDetail />} />
      </Routes>
    </MemoryRouter>,
  )
}

const LIST: DecklistEntry[] = [
  { section: 'pokemon', count: 4, set: 'TST', number: '1', name: 'Fictional Mon' },
  { section: 'trainer', count: 4, set: 'TST', number: '101', name: 'Fictional Ball' },
]

function listOf(t: MetaTournament, player: string): MetaDecklist {
  return { id: `${t.id}:${player}`, tournamentId: t.id, player, cards: LIST }
}

const T1 = held(playTournament(0, 3), ['decklists'])
const T2 = held(playTournament(1, 4), ['decklists'])

/**
 * Two tournaments, ten entries each (5 Zeta, 3 Gamma, 2 Alpha). player-03 of the first one has an official
 * record of 5-1-0. Zeta has lists for player-01 and player-03 of the first, player-01 of the second.
 * Pairings (first): Zeta beats Gamma twice and loses once, so the valid pairing record is 2-1-0.
 */
async function seed(extra: { pairings?: boolean } = {}) {
  await metaDb.tournaments.bulkPut([T1, T2])
  const first: MetaStanding[] = tenStandings(T1).map(s => (s.player === 'player-03' ? { ...s, record: { wins: 5, losses: 1, ties: 0 } } : s))
  await metaDb.standings.bulkPut([...first, ...tenStandings(T2)])
  await metaDb.decklists.bulkPut([listOf(T1, 'player-01'), listOf(T1, 'player-03'), listOf(T2, 'player-01')])
  if (extra.pairings !== false) {
    await metaDb.pairings.bulkPut([
      pairing(T1, 1, 1, 6, 'player1Win'),
      pairing(T1, 2, 2, 7, 'player1Win'),
      pairing(T1, 3, 3, 8, 'player2Win'),
    ])
  }
}

const tileOf = (text: string | RegExp) => screen.getByText(text).closest('[data-size]') as HTMLElement
const headingTile = (name: string) => screen.getByRole('heading', { name }).closest('[data-size]') as HTMLElement

describe('Archetype detail on a phone', () => {
  it('share, official record and pairing win rate shown separately with denominators', async () => {
    await seed()
    renderDetail('ext-zeta')
    const hero = await waitFor(() => headingTile('Zeta Box'))
    await waitFor(() => expect(hero.textContent).toContain('50.0%'))
    expect(hero.textContent).toContain('10 of 20 entries')
    expect(hero.textContent).toContain('Based on 2 of 2 matching tournaments')

    const record = tileOf('Official record')
    expect(record.textContent).toContain('32-28-0')
    expect(record.textContent).toContain('10 entries')

    const rate = headingTile('Win rate (valid pairing record)')
    expect(rate.textContent).toContain('67%')
    expect(rate.textContent).toContain('2-1-0')
    expect(rate.textContent).toContain('2-1-0 · n = 3')
    expect(rate.textContent).toContain('Small sample')
    expect(rate.textContent).toContain('Based on 2 of 2 matching tournaments')
    expect(rate.textContent).not.toContain('32-28-0')

    const cut = tileOf('Top cut')
    expect(cut.textContent).toContain('No data')
  })

  it('top cut reads entries of eligible entries when the cut is known', async () => {
    await seed()
    await metaDb.tournaments.put({
      ...T1,
      phases: [
        { phase: 1, type: 'SWISS', rounds: 6, mode: 'BO1' },
        { phase: 2, type: 'SINGLE_ELIM', rounds: 3, mode: 'BO3' },
      ],
    })
    renderDetail('ext-zeta')
    await waitFor(() => expect(tileOf('Top cut').textContent).toContain('eligible entries'))
    const cut = tileOf('Top cut')
    expect(cut.textContent).toContain('of 5 eligible entries')
  })

  it('matchups list every opponent and link to the matrix', async () => {
    await seed()
    renderDetail('ext-zeta')
    const tile = await waitFor(() => headingTile('Matchups'))
    await waitFor(() => expect(tile.textContent).toContain('Gamma Toolbox'))
    const row = within(tile).getByText('Gamma Toolbox').closest('li') as HTMLElement
    expect(row.textContent).toContain('67%')
    expect(row.textContent).toContain('2-1-0')
    expect(row.textContent).toContain('n = 3')
    expect(within(tile).getByRole('link', { name: 'Gamma Toolbox' }).getAttribute('href')).toBe('/meta/archetypes/ext-gamma')
    expect(within(tile).getByRole('link', { name: 'Open matrix' }).getAttribute('href')).toBe('/meta/matchups')
  })

  it('mirror matches are disclosed, counted only with the switch, and shown as matches without an interval', async () => {
    await seed()
    await metaDb.pairings.bulkPut([pairing(T1, 4, 4, 5, 'player1Win'), pairing(T2, 1, 1, 2, 'tie')])
    renderDetail('ext-zeta')
    const tile = await waitFor(() => headingTile('Win rate (valid pairing record)'))
    await waitFor(() => expect(tile.textContent).toContain('67%'))
    expect(tile.textContent).toContain('2 mirror matches not counted')
    expect(tile.textContent).toContain('2-1-0 · n = 3')

    const matchups = headingTile('Matchups')
    const mirror = within(matchups).getByText(/Mirror/).closest('li') as HTMLElement
    expect(mirror.textContent).toContain('Mirror · 2 matches · no interval')
    expect(mirror.textContent).not.toContain('n = 4')

    fireEvent.click(within(tile).getByRole('switch', { name: 'Include mirrors' }))
    await waitFor(() => expect(tile.textContent).toContain('Includes 2 mirror matches; the interval uses non-mirror matches only'))
    // The sample is matches: 3 non-mirror + 2 mirror; the mirror cell's own W-L-T never form a record.
    expect(tile.textContent).toContain('2-1-0 non-mirror · n = 5')
    expect(tile.textContent).not.toContain('3-2-2')
    expect(tile.textContent).not.toContain('67%')
    expect(localStorage.getItem('lgs.meta.matrix.mirrors')).toBe('true')
  })

  it('reads the stored mirrors preference', async () => {
    await seed()
    await metaDb.pairings.bulkPut([pairing(T1, 4, 4, 5, 'player1Win'), pairing(T2, 1, 1, 2, 'tie')])
    localStorage.setItem('lgs.meta.matrix.mirrors', 'true')
    renderDetail('ext-zeta')
    const tile = await waitFor(() => headingTile('Win rate (valid pairing record)'))
    await waitFor(() => expect(tile.textContent).toContain('2-1-0 non-mirror · n = 5'))
    const toggle = within(tile).getByRole('switch', { name: 'Include mirrors' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)
    expect(localStorage.getItem('lgs.meta.matrix.mirrors')).toBe('false')
    await waitFor(() => expect(tile.textContent).toContain('2 mirror matches not counted'))
  })

  it('trend tile shows the last four weeks and links to trends', async () => {
    await seed()
    renderDetail('ext-zeta')
    const tile = await waitFor(() => headingTile('Meta share trend'))
    await waitFor(() => expect(tile.textContent).toContain('Week of Nov 23'))
    expect(within(tile).getAllByRole('listitem')).toHaveLength(4)
    const row = within(tile).getByText(/Week of Nov 23/).closest('li') as HTMLElement
    expect(row.textContent).toContain('50.0%')
    expect(row.textContent).toContain('10 of 20 entries')
    const empty = within(tile).getByText(/Week of Nov 9/).closest('li') as HTMLElement
    expect(empty.textContent).toContain('No data')
    expect(within(tile).getByRole('link', { name: 'See trends' }).getAttribute('href')).toBe('/meta/trends')
  })

  it('decklists listed and expandable with Copy list', async () => {
    await seed()
    const write = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true })
    renderDetail('ext-zeta')
    const tile = await waitFor(() => headingTile('Decklists (3)'))
    const rows = await within(tile).findAllByRole('button', { name: /Fictional Cup/ })
    expect(rows.map(r => r.textContent)).toEqual([
      expect.stringContaining('Fictional Cup 1 · Nov 26'),
      expect.stringContaining('Fictional Cup 1 · Nov 26'),
      expect.stringContaining('Fictional Cup 2 · Nov 25'),
    ])
    // Placing and the labeled official record sit on their own wrapping line, never on a truncated title.
    expect(rows[0].textContent).toContain('1st · Official record 3-3-0')
    expect(rows[1].textContent).toContain('3rd · Official record 5-1-0')
    expect(rows[2].textContent).toContain('1st · Official record 3-3-0')
    expect(rows[1].querySelector('.truncate')).toBeNull()
    expect(rows[1].getAttribute('aria-expanded')).toBe('false')
    expect(rows[1].className).toMatch(/min-h-1[01]/)

    fireEvent.click(rows[1])
    expect(rows[1].getAttribute('aria-expanded')).toBe('true')
    expect(within(tile).getByText('4 Fictional Mon')).toBeTruthy()
    fireEvent.click(within(tile).getByRole('button', { name: 'Copy list' }))
    await waitFor(() => expect(write).toHaveBeenCalledWith(decklistText(LIST)))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Decklist copied'))

    fireEvent.click(rows[1])
    expect(within(tile).queryByRole('button', { name: 'Copy list' })).toBeNull()
  })

  it('Show more after 20', async () => {
    await metaDb.tournaments.put(T1)
    const players = Array.from({ length: 25 }, (_, i) => i + 1)
    await metaDb.standings.bulkPut(players.map(n => standing(T1, n, 'ext-zeta')))
    await metaDb.decklists.bulkPut(players.map(n => listOf(T1, `player-${String(n).padStart(2, '0')}`)))
    renderDetail('ext-zeta')
    const tile = await waitFor(() => headingTile('Decklists (25)'))
    await within(tile).findByRole('button', { name: 'Show more' })
    expect(within(tile).getAllByRole('button', { name: /Fictional Cup 1/ })).toHaveLength(20)
    fireEvent.click(within(tile).getByRole('button', { name: 'Show more' }))
    expect(within(tile).getAllByRole('button', { name: /Fictional Cup 1/ })).toHaveLength(25)
    expect(within(tile).queryByRole('button', { name: 'Show more' })).toBeNull()
  })

  it('opening another archetype from a matchup resets the decklist list', async () => {
    await metaDb.tournaments.put(T1)
    const zeta = Array.from({ length: 25 }, (_, i) => i + 1)
    const gamma = Array.from({ length: 25 }, (_, i) => i + 26)
    await metaDb.standings.bulkPut([...zeta.map(n => standing(T1, n, 'ext-zeta')), ...gamma.map(n => standing(T1, n, 'ext-gamma'))])
    await metaDb.decklists.bulkPut([...zeta, ...gamma].map(n => listOf(T1, `player-${String(n).padStart(2, '0')}`)))
    await metaDb.pairings.put(pairing(T1, 1, 1, 26, 'player1Win'))
    renderDetail('ext-zeta')
    const tile = await waitFor(() => headingTile('Decklists (25)'))
    fireEvent.click(await within(tile).findByRole('button', { name: 'Show more' }))
    expect(within(tile).getAllByRole('button', { name: /Fictional Cup 1/ })).toHaveLength(25)

    fireEvent.click(within(headingTile('Matchups')).getByRole('link', { name: 'Gamma Toolbox' }))
    const next = await waitFor(() => headingTile('Decklists (25)'))
    await waitFor(() => expect(within(headingTile('Gamma Toolbox')).getByText('Meta share')).toBeTruthy())
    expect(within(next).getAllByRole('button', { name: /Fictional Cup 1/ })).toHaveLength(20)
    expect(within(next).getByRole('button', { name: 'Show more' })).toBeTruthy()
  })

  it('tournaments without decklists counted with a link, nothing enqueued', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const noLists = { ...held(playTournament(1, 4)), hasDecklists: true }
    await metaDb.tournaments.bulkPut([T1, noLists])
    await metaDb.standings.bulkPut([...tenStandings(T1), ...tenStandings(noLists)])
    await metaDb.decklists.put(listOf(T1, 'player-01'))
    const jobsBefore = await metaDb.syncJobs.count()
    renderDetail('ext-zeta')
    const tile = await waitFor(() => headingTile('Decklists (1)'))
    const note = await within(tile).findByText('Decklists not downloaded for 1 tournament')
    expect(note).toBeTruthy()
    expect(within(tile).getByRole('link', { name: 'Open tournaments' }).getAttribute('href')).toBe('/meta/tournaments')
    expect(await metaDb.syncJobs.count()).toBe(jobsBefore)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('a tournament lacking lists where the archetype has no entry is not counted', async () => {
    const other = { ...held(playTournament(1, 4)), hasDecklists: true }
    await metaDb.tournaments.bulkPut([T1, other])
    await metaDb.standings.bulkPut([
      ...tenStandings(T1),
      ...Array.from({ length: 10 }, (_, i) => standing(other, i + 1, 'ext-gamma')),
    ])
    await metaDb.decklists.put(listOf(T1, 'player-01'))
    renderDetail('ext-zeta')
    const tile = await waitFor(() => headingTile('Decklists (1)'))
    expect(tile.textContent).not.toContain('not downloaded')
  })

  it('cached lists with no standing are mentioned, not silently dropped', async () => {
    await seed()
    await metaDb.decklists.bulkPut([listOf(T1, 'player-77'), listOf(T2, 'player-78')])
    renderDetail('ext-zeta')
    const tile = await waitFor(() => headingTile('Decklists (3)'))
    expect(await within(tile).findByText('2 cached lists in the selected tournaments have no standing, so they belong to no archetype')).toBeTruthy()
  })

  it('one cached list without a standing reads in the singular', async () => {
    await seed()
    await metaDb.decklists.put(listOf(T1, 'player-77'))
    renderDetail('ext-zeta')
    const tile = await waitFor(() => headingTile('Decklists (3)'))
    expect(await within(tile).findByText('1 cached list in the selected tournaments has no standing, so it belongs to no archetype')).toBeTruthy()
  })

  it('a tournament whose source has no decklists is not counted as not downloaded', async () => {
    const none = { ...held(playTournament(1, 4)), hasDecklists: false }
    await metaDb.tournaments.bulkPut([T1, none])
    await metaDb.standings.bulkPut([...tenStandings(T1), ...tenStandings(none)])
    await metaDb.decklists.put(listOf(T1, 'player-01'))
    renderDetail('ext-zeta')
    const tile = await waitFor(() => headingTile('Decklists (1)'))
    expect(tile.textContent).not.toContain('not downloaded')
  })

  it('unknown id shows Archetype not found', async () => {
    await seed()
    renderDetail('no-such-archetype')
    expect(await screen.findByText('Archetype not found')).toBeTruthy()
    expect(screen.queryByText('No data')).toBeNull()
  })

  it('catalog archetype without data shows No data, never 0%', async () => {
    await seed()
    await db.archetypes.put({ id: 'omega', name: 'Omega Wall', icons: [], source: 'custom', updatedAt: NOW.toISOString() })
    renderDetail('omega')
    const hero = await waitFor(() => headingTile('Omega Wall'))
    expect(hero.textContent).toContain('No data')
    expect(tileOf('Official record').textContent).toContain('No data')
    expect(tileOf('Top cut').textContent).toContain('No data')
    const rate = headingTile('Win rate (valid pairing record)')
    expect(rate.textContent).toContain('No data')
    expect(headingTile('Decklists (0)').textContent).toContain('No data')
    expect(screen.queryByText('Archetype not found')).toBeNull()
    expect(document.body.textContent).not.toMatch(/\b0(\.0)?%/)
  })

  it("ids with ':' and '/' decode", async () => {
    await seed()
    const id = 'custom:red/blue'
    const at = NOW.toISOString()
    await db.archetypes.put({ id, name: 'Red Blue', icons: [], source: 'custom', updatedAt: at })
    await db.archetypeMappings.put({ id: 'limitless-play:ext-zeta', provider: 'limitless-play', externalId: 'ext-zeta', archetypeId: id, mappedBy: 'user', createdAt: at, updatedAt: at })
    renderDetail(id)
    const hero = await waitFor(() => headingTile('Red Blue'))
    await waitFor(() => expect(hero.textContent).toContain('50.0%'))
    expect(screen.queryByText('Archetype not found')).toBeNull()
  })

  it('opens the filter sheet', async () => {
    await seed()
    renderDetail('ext-zeta')
    const hero = await waitFor(() => headingTile('Zeta Box'))
    const filters = within(hero).getByRole('button', { name: 'Filters' })
    expect(filters.className).toMatch(/min-h-1[01]/)
    fireEvent.click(filters)
    expect(await screen.findByRole('dialog')).toBeTruthy()
  })
})

describe('Archetype detail on desktop', () => {
  it('desktop layout', async () => {
    desktop = true
    await seed()
    renderDetail('ext-zeta')
    const hero = await waitFor(() => headingTile('Zeta Box'))
    await waitFor(() => expect(hero.textContent).toContain('50.0%'))
    expect(screen.getByRole('button', { name: 'All filters' })).toBeTruthy()
    expect(tileOf('Official record').textContent).toContain('32-28-0')
    expect(headingTile('Win rate (valid pairing record)').textContent).toContain('67%')
    expect(headingTile('Matchups').textContent).toContain('Gamma Toolbox')
    expect(headingTile('Meta share trend').textContent).toContain('Week of Nov 23')
    expect(headingTile('Decklists (3)')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Archetype figures' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Matchups and decklists' })).toBeTruthy()
  })
})

describe('ArchetypeShareList', () => {
  const share = metaShare({
    tournaments: [T1],
    standings: tenStandings(T1),
    aggregates: [],
    resolve: (_provider, externalId) => externalId,
    now: NOW,
  })

  it.each(['list', 'table'] as const)('rows link to the archetype page (%s)', async variant => {
    render(
      <MemoryRouter>
        <ArchetypeShareList share={share} variant={variant} />
      </MemoryRouter>,
    )
    const link = await screen.findByRole('link', { name: /Zeta Box/ })
    expect(link.getAttribute('href')).toBe('/meta/archetypes/ext-zeta')
    expect(link.className).toMatch(/min-h-1[01]/)
    expect(screen.getAllByRole('link')).toHaveLength(3)
  })
})

describe('links on a phone', () => {
  it('matchup names are underlined without hover', async () => {
    await seed()
    renderDetail('ext-zeta')
    const matchups = await waitFor(() => headingTile('Matchups'))
    const link = await within(matchups).findByRole('link', { name: 'Gamma Toolbox' })
    expect(link.className.split(' ')).toContain('underline')
  })
})

