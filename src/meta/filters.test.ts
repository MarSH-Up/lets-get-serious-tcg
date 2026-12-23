import { describe, it, expect } from 'vitest'
import type { CompetitivePeriod } from '../types'
import type { MetaTournament } from './types'
import {
  DEFAULT_FILTERS,
  applyFilters,
  filterWindow,
  filtersToParams,
  parseFilters,
  type FilterContext,
  type MetaFilters,
} from './filters'

const NOW = new Date('2026-11-29T12:00:00.000Z')
const TODAY = '2026-11-29'

function tournament(overrides: Partial<MetaTournament> = {}): MetaTournament {
  return {
    id: 'limitless-play:t1',
    provider: 'limitless-play',
    externalId: 't1',
    name: 'Fictional Cup',
    date: '2026-11-20T15:00:00.000Z',
    format: 'STANDARD',
    players: 96,
    organizerId: null,
    organizerName: null,
    country: null,
    city: null,
    platform: null,
    classification: { setting: 'online', official: 'no', status: 'completed' },
    phases: [{ phase: 1, type: 'SWISS', rounds: 6, mode: 'BO3' }],
    hasDecklists: true,
    granularity: ['standings'],
    importId: null,
    pinned: false,
    provenance: { provider: 'limitless-play', fetchedAt: '2026-11-21T00:00:00.000Z' } as MetaTournament['provenance'],
    discoveredAt: '2026-11-21T00:00:00.000Z',
    multideck: null,
    updatedAt: '2026-11-21T00:00:00.000Z',
    ...overrides,
  }
}

const ctx = (overrides: Partial<FilterContext> = {}): FilterContext => ({
  now: NOW,
  window: { from: '2026-10-31', to: TODAY },
  currentPeriodId: 'cur',
  periodOf: () => ({ periodId: 'cur', confidence: 'verified' }),
  ...overrides,
})

const run = (ts: MetaTournament[], patch: Partial<MetaFilters> = {}, c: FilterContext = ctx()) =>
  applyFilters(ts, { ...DEFAULT_FILTERS, ...patch }, c)

describe('defaults', () => {
  it('are play, 30d, >=64, current period, completed', () => {
    expect(DEFAULT_FILTERS).toMatchObject({
      source: 'play',
      datePreset: '30d',
      minPlayers: 64,
      period: 'current',
      statuses: ['completed'],
      settings: [],
      bestOf: [],
      phase: 'all',
      organizerId: null,
      country: null,
    })
  })
})

describe('parseFilters', () => {
  it('a URL with any filter key is authoritative: missing keys mean default, not stored', () => {
    const stored = JSON.stringify({ source: 'all', minPlayers: 32, statuses: ['live'], country: 'MX' })
    const f = parseFilters(new URLSearchParams('min=128&bo=bo3'), stored)
    expect(f).toEqual({ ...DEFAULT_FILTERS, minPlayers: 128, bestOf: ['bo3'] })
  })

  it('a shared link reproduces the same view whatever the recipient has stored', () => {
    const link = filtersToParams({ ...DEFAULT_FILTERS, source: 'all', statuses: [], organizerId: 'org-7' })
    const mine = parseFilters(link, JSON.stringify({ minPlayers: 256, country: 'US' }))
    const yours = parseFilters(link, null)
    expect(mine).toEqual(yours)
    expect(mine).toEqual({ ...DEFAULT_FILTERS, source: 'all', statuses: [], organizerId: 'org-7' })
  })

  it('with no filter keys the stored value applies, per field validated', () => {
    const f = parseFilters(new URLSearchParams('tab=a'), JSON.stringify({ source: 'all', minPlayers: 32 }))
    expect(f).toEqual({ ...DEFAULT_FILTERS, source: 'all', minPlayers: 32 })
  })

  it('an invalid field falls back alone', () => {
    const f = parseFilters(new URLSearchParams('min=abc&date=custom&setting=online&src=official'), null)
    expect(f.minPlayers).toBe(64)
    expect(f.datePreset).toBe('30d')
    expect(f.from).toBeNull()
    expect(f.settings).toEqual(['online'])
    expect(f.source).toBe('official')
  })

  it('an invalid URL value falls back to the default even when storage has one', () => {
    expect(parseFilters(new URLSearchParams('min=abc'), JSON.stringify({ minPlayers: 32 })).minPlayers).toBe(64)
  })

  it('custom dates need from <= to', () => {
    const ok = parseFilters(new URLSearchParams('date=custom&from=2026-11-01&to=2026-11-15'), null)
    expect(ok).toMatchObject({ datePreset: 'custom', from: '2026-11-01', to: '2026-11-15' })
    const reversed = parseFilters(new URLSearchParams('date=custom&from=2026-11-15&to=2026-11-01'), null)
    expect(reversed).toMatchObject({ datePreset: '30d', from: null, to: null })
    const impossible = parseFilters(new URLSearchParams('date=custom&from=2026-13-45&to=2026-11-01'), null)
    expect(impossible.datePreset).toBe('30d')
  })

  it('tolerates garbage in storage', () => {
    expect(parseFilters(new URLSearchParams(), '{nope')).toEqual(DEFAULT_FILTERS)
    expect(parseFilters(new URLSearchParams(), '[1,2]')).toEqual(DEFAULT_FILTERS)
    expect(parseFilters(new URLSearchParams(), JSON.stringify({ minPlayers: -5, source: 'x', settings: ['mars'] }))).toEqual(
      DEFAULT_FILTERS,
    )
  })

  it('an empty status param means all statuses', () => {
    expect(parseFilters(new URLSearchParams('status='), null).statuses).toEqual([])
  })
})

