import { describe, expect, it } from 'vitest'
import type { ExternalArchetype } from '../providers/types'
import type { MatchupCell } from '../types'
import { winRate } from '../utils/wilson'
import { NOW, held, pairing, playTournament, standing } from './__fixtures__/metaRows'
import { sampleSnapshot } from './__fixtures__/snapshot'
import { archetypeOverall, buildMatrix, cellStat, findCell, snapshotCellContext } from './matrix'
import { matrixExclusionsFromSnapshot } from './snapshotExclusions'
import type { ArchetypeResolver, MetaAggregateMatchup, MetaPairing, MetaStanding, MetaTournament, PhaseFilter } from './types'

const identity: ArchetypeResolver = (_provider, externalId) => externalId
const CTX = { coverage: 1, provisional: false }

function matrixOf(
  tournaments: MetaTournament[],
  rows: { pairings?: MetaPairing[]; standings?: MetaStanding[]; aggregateMatchups?: MetaAggregateMatchup[] },
  extra: { resolve?: ArchetypeResolver; order?: string[]; now?: Date; phase?: PhaseFilter } = {},
) {
  return buildMatrix({
    tournaments,
    pairings: rows.pairings ?? [],
    standings: rows.standings ?? [],
    aggregateMatchups: rows.aggregateMatchups ?? [],
    resolve: extra.resolve ?? identity,
    phase: extra.phase ?? 'all',
    now: extra.now ?? NOW,
    order: extra.order,
  })
}

function ext(id: string): ExternalArchetype {
  return { provider: 'limitless-play', externalId: id, name: id, icons: [] }
}

let aggN = 0
function agg(t: MetaTournament, a: string, b: string, wins: number, losses: number, ties: number): MetaAggregateMatchup {
  aggN += 1
  return { id: `${t.id}:agg-${aggN}`, tournamentId: t.id, a: ext(a), b: ext(b), wins, losses, ties }
}

function aggregateOnly(index: number): MetaTournament {
  return playTournament(index, 3, { granularity: ['tournamentMetadata', 'aggregateMatchupCounts'] })
}

function counts(cell: MatchupCell) {
  return { W: cell.W, L: cell.L, T: cell.T, n: cell.n }
}

const T1 = held(playTournament(0, 3))
/** player-01 and player-03 pilot A, player-02 and player-04 pilot B, player-05 pilots C. */
const PILOTS = [standing(T1, 1, 'A'), standing(T1, 2, 'B'), standing(T1, 3, 'A'), standing(T1, 4, 'B'), standing(T1, 5, 'C')]

