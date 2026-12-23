import { describe, expect, it } from 'vitest'
import standingsFixture from '../providers/__fixtures__/standings.json'
import pairingsFixture from '../providers/__fixtures__/pairings.json'
import detailsFixture from '../providers/__fixtures__/details.json'
import {
  LpDetails,
  LpPairings,
  LpStandings,
  toPairings,
  toStandings,
} from '../providers/limitlessPlay.schemas'
import type { DatasetGranularity, ProviderId, TournamentPhase } from '../providers/types'
import { winRate } from '../utils/wilson'
import type {
  ArchetypeResolver,
  MetaAggregateMeta,
  MetaPairing,
  MetaStanding,
  MetaTournament,
  TournamentLink,
} from './types'
import {
  ANALYSES_BY_LEVEL,
  analysesFor,
  availability,
  dedupeLinked,
  matchupFromSide,
  metaShare,
  mirrorStats,
  playerArchetypeIndex,
  topCutSize,
  validPairingRecord,
} from './metaStats'
import type { PairingObservation } from './metaStats'

const NOW = new Date('2026-11-30T12:00:00.000Z')
const FETCHED_AT = '2026-11-29T12:00:00.000Z'
const EXTERNAL_ID = '6b09cc81ada8eea1c94d4083'
const FIXTURE_ID = `limitless-play:${EXTERNAL_ID}`
const FIXTURE_PHASES: TournamentPhase[] = LpDetails.parse(detailsFixture).phases
const TOP_CUT_PHASES: TournamentPhase[] = [
  { phase: 1, type: 'SWISS', rounds: 8, mode: 'BO3' },
  { phase: 2, type: 'SINGLE_ELIMINATION', rounds: 3, mode: 'BO3' },
]

const PAIRING_TOURNAMENT_ID = 'limitless-play:pairings'

const identity: ArchetypeResolver = (_provider, externalId) => externalId

function tournament(provider: ProviderId, externalId: string, overrides: Partial<MetaTournament> = {}): MetaTournament {
  return {
    id: `${provider}:${externalId}`,
    provider,
    externalId,
    name: `Fictional Cup ${externalId}`,
    date: '2026-11-28T14:00:00.000Z',
    format: 'STANDARD',
    players: 10,
    organizerId: null,
    organizerName: null,
    country: null,
    city: null,
    platform: null,
    classification: { setting: 'online', official: 'no', status: 'unknown' },
    phases: null,
    hasDecklists: null,
    multideck: null,
    granularity: ['tournamentMetadata'],
    importId: null,
    pinned: false,
    provenance: { provider, externalId, fetchedAt: FETCHED_AT, sourceUrl: null, sourceName: 'Fictional source' },
    discoveredAt: FETCHED_AT,
    updatedAt: FETCHED_AT,
    ...overrides,
  }
}

function fixtureTournament(overrides: Partial<MetaTournament> = {}): MetaTournament {
  return tournament('limitless-play', EXTERNAL_ID, {
    phases: FIXTURE_PHASES,
    granularity: ['tournamentMetadata', 'standings', 'individualPairings'],
    ...overrides,
  })
}

function fixtureStandings(tournamentId = FIXTURE_ID): MetaStanding[] {
  const ctx = { tournamentId: EXTERNAL_ID, fetchedAt: FETCHED_AT }
  return toStandings(LpStandings.parse(standingsFixture), ctx).map((s) => ({
    id: `${tournamentId}:${s.player}`,
    tournamentId,
    player: s.player,
    displayName: s.displayName,
    country: s.country,
    placing: s.placing,
    record: s.record,
    dropRound: s.dropRound,
    archetype: s.archetype,
    provenance: s.provenance,
  }))
}

function fixturePairings(): MetaPairing[] {
  const ctx = { tournamentId: EXTERNAL_ID, fetchedAt: FETCHED_AT }
  return toPairings(LpPairings.parse(pairingsFixture), ctx).map((p) => ({
    id: `${FIXTURE_ID}:${p.phase}:${p.round}:${p.table ?? p.player1}`,
    tournamentId: FIXTURE_ID,
    ...p,
  }))
}

