import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from '../../db/database'
import { buildArchetypeResolver } from '../../meta/archetypeSync'
import { metaDb } from '../../meta/db'
import { buildMatrix, cellStat, findCell } from '../../meta/matrix'
import { metaShare } from '../../meta/metaStats'
import type { MetaAggregateMatchup, MetaDecklist, MetaPairing, MetaStanding, MetaTournament } from '../../meta/types'
import { NOW, held, pairing, playTournament, seedArchetypeMappings, standing, tenStandings } from '../../meta/__fixtures__/metaRows'
import type { DecklistEntry, PairingOutcome } from '../../providers/types'
import { byteLength } from '../../../shared/ai/anonymize.ts'
import { MAX_TOOL_RESULT_BYTES } from '../../../shared/ai/limits.ts'
import { EXCLUSION_KEY_RE, MAX_EXCLUSION_KEYS, PLAYER_ALIAS_RE, TOURNAMENT_SETTINGS, toolResultSchema, validateToolInput } from '../../../shared/ai/tools.ts'
import type { ClientToolName, ToolResult } from '../../../shared/ai/tools.ts'
import { createToolContext } from './context'
import type { ToolContext } from './context'
import { executeToolCall } from './executor'
import { MATCHUP_NOTE, getArchetypeResults, getMetaMatchup, getMetaShares } from './metaTools'
import { TOOL_HANDLERS } from './registry'

/** Tournaments the selection reports as waiting for details on top of the real ones (0 in every test but one). */
const awaiting = vi.hoisted(() => ({ extra: 0 }))
vi.mock('./metaQueries', async importOriginal => {
  const actual = await importOriginal<typeof import('./metaQueries')>()
  return {
    ...actual,
    selectMeta: async (...args: Parameters<typeof actual.selectMeta>) => {
      const selection = await actual.selectMeta(...args)
      return { ...selection, awaitingDetails: selection.awaitingDetails + awaiting.extra }
    },
  }
})

const ZETA = 'ext-zeta'
const GAMMA = 'ext-gamma'
const ALPHA = 'ext-alpha'

/** Invented marker usernames: none may ever appear in a serialized result. */
const NAMES = ['zzmark-alpha-7', 'zzmark-bravo-8', 'zzmark-charlie-9', 'zzmark-delta-3']
const DISPLAY = NAMES.map(n => `Display ${n}`)
const MARKERS = [...NAMES, ...DISPLAY, 'ZZC-COUNTRY', 'ZZ-ORGANIZER']

function ctx(overrides: Partial<Parameters<typeof createToolContext>[0]> = {}): ToolContext {
  return createToolContext({ now: NOW, scrub: t => t, ...overrides })
}

let counter = 0
/** A completed Limitless Play row with its own id, 70 players. */
function tour(ageDays = 3, overrides: Partial<MetaTournament> = {}): MetaTournament {
  counter += 1
  return playTournament(counter % 5, ageDays, {
    id: `limitless-play:fx-${counter}`,
    externalId: `fx-${counter}`,
    name: `Fictional Cup ${counter}`,
    ...overrides,
  })
}

async function seedMeta(rows: {
  tournaments: MetaTournament[]
  standings?: MetaStanding[]
  pairings?: MetaPairing[]
  decklists?: MetaDecklist[]
  aggregateMatchups?: MetaAggregateMatchup[]
}): Promise<void> {
  await metaDb.tournaments.bulkPut(rows.tournaments)
  await metaDb.standings.bulkPut(rows.standings ?? [])
  await metaDb.pairings.bulkPut(rows.pairings ?? [])
  await metaDb.decklists.bulkPut(rows.decklists ?? [])
  await metaDb.aggregateMatchups.bulkPut(rows.aggregateMatchups ?? [])
}

function renamed(row: MetaStanding, name: string): MetaStanding {
  return { ...row, id: `${row.tournamentId}:${name}`, player: name, displayName: `Display ${name}`, country: 'ZZC-COUNTRY' }
}

function shares(over: Record<string, unknown> = {}) {
  return { window: '30d', source: 'play', minPlayers: 32, limit: 20, ...over }
}

function matchup(over: Record<string, unknown> = {}) {
  return { archetypeId: ZETA, opponentArchetypeId: GAMMA, window: '30d', source: 'play', minPlayers: 32, limit: 15, ...over }
}

function results(over: Record<string, unknown> = {}) {
  return { archetypeId: ZETA, window: '30d', source: 'play', minPlayers: 32, includeDecklists: false, limit: 10, ...over }
}

const HANDLERS = { get_meta_shares: getMetaShares, get_meta_matchup: getMetaMatchup, get_archetype_results: getArchetypeResults }
type MetaToolName = keyof typeof HANDLERS

async function run(name: MetaToolName, args: unknown, c: ToolContext = ctx()): Promise<ToolResult> {
  const validated = validateToolInput(name, args)
  if (!validated.ok) throw new Error(validated.message)
  const result = await HANDLERS[name](validated.value, c)
  expect(toolResultSchema(name).safeParse(result).success).toBe(true)
  if (result.ok) expect(byteLength(result)).toBeLessThanOrEqual(MAX_TOOL_RESULT_BYTES)
  return result
}

type Ok = Extract<ToolResult, { ok: true }>
function ok(result: ToolResult): Ok {
  if (!result.ok) throw new Error(`expected ok, got ${result.error}`)
  return result
}

interface SharesData {
  filter: { window: string; from: string; to: string; source: string; minPlayers: number; periodId: string | null }
  tournaments: number
  tournamentsWithData: number
  totalEntries: number
  classifiedEntries: number
  rows: { archetypeId: string; name: string; entries: number; share: number | null; officialRecord: { n: number }; topCut: number }[]
}

interface Cell {
  opponentArchetypeId: string
  opponentName: string
  mirror: boolean
  wins: number
  losses: number
  ties: number
  n: number
  winRate: number | null
  tieRate: number | null
  small: boolean
}
interface MatchupData {
  archetype: { id: string; name: string }
  cells: Cell[]
}

interface ResultRow {
  tournament: { id: string; name: string; date: string; players: number | null; setting: string; official: string }
  placing: number | null
  player: string
  record: { wins: number; losses: number; ties: number; n: number } | null
  decklist: { section: string; count: number; name: string; set: string; number: string }[] | null
}
interface ResultsData {
  archetype: { id: string; name: string }
  rows: ResultRow[]
}