describe('buildMatrix', () => {
  it('orientation and ties', () => {
    const m = matrixOf([T1], {
      standings: PILOTS,
      pairings: [
        pairing(T1, 1, 1, 2, 'player1Win'),
        pairing(T1, 2, 3, 4, 'player2Win'),
        pairing(T1, 3, 2, 1, 'player1Win'),
        pairing(T1, 4, 1, 2, 'tie'),
      ],
    })
    const ab = findCell(m.cells, 'A', 'B')
    const ba = findCell(m.cells, 'B', 'A')
    expect(counts(ab)).toEqual({ W: 1, L: 2, T: 1, n: 4 })
    expect(counts(ba)).toEqual({ W: 2, L: 1, T: 1, n: 4 })
    const sab = cellStat(ab, CTX)
    const sba = cellStat(ba, CTX)
    expect(sab.rate).toBe(0.25)
    expect(sba.rate).toBe(0.5)
    expect(sab.tieRate).toBe(0.25)
    expect((sab.rate ?? 0) + (sba.rate ?? 0)).toBeCloseTo(1 - 0.25)
    expect(sab.interval).toEqual(winRate(1, 4))
    expect(sab.mirror).toBe(false)
    expect(sab.small).toBe(true)
    expect(m.cells).toHaveLength(2)
  })

  it('an even matchup with ties reads below 50% on both sides', () => {
    const m = matrixOf([T1], {
      standings: PILOTS,
      pairings: [pairing(T1, 1, 1, 2, 'player1Win'), pairing(T1, 2, 2, 1, 'player1Win'), pairing(T1, 3, 1, 2, 'tie')],
    })
    const sab = cellStat(findCell(m.cells, 'A', 'B'), CTX)
    const sba = cellStat(findCell(m.cells, 'B', 'A'), CTX)
    expect(sab.rate).toBe(1 / 3)
    expect(sba.rate).toBe(1 / 3)
    expect(sab.rate).toBeLessThan(0.5)
    expect(sba.rate).toBeLessThan(0.5)
    expect(sab.tieRate).toBe(1 / 3)
  })

  it('mirror cell follows the 6.3 contract', () => {
    const m = matrixOf([T1], {
      standings: PILOTS,
      pairings: [
        pairing(T1, 1, 1, 3, 'player1Win'),
        pairing(T1, 2, 1, 3, 'player2Win'),
        pairing(T1, 3, 3, 1, 'player1Win'),
        pairing(T1, 4, 1, 3, 'tie'),
      ],
    })
    const mirror = findCell(m.cells, 'A', 'A')
    expect(counts(mirror)).toEqual({ W: 3, L: 3, T: 2, n: 4 })
    expect(m.cells).toHaveLength(1)
    const stat = cellStat(mirror, CTX)
    expect(stat.rate).toBe(0.375)
    expect(stat.interval).toBeNull()
    expect(stat.sampleSize).toBe(4)
    expect(stat.mirror).toBe(true)
  })

  it('n = 0 is no data', () => {
    const m = matrixOf([T1], { standings: PILOTS, pairings: [pairing(T1, 1, 1, 2, 'player1Win')] })
    const cell = findCell(m.cells, 'A', 'C')
    expect(cell).toEqual({ a: 'A', b: 'C', W: 0, L: 0, T: 0, n: 0 })
    const stat = cellStat(cell, { ...CTX, exclusions: { bye: 1 } })
    expect(stat.rate).toBeNull()
    expect(stat.aggregate.denominator).toBe(0)
    expect(stat.aggregate.exclusions).toEqual({ bye: 1 })
    expect(stat.interval).toBeNull()
    expect(stat.tieRate).toBeNull()
  })

  it('aggregate-only import counts both orientations', () => {
    const t = aggregateOnly(1)
    const m = matrixOf([t], { aggregateMatchups: [agg(t, 'A', 'B', 6, 3, 1)] })
    expect(counts(findCell(m.cells, 'A', 'B'))).toEqual({ W: 6, L: 3, T: 1, n: 10 })
    expect(counts(findCell(m.cells, 'B', 'A'))).toEqual({ W: 3, L: 6, T: 1, n: 10 })
    expect(m.aggregateMatches).toBe(10)
    expect(m.tournamentsWithData).toBe(1)
    expect(m.totalPairings).toBe(0)
  })

  it('aggregate mirror row excluded and counted', () => {
    const t = aggregateOnly(1)
    const m = matrixOf([t], { aggregateMatchups: [agg(t, 'A', 'A', 2, 2, 1), agg(t, 'A', 'B', 1, 0, 0)] })
    expect(findCell(m.cells, 'A', 'A').n).toBe(0)
    expect(m.exclusions.aggregateMirror).toBe(5)
    expect(m.aggregateMatches).toBe(1)
  })

  it('both orientations in one tournament count once', () => {
    const t = aggregateOnly(1)
    const m = matrixOf([t], { aggregateMatchups: [agg(t, 'B', 'A', 4, 5, 0), agg(t, 'A', 'B', 5, 4, 1)] })
    expect(counts(findCell(m.cells, 'A', 'B'))).toEqual({ W: 5, L: 4, T: 1, n: 10 })
    expect(counts(findCell(m.cells, 'B', 'A'))).toEqual({ W: 4, L: 5, T: 1, n: 10 })
    expect(m.exclusions.aggregateDuplicate).toBe(9)
    expect(m.aggregateMatches).toBe(10)
  })

  it('unmapped aggregate counted', () => {
    const t = aggregateOnly(1)
    const resolve: ArchetypeResolver = (_p, id) => (id === 'unmapped' ? null : id)
    const m = matrixOf([t], { aggregateMatchups: [agg(t, 'A', 'unmapped', 2, 1, 1), agg(t, 'A', 'B', 1, 1, 0)] }, { resolve })
    expect(m.exclusions.aggregateUnmapped).toBe(4)
    expect(m.cells.map(c => `${c.a}|${c.b}`).sort()).toEqual(['A|B', 'B|A'])
  })

  it('aggregate rows carry no phase: left out under a phase filter and counted', () => {
    const t = aggregateOnly(1)
    const rows = { aggregateMatchups: [agg(t, 'A', 'B', 6, 3, 1)] }
    const swiss = matrixOf([t], rows, { phase: 'swiss' })
    expect(findCell(swiss.cells, 'A', 'B').n).toBe(0)
    expect(findCell(swiss.cells, 'B', 'A').n).toBe(0)
    expect(swiss.exclusions.aggregatePhaseUnknown).toBe(10)
    expect(swiss.aggregateMatches).toBe(0)
    expect(swiss.tournamentsWithData).toBe(0)
    expect(swiss.coverage).toBe(0)
    expect(swiss.provisional).toBe(true)
    expect(matrixOf([t], rows, { phase: 'top_cut' }).exclusions.aggregatePhaseUnknown).toBe(10)
    const all = matrixOf([t], rows)
    expect(all.exclusions.aggregatePhaseUnknown).toBe(0)
    expect(all.tournamentsWithData).toBe(1)
    expect(findCell(all.cells, 'A', 'B').n).toBe(10)
  })

  it('aggregate rows without phase count each match once when both orientations are listed', () => {
    const t = aggregateOnly(1)
    const rows = { aggregateMatchups: [agg(t, 'A', 'B', 6, 3, 1), agg(t, 'B', 'A', 3, 6, 1)] }
    const swiss = matrixOf([t], rows, { phase: 'swiss' })
    expect(swiss.exclusions.aggregatePhaseUnknown).toBe(10)
    expect(swiss.exclusions.aggregateDuplicate).toBe(10)
    expect(swiss.cells).toEqual([])
    const all = matrixOf([t], rows)
    expect(all.aggregateMatches).toBe(10)
    expect(all.exclusions.aggregateDuplicate).toBe(10)
  })

  it('pairings win over aggregates for the same tournament', () => {
    const t = held(playTournament(0, 3), ['aggregateMatchupCounts'])
    const m = matrixOf([t], {
      standings: PILOTS,
      pairings: [pairing(t, 1, 1, 2, 'player1Win')],
      aggregateMatchups: [agg(t, 'A', 'B', 10, 10, 0)],
    })
    expect(counts(findCell(m.cells, 'A', 'B'))).toEqual({ W: 1, L: 0, T: 0, n: 1 })
    expect(m.aggregateMatches).toBe(0)
    expect(m.validPairings).toBe(1)
  })

  it('coverage and provisional', () => {
    const withPairings = held(playTournament(0, 3))
    const metadataOnly = playTournament(1, 3)
    const partial = matrixOf([withPairings, metadataOnly], {})
    expect(partial.tournaments).toBe(2)
    expect(partial.tournamentsWithData).toBe(1)
    expect(partial.coverage).toBe(0.5)
    expect(partial.provisional).toBe(true)

    const complete = matrixOf([withPairings, held(playTournament(1, 3))], {})
    expect(complete.coverage).toBe(1)
    expect(complete.provisional).toBe(false)

    const live = matrixOf([withPairings, held(playTournament(1, 0))], {})
    expect(live.coverage).toBe(1)
    expect(live.provisional).toBe(true)

    const none = matrixOf([], {})
    expect(none.coverage).toBeNull()
  })

  it('tournaments still waiting for details count in the total and make it provisional', () => {
    const complete = [held(playTournament(0, 3)), held(playTournament(1, 3)), held(playTournament(2, 3))]
    const m = buildMatrix({
      tournaments: complete, pairings: [], standings: [], aggregateMatchups: [], resolve: identity, phase: 'swiss', now: NOW, pending: 2,
    })
    expect(m.tournaments).toBe(5)
    expect(m.tournamentsWithData).toBe(3)
    expect(m.coverage).toBe(3 / 5)
    expect(m.provisional).toBe(true)
    expect(matrixOf(complete, {}).provisional).toBe(false)
  })

  it('exclusions come from validPairingRecord', () => {
    const m = matrixOf([T1], {
      standings: PILOTS,
      pairings: [pairing(T1, 1, 1, 2, 'player1Win'), pairing(T1, 2, 1, null, 'bye'), pairing(T1, 3, 3, 4, 'doubleLoss')],
    })
    expect(m.exclusions.bye).toBe(1)
    expect(m.exclusions.doubleLoss).toBe(1)
    expect(m.validPairings).toBe(1)
    expect(m.totalPairings).toBe(3)
    expect(m.exclusions).toEqual({
      multideck: 0,
      phaseFiltered: 0,
      bye: 1,
      doubleLoss: 1,
      unknownOutcome: 0,
      unclassified: 0,
      aggregateMirror: 0,
      aggregateUnmapped: 0,
      aggregateDuplicate: 0,
      aggregatePhaseUnknown: 0,
    })
  })

  it('order puts given ids first, then by n', () => {
    const rows = {
      standings: PILOTS,
      pairings: [
        pairing(T1, 1, 1, 2, 'player1Win'),
        pairing(T1, 2, 2, 5, 'player1Win'),
        pairing(T1, 3, 4, 5, 'player2Win'),
        pairing(T1, 4, 5, 4, 'tie'),
      ],
    }
    expect(matrixOf([T1], rows).archetypeIds).toEqual(['B', 'C', 'A'])
    expect(matrixOf([T1], rows, { order: ['A'] }).archetypeIds).toEqual(['A', 'B', 'C'])
    expect(matrixOf([T1], rows, { order: ['Z', 'A', 'Z'] }).archetypeIds).toEqual(['Z', 'A', 'B', 'C'])
  })
})

