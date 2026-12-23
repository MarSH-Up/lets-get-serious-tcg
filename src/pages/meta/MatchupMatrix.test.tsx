// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import { ensurePeriodSeed } from '@/meta/periods'
import { NOW, held, pairing, playTournament, seedArchetypeMappings, tenStandings } from '@/meta/__fixtures__/metaRows'
import { sampleSnapshot } from '@/meta/__fixtures__/snapshot'
import type { MetaTournament } from '@/meta/types'
import type { MetaSnapshot } from '@/types'
import { MATRIX_MIRRORS_KEY, MATRIX_TOPN_KEY, MatchupMatrix } from './MatchupMatrix'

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
  await Promise.all([db.archetypes.clear(), db.archetypeMappings.clear(), db.competitivePeriods.clear(), db.metaSnapshots.clear()])
  await ensurePeriodSeed()
  await seedArchetypeMappings()
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const T1 = held(playTournament(0, 3))
const T2 = held(playTournament(1, 4))

/**
 * player-01..05 pilot ext-zeta (Zeta Box), 06..08 ext-gamma (Gamma Toolbox), 09..10 ext-alpha (Alpha Control).
 * Zeta vs Gamma: 3 wins, 1 loss, 1 tie (n = 5). Zeta vs Alpha: 1 win. Zeta mirror: 3 decided and 1 tied
 * (4 matches). Gamma vs Alpha: no match. A bye and a double loss are excluded: 10 valid of 12 pairings.
 * Every standing is recorded 3-3-0, which no pairing figure reproduces.
 */
async function seedMatrix(extra: MetaTournament[] = []): Promise<void> {
  const tournaments = [T1, T2, ...extra]
  await metaDb.tournaments.bulkPut(tournaments)
  await metaDb.standings.bulkPut(tournaments.flatMap(t => tenStandings(t)))
  await metaDb.pairings.bulkPut([
    pairing(T1, 1, 1, 6, 'player1Win'),
    pairing(T1, 1, 2, 7, 'player1Win'),
    pairing(T1, 1, 3, 8, 'tie'),
    pairing(T1, 2, 1, 2, 'player1Win'),
    pairing(T1, 2, 3, 4, 'player1Win'),
    pairing(T1, 3, 1, 9, 'player1Win'),
    pairing(T1, 4, 5, null, 'bye'),
    pairing(T1, 4, 6, 7, 'doubleLoss'),
    pairing(T2, 1, 6, 1, 'player2Win'),
    pairing(T2, 1, 7, 2, 'player1Win'),
    pairing(T2, 2, 4, 5, 'tie'),
    pairing(T2, 2, 3, 2, 'player2Win'),
  ])
}

const DAMAGED: Array<[string, Record<string, unknown>]> = [
  ['only id, name and createdAt', { id: 'bad', name: 'Bad', createdAt: '2026-11-28T12:00:00.000Z' }],
  ['a cell without W', { ...sampleSnapshot({ id: 'bad', name: 'Bad' }), matchupCells: [{ a: 'dragapult-ex', b: 'charizard-ex', L: 4, T: 0, n: 8 }] }],
]

function renderMatrix(path = '/meta/matchups') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/meta/matchups" element={<MatchupMatrix />} />
      </Routes>
    </MemoryRouter>,
  )
}

async function findGrid(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: 'Matchup grid' })
}

function tileOf(title: string): HTMLElement {
  const tile = screen.getByRole('heading', { name: title }).closest('[data-size]')
  if (!tile) throw new Error(`no tile for ${title}`)
  return tile as HTMLElement
}

function bodyRows(grid: HTMLElement): number {
  return within(grid).getAllByRole('row').length - 1
}