describe('filtersToParams', () => {
  it('round-trips and omits defaults', () => {
    expect(filtersToParams(DEFAULT_FILTERS).toString()).toBe('')
    const f: MetaFilters = {
      source: 'all',
      datePreset: 'custom',
      from: '2026-11-01',
      to: '2026-11-15',
      period: 'any',
      settings: ['online', 'in_person'],
      minPlayers: 0,
      bestOf: ['bo1'],
      phase: 'top_cut',
      statuses: [],
      organizerId: 'org-7',
      country: 'MX',
    }
    expect(parseFilters(filtersToParams(f), null)).toEqual(f)
  })

  it('writes a clearable list as an empty param', () => {
    expect(filtersToParams({ ...DEFAULT_FILTERS, statuses: [] }).toString()).toBe('status=')
  })
})

describe('filterWindow', () => {
  const season = { effectiveFrom: '2026-04-10' } as CompetitivePeriod

  it('30d at 2026-11-29 spans 2026-10-31..2026-11-29', () => {
    expect(filterWindow(DEFAULT_FILTERS, TODAY, null)).toEqual({ from: '2026-10-31', to: TODAY })
  })

  it('7d and 90d are inclusive of today', () => {
    expect(filterWindow({ ...DEFAULT_FILTERS, datePreset: '7d' }, TODAY, null)).toEqual({ from: '2026-11-23', to: TODAY })
    expect(filterWindow({ ...DEFAULT_FILTERS, datePreset: '90d' }, TODAY, null)).toEqual({ from: '2026-09-01', to: TODAY })
  })

  it('season runs from the current period start, or 90d without one', () => {
    const f = { ...DEFAULT_FILTERS, datePreset: 'season' as const }
    expect(filterWindow(f, TODAY, season)).toEqual({ from: '2026-04-10', to: TODAY })
    expect(filterWindow(f, TODAY, null)).toEqual({ from: '2026-09-01', to: TODAY })
  })

  it('custom uses its own dates', () => {
    const f = { ...DEFAULT_FILTERS, datePreset: 'custom' as const, from: '2026-11-01', to: '2026-11-15' }
    expect(filterWindow(f, TODAY, null)).toEqual({ from: '2026-11-01', to: '2026-11-15' })
  })
})