describe('archetypeOverall', () => {
  const cells: MatchupCell[] = [
    { a: 'A', b: 'B', W: 3, L: 1, T: 0, n: 4 },
    { a: 'B', b: 'A', W: 1, L: 3, T: 0, n: 4 },
    { a: 'A', b: 'C', W: 1, L: 1, T: 1, n: 3 },
    { a: 'C', b: 'A', W: 1, L: 1, T: 1, n: 3 },
    { a: 'A', b: 'A', W: 2, L: 2, T: 2, n: 3 },
  ]

  it('archetypeOverall excludes mirrors by default; with mirrors the interval stays on non-mirror n', () => {
    const without = archetypeOverall(cells, 'A', false)
    expect(without.nonMirror).toEqual({ W: 4, L: 2, T: 1, n: 7 })
    expect(without.mirror).toEqual(cells[4])
    expect(without.includeMirrors).toBe(false)
    expect(without.rate).toBe(4 / 7)
    expect(without.interval).toEqual(winRate(4, 7))

    const withMirrors = archetypeOverall(cells, 'A', true)
    expect(withMirrors.includeMirrors).toBe(true)
    expect(withMirrors.rate).toBe(6 / 13)
    expect(withMirrors.interval).toEqual(winRate(4, 7))
  })

  it('no matches is no data', () => {
    const overall = archetypeOverall(cells, 'Z', true)
    expect(overall.rate).toBeNull()
    expect(overall.interval).toBeNull()
    expect(overall.mirror).toBeNull()
    expect(overall.nonMirror).toEqual({ W: 0, L: 0, T: 0, n: 0 })
  })
})