function pair(t: MetaTournament, round: number, p1: number, p2: number | null, outcome: PairingOutcome): MetaPairing {
  return pairing(t, round, p1, p2, outcome)
}

/** player-01 and 03 pilot zeta, 02 and 04 gamma, 05 and 06 alpha. */
function pilots(t: MetaTournament): MetaStanding[] {
  return [
    standing(t, 1, ZETA),
    standing(t, 2, GAMMA),
    standing(t, 3, ZETA),
    standing(t, 4, GAMMA),
    standing(t, 5, ALPHA),
    standing(t, 6, ALPHA),
  ]
}

function card(name: string, count = 2): DecklistEntry {
  return { section: 'pokemon', count, set: 'TST', number: '1', name }
}

beforeEach(async () => {
  counter = 0
  await Promise.all(metaDb.tables.map(t => t.clear()))
  await Promise.all([db.archetypes.clear(), db.archetypeMappings.clear(), db.competitivePeriods.clear(), db.tournamentPeriodOverrides.clear()])
  await seedArchetypeMappings()
})

describe('empty and missing data', () => {
  it('empty cache answers no_data with coverage 0 of 0', async () => {
    for (const [name, args] of [
      ['get_meta_shares', shares()],
      ['get_meta_matchup', matchup()],
      ['get_archetype_results', results()],
    ] as const) {
      const result = await run(name, args)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toBe('no_data')
        expect(result.message).toBe('No downloaded tournaments match this filter')
      }
    }
  })

  it('official source with no imports gives no_data', async () => {
    const t = held(tour())
    await seedMeta({ tournaments: [t], standings: tenStandings(t) })
    for (const [name, args] of [
      ['get_meta_shares', shares({ source: 'official' })],
      ['get_meta_matchup', matchup({ source: 'official' })],
      ['get_archetype_results', results({ source: 'official' })],
    ] as const) {
      const result = await run(name, args)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error).toBe('no_data')
    }
  })

  it('an unknown archetype is not_found and its id is never echoed', async () => {
    const t = held(tour())
    await seedMeta({ tournaments: [t], standings: tenStandings(t) })
    const unknown = NAMES[0]
    for (const [name, args] of [
      ['get_meta_matchup', matchup({ archetypeId: unknown })],
      ['get_meta_matchup', matchup({ opponentArchetypeId: unknown })],
      ['get_archetype_results', results({ archetypeId: unknown })],
    ] as const) {
      const result = await run(name, args)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toBe('not_found')
        expect(JSON.stringify(result)).not.toContain(unknown)
      }
    }
  })

  it('window season uses the current period start', async () => {
    await db.competitivePeriods.put({
      id: 'p-fiction',
      name: 'Fictional period',
      format: 'standard',
      platform: 'any',
      effectiveFrom: '2026-11-10',
      legalExpansions: [],
      regulationMarks: [],
      source: 'user',
      verification: 'verified',
      version: 1,
    })
    const inside = held(tour(5))
    const before = held(tour(25))
    await seedMeta({ tournaments: [inside, before], standings: [...tenStandings(inside), ...tenStandings(before)] })
    const { data } = ok(await run('get_meta_shares', shares({ window: 'season' })))
    const body = data as SharesData
    expect(body.filter.window).toBe('season')
    expect(body.filter.from).toBe('2026-11-10')
    expect(body.filter.periodId).toBe('p-fiction')
    expect(body.tournaments).toBe(1)
    expect(body.totalEntries).toBe(10)
  })
})

describe('get_meta_shares', () => {
  it('equals metaShare for the same selection', async () => {
    const t1 = held(tour(3))
    const t2 = held(tour(5))
    const s1 = [...tenStandings(t1), standing(t1, 11, null)]
    const s2 = tenStandings(t2)
    await seedMeta({ tournaments: [t1, t2], standings: [...s1, ...s2] })
    const resolve = buildArchetypeResolver(await db.archetypeMappings.toArray())
    const expected = metaShare({ tournaments: [t1, t2], standings: [...s1, ...s2], aggregates: [], resolve, now: NOW })

    const result = ok(await run('get_meta_shares', shares()))
    const body = result.data as SharesData
    expect(body.totalEntries).toBe(expected.totalEntries)
    expect(body.classifiedEntries).toBe(expected.classifiedEntries)
    expect(body.rows.map(r => [r.archetypeId, r.entries])).toEqual(expected.rows.map(r => [r.archetypeId, r.entries]))
    expect(body.rows[0].share).toBe(expected.rows[0].entries / expected.classifiedEntries)
    expect(body.rows[0].name).toBe('Zeta Box')
    expect(result.coverage).toMatchObject({ numerator: 20, denominator: 21, unit: 'entries', provisional: false })
    expect(result.coverage.exclusions.unclassified).toBe(1)
    expect(result.provenance).toMatchObject({ source: 'meta_cache', methodology: 'lgs-stats-6.3/1' })
    expect(result.provenance.description).toContain('2 of 2 matching tournaments have standings')
  })

  it('limit trims rows and coverage stays classified of total', async () => {
    const t = held(tour())
    await seedMeta({ tournaments: [t], standings: [...tenStandings(t), standing(t, 11, null)] })
    const result = ok(await run('get_meta_shares', shares({ limit: 1 })))
    const body = result.data as SharesData
    expect(body.rows).toHaveLength(1)
    expect(body.rows[0].archetypeId).toBe(ZETA)
    expect(body.rows[0].share).toBe(0.5)
    expect(result.coverage.numerator).toBe(10)
    expect(result.coverage.denominator).toBe(11)
    expect(result.truncated).toBe(false)
  })

  it('tournaments without standings make it provisional and are counted', async () => {
    const t = held(tour())
    const bare = tour(4)
    await seedMeta({ tournaments: [t, bare], standings: tenStandings(t) })
    const result = ok(await run('get_meta_shares', shares()))
    const body = result.data as SharesData
    expect(body.tournaments).toBe(2)
    expect(body.tournamentsWithData).toBe(1)
    expect(result.coverage.provisional).toBe(true)
    expect(result.coverage.exclusions.tournamentsWithoutData).toBe(1)
    expect(result.provenance.description).toContain('1 of 2 matching tournaments have standings')
  })

  it('n = 0 classified entries leaves the share null, never 0', async () => {
    const t = held(tour())
    await seedMeta({ tournaments: [t], standings: [standing(t, 1, null), standing(t, 2, null)] })
    const result = ok(await run('get_meta_shares', shares()))
    const body = result.data as SharesData
    expect(body.rows).toEqual([])
    expect(result.coverage).toMatchObject({ numerator: 0, denominator: 2 })
  })

  it('an official source with aggregate counts only is described as official and still counts entries', async () => {
    const imported = tour(3, {
      id: 'manual-import:fictional-regional:r1',
      provider: 'manual-import',
      classification: { setting: 'in_person', official: 'yes', status: 'completed' },
      granularity: ['tournamentMetadata', 'aggregateMetagameCounts'],
      pinned: true,
      provenance: { provider: 'manual-import', externalId: 'r1', importedAt: '2026-11-25T08:00:00.000Z', sourceUrl: null, sourceName: 'Fictional dataset' },
    })
    await seedMeta({ tournaments: [imported] })
    await metaDb.aggregateMeta.bulkPut([
      { id: 'a1', tournamentId: imported.id, archetype: { provider: 'manual-import', externalId: ZETA, name: 'Zeta', icons: [] }, entries: 30 },
      { id: 'a2', tournamentId: imported.id, archetype: { provider: 'manual-import', externalId: GAMMA, name: 'Gamma', icons: [] }, entries: 10 },
    ])
    await db.archetypeMappings.bulkPut(
      [ZETA, GAMMA].map(e => ({
        id: `manual-import:${e}`,
        provider: 'manual-import' as const,
        externalId: e,
        archetypeId: e,
        mappedBy: 'auto' as const,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      })),
    )
    const result = ok(await run('get_meta_shares', shares({ source: 'official' })))
    expect(result.provenance.source).toBe('official_import')
    expect(result.provenance.asOf).toBe('2026-11-25T08:00:00.000Z')
    expect((result.data as SharesData).rows[0]).toMatchObject({ archetypeId: ZETA, entries: 30 })
    expect(result.coverage).toMatchObject({ numerator: 40, denominator: 70 })
  })
})