function standingRow(tournamentId: string, player: string, archetypeId: string | null, placing: number | null): MetaStanding {
  return {
    id: `${tournamentId}:${player}`,
    tournamentId,
    player,
    displayName: player,
    country: null,
    placing,
    record: { wins: 3, losses: 2, ties: 0 },
    dropRound: null,
    archetype:
      archetypeId === null
        ? null
        : { provider: 'limitless-play', externalId: archetypeId, name: archetypeId, icons: [] },
    provenance: { provider: 'limitless-play', externalId: tournamentId, fetchedAt: FETCHED_AT, sourceUrl: null, sourceName: 'Fictional source' },
  }
}

function aggregateRow(tournamentId: string, archetypeId: string, entries: number): MetaAggregateMeta {
  return {
    id: `${tournamentId}:${archetypeId}`,
    tournamentId,
    archetype: { provider: 'manual-import', externalId: archetypeId, name: archetypeId, icons: [] },
    entries,
  }
}

function pairingRow(overrides: Partial<MetaPairing>): MetaPairing {
  return {
    id: 'x',
    tournamentId: PAIRING_TOURNAMENT_ID,
    round: 1,
    phase: 1,
    table: 1,
    player1: 'player-01',
    player2: 'player-02',
    outcome: 'player1Win',
    provenance: { provider: 'limitless-play', externalId: 't', fetchedAt: FETCHED_AT, sourceUrl: null, sourceName: 'Fictional source' },
    ...overrides,
  }
}

function pairingTournament(overrides: Partial<MetaTournament> = {}): MetaTournament {
  return tournament('limitless-play', 'pairings', { granularity: ['individualPairings'], ...overrides })
}

function obs(a: string, b: string, result: PairingObservation['result']): PairingObservation {
  return { tournamentId: 't', round: 1, phase: 1, a, b, result, mirror: a === b }
}

function link(a: string, b: string, status: TournamentLink['status']): TournamentLink {
  const [x, y] = [a, b].sort()
  return { id: `${x}|${y}`, a: x, b: y, status, score: 1, createdAt: FETCHED_AT, updatedAt: FETCHED_AT }
}

