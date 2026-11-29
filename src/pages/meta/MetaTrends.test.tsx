// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import { ensurePeriodSeed } from '@/meta/periods'
import { NOW, held, pairing, playTournament, seedArchetypeMappings, standing, tenStandings } from '@/meta/__fixtures__/metaRows'
import { MetaTrends } from './MetaTrends'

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
})

function renderTrends(path = '/meta/trends') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/meta/trends" element={<MetaTrends />} />
      </Routes>
    </MemoryRouter>,
  )
}

/** Week of Nov 23: A (ten entries) and A2 (three entries). Week of Nov 16: B (ten entries). */
const A = held(playTournament(0, 3))
const A2 = held(playTournament(1, 4))
const B = held(playTournament(2, 12))

async function seedWeeks() {
  await metaDb.tournaments.bulkPut([A, A2, B])
  await metaDb.standings.bulkPut([
    ...tenStandings(A),
    standing(A2, 1, 'ext-zeta'),
    standing(A2, 2, 'ext-gamma'),
    standing(A2, 3, 'ext-gamma'),
    ...tenStandings(B),
  ])
  // player-01 pilots ext-zeta, player-06 pilots ext-gamma.
  await metaDb.pairings.bulkPut([pairing(A, 1, 1, 6, 'player1Win'), pairing(A, 2, 6, 1, 'tie')])
}

const tileOf = (heading: string) => screen.getByRole('heading', { name: heading }).closest('[data-size]') as HTMLElement