describe('get_meta_matchup', () => {
  async function seedPairings(): Promise<{ t: MetaTournament; standings: MetaStanding[]; pairings: MetaPairing[] }> {
    const t = held(tour())
    const standings = pilots(t)
    const pairings = [
      pair(t, 1, 1, 2, 'player1Win'),
      pair(t, 2, 3, 4, 'player2Win'),
      pair(t, 3, 2, 1, 'player1Win'),
      pair(t, 4, 1, 2, 'tie'),
    ]
    await seedMeta({ tournaments: [t], standings, pairings })
    return { t, standings, pairings }
  }

  it('equals buildMatrix for the same selection', async () => {
    const { t, standings, pairings } = await seedPairings()
    const resolve = buildArchetypeResolver(await db.archetypeMappings.toArray())
    const matrix = buildMatrix({ tournaments: [t], pairings, standings, aggregateMatchups: [], resolve, phase: 'all', now: NOW })
    const cell = findCell(matrix.cells, ZETA, GAMMA)

    const result = ok(await run('get_meta_matchup', matchup()))
    const [out] = (result.data as MatchupData).cells
    expect(out).toMatchObject({ opponentArchetypeId: GAMMA, opponentName: 'Gamma Toolbox', wins: cell.W, losses: cell.L, ties: cell.T, n: cell.n, mirror: false })
    expect([out.wins, out.losses, out.ties, out.n]).toEqual([1, 2, 1, 4])
    expect(out.winRate).toBe(cellStat(cell, { coverage: 1, provisional: false }).rate)
    expect(result.coverage).toMatchObject({ numerator: 4, denominator: 4, unit: 'pairings', provisional: false })
    expect(result.provenance.methodology).toBe('lgs-stats-6.3/1')
  })

  it('cell is from the asked side and sums with the flipped cell to 1 minus the tie rate', async () => {
    await seedPairings()
    const ab = (ok(await run('get_meta_matchup', matchup())).data as MatchupData).cells[0]
    const ba = (ok(await run('get_meta_matchup', matchup({ archetypeId: GAMMA, opponentArchetypeId: ZETA }))).data as MatchupData).cells[0]
    expect([ab.wins, ab.losses]).toEqual([ba.losses, ba.wins])
    expect(ab.winRate).toBe(0.25)
    expect(ba.winRate).toBe(0.5)
    expect((ab.winRate ?? 0) + (ba.winRate ?? 0)).toBeCloseTo(1 - (ab.tieRate ?? 0))
  })

  it('byes, double losses and unknown outcomes are excluded and counted', async () => {
    const { t } = await seedPairings()
    await metaDb.pairings.bulkPut([pair(t, 5, 5, null, 'bye'), pair(t, 5, 3, 4, 'doubleLoss'), pair(t, 6, 1, 2, 'unknown')])
    const result = ok(await run('get_meta_matchup', matchup()))
    expect((result.data as MatchupData).cells[0].n).toBe(4)
    expect(result.coverage).toMatchObject({ numerator: 4, denominator: 7 })
    expect(result.coverage.exclusions).toMatchObject({ bye: 1, doubleLoss: 1, unknownOutcome: 1, tournamentsWithoutData: 0 })
  })

  it('a tournament without pairings makes the matrix provisional and is counted', async () => {
    await seedPairings()
    await metaDb.tournaments.put(tour(4))
    const result = ok(await run('get_meta_matchup', matchup()))
    expect(result.coverage.provisional).toBe(true)
    expect(result.coverage.exclusions.tournamentsWithoutData).toBe(1)
    expect(result.provenance.description).toContain('1 of 2 matching tournaments have pairings')
  })

  it('mirror cell reports matchCount as n and has no interval field', async () => {
    const { t } = await seedPairings()
    await metaDb.pairings.bulkPut([pair(t, 5, 5, 6, 'player1Win'), pair(t, 6, 6, 5, 'tie')])
    const result = ok(await run('get_meta_matchup', matchup({ archetypeId: ALPHA, opponentArchetypeId: ALPHA })))
    const [cell] = (result.data as MatchupData).cells
    expect(cell).toMatchObject({ mirror: true, n: 2, wins: 1, losses: 1, ties: 2, winRate: 0.25 })
    expect(Object.keys(cell).sort()).toEqual(
      ['mirror', 'n', 'opponentArchetypeId', 'opponentName', 'losses', 'small', 'tieRate', 'ties', 'winRate', 'wins'].sort(),
    )
    expect(JSON.stringify(result.data)).not.toMatch(/interval|"low"|"high"/)
  })

  it('a pair without data is returned with n 0 and winRate null', async () => {
    await seedPairings()
    const result = ok(await run('get_meta_matchup', matchup({ archetypeId: GAMMA, opponentArchetypeId: ALPHA })))
    const [cell] = (result.data as MatchupData).cells
    expect(cell).toMatchObject({ opponentArchetypeId: ALPHA, n: 0, wins: 0, losses: 0, ties: 0, winRate: null, tieRate: null, small: true })
  })

  it('without an opponent returns the largest samples first', async () => {
    const { t } = await seedPairings()
    await metaDb.pairings.bulkPut([
      pair(t, 5, 5, 6, 'player1Win'),
      pair(t, 6, 6, 5, 'tie'),
      pair(t, 7, 5, 1, 'player1Win'),
    ])
    const result = ok(await run('get_meta_matchup', matchup({ archetypeId: ALPHA, opponentArchetypeId: null })))
    const cells = (result.data as MatchupData).cells
    expect(cells.map(c => [c.opponentArchetypeId, c.n])).toEqual([
      [ALPHA, 2],
      [ZETA, 1],
    ])
    const limited = ok(await run('get_meta_matchup', matchup({ archetypeId: ZETA, opponentArchetypeId: null, limit: 1 })))
    expect((limited.data as MatchupData).cells).toHaveLength(1)
    expect((limited.data as MatchupData).cells[0].opponentArchetypeId).toBe(GAMMA)
  })

  it('an official import holding only aggregate matchup counts contributes its cells', async () => {
    const imported = tour(3, {
      id: 'manual-import:fictional-regional:r2',
      provider: 'manual-import',
      classification: { setting: 'in_person', official: 'yes', status: 'completed' },
      granularity: ['tournamentMetadata', 'aggregateMatchupCounts'],
      pinned: true,
      provenance: { provider: 'manual-import', externalId: 'r2', importedAt: '2026-11-26T08:00:00.000Z', sourceUrl: null, sourceName: 'Fictional dataset' },
    })
    const ext = (id: string) => ({ provider: 'manual-import' as const, externalId: id, name: id, icons: [] })
    await seedMeta({
      tournaments: [imported],
      aggregateMatchups: [{ id: 'm1', tournamentId: imported.id, a: ext(ZETA), b: ext(GAMMA), wins: 6, losses: 3, ties: 1 }],
    })
    await db.archetypeMappings.bulkPut(
      [ZETA, GAMMA].map(e => ({
        id: `manual-import:${e}`,
        provider: 'manual-import' as const,
        externalId: e,
        archetypeId: e,
        mappedBy: 'auto' as const,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      })),
    )
    const result = ok(await run('get_meta_matchup', matchup({ source: 'official' })))
    const [cell] = (result.data as MatchupData).cells
    expect([cell.wins, cell.losses, cell.ties, cell.n]).toEqual([6, 3, 1, 10])
    expect(cell.winRate).toBe(0.6)
    expect(result.coverage).toMatchObject({ numerator: 10, denominator: 10 })
    expect(result.provenance.source).toBe('official_import')
  })
})

