import { describe, expect, it } from 'vitest'
import tournamentsFixture from './__fixtures__/tournaments.json'
import detailsFixture from './__fixtures__/details.json'
import standingsFixture from './__fixtures__/standings.json'
import pairingsFixture from './__fixtures__/pairings.json'
import noDecklistsFixture from './__fixtures__/standings-no-decklists.json'
import {
  LpDetails,
  LpPairings,
  LpStandings,
  LpTournamentList,
  toPairings,
  toStandings,
  toTournamentSummary,
} from './limitlessPlay.schemas'

const ctx = { fetchedAt: '2026-11-29T12:00:00.000Z' }
const TOURNAMENT_ID = '6b09cc81ada8eea1c94d4083'

describe('Limitless Play raw schemas', () => {
  it('parses the tournament list fixture', () => {
    const list = LpTournamentList.parse(tournamentsFixture)
    expect(list.length).toBeGreaterThan(0)
    expect(list[0].id).toBe(TOURNAMENT_ID)
  })

  it('parses the details fixture', () => {
    const details = LpDetails.parse(detailsFixture)
    expect(details.phases[0]).toMatchObject({ type: 'SWISS', rounds: 6, mode: 'BO1' })
  })

  it('parses the standings fixture, with and without placing', () => {
    const standings = LpStandings.parse(standingsFixture)
    expect(standings.length).toBeLessThanOrEqual(10)
    expect(standings.some((s) => s.placing === null)).toBe(true)
    expect(standings.some((s) => typeof s.placing === 'number')).toBe(true)
  })

  it('parses the pairings fixture', () => {
    const pairings = LpPairings.parse(pairingsFixture)
    expect(pairings.length).toBeLessThanOrEqual(20)
  })

  it('accepts placing: null', () => {
    const [first] = standingsFixture
    const parsed = LpStandings.parse([{ ...first, placing: null }])
    expect(parsed[0].placing).toBeNull()
  })

  it('parses standings of an event without decklists: deck {}, no decklist, drop round', () => {
    const parsed = LpStandings.safeParse(noDecklistsFixture)
    expect(parsed.success).toBe(true)
  })

  it('still rejects a standings row without a record', () => {
    const withoutRecord: Record<string, unknown> = { ...noDecklistsFixture[0] }
    delete withoutRecord.record
    expect(LpStandings.safeParse([withoutRecord]).success).toBe(false)
  })

  it('rejects a payload where players is a string', () => {
    const [first] = tournamentsFixture
    expect(LpTournamentList.safeParse([{ ...first, players: '52' }]).success).toBe(false)
    expect(LpDetails.safeParse({ ...detailsFixture, players: '52' }).success).toBe(false)
  })

  it('anonymizes every player reference in the fixtures', () => {
    const alias = /^player-\d{2}$/
    const references: string[] = []
    for (const s of [...standingsFixture, ...noDecklistsFixture]) references.push(s.player, s.name)
    for (const p of pairingsFixture) {
      references.push(p.player1)
      if ('player2' in p && typeof p.player2 === 'string') references.push(p.player2)
      if (typeof p.winner === 'string') references.push(p.winner)
      for (const game of Object.values(p.games)) {
        if (typeof game === 'object' && game !== null && 'winner' in game && typeof game.winner === 'string') {
          references.push(game.winner)
        }
      }
    }
    expect(references.length).toBeGreaterThan(0)
    for (const reference of references) expect(reference).toMatch(alias)
  })
})

describe('toTournamentSummary', () => {
  it('maps list rows with provenance and independent classification axes', () => {
    const [raw] = LpTournamentList.parse(tournamentsFixture)
    const summary = toTournamentSummary(raw, ctx)
    expect(summary).toMatchObject({
      id: TOURNAMENT_ID,
      name: "Saturday's Random Tourney (Open)",
      players: 52,
      format: 'STANDARD',
      classification: { setting: 'unknown', official: 'unknown', status: 'unknown' },
      provenance: {
        provider: 'limitless-play',
        externalId: TOURNAMENT_ID,
        fetchedAt: ctx.fetchedAt,
        sourceName: 'Limitless Play',
      },
    })
    expect(summary.provenance.sourceUrl).toContain(TOURNAMENT_ID)
  })
})