describe('metaShare', () => {
  it('meta share from the standings fixture', () => {
    const result = metaShare({
      tournaments: [fixtureTournament()],
      standings: fixtureStandings(),
      aggregates: [],
      resolve: identity,
      now: NOW,
    })
    expect(result.totalEntries).toBe(10)
    expect(result.classifiedEntries).toBe(10)
    expect(result.coverage).toBe(1)
    expect(result.tournaments).toBe(1)
    expect(result.tournamentsWithData).toBe(1)
    expect(result.provisional).toBe(false)
    expect(result.exclusions).toEqual({ unclassified: 0, multideck: { tournaments: 0, entries: 0 } })
    const talonflame = result.rows.find((r) => r.archetypeId === 'talonflame-dusknoir')
    expect(talonflame?.entries).toBe(2)
    expect(talonflame?.share).toEqual({
      numerator: 2,
      denominator: 10,
      coverage: 1,
      provisional: false,
      exclusions: { unclassified: 0, multideck: 0 },
    })
    expect(talonflame?.officialRecord).toEqual({ wins: 6, losses: 3, ties: 1 })
    expect(talonflame?.officialRecordEntries).toBe(2)
  })

  it('sorts rows by entries desc then archetypeId, and entries sum to classified', () => {
    const result = metaShare({
      tournaments: [fixtureTournament()],
      standings: fixtureStandings(),
      aggregates: [],
      resolve: identity,
      now: NOW,
    })
    expect(result.rows.map((r) => r.archetypeId)).toEqual([
      'n-zoroark',
      'talonflame-dusknoir',
      'alakazam-dudunsparce',
      'dhelmise-pbl',
      'dragapult-ex',
      'lucario-hariyama',
      'slowking-scr',
      'toucannon-pbl',
    ])
    expect(result.rows.reduce((sum, r) => sum + r.entries, 0)).toBe(result.classifiedEntries)
  })

  it('zero data never yields a rate', () => {
    const withoutStandings = tournament('limitless-play', 'empty-a')
    const standingsLevelNoRows = tournament('limitless-play', 'empty-b', { granularity: ['tournamentMetadata', 'standings'] })
    const result = metaShare({
      tournaments: [withoutStandings, standingsLevelNoRows],
      standings: [],
      aggregates: [],
      resolve: identity,
      now: NOW,
    })
    expect(result.rows).toEqual([])
    expect(result.totalEntries).toBe(0)
    expect(result.coverage).toBeNull()
    expect(result.tournaments).toBe(2)
    expect(result.tournamentsWithData).toBe(0)
    expect(result.provisional).toBe(true)
  })

  it('aggregate-only import contributes entries but no official record', () => {
    const imported = tournament('manual-import', 'fictional:regional-a', {
      granularity: ['tournamentMetadata', 'aggregateMetagameCounts'],
      classification: { setting: 'in_person', official: 'yes', status: 'completed' },
    })
    const result = metaShare({
      tournaments: [imported],
      standings: [],
      aggregates: [aggregateRow(imported.id, 'deck-a', 30), aggregateRow(imported.id, 'deck-b', 10)],
      resolve: identity,
      now: NOW,
    })
    expect(result.totalEntries).toBe(40)
    expect(result.tournamentsWithData).toBe(1)
    expect(result.provisional).toBe(false)
    const deckA = result.rows[0]
    expect(deckA.archetypeId).toBe('deck-a')
    expect(deckA.share).toMatchObject({ numerator: 30, denominator: 40 })
    expect(deckA.officialRecordEntries).toBe(0)
    expect(deckA.officialRecord).toEqual({ wins: 0, losses: 0, ties: 0 })
    expect(deckA.topCut).toEqual({ entries: 0, eligibleEntries: 0 })
  })

  it('declared players above the aggregate rows count as unclassified', () => {
    const imported = tournament('manual-import', 'fictional:regional-b', {
      players: 200,
      granularity: ['tournamentMetadata', 'aggregateMetagameCounts'],
      classification: { setting: 'in_person', official: 'yes', status: 'completed' },
    })
    const result = metaShare({
      tournaments: [imported],
      standings: [],
      aggregates: [aggregateRow(imported.id, 'deck-a', 100), aggregateRow(imported.id, 'deck-b', 50)],
      resolve: identity,
      now: NOW,
    })
    expect(result.totalEntries).toBe(200)
    expect(result.classifiedEntries).toBe(150)
    expect(result.coverage).toBe(0.75)
    expect(result.rows[0].share).toMatchObject({ numerator: 100, denominator: 150, coverage: 0.75, exclusions: { unclassified: 50 } })
  })

  it('aggregate rows above the declared players keep the row sum as total', () => {
    const imported = tournament('manual-import', 'fictional:regional-c', {
      players: 20,
      granularity: ['aggregateMetagameCounts'],
      classification: { setting: 'in_person', official: 'yes', status: 'completed' },
    })
    const result = metaShare({
      tournaments: [imported],
      standings: [],
      aggregates: [aggregateRow(imported.id, 'deck-a', 30)],
      resolve: identity,
      now: NOW,
    })
    expect(result.totalEntries).toBe(30)
    expect(result.coverage).toBe(1)
  })

  it('declared players without any aggregate row is no data', () => {
    const imported = tournament('manual-import', 'fictional:regional-d', {
      players: 200,
      granularity: ['aggregateMetagameCounts'],
      classification: { setting: 'in_person', official: 'yes', status: 'completed' },
    })
    const result = metaShare({ tournaments: [imported], standings: [], aggregates: [], resolve: identity, now: NOW })
    expect(result.totalEntries).toBe(0)
    expect(result.coverage).toBeNull()
    expect(result.tournamentsWithData).toBe(0)
  })

  it('multideck tournaments add no archetype entries or official records and are counted', () => {
    const multi = tournament('limitless-play', 'multi', { granularity: ['standings'], multideck: true, phases: TOP_CUT_PHASES })
    const single = tournament('limitless-play', 'single', { granularity: ['standings'], multideck: false })
    const unknown = tournament('limitless-play', 'unknown', { granularity: ['standings'], multideck: null })
    const multiImport = tournament('manual-import', 'fictional:multi', {
      granularity: ['aggregateMetagameCounts'],
      multideck: true,
      players: 12,
      classification: { setting: 'in_person', official: 'yes', status: 'completed' },
    })
    const standings = [
      standingRow(multi.id, 'player-01', 'deck-a', 1),
      standingRow(multi.id, 'player-02', 'deck-b', 2),
      standingRow(multi.id, 'player-03', 'deck-a', 3),
      standingRow(single.id, 'player-04', 'deck-a', 1),
      standingRow(unknown.id, 'player-05', 'deck-b', 1),
      standingRow(unknown.id, 'player-06', null, 2),
    ]
    const result = metaShare({
      tournaments: [multi, single, unknown, multiImport],
      standings,
      aggregates: [aggregateRow(multiImport.id, 'deck-a', 10)],
      resolve: identity,
      now: NOW,
    })
    expect(result.totalEntries).toBe(18)
    expect(result.classifiedEntries).toBe(2)
    expect(result.coverage).toBe(2 / 18)
    expect(result.tournamentsWithData).toBe(4)
    expect(result.provisional).toBe(false)
    expect(result.exclusions).toEqual({ unclassified: 1, multideck: { tournaments: 2, entries: 15 } })
    const deckA = result.rows.find((r) => r.archetypeId === 'deck-a')
    expect(deckA?.entries).toBe(1)
    expect(deckA?.officialRecordEntries).toBe(1)
    expect(deckA?.officialRecord).toEqual({ wins: 3, losses: 2, ties: 0 })
    expect(deckA?.topCut).toEqual({ entries: 0, eligibleEntries: 0 })
    expect(deckA?.share).toMatchObject({ numerator: 1, denominator: 2, exclusions: { unclassified: 1, multideck: 15 } })
    expect(result.rows.find((r) => r.archetypeId === 'deck-b')?.entries).toBe(1)
  })

  it('prefers standings over aggregates when a tournament holds both', () => {
    const t = tournament('manual-import', 'fictional:both', {
      granularity: ['standings', 'aggregateMetagameCounts'],
      classification: { setting: 'in_person', official: 'yes', status: 'completed' },
    })
    const result = metaShare({
      tournaments: [t],
      standings: [standingRow(t.id, 'player-01', 'deck-a', 1)],
      aggregates: [aggregateRow(t.id, 'deck-a', 50)],
      resolve: identity,
      now: NOW,
    })
    expect(result.totalEntries).toBe(1)
    expect(result.rows[0].officialRecordEntries).toBe(1)
  })

  it('unclassified standings lower coverage', () => {
    const standings = fixtureStandings().map((s, i) => (i < 2 ? { ...s, archetype: null } : s))
    const result = metaShare({
      tournaments: [fixtureTournament()],
      standings,
      aggregates: [],
      resolve: identity,
      now: NOW,
    })
    expect(result.totalEntries).toBe(10)
    expect(result.classifiedEntries).toBe(8)
    expect(result.coverage).toBe(0.8)
    expect(result.rows[0].share).toMatchObject({ denominator: 8, coverage: 0.8, exclusions: { unclassified: 2 } })
  })

  it('counts entries the resolver cannot map as unclassified', () => {
    const resolve: ArchetypeResolver = (_p, externalId) => (externalId === 'n-zoroark' ? null : externalId)
    const result = metaShare({
      tournaments: [fixtureTournament()],
      standings: fixtureStandings(),
      aggregates: [],
      resolve,
      now: NOW,
    })
    expect(result.classifiedEntries).toBe(8)
    expect(result.rows.some((r) => r.archetypeId === 'n-zoroark')).toBe(false)
  })

  it('ignores standings of tournaments outside the selection', () => {
    const result = metaShare({
      tournaments: [fixtureTournament()],
      standings: [...fixtureStandings(), standingRow('limitless-play:other', 'player-30', 'deck-a', 1)],
      aggregates: [],
      resolve: identity,
      now: NOW,
    })
    expect(result.totalEntries).toBe(10)
  })

  it('is provisional while a tournament is live or lacks data', () => {
    const live = fixtureTournament({ date: '2026-11-30T10:00:00.000Z' })
    const liveResult = metaShare({ tournaments: [live], standings: fixtureStandings(), aggregates: [], resolve: identity, now: NOW })
    expect(liveResult.provisional).toBe(true)
    expect(liveResult.rows[0].share.provisional).toBe(true)

    const partial = metaShare({
      tournaments: [fixtureTournament(), tournament('limitless-play', 'no-data')],
      standings: fixtureStandings(),
      aggregates: [],
      resolve: identity,
      now: NOW,
    })
    expect(partial.tournaments).toBe(2)
    expect(partial.tournamentsWithData).toBe(1)
    expect(partial.provisional).toBe(true)
  })

  it('sums counts across tournaments instead of averaging shares', () => {
    const small = tournament('limitless-play', 'small', { granularity: ['standings'] })
    const big = tournament('limitless-play', 'big', { granularity: ['standings'] })
    const standings = [
      standingRow(small.id, 'player-01', 'deck-a', 1),
      ...['02', '03', '04'].map((n) => standingRow(big.id, `player-${n}`, 'deck-b', null)),
      standingRow(big.id, 'player-05', 'deck-a', null),
    ]
    const result = metaShare({ tournaments: [small, big], standings, aggregates: [], resolve: identity, now: NOW })
    const deckA = result.rows.find((r) => r.archetypeId === 'deck-a')
    expect(deckA?.share).toMatchObject({ numerator: 2, denominator: 5 })
  })

  it('counts top-8 placings in topCut.entries when the cut is known', () => {
    const cut = tournament('limitless-play', 'cut', { granularity: ['standings'], phases: TOP_CUT_PHASES })
    const noDetails = tournament('limitless-play', 'nodetails', { granularity: ['standings'] })
    const standings = [
      standingRow(cut.id, 'player-01', 'deck-a', 1),
      standingRow(cut.id, 'player-02', 'deck-a', 8),
      standingRow(cut.id, 'player-03', 'deck-a', 9),
      standingRow(cut.id, 'player-04', 'deck-a', null),
      standingRow(cut.id, 'player-05', 'deck-b', 2),
      standingRow(noDetails.id, 'player-06', 'deck-a', 1),
    ]
    const result = metaShare({ tournaments: [cut, noDetails], standings, aggregates: [], resolve: identity, now: NOW })
    const deckA = result.rows.find((r) => r.archetypeId === 'deck-a')
    expect(deckA?.entries).toBe(5)
    expect(deckA?.topCut).toEqual({ entries: 2, eligibleEntries: 4 })
    expect(result.rows.find((r) => r.archetypeId === 'deck-b')?.topCut).toEqual({ entries: 1, eligibleEntries: 1 })
  })
})