describe('MatchupMatrix (mobile)', () => {
  it('cells show rate, record and n with denominators', async () => {
    await seedMatrix()
    renderMatrix()
    const grid = await findGrid()
    const cell = within(grid).getByRole('button', { name: 'Zeta Box vs Gamma Toolbox: 60%, n = 5' })
    expect(cell.textContent).toContain('60%')
    expect(cell.textContent).toContain('n = 5')
    expect(cell.className).toMatch(/min-h-10/)

    const list = tileOf('Matchups of Zeta Box')
    const gamma = within(list).getByRole('link', { name: 'Gamma Toolbox' }).closest('li') as HTMLElement
    for (const text of ['60%', '3-1-1', 'n = 5', 'Tie rate 20%', 'Small sample']) expect(gamma.textContent).toContain(text)
    expect(within(list).getByRole('link', { name: 'Gamma Toolbox' }).getAttribute('href')).toBe('/meta/archetypes/ext-gamma')
    // Always underlined: a phone has no hover.
    expect(within(list).getByRole('link', { name: 'Gamma Toolbox' }).className.split(' ')).toContain('underline')
    const alpha = within(list).getByRole('link', { name: 'Alpha Control' }).closest('li') as HTMLElement
    for (const text of ['100%', '1-0-0', 'n = 1', 'Small sample']) expect(alpha.textContent).toContain(text)
    expect(alpha.textContent).not.toContain('Tie rate')
    expect(within(list).getByText('Mirror · 4 matches · no interval')).toBeTruthy()
  })

  it('n = 0 shows No data, never 0%', async () => {
    await seedMatrix()
    renderMatrix()
    const grid = await findGrid()
    const empty = within(grid).getByRole('button', { name: 'Gamma Toolbox vs Alpha Control: No data' })
    expect(empty.textContent).toBe('No data')
    fireEvent.click(empty)
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText('No data')).toBeTruthy()
    expect(sheet.textContent).not.toMatch(/\b0%/)
  })

  it('mirror cell shows matches, rate and no interval', async () => {
    await seedMatrix()
    renderMatrix()
    const grid = await findGrid()
    fireEvent.click(within(grid).getByRole('button', { name: 'Zeta Box mirror: 38%, n = 4' }))
    const sheet = await screen.findByRole('dialog')
    expect(sheet.textContent).toContain('4 matches')
    expect(sheet.textContent).toContain('38%')
    expect(sheet.textContent).not.toMatch(/interval/i)
  })

  it('a cell opens its sheet with the interval caveat, the reverse cell and the tie line', async () => {
    await seedMatrix()
    renderMatrix()
    const grid = await findGrid()
    fireEvent.click(within(grid).getByRole('button', { name: 'Zeta Box vs Gamma Toolbox: 60%, n = 5' }))
    const sheet = await screen.findByRole('dialog')
    for (const text of [
      'Zeta Box vs Gamma Toolbox',
      '3-1-1',
      'n = 5',
      '60%',
      'descriptive, assumes independent matches',
      'Tie rate 20%',
      'Gamma Toolbox vs Zeta Box',
      '1-3-1',
      'With ties, both sides can sit below 50%',
    ]) {
      expect(sheet.textContent).toContain(text)
    }
    expect(sheet.textContent).toMatch(/Wilson interval \d+% to \d+%/)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('official record never appears in the matrix', async () => {
    await seedMatrix()
    renderMatrix()
    const grid = await findGrid()
    expect(document.body.textContent).not.toMatch(/official record/i)
    expect(document.body.textContent).not.toContain('3-3-0')
    fireEvent.click(within(grid).getByRole('button', { name: 'Zeta Box vs Gamma Toolbox: 60%, n = 5' }))
    const sheet = await screen.findByRole('dialog')
    expect(sheet.textContent).not.toMatch(/official record/i)
  })

  it('coverage tile and exclusions sheet list every count', async () => {
    await seedMatrix()
    renderMatrix()
    await findGrid()
    const tile = screen.getByRole('button', { name: 'Valid pairing record' })
    expect(tile.textContent).toContain('Based on 2 of 2 matching tournaments')
    expect(tile.textContent).toContain('10 valid of 12 pairings')
    expect(tile.textContent).not.toContain('Provisional')
    fireEvent.click(tile)
    const sheet = await screen.findByRole('dialog')
    const expected: Record<string, string> = {
      Byes: '1',
      'Double losses': '1',
      'Unknown outcomes': '0',
      'Pairings with an unclassified player': '0',
      'Pairings in multideck events': '0',
      'Pairings outside the phase': '0',
      'Aggregate mirror rows': '0',
      'Unmapped aggregate rows': '0',
      'Duplicate aggregate rows': '0',
      'Aggregate rows without phase': '0',
    }
    for (const [label, count] of Object.entries(expected)) {
      const row = within(sheet).getByText(label).closest('li') as HTMLElement
      expect(row.textContent).toBe(`${label}${count}`)
    }
  })

  it('provisional badge when a tournament is live', async () => {
    const live = held(playTournament(2, 0, { date: new Date(NOW.getTime() - 2 * 3_600_000).toISOString() }))
    await seedMatrix([live])
    renderMatrix('/meta/matchups?status=live,completed')
    await findGrid()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Valid pairing record' }).textContent).toContain('Provisional'))
  })

  it('include mirrors switch updates Overall and is remembered', async () => {
    await seedMatrix()
    const view = renderMatrix()
    await findGrid()
    const overall = tileOf('Overall')
    expect(overall.textContent).toContain('67%')
    expect(overall.textContent).toContain('4-1-1 · n = 6')
    expect(overall.textContent).not.toContain('Includes')
    expect(within(overall).getByText('4-1-1 · n = 6')).toBeTruthy()
    expect(within(overall).getByText('4 mirror matches not counted')).toBeTruthy()
    const toggle = within(overall).getByRole('switch', { name: 'Include mirrors' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(toggle.className).toMatch(/min-h-10/)

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(overall.textContent).toContain('50%')
    expect(overall.textContent).toContain('Includes 4 mirror matches; the interval uses non-mirror matches only')
    expect(within(overall).getByText('4-1-1 non-mirror · n = 10')).toBeTruthy()
    expect(overall.textContent).not.toContain('3-3-2')
    expect(localStorage.getItem(MATRIX_MIRRORS_KEY)).toBe('true')

    view.unmount()
    renderMatrix()
    await findGrid()
    expect(within(tileOf('Overall')).getByRole('switch', { name: 'Include mirrors' }).getAttribute('aria-checked')).toBe('true')
  })

  it('the row picker switches the archetype shown in Matchups and Overall', async () => {
    await seedMatrix()
    renderMatrix()
    await findGrid()
    const picker = screen.getByRole('group', { name: 'Archetype' })
    const chip = within(picker).getByRole('button', { name: 'Gamma Toolbox' })
    expect(chip.className).toMatch(/min-h-10/)
    fireEvent.click(chip)
    const list = tileOf('Matchups of Gamma Toolbox')
    const zeta = within(list).getByRole('link', { name: 'Zeta Box' }).closest('li') as HTMLElement
    for (const text of ['1-3-1', 'n = 5', '20%']) expect(zeta.textContent).toContain(text)
    expect(within(list).getByText('Mirror · No data')).toBeTruthy()
  })

  it('an archetype without a mirror cell prints no mirror line, on or off', async () => {
    await seedMatrix()
    renderMatrix()
    await findGrid()
    fireEvent.click(within(screen.getByRole('group', { name: 'Archetype' })).getByRole('button', { name: 'Gamma Toolbox' }))
    const overall = tileOf('Overall')
    expect(within(overall).getByText('1-3-1 · n = 5')).toBeTruthy()
    expect(within(overall).queryByText(/mirror match/i)).toBeNull()
    fireEvent.click(within(overall).getByRole('switch', { name: 'Include mirrors' }))
    expect(within(overall).getByText('1-3-1 · n = 5')).toBeTruthy()
    expect(within(overall).queryByText(/mirror match/i)).toBeNull()
  })

  it('one mirror match reads in the singular', async () => {
    await db.metaSnapshots.put(
      sampleSnapshot({
        matchupCells: [
          { a: 'dragapult-ex', b: 'gardevoir-ex', W: 2, L: 1, T: 0, n: 3 },
          { a: 'gardevoir-ex', b: 'dragapult-ex', W: 1, L: 2, T: 0, n: 3 },
          { a: 'dragapult-ex', b: 'dragapult-ex', W: 1, L: 1, T: 0, n: 1 },
        ],
      }),
    )
    renderMatrix('/meta/matchups?snapshot=snap-1')
    await findGrid()
    const overall = tileOf('Overall')
    expect(within(overall).getByText('1 mirror match not counted')).toBeTruthy()
    fireEvent.click(within(overall).getByRole('switch', { name: 'Include mirrors' }))
    expect(within(overall).getByText('2-1-0 non-mirror · n = 4')).toBeTruthy()
    expect(within(overall).getByText('Includes 1 mirror match; the interval uses non-mirror matches only')).toBeTruthy()
  })

  describe('top N chips', () => {
    const ids = Array.from({ length: 14 }, (_, i) => `arch-${String(i + 1).padStart(2, '0')}`)
    const snapshot = () =>
      sampleSnapshot({
        archetypes: ids.map((archetypeId, i) => ({
          archetypeId,
          nameAtTime: `Deck ${i + 1}`,
          iconsAtTime: [],
          entries: 100 - i,
          record: { wins: 0, losses: 0, ties: 0 },
          officialRecordEntries: 100 - i,
        })),
        matchupCells: [
          { a: 'arch-01', b: 'arch-02', W: 1, L: 0, T: 0, n: 1 },
          { a: 'arch-02', b: 'arch-01', W: 0, L: 1, T: 0, n: 1 },
        ],
      })

    it('limit the grid', async () => {
      await db.metaSnapshots.put(snapshot())
      renderMatrix('/meta/matchups?snapshot=snap-1')
      const grid = await findGrid()
      expect(bodyRows(grid)).toBe(8)
      const chips = screen.getByRole('group', { name: 'Archetypes in grid' })
      expect(within(chips).getByRole('button', { name: '8' }).getAttribute('aria-pressed')).toBe('true')
      fireEvent.click(within(chips).getByRole('button', { name: '12' }))
      expect(bodyRows(grid)).toBe(12)
      fireEvent.click(within(chips).getByRole('button', { name: 'All' }))
      expect(bodyRows(grid)).toBe(14)
    })

    it('are remembered', async () => {
      await db.metaSnapshots.put(snapshot())
      const view = renderMatrix('/meta/matchups?snapshot=snap-1')
      await findGrid()
      fireEvent.click(within(screen.getByRole('group', { name: 'Archetypes in grid' })).getByRole('button', { name: '12' }))
      expect(localStorage.getItem(MATRIX_TOPN_KEY)).toBe('12')
      view.unmount()
      renderMatrix('/meta/matchups?snapshot=snap-1')
      const grid = await findGrid()
      expect(bodyRows(grid)).toBe(12)
      expect(within(screen.getByRole('group', { name: 'Archetypes in grid' })).getByRole('button', { name: '12' }).getAttribute('aria-pressed')).toBe('true')
    })
  })

  it('matrix never enqueues downloads', async () => {
    await seedMatrix()
    const before = await metaDb.syncJobs.count()
    renderMatrix()
    const grid = await findGrid()
    fireEvent.click(within(grid).getByRole('button', { name: 'Zeta Box vs Gamma Toolbox: 60%, n = 5' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(await metaDb.syncJobs.count()).toBe(before)
    expect(await metaDb.discoveryRuns.count()).toBe(0)
  })

  it('missing pairing data links to the downloads instead of downloading', async () => {
    await metaDb.tournaments.bulkPut([playTournament(0, 3)])
    renderMatrix()
    const notice = await screen.findByText(/no pairing data yet/i)
    const links = within(notice.closest('p') as HTMLElement).getAllByRole('link')
    expect(links.map(l => l.getAttribute('href'))).toEqual(['/meta/tournaments', '/meta'])
    expect(screen.queryByRole('region', { name: 'Matchup grid' })).toBeNull()
    expect(await metaDb.syncJobs.count()).toBe(0)
  })

  it('the matchups list ends with the opponents that have no data', async () => {
    await seedMatrix()
    renderMatrix()
    await findGrid()
    const list = tileOf('Matchups of Zeta Box')
    const items = within(list).getAllByRole('listitem')
    expect(items.map(li => li.textContent)).toHaveLength(3)
    fireEvent.click(within(screen.getByRole('group', { name: 'Archetype' })).getByRole('button', { name: 'Alpha Control' }))
    const alpha = tileOf('Matchups of Alpha Control')
    const gamma = within(alpha).getByRole('link', { name: 'Gamma Toolbox' }).closest('li') as HTMLElement
    expect(gamma.textContent).toContain('No data')
    expect(gamma.textContent).not.toContain('0%')
    const rows = within(alpha).getAllByRole('listitem')
    expect(rows[0].textContent).toContain('Zeta Box')
    expect(rows.slice(1)).toContain(gamma)
    expect(within(alpha).getByText('Mirror · No data')).toBeTruthy()
  })

  it('the grid scrolls both ways with sticky headers, on both layouts', async () => {
    await seedMatrix()
    const view = renderMatrix()
    const check = async () => {
      const grid = await findGrid()
      expect(grid.className).toContain('max-h-[70vh]')
      expect(grid.className).toContain('overflow-auto')
      const [corner, ...columns] = within(grid).getAllByRole('columnheader')
      expect(corner.className).toMatch(/sticky/)
      expect(corner.className).toContain('top-0')
      expect(corner.className).toContain('left-0')
      expect(corner.className).toContain('bg-card')
      for (const col of columns) {
        expect(col.className).toContain('sticky')
        expect(col.className).toContain('top-0')
        expect(col.className).toContain('bg-card')
      }
      for (const row of within(grid).getAllByRole('rowheader')) {
        expect(row.className).toContain('sticky')
        expect(row.className).toContain('left-0')
      }
    }
    await check()
    view.unmount()
    desktop = true
    renderMatrix()
    await check()
  })

  it('the cell sheet states its coverage with the same wording as the tile', async () => {
    await seedMatrix()
    renderMatrix()
    const grid = await findGrid()
    fireEvent.click(within(grid).getByRole('button', { name: 'Zeta Box vs Gamma Toolbox: 60%, n = 5' }))
    const sheet = await screen.findByRole('dialog')
    expect(sheet.textContent).toContain('Based on 2 of 2 matching tournaments')
    expect(sheet.textContent).not.toContain('Pairing data for')
  })

  it('pairings with nobody classified say so instead of asking for downloads', async () => {
    await metaDb.tournaments.bulkPut([T1])
    await metaDb.standings.bulkPut(tenStandings(T1).map(s => ({ ...s, archetype: null })))
    await metaDb.pairings.bulkPut([pairing(T1, 1, 1, 6, 'player1Win'), pairing(T1, 1, 2, 7, 'player1Win')])
    renderMatrix()
    const notice = await screen.findByText(/not classified/i)
    expect(notice.textContent).not.toMatch(/download/i)
    expect(notice.textContent).not.toMatch(/no pairing data yet/i)
    expect(within(notice.closest('p') as HTMLElement).getByRole('link').getAttribute('href')).toBe('/meta/tournaments')
  })

  it('a mix of exclusions points to the breakdown, not to the mapping', async () => {
    await metaDb.tournaments.bulkPut([T1])
    await metaDb.standings.bulkPut(tenStandings(T1).map(st => ({ ...st, archetype: null })))
    await metaDb.pairings.bulkPut([pairing(T1, 1, 1, 6, 'player1Win'), pairing(T1, 1, 5, null, 'bye')])
    renderMatrix()
    const notice = await screen.findByText(/every pairing was left out/i)
    expect(notice.textContent).toContain('Valid pairing record')
    expect(notice.textContent).not.toMatch(/map/i)
    expect(within(notice.closest('p') as HTMLElement).queryByRole('link')).toBeNull()
  })

  describe('snapshot mode', () => {
    it('renders frozen names and ignores live data', async () => {
      await db.metaSnapshots.put(sampleSnapshot())
      await db.archetypes.put({ id: 'dragapult-ex', name: 'Renamed Live', icons: [], source: 'custom', updatedAt: NOW.toISOString() })
      await seedMatrix()
      renderMatrix('/meta/matchups?snapshot=snap-1')
      const grid = await findGrid()
      expect(screen.getByText('Snapshot · Sample snapshot · saved 2026-11-29')).toBeTruthy()
      const { dataRange } = sampleSnapshot()
      expect(document.body.textContent).toContain(`${dataRange.from} to ${dataRange.to}`)
      expect(document.body.textContent).toContain(`First event ${dataRange.firstEvent?.slice(0, 10)}`)
      expect(document.body.textContent).not.toContain('Last 30 days')
      expect(within(grid).getByRole('button', { name: 'Dragapult ex vs Gardevoir ex: 60%, n = 20' })).toBeTruthy()
      expect(document.body.textContent).not.toContain('Renamed Live')
      expect(document.body.textContent).not.toContain('Zeta Box')
      const tile = screen.getByRole('button', { name: 'Valid pairing record' })
      expect(tile.textContent).toContain('Based on 3 of 4 matching tournaments')
      expect(tile.textContent).toContain('32 valid of 38 pairings')
      expect(screen.queryByRole('button', { name: 'Filters' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'All filters' })).toBeNull()
      fireEvent.click(tile)
      const sheet = await screen.findByRole('dialog')
      expect(within(sheet).getByText('Byes').closest('li')?.textContent).toBe('Byes2')
      expect(within(sheet).getByText('Pairings with an unclassified player').closest('li')?.textContent).toBe('Pairings with an unclassified player3')
    })

    it('reads the prefixed exclusion keys and the stored aggregate matches of a saved snapshot', async () => {
      const base = sampleSnapshot()
      await db.metaSnapshots.put(
        sampleSnapshot({
          coverage: {
            ...base.coverage,
            aggregateMatches: 14,
            exclusions: { 'pairing.bye': 2, 'pairing.doubleLoss': 5, 'aggregate.mirror': 7, 'aggregate.phaseUnknown': 1, 'share.unclassified': 9 },
          },
        }),
      )
      renderMatrix('/meta/matchups?snapshot=snap-1')
      await findGrid()
      const tile = screen.getByRole('button', { name: 'Valid pairing record' })
      expect(tile.textContent).toContain('+ 14 aggregate matches')
      fireEvent.click(tile)
      const sheet = await screen.findByRole('dialog')
      const count = (label: string) => within(sheet).getByText(label).closest('li')?.textContent
      expect(count('Byes')).toBe('Byes2')
      expect(count('Double losses')).toBe('Double losses5')
      expect(count('Aggregate mirror rows')).toBe('Aggregate mirror rows7')
      expect(count('Aggregate rows without phase')).toBe('Aggregate rows without phase1')
      expect(count('Pairings with an unclassified player')).toBe('Pairings with an unclassified player0')
    })

    it('hides the aggregate line when the snapshot did not store it', async () => {
      await db.metaSnapshots.put(sampleSnapshot())
      renderMatrix('/meta/matchups?snapshot=snap-1')
      await findGrid()
      expect(screen.getByRole('button', { name: 'Valid pairing record' }).textContent).not.toContain('aggregate matches')
    })

    it.each(DAMAGED)('a stored snapshot that cannot be read (%s) shows the unreadable tile and links to it', async (_label, row) => {
      await db.metaSnapshots.put(row as unknown as MetaSnapshot)
      renderMatrix('/meta/matchups?snapshot=bad')
      const heading = await screen.findByRole('heading', { name: 'This snapshot cannot be read' })
      const tile = heading.closest('[data-size]') as HTMLElement
      expect(within(tile).getByRole('link', { name: 'Open the snapshot' }).getAttribute('href')).toBe('/meta/snapshots/bad')
      expect(screen.queryByText(/NaN/)).toBeNull()
    })

    it('the Overall tile says Small sample by the same rule as the archetype page', async () => {
      const cells = [
        { a: 'dragapult-ex', b: 'charizard-ex', W: 4, L: 4, T: 0, n: 8 },
        { a: 'charizard-ex', b: 'dragapult-ex', W: 4, L: 4, T: 0, n: 8 },
        { a: 'dragapult-ex', b: 'dragapult-ex', W: 1, L: 1, T: 0, n: 1 },
      ]
      await db.metaSnapshots.put(sampleSnapshot({ matchupCells: cells }))
      renderMatrix('/meta/matchups?snapshot=snap-1')
      await findGrid()
      const overall = tileOf('Overall')
      expect(overall.textContent).toContain('4-4-0 · n = 8')
      expect(overall.textContent).toContain('Small sample')
      expect(within(tileOf('Matchups of Dragapult ex')).getByText('Mirror · 1 match · no interval')).toBeTruthy()
    })

    it('the Overall tile has no Small sample label from 10 matches', async () => {
      await db.metaSnapshots.put(sampleSnapshot())
      renderMatrix('/meta/matchups?snapshot=snap-1')
      await findGrid()
      expect(tileOf('Overall').textContent).not.toContain('Small sample')
    })

    it('links back to its snapshot, and opponent names stay inside the snapshot (no link to the live page)', async () => {
      await db.metaSnapshots.put(sampleSnapshot())
      renderMatrix('/meta/matchups?snapshot=snap-1')
      await findGrid()
      expect(screen.getByRole('link', { name: 'Back to the snapshot' }).getAttribute('href')).toBe('/meta/snapshots/snap-1')
      const list = tileOf('Matchups of Dragapult ex')
      expect(within(list).getByText('Gardevoir ex')).toBeTruthy()
      expect(within(list).queryByRole('link')).toBeNull()
    })

    it('an unknown snapshot id says so', async () => {
      renderMatrix('/meta/matchups?snapshot=missing')
      expect(await screen.findByText('Snapshot not found')).toBeTruthy()
      expect(screen.queryByRole('region', { name: 'Matchup grid' })).toBeNull()
    })
  })
})

describe('MatchupMatrix (desktop)', () => {
  it('renders the full grid with the same figures', async () => {
    desktop = true
    await seedMatrix()
    renderMatrix()
    const grid = await findGrid()
    expect(screen.getByRole('button', { name: 'All filters' })).toBeTruthy()
    expect(bodyRows(grid)).toBe(3)
    const cell = within(grid).getByRole('button', { name: 'Zeta Box vs Gamma Toolbox: 60%, n = 5' })
    expect(cell.textContent).toContain('60%')
    expect(cell.textContent).toContain('n = 5')
    expect(within(screen.getByRole('group', { name: 'Archetypes in grid' })).getByRole('button', { name: 'All' })).toBeTruthy()
    expect(within(tileOf('Overall')).getByRole('switch', { name: 'Include mirrors' })).toBeTruthy()
    expect(tileOf('Overall').textContent).toContain('67%')
    expect(screen.getByRole('button', { name: 'Valid pairing record' }).textContent).toContain('10 valid of 12 pairings')
    expect(within(tileOf('Matchups of Zeta Box')).getByText('Mirror · 4 matches · no interval')).toBeTruthy()
  })
})