describe('get_archetype_results', () => {
  it('aliases players consistently and never returns a name, display name or country', async () => {
    const t1 = held(tour(3))
    const t2 = held(tour(6))
    const [alpha, bravo, charlie, delta] = NAMES
    const s1 = [
      renamed({ ...standing(t1, 1, ZETA), placing: 1 }, alpha),
      renamed({ ...standing(t1, 2, GAMMA), placing: 2 }, bravo),
      renamed({ ...standing(t1, 3, ZETA), placing: 3 }, charlie),
    ]
    const s2 = [renamed({ ...standing(t2, 1, ZETA), placing: 2 }, alpha), renamed({ ...standing(t2, 2, ZETA), placing: 9 }, delta)]
    await seedMeta({ tournaments: [t1, t2], standings: [...s1, ...s2] })

    const result = ok(await run('get_archetype_results', results()))
    const rows = (result.data as ResultsData).rows
    expect(rows.map(r => r.placing)).toEqual([1, 2, 3, 9])
    expect(rows[0].player).toBe(rows[1].player)
    expect(new Set(rows.map(r => r.player)).size).toBe(3)
    for (const r of rows) expect(r.player).toMatch(PLAYER_ALIAS_RE)
    expect(rows[0].record).toEqual({ wins: 3, losses: 3, ties: 0, n: 6 })
    const text = JSON.stringify(result)
    for (const m of MARKERS) expect(text).not.toContain(m)
    expect(result.coverage).toMatchObject({ numerator: 4, denominator: 4, unit: 'standings' })
  })

  it('the alias is stable across two tool calls sharing a context', async () => {
    const t = held(tour())
    const [alpha, bravo] = NAMES
    await seedMeta({
      tournaments: [t],
      standings: [renamed({ ...standing(t, 1, GAMMA), placing: 1 }, bravo), renamed({ ...standing(t, 2, ZETA), placing: 2 }, alpha)],
    })
    const shared = ctx()
    const first = (ok(await run('get_archetype_results', results({ archetypeId: GAMMA }), shared)).data as ResultsData).rows
    const second = (ok(await run('get_archetype_results', results({ archetypeId: ZETA }), shared)).data as ResultsData).rows
    expect(first[0].player).toBe('player-01')
    expect(second[0].player).toBe('player-02')
    const again = (ok(await run('get_archetype_results', results({ archetypeId: GAMMA }), shared)).data as ResultsData).rows
    expect(again[0].player).toBe(first[0].player)
    const fresh = (ok(await run('get_archetype_results', results({ archetypeId: ZETA }))).data as ResultsData).rows
    expect(fresh[0].player).toBe('player-01')
  })

  it('decklists are attached only when asked and rows are capped at 5', async () => {
    const t = held(tour(3, { hasDecklists: true }), ['decklists'])
    const standings = Array.from({ length: 7 }, (_, i) => standing(t, i + 1, ZETA))
    const decklists: MetaDecklist[] = standings.slice(0, 3).map(s => ({
      id: s.id,
      tournamentId: t.id,
      player: s.player,
      cards: [card('Fictional Mon'), card('Fictional Trainer')],
    }))
    await seedMeta({ tournaments: [t], standings, decklists })

    const without = ok(await run('get_archetype_results', results()))
    const plain = (without.data as ResultsData).rows
    expect(plain).toHaveLength(7)
    expect(plain.every(r => r.decklist === null)).toBe(true)
    expect(without.coverage.exclusions).not.toHaveProperty('withoutDecklist')

    const withLists = ok(await run('get_archetype_results', results({ includeDecklists: true, limit: 10 })))
    const rows = (withLists.data as ResultsData).rows
    expect(rows).toHaveLength(5)
    expect(rows.slice(0, 3).every(r => r.decklist?.length === 2)).toBe(true)
    expect(rows.slice(3).every(r => r.decklist === null)).toBe(true)
    expect(withLists.coverage).toMatchObject({ numerator: 5, denominator: 7 })
  })

  it('standings without a decklist are counted in exclusions', async () => {
    const t = held(tour(3, { hasDecklists: true }), ['decklists'])
    const standings = [1, 2, 3, 4].map(n => standing(t, n, ZETA))
    await seedMeta({ tournaments: [t], standings, decklists: [{ id: standings[0].id, tournamentId: t.id, player: standings[0].player, cards: [card('Fictional Mon')] }] })
    const bare = tour(4)
    await metaDb.tournaments.put(bare)
    const result = ok(await run('get_archetype_results', results({ includeDecklists: true })))
    expect(result.coverage.exclusions).toMatchObject({ withoutDecklist: 3, tournamentsWithoutStandings: 1 })
    expect(result.coverage.provisional).toBe(true)
  })

  it('multideck events attribute no standing to an archetype and are counted', async () => {
    const t = held(tour(), [])
    const multi = { ...held(tour(4)), multideck: true }
    await seedMeta({ tournaments: [t, multi], standings: [standing(t, 1, ZETA), standing(multi, 1, ZETA)] })
    const result = ok(await run('get_archetype_results', results()))
    expect((result.data as ResultsData).rows).toHaveLength(1)
    expect(result.coverage.exclusions).toMatchObject({ multideckTournaments: 1 })
  })

  it('the tournament name goes through the scrub and is cut to 120 characters', async () => {
    const t = held(tour(3, { name: `Cup of ${NAMES[0]} ${'x'.repeat(200)}`, organizerName: 'ZZ-ORGANIZER' }))
    await seedMeta({ tournaments: [t], standings: [standing(t, 1, ZETA)] })
    const c = ctx({ scrub: text => text.split(NAMES[0]).join('Player') })
    const result = ok(await run('get_archetype_results', results(), c))
    const [row] = (result.data as ResultsData).rows
    expect(row.tournament.name.length).toBeLessThanOrEqual(120)
    expect(row.tournament.name.startsWith('Cup of Player ')).toBe(true)
    for (const m of MARKERS) expect(JSON.stringify(result)).not.toContain(m)
  })

  it('players with no placing sort last and a missing player count is null, never 0', async () => {
    const t = held(tour(3, { players: null }))
    await seedMeta({ tournaments: [t], standings: [{ ...standing(t, 1, ZETA), placing: null }, { ...standing(t, 2, ZETA), placing: 4 }] })
    const rows = (ok(await run('get_archetype_results', results({ minPlayers: 0 }))).data as ResultsData).rows
    expect(rows.map(r => r.placing)).toEqual([4, null])
    expect(rows[0].tournament.players).toBeNull()
  })

  it('an over-size result drops whole rows, flags truncated and keeps the denominator', async () => {
    const t = held(tour(3, { hasDecklists: true }), ['decklists'])
    const standings = Array.from({ length: 5 }, (_, i) => standing(t, i + 1, ZETA))
    const cards = Array.from({ length: 40 }, (_, i) => card(`Fictional Card Number ${i}`))
    await seedMeta({ tournaments: [t], standings })
    await metaDb.decklists.bulkPut(standings.map(s => ({ id: s.id, tournamentId: t.id, player: s.player, cards })))
    const result = ok(await run('get_archetype_results', results({ includeDecklists: true, limit: 5 }), ctx({ maxBytes: 9_000 })))
    expect(result.truncated).toBe(true)
    const rows = (result.data as ResultsData).rows
    expect(rows.length).toBeLessThan(5)
    expect(rows.length).toBeGreaterThan(0)
    expect(result.coverage).toMatchObject({ numerator: rows.length, denominator: 5 })
    expect(byteLength(result)).toBeLessThanOrEqual(9_000)
  })
})