describe('topCutSize', () => {
  it('reads the fixture swiss-only phases as no top cut', () => {
    expect(topCutSize(FIXTURE_PHASES)).toBeNull()
  })

  it('reads swiss 8 then single elimination 3 as a top 8', () => {
    expect(topCutSize(TOP_CUT_PHASES)).toBe(8)
  })

  it('is unknown when phases are not downloaded', () => {
    expect(topCutSize(null)).toBeNull()
  })

  it('uses the first non-swiss phase by phase number', () => {
    expect(
      topCutSize([
        { phase: 3, type: 'SINGLE_ELIMINATION', rounds: 2, mode: 'BO3' },
        { phase: 1, type: 'SWISS', rounds: 9, mode: 'BO3' },
        { phase: 2, type: 'SINGLE_ELIMINATION', rounds: 4, mode: 'BO3' },
      ]),
    ).toBe(16)
  })
})

describe('validPairingRecord', () => {
  const archetypeOf = playerArchetypeIndex(fixtureStandings(), identity)
  const NO_EXCLUSIONS = { multideck: 0, phaseFiltered: 0, bye: 0, doubleLoss: 0, unknownOutcome: 0, unclassified: 0 }
  const both = () => 'deck-a'

  it('valid pairing record from the fixture', () => {
    const record = validPairingRecord(fixturePairings(), [fixtureTournament()], archetypeOf, 'all')
    expect(record.observations.map((o) => o.result)).toEqual(['L', 'W', 'T'])
    expect(record.observations).toEqual([
      { tournamentId: FIXTURE_ID, round: 1, phase: 1, a: 'n-zoroark', b: 'dhelmise-pbl', result: 'L', mirror: false },
      { tournamentId: FIXTURE_ID, round: 2, phase: 1, a: 'dhelmise-pbl', b: 'lucario-hariyama', result: 'W', mirror: false },
      { tournamentId: FIXTURE_ID, round: 1, phase: 1, a: 'talonflame-dusknoir', b: 'toucannon-pbl', result: 'T', mirror: false },
    ])
    expect(record.exclusions).toEqual({ ...NO_EXCLUSIONS, bye: 4, doubleLoss: 1, unknownOutcome: 0, unclassified: 10 })
    expect(record.total).toBe(18)
  })

  it('applies exclusion precedence bye, double loss, unknown outcome, unclassified', () => {
    const none = () => null
    const pairings = [
      pairingRow({ player2: null, outcome: 'doubleLoss' }),
      pairingRow({ outcome: 'doubleLoss' }),
      pairingRow({ outcome: 'unknown' }),
      pairingRow({ outcome: 'player1Win' }),
    ]
    const record = validPairingRecord(pairings, [pairingTournament()], none, 'all')
    expect(record.exclusions).toEqual({ ...NO_EXCLUSIONS, bye: 1, doubleLoss: 1, unknownOutcome: 1, unclassified: 1 })
    expect(record.observations).toEqual([])
    expect(record.total).toBe(4)
  })

  it('total equals observations plus exclusions', () => {
    const record = validPairingRecord(fixturePairings(), [fixtureTournament()], archetypeOf, 'all')
    const excluded = Object.values(record.exclusions).reduce((a, b) => a + b, 0)
    expect(record.observations.length + excluded).toBe(record.total)
  })

  it('only counts pairings of the selected tournaments', () => {
    const outside = pairingRow({ id: 'o', tournamentId: 'limitless-play:outside' })
    const record = validPairingRecord([...fixturePairings(), outside], [fixtureTournament()], archetypeOf, 'all')
    expect(record.total).toBe(18)
    expect(record.observations).toHaveLength(3)
    expect(validPairingRecord(fixturePairings(), [], archetypeOf, 'all')).toEqual({
      observations: [],
      exclusions: NO_EXCLUSIONS,
      total: 0,
    })
  })

  it('excludes multideck tournaments from matchup stats and counts them', () => {
    const multi = pairingTournament({ multideck: true })
    const pairings = [pairingRow({ id: 'a' }), pairingRow({ id: 'b', player2: null, outcome: 'bye' })]
    const record = validPairingRecord(pairings, [multi], both, 'all')
    expect(record.observations).toEqual([])
    expect(record.exclusions).toEqual({ ...NO_EXCLUSIONS, multideck: 2 })
    expect(record.total).toBe(2)
  })

  it('keeps tournaments whose multideck flag is unknown or false', () => {
    const unknown = validPairingRecord([pairingRow({})], [pairingTournament({ multideck: null })], both, 'all')
    expect(unknown.observations).toHaveLength(1)
    const single = validPairingRecord([pairingRow({})], [pairingTournament({ multideck: false })], both, 'all')
    expect(single.observations).toHaveLength(1)
  })

  it('phase filter', () => {
    const swiss = pairingRow({ id: 's', phase: 1 })
    const topCut = pairingRow({ id: 'c', phase: 2, round: 9 })
    const selected = [pairingTournament({ phases: TOP_CUT_PHASES })]
    const swissOnly = validPairingRecord([swiss, topCut], selected, both, 'swiss')
    expect(swissOnly.observations.map((o) => o.phase)).toEqual([1])
    expect(swissOnly.exclusions).toEqual({ ...NO_EXCLUSIONS, phaseFiltered: 1 })
    expect(swissOnly.total).toBe(2)
    const cutOnly = validPairingRecord([swiss, topCut], selected, both, 'top_cut')
    expect(cutOnly.observations.map((o) => o.phase)).toEqual([2])
    expect(cutOnly.exclusions.phaseFiltered).toBe(1)
    expect(validPairingRecord([swiss, topCut], selected, both, 'all').observations).toHaveLength(2)
  })

  it('keeps pairings with unknown phases only for all', () => {
    const pairing = pairingRow({ phase: 1 })
    const selected = [pairingTournament({ phases: null })]
    const swiss = validPairingRecord([pairing], selected, both, 'swiss')
    expect(swiss.observations).toHaveLength(0)
    expect(swiss.exclusions.phaseFiltered).toBe(1)
    expect(validPairingRecord([pairing], selected, both, 'top_cut').observations).toHaveLength(0)
    expect(validPairingRecord([pairing], selected, both, 'all').observations).toHaveLength(1)
  })

  it('flags mirrors', () => {
    const record = validPairingRecord([pairingRow({ outcome: 'tie' })], [pairingTournament()], both, 'all')
    expect(record.observations[0]).toMatchObject({ a: 'deck-a', b: 'deck-a', result: 'T', mirror: true })
  })
})

