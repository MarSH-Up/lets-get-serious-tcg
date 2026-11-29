// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import { ensurePeriodSeed } from '@/meta/periods'
import { NOW, held, pairing, playTournament, seedArchetypeMappings, tenStandings } from '@/meta/__fixtures__/metaRows'
import { sampleSnapshot } from '@/meta/__fixtures__/snapshot'
import type { Deck, DeckVersion, MatchLog, MatchResult, SeriesRow } from '@/types'
import { Benchmark } from './Benchmark'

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
    db.archetypes.clear(), db.archetypeMappings.clear(), db.competitivePeriods.clear(), db.metaSnapshots.clear(),
    db.decks.clear(), db.deckVersions.clear(), db.series.clear(), db.matchLogs.clear(),
  ])
  await ensurePeriodSeed()
  await seedArchetypeMappings()
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const CREATED = '2026-11-01T00:00:00.000Z'
const T1 = held(playTournament(0, 3))
const T2 = held(playTournament(1, 4))

/** Field: Zeta vs Gamma 3-1-1 (n = 5), Zeta vs Alpha 1-0, Zeta mirror 4 matches. */
async function seedField(): Promise<void> {
  await metaDb.tournaments.bulkPut([T1, T2])
  await metaDb.standings.bulkPut([T1, T2].flatMap(t => tenStandings(t)))
  await metaDb.pairings.bulkPut([
    pairing(T1, 1, 1, 6, 'player1Win'),
    pairing(T1, 1, 2, 7, 'player1Win'),
    pairing(T1, 1, 3, 8, 'tie'),
    pairing(T1, 2, 1, 2, 'player1Win'),
    pairing(T1, 2, 3, 4, 'player1Win'),
    pairing(T1, 3, 1, 9, 'player1Win'),
    pairing(T2, 1, 6, 1, 'player2Win'),
    pairing(T2, 1, 7, 2, 'player1Win'),
    pairing(T2, 2, 4, 5, 'tie'),
    pairing(T2, 2, 3, 2, 'player2Win'),
  ])
}

function deck(id: string, name: string, archetypeId?: string): Deck {
  return { id, name, archetype: name, ...(archetypeId === undefined ? {} : { archetypeId }), createdAt: CREATED }
}
function version(id: string, deckId: string, label: string, archetypeId?: string): DeckVersion {
  return { id, deckId, versionLabel: label, ...(archetypeId === undefined ? {} : { archetypeId }), createdAt: CREATED }
}

/** One match of a verified series: one game per result. */
async function play(id: string, versionId: string | null, opponent: string | null, results: MatchResult[], bestOf: 1 | 3 = 1): Promise<void> {
  const context = {
    sessionId: 's1', sessionDate: '2026-11-20', sessionType: 'league_cup' as const, location: '',
    myDeck: 'My Zeta', myDeckVersion: 'v1', bestOf, opponentDeck: opponent ?? '',
    ...(opponent === null ? {} : { opponentArchetypeId: opponent }),
    opponentDeckConfidence: 'certain' as const, primaryCause: '',
  }
  const games: MatchLog[] = results.map((result, i) => ({
    id: `${id}-g${i + 1}`, seriesId: id, gameNumber: i + 1, ...context,
    ...(versionId === null ? {} : { myDeckVersionId: versionId }),
    result, firstOrSecond: 'first', setupQuality: 3, brickLevel: 'none', createdAt: `2026-11-20T10:0${i}:00.000Z`,
  }))
  const row: SeriesRow = {
    id, sessionId: 's1', ...(versionId === null ? {} : { myDeckVersionId: versionId }),
    bestOf, verification: 'verified', end: 'decided', context, createdAt: '2026-11-20T10:00:00.000Z', updatedAt: '2026-11-20T10:00:00.000Z',
  }
  await db.matchLogs.bulkAdd(games)
  await db.series.add(row)
}

/** My Zeta (ext-zeta): vz1 plays it, vz2 overrides to ext-gamma. */
async function seedPersonal(): Promise<void> {
  await db.decks.bulkAdd([deck('d1', 'My Zeta', 'ext-zeta'), deck('d2', 'Loose pile')])
  await db.deckVersions.bulkAdd([version('vz1', 'd1', 'v1'), version('vz2', 'd1', 'v2', 'ext-gamma'), version('vp1', 'd2', 'v1')])
  await play('m1', 'vz1', 'ext-gamma', ['win'])
  await play('m2', 'vz1', 'ext-gamma', ['win'])
  await play('m3', 'vz1', 'ext-gamma', ['loss'])
  await play('m4', 'vz1', 'ext-alpha', ['loss'])
  await play('m5', 'vz2', 'ext-alpha', ['win'])
  await play('m6', 'vp1', 'ext-alpha', ['win'])
  await play('m7', null, 'ext-alpha', ['win'])
  await play('m8', 'vz1', null, ['win'])
}