describe('privacy across the three tools', () => {
  it('no marker username appears in any result, including decklists and errors', async () => {
    const t = held(tour(3, { organizerName: 'ZZ-ORGANIZER', name: `Fictional Cup ${NAMES[1]}` }), ['decklists'])
    const players = [NAMES[0], NAMES[1], NAMES[2], NAMES[3]]
    const standings = [
      renamed({ ...standing(t, 1, ZETA), placing: 1 }, players[0]),
      renamed({ ...standing(t, 2, GAMMA), placing: 2 }, players[1]),
      renamed({ ...standing(t, 3, ZETA), placing: 3 }, players[2]),
      renamed({ ...standing(t, 4, GAMMA), placing: 4 }, players[3]),
    ]
    const pairings = [
      { ...pair(t, 1, 1, 2, 'player1Win'), id: 'pr1', player1: players[0], player2: players[1] },
      { ...pair(t, 2, 3, 4, 'player2Win'), id: 'pr2', player1: players[2], player2: players[3] },
    ]
    const decklists = standings.map(s => ({ id: s.id, tournamentId: t.id, player: s.player, cards: [card('Fictional Mon')] }))
    await seedMeta({ tournaments: [t], standings, pairings, decklists })
    const scrub = (text: string): string => NAMES.reduce((acc, n) => acc.split(n).join('Player'), text)
    const shared = ctx({ scrub })

    const outputs = [
      await run('get_meta_shares', shares(), shared),
      await run('get_meta_matchup', matchup(), shared),
      await run('get_meta_matchup', matchup({ opponentArchetypeId: null }), shared),
      await run('get_archetype_results', results({ includeDecklists: true }), shared),
      await run('get_archetype_results', results({ archetypeId: players[0] }), shared),
      await run('get_meta_shares', shares({ source: 'official' }), shared),
    ]
    expect(outputs.filter(o => o.ok).length).toBe(4)
    for (const output of outputs) {
      const text = JSON.stringify(output)
      for (const m of MARKERS) expect(text).not.toContain(m)
    }
  })

  it('a database failure is a fixed unavailable message that carries no data', async () => {
    const t = held(tour())
    await seedMeta({ tournaments: [t], standings: [renamed(standing(t, 1, ZETA), NAMES[0])] })
    const original = metaDb.standings.where.bind(metaDb.standings)
    metaDb.standings.where = (() => {
      throw new Error(`broken ${NAMES[0]}`)
    }) as typeof metaDb.standings.where
    try {
      const result = await executeToolCall({ name: 'get_meta_shares', arguments: JSON.stringify(shares()) }, ctx())
      expect(result).toMatchObject({ ok: false, error: 'unavailable', message: 'This data could not be read' })
      expect(JSON.stringify(result)).not.toContain(NAMES[0])
    } finally {
      metaDb.standings.where = original as typeof metaDb.standings.where
    }
  })
})

