import type { MatchupCell, MetaSnapshot } from '../types'
import { winRate, type WinRateEstimate } from '../utils/wilson'
import { playerArchetypeIndex, validPairingRecord, type Aggregate, type PairingRecordResult } from './metaStats'
import { matrixExclusionsFromSnapshot } from './snapshotExclusions'
import { tournamentStatus } from './status'
import type {
  ArchetypeResolver,
  MetaAggregateMatchup,
  MetaPairing,
  MetaStanding,
  MetaTournament,
  PhaseFilter,
} from './types'

/**
 * The matchup matrix (spec 6.3). Cell (a, b) holds every counted match of an a pilot
 * against a b pilot from a's side; each non-mirror match also adds its flip to (b, a).
 * Per tournament: individual pairings when held, else aggregate matchup counts when held.
 * Counts are summed, then divided; n = 0 is no data.
 */

export interface MatchupMatrix {
  /** `order` first (ids present in cells or order), then the rest by total n desc, then id. */
  archetypeIds: string[]
  /** n > 0 only; both orientations for non-mirrors, mirrors once. */
  cells: MatchupCell[]
  /** Matching tournaments: the counted ones plus those still waiting for details (`pending`). */
  tournaments: number
  /**
   * Granularity has individualPairings, or aggregateMatchupCounts when phase is 'all' (aggregate rows
   * carry no phase, so under a phase filter an aggregate-only tournament has no usable data).
   */
  tournamentsWithData: number
  /** tournamentsWithData / tournaments; null when tournaments = 0. */
  coverage: number | null
  totalPairings: number
  validPairings: number
  aggregateMatches: number
  /** aggregatePhaseUnknown: matches of aggregate rows left out under a phase filter (rows carry no phase); 0 for 'all'. */
  exclusions: PairingRecordResult['exclusions'] & {
    aggregateMirror: number
    aggregateUnmapped: number
    aggregateDuplicate: number
    aggregatePhaseUnknown: number
  }
  /** tournamentsWithData < tournaments (so any tournament waiting for details), or any tournament not completed. */
  provisional: boolean
}

type Counts = { W: number; L: number; T: number }

function compareIds(x: string, y: string): number {
  if (x < y) return -1
  if (x > y) return 1
  return 0
}

function cellKey(a: string, b: string): string {
  return `${a}\u0000${b}`
}

class CellCounter {
  private readonly cells = new Map<string, MatchupCell>()

  private cell(a: string, b: string): MatchupCell {
    const key = cellKey(a, b)
    const existing = this.cells.get(key)
    if (existing) return existing
    const created: MatchupCell = { a, b, W: 0, L: 0, T: 0, n: 0 }
    this.cells.set(key, created)
    return created
  }

  /** Adds `counts` (from a's side, n = W + L + T) to (a, b) and the flip to (b, a). */
  addPair(a: string, b: string, counts: Counts): void {
    const n = counts.W + counts.L + counts.T
    if (n === 0) return
    const ab = this.cell(a, b)
    ab.W += counts.W
    ab.L += counts.L
    ab.T += counts.T
    ab.n += n
    const ba = this.cell(b, a)
    ba.W += counts.L
    ba.L += counts.W
    ba.T += counts.T
    ba.n += n
  }

  /** One mirror match: decided → W and L + 1, tied → T + 2; n counts matches. */
  addMirror(archetypeId: string, tied: boolean): void {
    const c = this.cell(archetypeId, archetypeId)
    if (tied) c.T += 2
    else {
      c.W += 1
      c.L += 1
    }
    c.n += 1
  }

  list(): MatchupCell[] {
    return [...this.cells.values()].filter(c => c.n > 0).sort((x, y) => compareIds(x.a, y.a) || compareIds(x.b, y.b))
  }
}

const OBSERVED: Record<'W' | 'L' | 'T', Counts> = {
  W: { W: 1, L: 0, T: 0 },
  L: { W: 0, L: 1, T: 0 },
  T: { W: 0, L: 0, T: 1 },
}

function groupByTournament<T extends { tournamentId: string }>(rows: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const group = groups.get(row.tournamentId)
    if (group) group.push(row)
    else groups.set(row.tournamentId, [row])
  }
  return groups
}