describe('matchupFromSide', () => {
  const observations = [obs('A', 'B', 'W'), obs('A', 'B', 'L'), obs('B', 'A', 'W'), obs('A', 'B', 'T'), obs('A', 'A', 'W')]

  it('matchup orientation and ties', () => {
    const ab = matchupFromSide(observations, 'A', 'B')
    const ba = matchupFromSide(observations, 'B', 'A')
    expect(ab).toEqual({ wins: 1, losses: 2, ties: 1, n: 4 })
    expect(ba).toEqual({ wins: 2, losses: 1, ties: 1, n: 4 })
    const tieRate = ab.ties / ab.n
    expect(winRate(ab.wins, ab.n).rate + winRate(ba.wins, ba.n).rate).toBeCloseTo(1 - tieRate)
    expect(1 - tieRate).toBe(0.75)
  })

  it('returns n 0 for a pair never observed', () => {
    expect(matchupFromSide(observations, 'A', 'C')).toEqual({ wins: 0, losses: 0, ties: 0, n: 0 })
  })

  it('refuses a mirror pair', () => {
    expect(() => matchupFromSide(observations, 'A', 'A')).toThrow(RangeError)
  })
})

describe('mirrorStats', () => {
  it('mirror contract', () => {
    const observations = [
      obs('A', 'A', 'W'),
      obs('A', 'A', 'L'),
      obs('A', 'A', 'W'),
      obs('A', 'A', 'T'),
      obs('A', 'B', 'W'),
      obs('B', 'B', 'W'),
    ]
    expect(mirrorStats(observations, 'A')).toEqual({
      matchCount: 4,
      playerObservations: 8,
      wins: 3,
      losses: 3,
      playerTies: 2,
      winRate: 0.375,
    })
  })

  it('has no rate without mirror matches', () => {
    expect(mirrorStats([obs('A', 'B', 'W')], 'A')).toEqual({
      matchCount: 0,
      playerObservations: 0,
      wins: 0,
      losses: 0,
      playerTies: 0,
      winRate: null,
    })
  })
})