describe('contract and read-only behaviour', () => {
  it('the three handlers are registered and run through the executor', async () => {
    const t = held(tour())
    await seedMeta({ tournaments: [t], standings: pilots(t), pairings: [pair(t, 1, 1, 2, 'player1Win')] })
    const names: ClientToolName[] = ['get_meta_shares', 'get_meta_matchup', 'get_archetype_results']
    const args = { get_meta_shares: shares(), get_meta_matchup: matchup(), get_archetype_results: results() }
    const shared = ctx()
    for (const name of names) {
      expect(TOOL_HANDLERS[name]).toBeDefined()
      const result = await executeToolCall({ name, arguments: JSON.stringify(args[name as MetaToolName]) }, shared)
      expect(result.ok).toBe(true)
    }
  })

  it('every ok result validates against its schema and stays under the byte limit', async () => {
    const t = held(tour(), ['decklists'])
    await seedMeta({ tournaments: [t], standings: pilots(t), pairings: [pair(t, 1, 1, 2, 'player1Win'), pair(t, 2, 5, 6, 'tie')] })
    const outputs = [
      await run('get_meta_shares', shares()),
      await run('get_meta_matchup', matchup()),
      await run('get_meta_matchup', matchup({ opponentArchetypeId: null })),
      await run('get_archetype_results', results()),
      await run('get_archetype_results', results({ includeDecklists: true })),
    ]
    for (const o of outputs) {
      expect(o.ok).toBe(true)
      expect(toolResultSchema(o.tool).safeParse(o).success).toBe(true)
      expect(byteLength(o)).toBeLessThanOrEqual(MAX_TOOL_RESULT_BYTES)
    }
  })

  it('tools write nothing to metaDb or db', async () => {
    const t = held(tour())
    const imported = tour(4, { id: 'manual-import:fictional-regional:r3', provider: 'manual-import', granularity: ['tournamentMetadata'] })
    await seedMeta({ tournaments: [t, imported], standings: pilots(t), pairings: [pair(t, 1, 1, 2, 'player1Win')] })
    const snapshot = async (): Promise<Record<string, unknown[]>> => {
      const out: Record<string, unknown[]> = {}
      for (const table of [...metaDb.tables, ...db.tables]) out[`${table.db.name}.${table.name}`] = await table.toArray()
      return out
    }
    const before = await snapshot()
    await run('get_meta_shares', shares({ source: 'all' }))
    await run('get_meta_matchup', matchup())
    await run('get_archetype_results', results({ includeDecklists: true }))
    await run('get_meta_shares', shares({ source: 'official' }))
    expect(await snapshot()).toEqual(before)
  })
})

function importedTournament(slug: string, overrides: Partial<MetaTournament> = {}): MetaTournament {
  return tour(3, {
    id: `manual-import:${slug}:r1`,
    provider: 'manual-import',
    externalId: 'r1',
    classification: { setting: 'in_person', official: 'yes', status: 'completed' },
    granularity: ['tournamentMetadata', 'aggregateMetagameCounts'],
    pinned: true,
    provenance: { provider: 'manual-import', externalId: 'r1', importedAt: '2026-11-27T08:00:00.000Z', sourceUrl: null, sourceName: 'Fictional dataset' },
    ...overrides,
  })
}

async function mapManualImport(): Promise<void> {
  await db.archetypeMappings.bulkPut(
    [ZETA, GAMMA, ALPHA].map(e => ({
      id: `manual-import:${e}`,
      provider: 'manual-import' as const,
      externalId: e,
      archetypeId: e,
      mappedBy: 'auto' as const,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    })),
  )
}