interface AggregateTally {
  matches: number
  mirror: number
  unmapped: number
  duplicate: number
  phaseUnknown: number
}

/**
 * Aggregate rows of one tournament. When both orientations of a pair are present, only the row whose
 * resolved a < b counts and the other is a duplicate. With `phaseKnown` false (a phase filter is on and
 * rows carry no phase) every other row goes to phaseUnknown, so each match is counted once. Otherwise
 * unmapped and mirror rows are excluded and counted (dataset mirror semantics are unknown).
 */
function addAggregates(
  counter: CellCounter,
  rows: MetaAggregateMatchup[],
  resolve: ArchetypeResolver,
  tally: AggregateTally,
  phaseKnown: boolean,
): void {
  const resolved = rows.map(row => ({
    a: resolve(row.a.provider, row.a.externalId),
    b: resolve(row.b.provider, row.b.externalId),
    counts: { W: row.wins, L: row.losses, T: row.ties },
    total: row.wins + row.losses + row.ties,
  }))
  const pairKeys = new Set(resolved.flatMap(r => (r.a !== null && r.b !== null && r.a !== r.b ? [cellKey(r.a, r.b)] : [])))
  for (const { a, b, counts, total } of resolved) {
    const pair = a !== null && b !== null && a !== b
    if (pair && a > b && pairKeys.has(cellKey(b, a))) tally.duplicate += total
    else if (!phaseKnown) tally.phaseUnknown += total
    else if (a === null || b === null) tally.unmapped += total
    else if (a === b) tally.mirror += total
    else {
      counter.addPair(a, b, counts)
      tally.matches += total
    }
  }
}

function orderIds(cells: MatchupCell[], order: string[]): string[] {
  const totals = new Map<string, number>()
  for (const c of cells) totals.set(c.a, (totals.get(c.a) ?? 0) + c.n)
  const first = [...new Set(order)]
  const given = new Set(first)
  const rest = [...totals.keys()]
    .filter(id => !given.has(id))
    .sort((x, y) => (totals.get(y) ?? 0) - (totals.get(x) ?? 0) || compareIds(x, y))
  return [...first, ...rest]
}

export function buildMatrix(input: {
  tournaments: MetaTournament[]
  pairings: MetaPairing[]
  standings: MetaStanding[]
  aggregateMatchups: MetaAggregateMatchup[]
  resolve: ArchetypeResolver
  phase: PhaseFilter
  now: Date
  order?: string[]
  /**
   * Tournaments that match the filters but wait for details, so they cannot be counted yet. They join the
   * total, as on the Overview: coverage reads "Based on X of Y" over every matching tournament and the
   * figures are provisional until they arrive.
   */
  pending?: number
}): MatchupMatrix {
  const { tournaments, resolve, phase, now } = input
  const total = tournaments.length + (input.pending ?? 0)
  const pairingTournaments = tournaments.filter(t => t.granularity.includes('individualPairings'))
  const aggregateTournaments = tournaments.filter(
    t => !t.granularity.includes('individualPairings') && t.granularity.includes('aggregateMatchupCounts'),
  )

  const counter = new CellCounter()
  const record = validPairingRecord(input.pairings, pairingTournaments, playerArchetypeIndex(input.standings, resolve), phase)
  for (const o of record.observations) {
    if (o.mirror) counter.addMirror(o.a, o.result === 'T')
    else counter.addPair(o.a, o.b, OBSERVED[o.result])
  }

  const tally: AggregateTally = { matches: 0, mirror: 0, unmapped: 0, duplicate: 0, phaseUnknown: 0 }
  const aggregatesOf = groupByTournament(input.aggregateMatchups)
  // Aggregate rows carry no phase: under a phase filter they cannot be attributed, so they are left out.
  const phaseKnown = phase === 'all'
  for (const t of aggregateTournaments) addAggregates(counter, aggregatesOf.get(t.id) ?? [], resolve, tally, phaseKnown)

  const cells = counter.list()
  const tournamentsWithData = pairingTournaments.length + (phaseKnown ? aggregateTournaments.length : 0)
  const provisional = tournamentsWithData < total || tournaments.some(t => tournamentStatus(t, now) !== 'completed')

  return {
    archetypeIds: orderIds(cells, input.order ?? []),
    cells,
    tournaments: total,
    tournamentsWithData,
    coverage: total === 0 ? null : tournamentsWithData / total,
    totalPairings: record.total,
    validPairings: record.observations.length,
    aggregateMatches: tally.matches,
    exclusions: {
      ...record.exclusions,
      aggregateMirror: tally.mirror,
      aggregateUnmapped: tally.unmapped,
      aggregateDuplicate: tally.duplicate,
      aggregatePhaseUnknown: tally.phaseUnknown,
    },
    provisional,
  }
}