describe('applyFilters', () => {
  it('play excludes manual imports; official keeps only official yes', () => {
    const play = tournament()
    const manual = tournament({
      id: 'manual-import:x:1',
      provider: 'manual-import',
      classification: { setting: 'in_person', official: 'yes', status: 'completed' },
    })
    const officialPlay = tournament({
      id: 'limitless-play:t2',
      classification: { setting: 'online', official: 'yes', status: 'completed' },
    })
    const all = [play, manual, officialPlay]
    expect(run(all, { source: 'play' }).matching).toEqual([play, officialPlay])
    expect(run(all, { source: 'official' }).matching).toEqual([manual, officialPlay])
    expect(run(all, { source: 'all' }).matching).toEqual(all)
  })

  it('64 players are included at min 64, 63 excluded, unknown players excluded', () => {
    const at = tournament({ id: 'a', players: 64 })
    const below = tournament({ id: 'b', players: 63 })
    const unknown = tournament({ id: 'c', players: null })
    const r = run([at, below, unknown])
    expect(r.matching).toEqual([at])
    expect(r.excluded).toBe(2)
  })

  it('a 2 h old play event is excluded by completed', () => {
    const live = tournament({ date: '2026-11-29T10:00:00.000Z' })
    expect(run([live]).matching).toEqual([])
    expect(run([live], { statuses: ['live'] }).matching).toEqual([live])
    expect(run([live], { statuses: [] }).matching).toEqual([live])
  })

  it('date window uses the UTC day of the start', () => {
    const edge = tournament({ id: 'e', date: '2026-10-31T00:00:00.000Z' })
    const before = tournament({ id: 'b', date: '2026-10-30T23:59:59.000Z' })
    expect(run([edge, before]).matching).toEqual([edge])
  })

  it('organizer and country are exact matches', () => {
    const a = tournament({ id: 'a', organizerId: 'org-1', country: 'MX' })
    const b = tournament({ id: 'b', organizerId: 'org-2', country: 'US' })
    const c = tournament({ id: 'c' })
    expect(run([a, b, c], { organizerId: 'org-1' }).matching).toEqual([a])
    expect(run([a, b, c], { country: 'US' }).matching).toEqual([b])
  })

  it('current period restricts to the current period; any and no current period do not', () => {
    const inside = tournament({ id: 'in' })
    const outside = tournament({ id: 'out' })
    const periodOf = (t: MetaTournament) =>
      t.id === 'in'
        ? { periodId: 'cur', confidence: 'inferred' as const }
        : { periodId: null, confidence: 'unknown' as const }
    expect(run([inside, outside], {}, ctx({ periodOf })).matching).toEqual([inside])
    expect(run([inside, outside], { period: 'any' }, ctx({ periodOf })).matching).toEqual([inside, outside])
    expect(run([inside, outside], {}, ctx({ periodOf, currentPeriodId: null })).matching).toEqual([inside, outside])
    expect(run([inside, outside], { period: 'old' }, ctx({ periodOf })).matching).toEqual([])
  })

  it('detail-dependent filters put tournaments without details in awaitingDetails', () => {
    const noDetails = tournament({ phases: null })
    const withDetails = tournament({ id: 'd', phases: [{ phase: 1, type: 'SWISS', rounds: 6, mode: 'BO3' }] })
    const failsOther = tournament({ id: 'f', phases: null, players: 10 })

    const filtered = run([noDetails, withDetails, failsOther], { settings: ['online'] })
    expect(filtered.awaitingDetails).toEqual([noDetails])
    expect(filtered.matching).toEqual([withDetails])
    expect(filtered.excluded).toBe(1)

    const plain = run([noDetails, withDetails, failsOther])
    expect(plain.matching).toEqual([noDetails, withDetails])
    expect(plain.awaitingDetails).toEqual([])
  })

  it('setting, best-of and phase filters evaluate once details exist', () => {
    const bo1Swiss = tournament({ id: 'a', phases: [{ phase: 1, type: 'SWISS', rounds: 6, mode: 'BO1' }] })
    const bo3Cut = tournament({
      id: 'b',
      classification: { setting: 'in_person', official: 'no', status: 'completed' },
      phases: [
        { phase: 1, type: 'SWISS', rounds: 6, mode: 'BO1' },
        { phase: 2, type: 'SINGLE_ELIM', rounds: 3, mode: 'BO3' },
      ],
    })
    const all = [bo1Swiss, bo3Cut]
    expect(run(all, { settings: ['in_person'] }).matching).toEqual([bo3Cut])
    expect(run(all, { bestOf: ['bo3'] }).matching).toEqual([bo3Cut])
    expect(run(all, { bestOf: ['bo1'] }).matching).toEqual(all)
    expect(run(all, { phase: 'top_cut' }).matching).toEqual([bo3Cut])
    expect(run(all, { phase: 'swiss' }).matching).toEqual(all)
  })

  it('a manual import without phases is excluded, not awaiting, by a best-of filter', () => {
    const manual = tournament({ id: 'm', provider: 'manual-import', phases: null })
    const r = run([manual], { source: 'all', bestOf: ['bo3'] })
    expect(r.awaitingDetails).toEqual([])
    expect(r.matching).toEqual([])
    expect(r.excluded).toBe(1)
  })
})