describe('granularity rules', () => {
  it('maps each level to the analyses of spec 6.5', () => {
    expect(ANALYSES_BY_LEVEL).toEqual({
      tournamentMetadata: ['tournamentList', 'filters', 'periodResolution'],
      aggregateMetagameCounts: ['metaShare', 'playerCounts'],
      aggregateMatchupCounts: ['matchupCells'],
      standings: ['officialRecords', 'placings', 'conversion', 'topCut', 'metaShare'],
      individualPairings: ['pairingRecords', 'matchupCells', 'perRound'],
      decklists: ['decklists'],
    })
  })

  it('unions the analyses of several levels', () => {
    const levels: DatasetGranularity[] = ['aggregateMetagameCounts', 'standings']
    const set = analysesFor(levels)
    expect(set.has('metaShare')).toBe(true)
    expect(set.has('officialRecords')).toBe(true)
    expect(set.has('pairingRecords')).toBe(false)
  })
})

describe('availability', () => {
  const play = tournament('limitless-play', 'play-a', { granularity: ['tournamentMetadata'] })

  it('availability', () => {
    expect(availability(play, 'officialRecords', ['standings'])).toBe('queued')
    expect(availability(play, 'officialRecords', [])).toBe('not_downloaded')
    expect(availability(play, 'officialRecords', ['pairings'])).toBe('not_downloaded')
    expect(availability({ ...play, hasDecklists: false }, 'decklists', ['standings'])).toBe('not_provided')

    const fullImport = tournament('manual-import', 'fictional:standings', {
      granularity: ['tournamentMetadata', 'standings'],
    })
    expect(availability(fullImport, 'pairingRecords', ['pairings'])).toBe('not_in_dataset')

    const aggregateImport = tournament('manual-import', 'fictional:aggregate', {
      granularity: ['tournamentMetadata', 'aggregateMetagameCounts'],
    })
    expect(availability(aggregateImport, 'metaShare', [])).toBe('available')
    expect(availability(aggregateImport, 'officialRecords', [])).toBe('not_in_dataset')
  })

  it('reads held levels as available', () => {
    const held = { ...play, granularity: ['tournamentMetadata', 'standings', 'individualPairings'] as DatasetGranularity[] }
    expect(availability(held, 'officialRecords', [])).toBe('available')
    expect(availability(held, 'pairingRecords', [])).toBe('available')
    expect(availability(held, 'perRound', [])).toBe('available')
  })

  it('pairing analyses wait on the pairings endpoint', () => {
    expect(availability(play, 'pairingRecords', ['pairings'])).toBe('queued')
    expect(availability(play, 'matchupCells', ['standings'])).toBe('not_downloaded')
  })

  it('top cut needs known phases with a cut', () => {
    const swissOnly = { ...play, granularity: ['standings'] as DatasetGranularity[], phases: FIXTURE_PHASES }
    expect(availability(swissOnly, 'topCut', [])).toBe('not_provided')

    const withCut = { ...swissOnly, phases: TOP_CUT_PHASES }
    expect(availability(withCut, 'topCut', [])).toBe('available')

    const noDetails = { ...swissOnly, phases: null }
    expect(availability(noDetails, 'topCut', ['details'])).toBe('queued')
    expect(availability(noDetails, 'topCut', [])).toBe('not_downloaded')

    const nothingYet = { ...play, phases: null }
    expect(availability(nothingYet, 'topCut', ['details'])).toBe('not_downloaded')
    expect(availability(nothingYet, 'topCut', ['standings', 'details'])).toBe('queued')

    const importNoPhases = tournament('manual-import', 'fictional:nophases', { granularity: ['standings'] })
    expect(availability(importNoPhases, 'topCut', [])).toBe('not_in_dataset')
  })
})