/** Text as read aloud: the sprite initials are aria-hidden. */
function spoken(el: HTMLElement): string {
  const copy = el.cloneNode(true) as HTMLElement
  copy.querySelectorAll('[aria-hidden]').forEach(n => n.remove())
  return copy.textContent ?? ''
}

function Where() {
  const loc = useLocation()
  return <span data-testid="where">{`${loc.pathname}${loc.search}`}</span>
}

const ZETA = '/meta/benchmark?archetype=ext-zeta'

function renderBenchmark(path = '/meta/benchmark') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Where />
      <Routes>
        <Route path="/meta/benchmark" element={<Benchmark />} />
        <Route path="/decks" element={<p>Decks page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

async function rowOf(name: string): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { level: 3, name })
  const tile = heading.closest('[data-size]')
  if (!tile) throw new Error(`no tile for ${name}`)
  return tile as HTMLElement
}

describe('Benchmark (mobile)', () => {
  it('no mapped deck shows the map-a-deck tile', async () => {
    await seedField()
    await db.decks.add(deck('d2', 'Loose pile'))
    renderBenchmark()
    const tile = await screen.findByRole('link', { name: /Map a deck to a competitive archetype/ })
    expect(tile.getAttribute('href')).toBe('/decks')
    expect(tile.getAttribute('data-size')).toBe('2x2')
    expect(screen.queryByRole('group', { name: 'My deck' })).toBeNull()
  })

  it('rows show mine and field with denominators', async () => {
    await seedField()
    await seedPersonal()
    renderBenchmark(ZETA)

    const gamma = await rowOf('Gamma Toolbox')
    expect(gamma.textContent).toContain('You: 67% · 2-1-0 · n = 3')
    expect(gamma.textContent).toContain('Field: 60% · 3-1-1 · n = 5')
    expect(gamma.textContent).toContain('Difference: +7 points (descriptive)')
    expect(gamma.textContent).toContain('Small sample')
    expect(within(gamma).getByRole('link', { name: 'Gamma Toolbox' }).getAttribute('href')).toBe('/meta/archetypes/ext-gamma')

    const alpha = await rowOf('Alpha Control')
    expect(alpha.textContent).toContain('You: 0% · 0-1-0 · n = 1')
    expect(alpha.textContent).toContain('Field: 100% · 1-0-0 · n = 1')
    expect(alpha.textContent).toContain('Difference: -100 points (descriptive)')

    // Mirror: my side has no match, the field shows matches only, never a difference.
    const mirror = await rowOf('Zeta Box')
    expect(mirror.textContent).toContain('You: No data')
    expect(mirror.textContent).toContain('Field mirror · 4 matches')
    expect(mirror.textContent).not.toContain('Difference')
    expect(within(mirror).queryByRole('link')).toBeNull()

    const order = screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent)
    expect(order).toEqual(['Gamma Toolbox', 'Alpha Control', 'Zeta Box'])
  })

  it('footer counts every excluded series in words and states both definitions', async () => {
    await seedField()
    await seedPersonal()
    renderBenchmark(ZETA)
    await screen.findByRole('heading', { level: 3, name: 'Gamma Toolbox' })
    const footer = screen.getByRole('contentinfo')
    // m5 (version of another archetype) and m6 (deck without archetype), m7 (no version), m8 (no opponent archetype).
    expect(footer.textContent).toContain('1 match without a deck version')
    expect(footer.textContent).toContain('1 match of a deck version with no competitive archetype')
    expect(footer.textContent).toContain('1 match of another competitive archetype')
    expect(footer.textContent).toContain('1 match without an opponent archetype')
    expect(footer.textContent).toContain('Your matches use match win rate W/(W+L+T); the field uses the valid pairing record')
    const gamma = await rowOf('Gamma Toolbox')
    expect(gamma.textContent).toContain('n = 3')
  })

  it('format and version filters narrow my side and keep the field side', async () => {
    await seedField()
    await seedPersonal()
    await play('m9', 'vz1', 'ext-gamma', ['win', 'win'], 3)
    renderBenchmark(ZETA)
    await screen.findByRole('heading', { level: 3, name: 'Gamma Toolbox' })

    const format = screen.getByRole('group', { name: 'Format' })
    fireEvent.click(within(format).getByRole('button', { name: 'BO3' }))
    expect(screen.getByTestId('where').textContent).toBe('/meta/benchmark?archetype=ext-zeta&format=bo3')
    expect((await rowOf('Gamma Toolbox')).textContent).toContain('You: 100% · 1-0-0 · n = 1')
    expect((await rowOf('Gamma Toolbox')).textContent).toContain('Field: 60% · 3-1-1 · n = 5')
    expect(within(format).getByRole('button', { name: 'BO3' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(within(format).getByRole('button', { name: 'All' }))
    expect((await rowOf('Gamma Toolbox')).textContent).toContain('n = 4')

    const versions = screen.getByRole('group', { name: 'Version' })
    expect(within(versions).queryByRole('button', { name: /v2/ })).toBeNull()
    fireEvent.click(within(versions).getByRole('button', { name: 'My Zeta v1' }))
    expect(screen.getByTestId('where').textContent).toContain('version=vz1')
    for (const el of [format, versions]) {
      for (const b of within(el).getAllByRole('button')) expect(b.className).toMatch(/min-h-10/)
    }
  })

  it('the deck picker lists archetypes that a deck or a version maps to', async () => {
    await seedField()
    await seedPersonal()
    renderBenchmark()
    const picker = await screen.findByRole('group', { name: 'My deck' })
    expect(within(picker).getAllByRole('button').map(spoken)).toEqual(['Gamma Toolbox', 'Zeta Box'])
    // The first one, by name, is picked until a choice is made.
    expect(within(picker).getByRole('button', { name: 'Gamma Toolbox' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(picker).getByRole('button', { name: 'Zeta Box' }))
    expect(screen.getByTestId('where').textContent).toContain('archetype=ext-zeta')
    expect((await rowOf('Gamma Toolbox')).textContent).toContain('n = 3')
    fireEvent.click(within(picker).getByRole('button', { name: 'Gamma Toolbox' }))
    expect(screen.getByTestId('where').textContent).toContain('archetype=ext-gamma')
    // Gamma Toolbox is played only by version v2, which has one alpha win.
    expect((await rowOf('Alpha Control')).textContent).toContain('You: 100% · 1-0-0 · n = 1')
  })

  it('snapshot source uses frozen cells and names', async () => {
    await db.metaSnapshots.put(sampleSnapshot())
    await db.decks.add(deck('d1', 'My Drag', 'dragapult-ex'))
    await db.deckVersions.add(version('v1', 'd1', 'v1'))
    await play('m1', 'v1', 'gardevoir-ex', ['win'])
    await play('m2', 'v1', 'gardevoir-ex', ['loss'])
    // The live catalog and the meta store are empty: nothing live can be read.
    renderBenchmark('/meta/benchmark?snapshot=snap-1')

    expect(await screen.findByRole('heading', { name: 'Snapshot · Sample snapshot' })).toBeTruthy()
    const gardevoir = await rowOf('Gardevoir ex')
    expect(gardevoir.textContent).toContain('You: 50% · 1-1-0 · n = 2')
    expect(gardevoir.textContent).toContain('Field: 60% · 12-6-2 · n = 20')
    expect(gardevoir.textContent).toContain('Difference: -10 points (descriptive)')
    expect((await rowOf('Charizard ex')).textContent).toContain('Field: 50% · 4-4-0 · n = 8')
    expect((await rowOf('Dragapult ex')).textContent).toContain('Field mirror · 4 matches')
    expect(screen.getByText('Based on 3 of 4 matching tournaments')).toBeTruthy()
    expect(screen.getByText('Provisional')).toBeTruthy()

    const source = screen.getByRole('group', { name: 'Source' })
    expect(within(source).getByRole('button', { name: 'Sample snapshot' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(source).getByRole('button', { name: 'Current meta' }))
    expect(screen.getByTestId('where').textContent).toBe('/meta/benchmark')
    expect(await screen.findByRole('heading', { name: /^Current meta · / })).toBeTruthy()
  })

  it('an unknown snapshot says so', async () => {
    renderBenchmark('/meta/benchmark?snapshot=missing')
    expect(await screen.findByText('Snapshot not found')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Back to snapshots' }).getAttribute('href')).toBe('/meta/snapshots')
  })
})

describe('Benchmark (desktop)', () => {
  it('desktop table', async () => {
    desktop = true
    await seedField()
    await seedPersonal()
    renderBenchmark(ZETA)
    const table = await screen.findByRole('table')
    const headers = within(table).getAllByRole('columnheader').map(h => h.textContent)
    expect(headers).toEqual(['Opponent', 'You', 'Your record', 'Your n', 'Field', 'Field record', 'Field n', 'Difference'])

    const rows = within(table).getAllByRole('row').slice(1)
    const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map(c => c.textContent)
    expect(rows.map(r => spoken(within(r).getByRole('rowheader')))).toEqual(['Gamma Toolbox', 'Alpha Control', 'Zeta Box'])
    expect(cells(rows[0])).toEqual(['67%', '2-1-0', '3Small sample', '60%', '3-1-1', '5Small sample', '+7 points (descriptive)'])
    expect(cells(rows[2])).toEqual(['No data', '', '0', 'Field mirror · 4 matches' + 'Small sample', ''])
    expect(screen.getByRole('contentinfo').textContent).toContain('the field uses the valid pairing record')
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull()
  })
})
