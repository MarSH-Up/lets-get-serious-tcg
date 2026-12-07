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
import { DEFAULT_FILTERS, FILTERS_STORAGE_KEY } from '@/meta/filters'
import type { Deck, DeckVersion, MatchLog, MatchResult, MetaSnapshot, SeriesRow } from '@/types'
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

/** A match of a deck version that is not on this device (deleted, or not synced yet). */
async function playMissingVersion(): Promise<void> {
  await play('m10', 'gone-version', 'ext-gamma', ['win'])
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

const DAMAGED: Array<[string, Record<string, unknown>]> = [
  ['only id, name and createdAt', { id: 'bad', name: 'Bad', createdAt: '2026-11-28T12:00:00.000Z' }],
  ['a cell without W', { ...sampleSnapshot({ id: 'bad', name: 'Bad' }), matchupCells: [{ a: 'dragapult-ex', b: 'charizard-ex', L: 4, T: 0, n: 8 }] }],
]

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
    expect(gamma.textContent).toContain('Small sample, no difference shown')
    expect(gamma.textContent).not.toContain('points')
    const link = within(gamma).getByRole('link', { name: 'Gamma Toolbox' })
    expect(link.getAttribute('href')).toBe('/meta/archetypes/ext-gamma')
    // Visibly a link on touch: underlined at rest, not only on hover.
    expect(link.className.split(/\s+/)).toContain('underline')

    const alpha = await rowOf('Alpha Control')
    expect(alpha.textContent).toContain('You: 0% · 0-1-0 · n = 1')
    expect(alpha.textContent).toContain('Field: 100% · 1-0-0 · n = 1')
    expect(alpha.textContent).toContain('Small sample, no difference shown')
    expect(alpha.textContent).not.toContain('-100')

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
    await playMissingVersion()
    renderBenchmark(ZETA)
    await screen.findByRole('heading', { level: 3, name: 'Gamma Toolbox' })
    const footer = screen.getByRole('contentinfo')
    // m5 (version of another archetype) and m6 (deck without archetype), m7 (no version), m8 (no opponent archetype).
    expect(footer.textContent).toContain('1 match without a deck version')
    expect(footer.textContent).toContain('1 match of a deck version with no competitive archetype')
    expect(footer.textContent).toContain('1 match of a deck version that no longer exists on this device')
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
    // Zeta Box has the most finalized matches, so it is picked until a choice is made.
    expect(within(picker).getByRole('button', { name: 'Zeta Box' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(picker).getByRole('button', { name: 'Gamma Toolbox' }))
    expect(screen.getByTestId('where').textContent).toContain('archetype=ext-gamma')
    fireEvent.click(within(picker).getByRole('button', { name: 'Zeta Box' }))
    expect(screen.getByTestId('where').textContent).toContain('archetype=ext-zeta')
    expect((await rowOf('Gamma Toolbox')).textContent).toContain('n = 3')
    fireEvent.click(within(picker).getByRole('button', { name: 'Gamma Toolbox' }))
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
    expect(gardevoir.textContent).toContain('Small sample, no difference shown')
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

  it.each(DAMAGED)('a stored snapshot that cannot be read (%s) shows the unreadable tile and links to it', async (_label, row) => {
    await db.metaSnapshots.put(row as unknown as MetaSnapshot)
    renderBenchmark('/meta/benchmark?snapshot=bad')
    const heading = await screen.findByRole('heading', { name: 'This snapshot cannot be read' })
    const tile = heading.closest('[data-size]') as HTMLElement
    expect(within(tile).getByRole('link', { name: 'Open the snapshot' }).getAttribute('href')).toBe('/meta/snapshots/bad')
    expect(screen.queryByText(/NaN/)).toBeNull()
  })

  it('in snapshot mode the no-matches line says "in this snapshot", and an archetype the snapshot never saw is marked', async () => {
    await db.metaSnapshots.put(sampleSnapshot())
    await seedPersonal()
    renderBenchmark('/meta/benchmark?snapshot=snap-1&archetype=ext-zeta')
    expect(await screen.findByText('The field has no matches for Zeta Box: it is not in this snapshot')).toBeTruthy()
    expect(screen.queryByText(/with these filters/)).toBeNull()
  })

  it('in snapshot mode an archetype of the snapshot without field matches reads "in this snapshot"', async () => {
    await db.metaSnapshots.put(sampleSnapshot())
    await db.decks.add(deck('d5', 'Zoroark deck', 'n-zoroark'))
    await db.deckVersions.add(version('v5', 'd5', 'v1'))
    renderBenchmark('/meta/benchmark?snapshot=snap-1&archetype=n-zoroark')
    expect(await screen.findByText(/^The field has no matches for .* in this snapshot$/)).toBeTruthy()
  })

  it('in snapshot mode it links back to the snapshot and opponent names do not open the live archetype page', async () => {
    await seedField()
    await db.metaSnapshots.put(sampleSnapshot())
    await db.decks.add(deck('d1', 'My Drag', 'dragapult-ex'))
    await db.deckVersions.add(version('v1', 'd1', 'v1'))
    await play('m1', 'v1', 'gardevoir-ex', ['win'])
    renderBenchmark('/meta/benchmark?snapshot=snap-1')
    const gardevoir = await rowOf('Gardevoir ex')
    expect(within(gardevoir).queryByRole('link')).toBeNull()
    expect(screen.getByRole('link', { name: 'Back to the snapshot' }).getAttribute('href')).toBe('/meta/snapshots/snap-1')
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
    expect(cells(rows[0])).toEqual(['67%', '2-1-0', '3Small sample', '60%', '3-1-1', '5Small sample', 'Small sample, no difference shown'])
    expect(cells(rows[2])).toEqual(['No data', '', '0', 'Field mirror · 4 matches' + 'Small sample', ''])
    expect(screen.getByRole('contentinfo').textContent).toContain('the field uses the valid pairing record')
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull()
  })
})

describe('Benchmark basis, way out and defaults', () => {
  const BASIS = 'Your matches: every finalized match of these versions, any date. The field: '

  it('states the comparison basis with the real filter summary', async () => {
    await seedField()
    await seedPersonal()
    renderBenchmark(ZETA)
    const note = await screen.findByTestId('comparison-basis')
    expect(note.textContent).toBe(`${BASIS}Play · Last 30 days · ≥64 players. BO1/BO3 applies to your matches only.`)
  })

  it('names every active filter, including status, period, organizer and country', async () => {
    localStorage.setItem(
      FILTERS_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_FILTERS, statuses: ['live', 'completed'], period: 'any', organizerId: '7', country: 'FR' }),
    )
    await seedField()
    await seedPersonal()
    renderBenchmark(ZETA)
    const note = await screen.findByTestId('comparison-basis')
    expect(note.textContent).toContain('Play · Last 30 days · ≥64 players · Status: Live / Completed · Any period · Organizer 7 · Country FR. BO1/BO3')
    expect(screen.getByRole('heading', { name: /^Current meta · .*Country FR$/ })).toBeTruthy()
  })

  it('a snapshot names itself and its frozen date range as the field', async () => {
    await db.metaSnapshots.put(sampleSnapshot())
    await db.decks.add(deck('d1', 'My Drag', 'dragapult-ex'))
    await db.deckVersions.add(version('v1', 'd1', 'v1'))
    renderBenchmark('/meta/benchmark?snapshot=snap-1')
    const note = await screen.findByTestId('comparison-basis')
    expect(note.textContent).toBe(`${BASIS}snapshot "Sample snapshot", frozen data from 2026-10-30 to 2026-11-29. BO1/BO3 applies to your matches only.`)
  })

  it('live mode links to Meta to change the filters; a snapshot does not', async () => {
    await seedField()
    await seedPersonal()
    renderBenchmark(ZETA)
    const change = await screen.findByRole('link', { name: 'Change meta filters' })
    expect(change.getAttribute('href')).toBe('/meta')
    expect(change.className).toMatch(/min-h-10/)
    cleanup()

    await db.metaSnapshots.put(sampleSnapshot())
    renderBenchmark('/meta/benchmark?snapshot=snap-1')
    await screen.findByTestId('comparison-basis')
    expect(screen.queryByRole('link', { name: 'Change meta filters' })).toBeNull()
  })

  it('zero data shows where to download it and never starts a download', async () => {
    await seedPersonal()
    renderBenchmark(ZETA)
    const notice = await screen.findByTestId('field-data-notice')
    expect(within(notice).getByRole('link', { name: 'Tournaments' }).getAttribute('href')).toBe('/meta/tournaments')
    expect(within(notice).getByRole('link', { name: 'Meta' }).getAttribute('href')).toBe('/meta')
    expect(notice.textContent).toContain('There is no matchup data yet for these filters')
    expect(screen.getByText('The field has no matches for Zeta Box with these filters')).toBeTruthy()
    expect(screen.getByText('Based on 0 of 0 matching tournaments')).toBeTruthy()
  })

  it('an archetype with no field data says so in one line above the rows', async () => {
    await seedField()
    await db.archetypes.put({ id: 'ext-omega', name: 'Omega Rush', icons: [], source: 'custom', updatedAt: CREATED })
    await db.decks.add(deck('d9', 'Omega deck', 'ext-omega'))
    await db.deckVersions.add(version('vo', 'd9', 'v1'))
    await play('mo', 'vo', 'ext-zeta', ['win'])
    renderBenchmark('/meta/benchmark?archetype=ext-omega')
    expect(await screen.findByText('The field has no matches for Omega Rush with these filters')).toBeTruthy()
    expect((await rowOf('Zeta Box')).textContent).toContain('Field: No data')
    // The field does have data, so there is no download notice.
    expect(screen.queryByTestId('field-data-notice')).toBeNull()
  })

  it('opens on the mapped archetype with the most finalized matches, ties by name', async () => {
    await seedField()
    await seedPersonal()
    await db.decks.add(deck('d3', 'Alpha deck', 'ext-alpha'))
    await db.deckVersions.add(version('va', 'd3', 'v1'))
    renderBenchmark()
    const picker = await screen.findByRole('group', { name: 'My deck' })
    expect(within(picker).getByRole('button', { name: 'Zeta Box' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(picker).getByRole('button', { name: 'Alpha Control' }).getAttribute('aria-pressed')).toBe('false')
    cleanup()

    await Promise.all([db.series.clear(), db.matchLogs.clear()])
    renderBenchmark()
    const tied = await screen.findByRole('group', { name: 'My deck' })
    expect(within(tied).getByRole('button', { name: 'Alpha Control' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('the My deck chips wrap instead of scrolling sideways', async () => {
    await seedField()
    await seedPersonal()
    renderBenchmark(ZETA)
    const picker = await screen.findByRole('group', { name: 'My deck' })
    expect(picker.className).toMatch(/flex-wrap/)
    expect(picker.className).not.toMatch(/overflow-x-auto/)
  })

  it('shows a difference in points only when both sides are 10 matches or more', async () => {
    await db.metaSnapshots.put(sampleSnapshot())
    await db.decks.add(deck('d1', 'My Drag', 'dragapult-ex'))
    await db.deckVersions.add(version('v1', 'd1', 'v1'))
    for (let i = 0; i < 10; i += 1) await play(`m${i}`, 'v1', 'gardevoir-ex', [i < 7 ? 'win' : 'loss'])
    await play('c1', 'v1', 'charizard-ex', ['win'])
    renderBenchmark('/meta/benchmark?snapshot=snap-1')
    const gardevoir = await rowOf('Gardevoir ex')
    expect(gardevoir.textContent).toContain('You: 70% · 7-3-0 · n = 10')
    expect(gardevoir.textContent).toContain('Field: 60% · 12-6-2 · n = 20')
    expect(gardevoir.textContent).toContain('Difference: +10 points (descriptive)')
    expect(gardevoir.textContent).not.toContain('Small sample')
    // One match against a field cell of 8: both small, no headline number.
    const charizard = await rowOf('Charizard ex')
    expect(charizard.textContent).toContain('Small sample, no difference shown')
    expect(charizard.textContent).not.toContain('points')
  })

  it('snapshot mode takes every figure and label it knows from the snapshot, whatever the catalog says now', async () => {
    await db.metaSnapshots.put(sampleSnapshot())
    // The live catalog was renamed after the snapshot was saved; the live meta says something else entirely.
    await db.archetypes.bulkPut([
      { id: 'dragapult-ex', name: 'Renamed Dragapult', icons: ['x'], source: 'custom', updatedAt: CREATED },
      { id: 'gardevoir-ex', name: 'Renamed Gardevoir', icons: ['x'], source: 'custom', updatedAt: CREATED },
      { id: 'ext-zeta', name: 'Zeta Box', icons: [], source: 'limitless', updatedAt: CREATED },
    ])
    await seedField()
    await db.decks.add(deck('d1', 'My Drag', 'dragapult-ex'))
    await db.deckVersions.add(version('v1', 'd1', 'v1'))
    await play('m1', 'v1', 'gardevoir-ex', ['win'])
    await play('m2', 'v1', 'ext-zeta', ['win'])
    renderBenchmark('/meta/benchmark?snapshot=snap-1')

    const gardevoir = await rowOf('Gardevoir ex')
    expect(gardevoir.textContent).toContain('Field: 60% · 12-6-2 · n = 20')
    expect(screen.queryByText(/Renamed/)).toBeNull()
    const picker = screen.getByRole('group', { name: 'My deck' })
    expect(spoken(within(picker).getByRole('button'))).toBe('Dragapult ex')
    expect(screen.getByText('Based on 3 of 4 matching tournaments')).toBeTruthy()

    // An id the snapshot never saw: the catalog name, marked as not frozen.
    const zeta = await rowOf('Zeta Box (not in this snapshot)')
    expect(zeta.textContent).toContain('Field: No data')
    const mark = within(zeta).getByText('(not in this snapshot)')
    expect(mark.className).toMatch(/text-muted-foreground/)
  })
})

describe('Benchmark snapshot mode on desktop', () => {
  it('marks an archetype the snapshot never saw on the comparison title', async () => {
    desktop = true
    await db.metaSnapshots.put(sampleSnapshot())
    await seedPersonal()
    renderBenchmark('/meta/benchmark?snapshot=snap-1&archetype=ext-zeta')
    expect(await screen.findByRole('heading', { name: 'Zeta Box (not in this snapshot) against the field' })).toBeTruthy()
  })
})