describe('Meta trends on a phone', () => {
  it('rows show one-decimal shares with entries', async () => {
    await seedWeeks()
    renderTrends()
    const tile = await waitFor(() => tileOf('Meta share by week'))
    await waitFor(() => expect(tile.textContent).toContain('46.2%'))
    const row = within(tile).getByText(/Week of Nov 23/).closest('li') as HTMLElement
    expect(row.textContent).toContain('46.2%')
    expect(row.textContent).toContain('6 of 13 entries')
    expect(row.textContent).toContain('2 tournaments')
    const earlier = within(tile).getByText(/Week of Nov 16/).closest('li') as HTMLElement
    expect(earlier.textContent).toContain('50.0%')
    expect(earlier.textContent).toContain('5 of 10 entries')
    expect(earlier.textContent).toContain('1 tournament')
  })

  it('empty week shows No data', async () => {
    await seedWeeks()
    renderTrends()
    const tile = await waitFor(() => tileOf('Meta share by week'))
    await waitFor(() => expect(tile.textContent).toContain('46.2%'))
    const empty = within(tile).getByText(/Week of Nov 2$/).closest('li') as HTMLElement
    expect(empty.textContent).toContain('No data')
    expect(empty.textContent).not.toContain('0%')
    expect(within(tile).getAllByRole('listitem')).toHaveLength(5)
  })

  it('labels the first week as partial because the window clips it', async () => {
    await seedWeeks()
    renderTrends()
    const tile = await waitFor(() => tileOf('Meta share by week'))
    const first = (await within(tile).findByText(/Week of Oct 26/)).closest('li') as HTMLElement
    expect(first.textContent).toContain('Oct 31 to Nov 1')
  })

  it('shows the win rate by week with its record and sample', async () => {
    await seedWeeks()
    renderTrends()
    const tile = await waitFor(() => tileOf('Win rate by week (valid pairing record)'))
    await waitFor(() => expect(tile.textContent).toContain('50%'))
    const row = within(tile).getByText(/Week of Nov 23/).closest('li') as HTMLElement
    // zeta vs gamma: one win and one tie, from the zeta side.
    expect(row.textContent).toContain('1-0-1')
    expect(row.textContent).toContain('n=2')
    const noPairings = within(tile).getByText(/Week of Nov 16/).closest('li') as HTMLElement
    expect(noPairings.textContent).toContain('No data')
  })

  it('selecting another archetype changes both lists and the link', async () => {
    await seedWeeks()
    renderTrends()
    const tile = await waitFor(() => tileOf('Meta share by week'))
    await waitFor(() => expect(tile.textContent).toContain('46.2%'))
    expect(within(tile).getByRole('link', { name: 'Zeta Box' }).getAttribute('href')).toBe('/meta/archetypes/ext-zeta')

    const chips = screen.getByRole('group', { name: 'Archetype' })
    expect(within(chips).getByRole('button', { name: 'Zeta Box' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(chips).getByRole('button', { name: 'Gamma Toolbox' }))

    await waitFor(() => expect(tile.textContent).toContain('38.5%'))
    expect(within(tile).getByRole('link', { name: 'Gamma Toolbox' }).getAttribute('href')).toBe('/meta/archetypes/ext-gamma')
    expect(within(chips).getByRole('button', { name: 'Gamma Toolbox' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('mirror matches are not counted until the toggle is on, and are disclosed', async () => {
    const T = held(playTournament(0, 3))
    await metaDb.tournaments.put(T)
    await metaDb.standings.bulkPut(tenStandings(T))
    // player-01 and player-02 both pilot ext-zeta; player-06 pilots ext-gamma.
    await metaDb.pairings.bulkPut([pairing(T, 1, 1, 2, 'player1Win'), pairing(T, 2, 1, 6, 'player1Win')])
    renderTrends()
    const tile = await waitFor(() => tileOf('Win rate by week (valid pairing record)'))
    await waitFor(() => expect(tile.textContent).toContain('100%'))
    const row = within(tile).getByText(/Week of Nov 23/).closest('li') as HTMLElement
    expect(row.textContent).toContain('n=1')
    expect(row.textContent).toContain('1 mirror match not counted')

    fireEvent.click(within(tile).getByRole('button', { name: 'Include mirrors' }))
    await waitFor(() => expect(row.textContent).toContain('n=3'))
    expect(row.textContent).toContain('2-1-0')
    expect(row.textContent).not.toContain('not counted')
  })

  it('More opens the full archetype list when there are more than six', async () => {
    const T = held(playTournament(0, 3))
    const ids = Array.from({ length: 8 }, (_, i) => `ext-q${i + 1}`)
    await db.archetypes.bulkPut(ids.map(id => ({ id, name: `Quartz ${id.slice(-1)}`, icons: [], source: 'limitless' as const, updatedAt: NOW.toISOString() })))
    await db.archetypeMappings.bulkPut(
      ids.map(id => ({
        id: `limitless-play:${id}`, provider: 'limitless-play' as const, externalId: id, archetypeId: id,
        mappedBy: 'auto' as const, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
      })),
    )
    await metaDb.tournaments.put(T)
    // Quartz 1 has two entries so the order is stable; the other seven have one.
    await metaDb.standings.bulkPut([standing(T, 1, ids[0]), ...ids.map((id, i) => standing(T, i + 2, id))])
    renderTrends()
    const chips = await waitFor(() => screen.getByRole('group', { name: 'Archetype' }))
    await waitFor(() => expect(within(chips).getAllByRole('button').length).toBeGreaterThan(1))
    expect(within(chips).queryByRole('button', { name: 'Quartz 8' })).toBeNull()

    fireEvent.click(within(chips).getByRole('button', { name: 'More' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: /^Quartz 8/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const after = screen.getByRole('group', { name: 'Archetype' })
    expect(within(after).getByRole('button', { name: 'Quartz 8' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('has a filters button that opens the shared filter sheet', async () => {
    await seedWeeks()
    renderTrends()
    await waitFor(() => tileOf('Meta share by week'))
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.getByText('Changes apply right away. Nothing is deleted, and nothing is downloaded without asking.')).toBeTruthy()
  })

  it('says so when nothing matches, and points to the downloads', async () => {
    renderTrends()
    await screen.findByRole('heading', { name: 'Trends' })
    await waitFor(() => expect(screen.getByText('No data for these filters.')).toBeTruthy())
    expect(screen.getByRole('link', { name: 'Open Meta' }).getAttribute('href')).toBe('/meta')
  })

  it('trends never enqueue downloads', async () => {
    await seedWeeks()
    const jobsBefore = await metaDb.syncJobs.count()
    renderTrends()
    await waitFor(() => tileOf('Meta share by week'))
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    await screen.findByRole('dialog')
    expect(await metaDb.syncJobs.count()).toBe(jobsBefore)
  })
})

describe('Meta trends on desktop', () => {
  it('desktop table', async () => {
    desktop = true
    await seedWeeks()
    renderTrends()
    const share = await screen.findByRole('table', { name: 'Meta share by week' })
    await waitFor(() => expect(within(share).getAllByRole('row').length).toBeGreaterThan(1))
    const head = within(share).getAllByRole('columnheader').map(h => h.textContent)
    expect(head).toEqual(['Archetype', 'Oct 26', 'Nov 2', 'Nov 9', 'Nov 16', 'Nov 23'])
    const zeta = within(share).getByRole('link', { name: 'Zeta Box' }).closest('tr') as HTMLElement
    const cells = within(zeta).getAllByRole('cell').map(c => c.textContent)
    expect(cells[1]).toBe('No data')
    expect(cells[4]).toContain('50.0%')
    expect(cells[5]).toContain('46.2%')
    expect(cells[5]).toContain('6 of 13')

    const rates = screen.getByRole('table', { name: 'Win rate by week (valid pairing record)' })
    const zetaRates = within(rates).getByRole('link', { name: 'Zeta Box' }).closest('tr') as HTMLElement
    const rateCells = within(zetaRates).getAllByRole('cell').map(c => c.textContent)
    expect(rateCells[5]).toContain('50%')
    expect(rateCells[5]).toContain('1-0-1')
    expect(rateCells[5]).toContain('n=2')
    expect(rateCells[4]).toBe('No data')
  })
})