describe('snapshotCellContext', () => {
  it('uses pairing coverage of the frozen snapshot; partial matchup coverage is provisional', () => {
    const s = sampleSnapshot()
    expect(snapshotCellContext(s)).toEqual({ coverage: 0.75, provisional: true, exclusions: matrixExclusionsFromSnapshot(s.coverage.exclusions) })
  })

  it('frozen cells carry exclusions in the live matrix shape', () => {
    const live = matrixOf([T1], { standings: PILOTS, pairings: [pairing(T1, 1, 1, 2, 'player1Win')] })
    const frozen = snapshotCellContext(sampleSnapshot())
    expect(Object.keys(frozen.exclusions).sort()).toEqual(Object.keys(live.exclusions).sort())
    expect(frozen.exclusions).toMatchObject({ bye: 2, doubleLoss: 1, unclassified: 3, aggregatePhaseUnknown: 0 })
    expect(frozen.exclusions).not.toHaveProperty(['share.unclassified'])
    const cell = cellStat(findCell(sampleSnapshot().matchupCells, 'dragapult-ex', 'gardevoir-ex'), frozen)
    expect(cell.aggregate.exclusions).toEqual(frozen.exclusions)
  })

  it('full matchup coverage keeps the saved provisional flag', () => {
    const base = sampleSnapshot()
    const full = sampleSnapshot({ coverage: { ...base.coverage, pairingTournamentsWithData: 4 } })
    expect(snapshotCellContext(full)).toMatchObject({ coverage: 1, provisional: false })
    const live = sampleSnapshot({ coverage: { ...base.coverage, pairingTournamentsWithData: 4, provisional: true } })
    expect(snapshotCellContext(live).provisional).toBe(true)
  })

  it('no tournaments is null coverage', () => {
    const base = sampleSnapshot()
    const s = sampleSnapshot({ coverage: { ...base.coverage, tournaments: 0, pairingTournamentsWithData: 0 } })
    expect(snapshotCellContext(s).coverage).toBeNull()
  })
})