describe('fix round 1: labeling, cost and contract adoption', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('an unknown archetype is not_found even when nothing is downloaded', async () => {
    for (const [name, args] of [
      ['get_meta_matchup', matchup({ archetypeId: NAMES[0] })],
      ['get_meta_matchup', matchup({ opponentArchetypeId: NAMES[0] })],
      ['get_archetype_results', results({ archetypeId: NAMES[0] })],
    ] as const) {
      const result = await run(name, args)
      expect(result).toMatchObject({ ok: false, error: 'not_found', message: 'No archetype has this id' })
      expect(JSON.stringify(result)).not.toContain(NAMES[0])
    }
    expect(await run('get_meta_matchup', matchup())).toMatchObject({ ok: false, error: 'no_data' })
  })

  it('the matchup note says coverage counts every pairing of the selection and a cell sample is its own n', async () => {
    const t = held(tour())
    await seedMeta({ tournaments: [t], standings: pilots(t), pairings: [pair(t, 1, 1, 2, 'player1Win')] })
    const result = ok(await run('get_meta_matchup', matchup()))
    expect(result.coverage.note).toBe(
      "Coverage counts every pairing of the selected tournaments, not this archetype's. A cell's sample is its own n. Valid pairing record from the asked side; ties are non-wins.",
    )
    expect(MATCHUP_NOTE.length).toBeLessThanOrEqual(200)
  })

  it('only the matching standings decklists are read, never another archetype', async () => {
    const t = held(tour(3), ['decklists'])
    const standings = [standing(t, 1, ZETA), standing(t, 2, ZETA), standing(t, 3, GAMMA), standing(t, 4, GAMMA)]
    const decklists: MetaDecklist[] = standings.map((s, i) => ({
      id: s.id,
      tournamentId: t.id,
      player: s.player,
      cards: [card(i < 2 ? 'Zeta List Card' : 'Gamma Only Card')],
    }))
    decklists.splice(1, 1)
    await seedMeta({ tournaments: [t], standings, decklists })
    const bulkGet = vi.spyOn(metaDb.decklists, 'bulkGet')
    const where = vi.spyOn(metaDb.decklists, 'where')
    const toArray = vi.spyOn(metaDb.decklists, 'toArray')

    const result = ok(await run('get_archetype_results', results({ includeDecklists: true })))
    expect(bulkGet).toHaveBeenCalledTimes(1)
    expect([...(bulkGet.mock.calls[0][0] as string[])].sort()).toEqual([standings[0].id, standings[1].id].sort())
    expect(where).not.toHaveBeenCalled()
    expect(toArray).not.toHaveBeenCalled()
    expect(JSON.stringify(result)).not.toContain('Gamma Only Card')
    expect(result.coverage.exclusions.withoutDecklist).toBe(1)
    expect((result.data as ResultsData).rows.map(r => r.decklist === null)).toEqual([false, true])
  })

  it('without decklists asked, no decklist table is read at all', async () => {
    const t = held(tour(3))
    await seedMeta({ tournaments: [t], standings: tenStandings(t) })
    const bulkGet = vi.spyOn(metaDb.decklists, 'bulkGet')
    const where = vi.spyOn(metaDb.decklists, 'where')
    ok(await run('get_archetype_results', results()))
    expect(bulkGet).not.toHaveBeenCalled()
    expect(where).not.toHaveBeenCalled()
  })

  it('official and setting are reported as stored, never coerced', async () => {
    const stored = [
      ['yes', 'online'],
      ['no', 'in_person'],
      ['unknown', 'unknown'],
    ] as const
    const tournaments = stored.map(([official, setting], i) =>
      held(tour(3 + i, { classification: { setting, official, status: 'unknown' } })),
    )
    await seedMeta({ tournaments, standings: tournaments.map(t => standing(t, 1, ZETA)) })
    const rows = (ok(await run('get_archetype_results', results())).data as ResultsData).rows
    expect(rows.map(r => [r.tournament.official, r.tournament.setting]).sort()).toEqual(stored.map(([o, s]) => [o, s]).sort())
    for (const r of rows) expect(TOURNAMENT_SETTINGS).toContain(r.tournament.setting)
  })

  it('a manual-import tournament id goes through the scrub and is cut to 80', async () => {
    const imported = importedTournament(`regional-${NAMES[0]}`, { granularity: ['tournamentMetadata', 'standings'] })
    const long = importedTournament(`long-${'x'.repeat(120)}`, { granularity: ['tournamentMetadata', 'standings'] })
    await seedMeta({ tournaments: [imported, long], standings: [standing(imported, 1, ZETA), standing(long, 1, ZETA)] })
    await mapManualImport()
    const scrub = (text: string): string => text.split(NAMES[0]).join('Player')
    const result = ok(await run('get_archetype_results', results({ source: 'official' }), ctx({ scrub })))
    const ids = (result.data as ResultsData).rows.map(r => r.tournament.id)
    expect(ids).toHaveLength(2)
    expect(ids.some(i => i.startsWith('manual-import:regional-Player:'))).toBe(true)
    expect(ids.every(i => i.length <= 80)).toBe(true)
    for (const m of MARKERS) expect(JSON.stringify(result)).not.toContain(m)
  })

  it('a decklist over 40 lines or with invalid counts says how many lines were left out', async () => {
    const t = held(tour(3), ['decklists'])
    const s = standing(t, 1, ZETA)
    const cards = [...Array.from({ length: 43 }, (_, i) => card(`Fictional Card ${i}`)), card('Zero Count', 0), card('Huge Count', 99)]
    await seedMeta({ tournaments: [t], standings: [s], decklists: [{ id: s.id, tournamentId: t.id, player: s.player, cards }] })
    const result = ok(await run('get_archetype_results', results({ includeDecklists: true })))
    const [row] = (result.data as ResultsData).rows
    expect(row.decklist).toHaveLength(40)
    expect(result.coverage.exclusions.decklistLinesLeftOut).toBe(5)
    expect(result.coverage.note).toContain('5 decklist lines left out')
  })

  it('a period id longer than the schema bound is cut, not an invalid result', async () => {
    const id = `p-${'x'.repeat(100)}`
    await db.competitivePeriods.put({
      id,
      name: 'Long period',
      format: 'standard',
      platform: 'any',
      effectiveFrom: '2026-11-01',
      legalExpansions: [],
      regulationMarks: [],
      source: 'user',
      verification: 'verified',
      version: 1,
    })
    const t = held(tour(3))
    await seedMeta({ tournaments: [t], standings: tenStandings(t) })
    const body = ok(await run('get_meta_shares', shares())).data as SharesData
    expect(body.filter.periodId).toHaveLength(80)
  })

  it('the matchup counts tournaments waiting for details in its total, as the meta pages do', async () => {
    const t = held(tour(3))
    await seedMeta({ tournaments: [t], standings: pilots(t), pairings: [pair(t, 1, 1, 2, 'player1Win')] })
    const settled = ok(await run('get_meta_matchup', matchup()))
    awaiting.extra = 2
    try {
      const waiting = ok(await run('get_meta_matchup', matchup()))
      expect(waiting.coverage.provisional).toBe(true)
      expect(waiting.coverage.exclusions.tournamentsWithoutData).toBe((settled.coverage.exclusions.tournamentsWithoutData ?? 0) + 2)
    } finally {
      awaiting.extra = 0
    }
  })

  it('pins the exclusion key set of each tool and keeps it inside the shared limits', async () => {
    const t = held(tour(3), ['decklists'])
    const multi = { ...held(tour(4)), multideck: true }
    const bare = tour(5)
    const s = [...pilots(t), standing(t, 7, null), standing(multi, 1, ZETA)]
    const cards = [...Array.from({ length: 41 }, (_, i) => card(`Fictional Card ${i}`))]
    await seedMeta({
      tournaments: [t, multi, bare],
      standings: s,
      pairings: [pair(t, 1, 1, 2, 'player1Win')],
      decklists: [{ id: s[0].id, tournamentId: t.id, player: s[0].player, cards }],
    })
    const sharesResult = ok(await run('get_meta_shares', shares()))
    const matchupResult = ok(await run('get_meta_matchup', matchup()))
    const resultsResult = ok(await run('get_archetype_results', results({ includeDecklists: true })))

    const keys = (r: Ok): string[] => Object.keys(r.coverage.exclusions).sort()
    expect(keys(sharesResult)).toEqual(['awaitingDetails', 'multideckEntries', 'multideckTournaments', 'tournamentsWithoutData', 'unclassified'])
    expect(keys(matchupResult)).toEqual(
      [
        'aggregateDuplicate',
        'aggregateMirror',
        'aggregatePhaseUnknown',
        'aggregateUnmapped',
        'bye',
        'doubleLoss',
        'multideck',
        'phaseFiltered',
        'tournamentsWithoutData',
        'unclassified',
        'unknownOutcome',
      ].sort(),
    )
    expect(keys(resultsResult)).toEqual(['decklistLinesLeftOut', 'multideckTournaments', 'tournamentsWithoutStandings', 'withoutDecklist'])
    for (const r of [sharesResult, matchupResult, resultsResult]) {
      const k = keys(r)
      expect(k.length).toBeLessThanOrEqual(MAX_EXCLUSION_KEYS)
      for (const key of k) expect(key).toMatch(EXCLUSION_KEY_RE)
    }
  })

  it('a Play event linked to an official import is counted once, only a confirmed link counts', async () => {
    const play = held(tour(3))
    const imported = importedTournament('linked')
    await seedMeta({ tournaments: [play, imported], standings: tenStandings(play) })
    await metaDb.aggregateMeta.put({
      id: 'agg-linked',
      tournamentId: imported.id,
      archetype: { provider: 'manual-import', externalId: ZETA, name: 'Zeta', icons: [] },
      entries: 30,
    })
    await mapManualImport()
    const link = (status: 'suggested' | 'confirmed') => ({
      id: [play.id, imported.id].sort().join('|'),
      a: play.id,
      b: imported.id,
      status,
      score: 1,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    })
    const all = shares({ source: 'all' })

    await metaDb.tournamentLinks.put(link('suggested'))
    expect(((ok(await run('get_meta_shares', all))).data as SharesData).tournaments).toBe(2)

    await metaDb.tournamentLinks.put(link('confirmed'))
    const shared = ok(await run('get_meta_shares', all)).data as SharesData
    expect(shared.tournaments).toBe(1)
    expect(shared.totalEntries).toBe(10)
    const rows = (ok(await run('get_archetype_results', results({ source: 'all' }))).data as ResultsData).rows
    expect(rows).toHaveLength(5)
    expect(new Set(rows.map(r => r.tournament.id))).toEqual(new Set([play.id]))
    const cells = ok(await run('get_meta_matchup', matchup({ source: 'all' })))
    expect(cells.coverage.exclusions.tournamentsWithoutData).toBe(0)
  })

  it('the same player in two tournaments gets each tournament own decklist and one alias', async () => {
    const t1 = held(tour(3), ['decklists'])
    const t2 = held(tour(6), ['decklists'])
    const s1 = renamed({ ...standing(t1, 1, ZETA), placing: 1 }, NAMES[0])
    const s2 = renamed({ ...standing(t2, 1, ZETA), placing: 1 }, NAMES[0])
    await seedMeta({
      tournaments: [t1, t2],
      standings: [s1, s2],
      decklists: [
        { id: s1.id, tournamentId: t1.id, player: NAMES[0], cards: [card('List One Card')] },
        { id: s2.id, tournamentId: t2.id, player: NAMES[0], cards: [card('List Two Card')] },
      ],
    })
    const result = ok(await run('get_archetype_results', results({ includeDecklists: true })))
    const rows = (result.data as ResultsData).rows
    expect(rows).toHaveLength(2)
    expect(rows[0].player).toBe(rows[1].player)
    const byTournament = new Map(rows.map(r => [r.tournament.id, r.decklist?.[0].name]))
    expect(byTournament.get(t1.id)).toBe('List One Card')
    expect(byTournament.get(t2.id)).toBe('List Two Card')
    for (const m of MARKERS) expect(JSON.stringify(result)).not.toContain(m)
  })

  it('source all gives meta_mixed, asOf from the latest fetch or import, and never calls fetch', async () => {
    const fetchStub = vi.fn(() => {
      throw new Error('network is not allowed')
    })
    vi.stubGlobal('fetch', fetchStub)
    const fetched = (at: string) => ({ provider: 'limitless-play' as const, externalId: 'fx', fetchedAt: at, sourceUrl: null, sourceName: 'Limitless Play' })
    const play = held(tour(3, { provenance: fetched('2026-11-20T10:00:00.000Z') }))
    const imported = importedTournament('mixed')
    await seedMeta({ tournaments: [play, imported], standings: tenStandings(play) })
    await mapManualImport()

    for (const name of ['get_meta_shares', 'get_meta_matchup', 'get_archetype_results'] as const) {
      const args = { get_meta_shares: shares({ source: 'all' }), get_meta_matchup: matchup({ source: 'all' }), get_archetype_results: results({ source: 'all' }) }
      const result = ok(await run(name, args[name]))
      expect(result.provenance.source).toBe('meta_mixed')
      expect(result.provenance.asOf).toBe('2026-11-27T08:00:00.000Z')
    }

    await metaDb.tournaments.put({ ...play, provenance: fetched('2026-11-28T09:30:00.000Z') })
    expect(ok(await run('get_meta_shares', shares({ source: 'all' }))).provenance.asOf).toBe('2026-11-28T09:30:00.000Z')
    expect(fetchStub).not.toHaveBeenCalled()
  })
})
