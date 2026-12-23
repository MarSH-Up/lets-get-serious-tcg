// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { db } from '@/db/database'
import { metaDb } from '@/meta/db'
import { ensurePeriodSeed } from '@/meta/periods'
import { AUTO_SYNC_KEY } from '@/meta/sync/useMetaSync'
import { NOW, held, pairing, playTournament, seedArchetypeMappings, tenStandings } from '@/meta/__fixtures__/metaRows'
import { ArchetypeDetail } from './ArchetypeDetail'
import { Benchmark } from './Benchmark'
import { MatchupMatrix } from './MatchupMatrix'
import { MetaOverview } from './MetaOverview'
import { SnapshotList } from './SnapshotList'

/**
 * One coverage contract for one filter state (spec 6.3): with the Swiss phase filter, 5 matching tournaments of
 * which 2 still wait for details, every page that shows a coverage line reads "Based on 3 of 5" and Provisional.
 */

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const LINE = 'Based on 3 of 5 matching tournaments'
const COMPLETE = [0, 1, 2].map(i => held(playTournament(i, 3)))
const WAITING = [3, 4].map(i => playTournament(i, 3, { granularity: ['tournamentMetadata', 'standings'] }))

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
  await Promise.all(db.tables.map(t => t.clear()))
  await ensurePeriodSeed()
  await seedArchetypeMappings()
  localStorage.clear()
  localStorage.setItem(AUTO_SYNC_KEY, 'true')
  await metaDb.discoveryRuns.put({
    id: 'run-1', provider: 'limitless-play', startedAt: new Date(NOW.getTime() - 120_000).toISOString(),
    finishedAt: new Date(NOW.getTime() - 60_000).toISOString(), windowFrom: '2026-10-30', pages: 1, seen: 5, added: 5,
    reachedWindowStart: true, error: null, oldestByPage: {},
  })
  await metaDb.tournaments.bulkPut([...COMPLETE, ...WAITING])
  await metaDb.standings.bulkPut([...COMPLETE, ...WAITING].flatMap(tenStandings))
  // player-01 (ext-zeta) beats player-06 (ext-gamma) in round 1 of each complete tournament.
  await metaDb.pairings.bulkPut(COMPLETE.map(t => pairing(t, 1, 1, 6, 'player1Win')))
  await db.decks.put({ id: 'deck-1', name: 'Zeta deck', archetype: '', archetypeId: 'ext-zeta', createdAt: NOW.toISOString() })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/meta" element={<MetaOverview />} />
        <Route path="/meta/matchups" element={<MatchupMatrix />} />
        <Route path="/meta/benchmark" element={<Benchmark />} />
        <Route path="/meta/archetypes/:id" element={<ArchetypeDetail />} />
        <Route path="/meta/snapshots" element={<SnapshotList />} />
        <Route path="/meta/snapshots/:id" element={<p>Saved</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** The tile around a heading or a tile button's name. */
function tileOf(name: string): HTMLElement {
  const heading = screen.queryByRole('heading', { name })
  if (heading) return heading.closest('[data-size]') as HTMLElement
  return screen.getByRole('button', { name }) as HTMLElement
}

describe('Swiss filter with 2 of 5 matching tournaments waiting for details', () => {
  it('the Overview reads Based on 3 of 5, Provisional', async () => {
    renderAt('/meta?phase=swiss')
    const tile = await screen.findByRole('button', { name: 'Coverage' })
    await waitFor(() => expect(tile.textContent).toContain(LINE))
    expect(tile.textContent).toContain('Provisional')
  })

  it('the matrix reads Based on 3 of 5, Provisional', async () => {
    renderAt('/meta/matchups?phase=swiss')
    const tile = await screen.findByRole('button', { name: 'Valid pairing record' })
    await waitFor(() => expect(tile.textContent).toContain(LINE))
    expect(tile.textContent).toContain('Provisional')
  })

  it('the archetype rate tile reads Based on 3 of 5, Provisional, like its hero', async () => {
    renderAt('/meta/archetypes/ext-zeta?phase=swiss')
    const rate = await waitFor(() => tileOf('Win rate (valid pairing record)'))
    expect(rate.textContent).toContain(LINE)
    expect(rate.textContent).toContain('Provisional')
  })

  it('the benchmark reads Based on 3 of 5, Provisional', async () => {
    renderAt('/meta/benchmark?phase=swiss&archetype=ext-zeta')
    const tile = await waitFor(() => tileOf(screen.getByRole('heading', { name: /^Current meta · / }).textContent ?? ''))
    expect(tile.textContent).toContain(LINE)
    expect(tile.textContent).toContain('Provisional')
  })

  it('the save sheet reads Based on 3 of 5, Provisional, and the snapshot stores the same', async () => {
    renderAt('/meta/snapshots?phase=swiss')
    fireEvent.click(await screen.findByRole('button', { name: /Save current meta/ }))
    const sheet = await screen.findByRole('dialog', { name: 'Save snapshot' })
    await waitFor(() => expect(sheet.textContent).toContain(LINE))
    expect(sheet.textContent).toContain('this snapshot will be marked provisional')
    const save = within(sheet).getByRole('button', { name: 'Save snapshot' })
    await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false))
    fireEvent.click(save)
    await screen.findByText('Saved')
    const [saved] = await db.metaSnapshots.toArray()
    expect(saved.coverage).toMatchObject({ tournaments: 5, tournamentsWithData: 3, pairingTournamentsWithData: 3, provisional: true })
  })
})