describe('dedupeLinked', () => {
  const playT = tournament('limitless-play', 'linked', {
    granularity: ['tournamentMetadata', 'standings', 'individualPairings'],
  })
  const importT = tournament('manual-import', 'fictional:linked', {
    granularity: ['tournamentMetadata', 'aggregateMetagameCounts'],
  })

  it('keeps the most granular record of a confirmed link', () => {
    expect(dedupeLinked([importT, playT], [link(playT.id, importT.id, 'confirmed')])).toEqual([playT])
  })

  it('keeps both records of a suggested or rejected link', () => {
    expect(dedupeLinked([importT, playT], [link(playT.id, importT.id, 'suggested')])).toEqual([importT, playT])
    expect(dedupeLinked([importT, playT], [link(playT.id, importT.id, 'rejected')])).toEqual([importT, playT])
  })

  it('follows confirmed links transitively', () => {
    const a = tournament('limitless-play', 'a', { granularity: ['tournamentMetadata'] })
    const b = tournament('manual-import', 'fictional:b', { granularity: ['tournamentMetadata', 'standings'] })
    const c = tournament('manual-import', 'other:c', { granularity: ['aggregateMetagameCounts'] })
    const kept = dedupeLinked([a, b, c], [link(a.id, b.id, 'confirmed'), link(b.id, c.id, 'confirmed')])
    expect(kept).toEqual([b])
  })

  it('links through a record outside the selection', () => {
    const a = tournament('limitless-play', 'a', { granularity: ['standings'] })
    const c = tournament('manual-import', 'other:c', { granularity: ['aggregateMetagameCounts'] })
    const kept = dedupeLinked([a, c], [link(a.id, 'manual-import:x:b', 'confirmed'), link('manual-import:x:b', c.id, 'confirmed')])
    expect(kept).toEqual([a])
  })

  it('breaks rank ties by level count, then by the smaller id', () => {
    const richer = tournament('manual-import', 'z:richer', { granularity: ['tournamentMetadata', 'standings'] })
    const poorer = tournament('limitless-play', 'a-poorer', { granularity: ['standings'] })
    expect(dedupeLinked([poorer, richer], [link(poorer.id, richer.id, 'confirmed')])).toEqual([richer])

    const x = tournament('limitless-play', 'x', { granularity: ['standings'] })
    const y = tournament('limitless-play', 'y', { granularity: ['standings'] })
    expect(dedupeLinked([y, x], [link(x.id, y.id, 'confirmed')])).toEqual([x])
  })

  it('leaves unlinked records untouched and in order', () => {
    const other = tournament('limitless-play', 'other')
    expect(dedupeLinked([other, playT], [])).toEqual([other, playT])
  })
})