/** The cell (a, b), or a zero cell when absent. */
export function findCell(cells: MatchupCell[], a: string, b: string): MatchupCell {
  return cells.find(c => c.a === a && c.b === b) ?? { a, b, W: 0, L: 0, T: 0, n: 0 }
}

export interface CellStat {
  mirror: boolean
  sampleSize: number
  aggregate: Aggregate
  rate: number | null
  tieRate: number | null
  interval: WinRateEstimate | null
  small: boolean
}

/**
 * Match win rate W / (W + L + T) of one cell. Mirrors show counts and rate, no interval;
 * n = 0 gives null rate and interval (rendered "No data").
 */
export function cellStat(
  cell: MatchupCell,
  ctx: { coverage: number | null; provisional: boolean; exclusions?: Record<string, number> },
): CellStat {
  const mirror = cell.a === cell.b
  const denominator = cell.W + cell.L + cell.T
  const empty = cell.n === 0 || denominator === 0
  return {
    mirror,
    sampleSize: cell.n,
    aggregate: {
      numerator: cell.W,
      denominator,
      coverage: ctx.coverage,
      provisional: ctx.provisional,
      exclusions: { ...(ctx.exclusions ?? {}) },
    },
    rate: empty ? null : cell.W / denominator,
    tieRate: empty || cell.T === 0 ? null : cell.T / denominator,
    interval: empty || mirror ? null : winRate(cell.W, cell.n),
    small: cell.n < 10,
  }
}

/**
 * Context for frozen snapshot cells: matchup coverage of the snapshot, never live data. Provisional
 * when the saved flag says so or when some tournaments had no matchup data, as buildMatrix reads it live.
 * Exclusions come back in the live matrix shape, so a frozen cell reads like a live one.
 */
export function snapshotCellContext(s: MetaSnapshot): {
  coverage: number | null
  provisional: boolean
  exclusions: Record<string, number>
} {
  const { tournaments, pairingTournamentsWithData, provisional, exclusions } = s.coverage
  return {
    coverage: tournaments === 0 ? null : pairingTournamentsWithData / tournaments,
    provisional: provisional || pairingTournamentsWithData < tournaments,
    exclusions: matrixExclusionsFromSnapshot(exclusions),
  }
}

export interface ArchetypeOverall {
  nonMirror: { W: number; L: number; T: number; n: number }
  mirror: MatchupCell | null
  includeMirrors: boolean
  rate: number | null
  interval: WinRateEstimate | null
}

/**
 * An archetype's overall match win rate over its cells. Mirrors are off by default; when
 * included, they add to the rate only and the interval stays on non-mirror matches (6.3).
 */
export function archetypeOverall(cells: MatchupCell[], archetypeId: string, includeMirrors: boolean): ArchetypeOverall {
  const nonMirror = { W: 0, L: 0, T: 0, n: 0 }
  let mirror: MatchupCell | null = null
  for (const c of cells) {
    if (c.a !== archetypeId) continue
    if (c.b === archetypeId) {
      mirror = c
      continue
    }
    nonMirror.W += c.W
    nonMirror.L += c.L
    nonMirror.T += c.T
    nonMirror.n += c.n
  }
  const added = includeMirrors && mirror ? mirror : { W: 0, L: 0, T: 0 }
  const wins = nonMirror.W + added.W
  const denominator = nonMirror.W + nonMirror.L + nonMirror.T + added.W + added.L + added.T
  return {
    nonMirror,
    mirror,
    includeMirrors,
    rate: denominator === 0 ? null : wins / denominator,
    interval: nonMirror.n === 0 ? null : winRate(nonMirror.W, nonMirror.n),
  }
}