describe('toStandings', () => {
  const raw = LpStandings.parse(standingsFixture)
  const standings = toStandings(raw, { ...ctx, tournamentId: TOURNAMENT_ID })

  it('keeps the official W-L-T record untouched', () => {
    const withTie = standings.find((s) => s.record.ties > 0)
    expect(withTie).toBeDefined()
    expect(standings[0].record).toEqual({ wins: 5, losses: 1, ties: 0 })
  })

  it('maps placing, drop and archetype', () => {
    expect(standings[0].placing).toBe(1)
    expect(standings[0].dropRound).toBeNull()
    expect(standings[0].archetype).toMatchObject({
      provider: 'limitless-play',
      externalId: 'talonflame-dusknoir',
    })
    const dropped = standings.find((s) => s.dropRound !== null)
    expect(dropped?.placing).toBeNull()
  })

  it('flattens the decklist into entries tagged by section', () => {
    const list = standings[0].decklist
    expect(list).not.toBeNull()
    expect(list?.some((e) => e.section === 'pokemon' && e.count > 0)).toBe(true)
  })

  it('carries provenance on every row', () => {
    for (const s of standings) {
      expect(s.provenance).toMatchObject({
        provider: 'limitless-play',
        externalId: TOURNAMENT_ID,
        fetchedAt: ctx.fetchedAt,
      })
    }
  })
})

describe('toStandings without decklists', () => {
  const standings = toStandings(LpStandings.parse(noDecklistsFixture), { ...ctx, tournamentId: TOURNAMENT_ID })

  it('maps an empty deck object to an unclassified entry, keeping the row', () => {
    expect(standings).toHaveLength(3)
    expect(standings[0]).toMatchObject({ player: 'player-01', placing: 1, archetype: null, decklist: null })
    expect(standings[2]).toMatchObject({ player: 'player-03', placing: null, dropRound: 7, archetype: null, decklist: null })
  })

  it('keeps a full deck object classified', () => {
    expect(standings[1].archetype).toEqual({
      provider: 'limitless-play',
      externalId: 'ext-alpha',
      name: 'Alpha Control',
      icons: ['alpha', 'beta'],
    })
  })
})

describe('toPairings outcome mapping', () => {
  const pairingCtx = { ...ctx, tournamentId: TOURNAMENT_ID }
  const base = { round: 1, phase: 1, table: 1, games: {} }

  it('maps the fixture rows to every outcome kind', () => {
    const mapped = toPairings(LpPairings.parse(pairingsFixture), pairingCtx)
    const outcomes = new Set(mapped.map((p) => p.outcome))
    expect(outcomes).toContain('player1Win')
    expect(outcomes).toContain('player2Win')
    expect(outcomes).toContain('tie')
    expect(outcomes).toContain('doubleLoss')
    expect(outcomes).toContain('bye')
  })

  it('maps winner = username to a win for that side', () => {
    const [p1, p2] = toPairings(
      [
        { ...base, player1: 'a', player2: 'b', winner: 'a' },
        { ...base, player1: 'a', player2: 'b', winner: 'b' },
      ],
      pairingCtx,
    )
    expect(p1.outcome).toBe('player1Win')
    expect(p2.outcome).toBe('player2Win')
  })

  it('maps winner 0 to a tie', () => {
    const [p] = toPairings([{ ...base, player1: 'a', player2: 'b', winner: 0 }], pairingCtx)
    expect(p.outcome).toBe('tie')
  })

  it('maps winner -1 with two players to doubleLoss', () => {
    const [p] = toPairings([{ ...base, player1: 'a', player2: 'b', winner: -1 }], pairingCtx)
    expect(p.outcome).toBe('doubleLoss')
  })

  it('maps a missing player2 to bye, whatever winner says', () => {
    const rows = [
      { ...base, player1: 'a', winner: 'a' },
      { ...base, player1: 'a', winner: -1 },
    ]
    const mapped = toPairings(rows, pairingCtx)
    expect(mapped.map((p) => p.outcome)).toEqual(['bye', 'bye'])
    expect(mapped[0].player2).toBeNull()
  })

  it('maps an unknown winner string or a missing winner to unknown', () => {
    const mapped = toPairings(
      [
        { ...base, player1: 'a', player2: 'b', winner: 'someone-else' },
        { ...base, player1: 'a', player2: 'b' },
        { ...base, player1: 'a', player2: 'b', winner: 7 },
      ],
      pairingCtx,
    )
    expect(mapped.map((p) => p.outcome)).toEqual(['unknown', 'unknown', 'unknown'])
  })

  it('keeps round, phase, table and provenance', () => {
    const [p] = toPairings(
      [{ round: 3, phase: 1, table: null, games: {}, player1: 'a', player2: 'b', winner: 'a' }],
      pairingCtx,
    )
    expect(p).toMatchObject({ round: 3, phase: 1, table: null })
    expect(p.provenance.externalId).toBe(TOURNAMENT_ID)
  })
})
