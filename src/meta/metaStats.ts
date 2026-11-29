import type { DatasetGranularity, OfficialRecord, TournamentPhase } from '../providers/types'
import { tournamentStatus } from './status'
import type {
  ArchetypeResolver,
  MetaAggregateMeta,
  MetaPairing,
  MetaStanding,
  MetaTournament,
  PhaseFilter,
  SyncEndpoint,
  TournamentLink,
} from './types'

/**
 * Meta statistics (spec 6.3). Standings-derived figures (meta share, official
 * record, top cut) and pairing-derived figures (matchups, mirrors) are kept in
 * separate results and never merged. Counts are summed, then divided; n = 0
 * yields null, never 0%.
 */

export interface Aggregate {
  numerator: number
  denominator: number
  coverage: number | null
  provisional: boolean
  exclusions: Record<string, number>
}

export interface MetaShareRow {
  archetypeId: string
  /** Entries, not unique players. */
  entries: number
  share: Aggregate
  /** Official tournament record (organizer-recorded), summed from standings only. */
  officialRecord: OfficialRecord
  officialRecordEntries: number
  /** `entries` placed inside a known top cut, of `eligibleEntries` from tournaments whose cut is known. */
  topCut: { entries: number; eligibleEntries: number }
}

export interface MetaShareResult {
  rows: MetaShareRow[]
  totalEntries: number
  classifiedEntries: number
  tournaments: number
  tournamentsWithData: number
  coverage: number | null
  provisional: boolean
  /**
   * Entries counted in `totalEntries` but not attributed to an archetype:
   * totalEntries = classifiedEntries + unclassified + multideck.entries.
   */
  exclusions: { unclassified: number; multideck: { tournaments: number; entries: number } }
}

interface RowCounts {
  entries: number
  officialRecord: OfficialRecord
  officialRecordEntries: number
  topCutEntries: number
  topCutEligible: number
}

interface ShareCounts {
  total: number
  classified: number
  tournamentsWithData: number
  multideckTournaments: number
  multideckEntries: number
  byArchetype: Map<string, RowCounts>
}

function rowCounts(counts: ShareCounts, archetypeId: string): RowCounts {
  const existing = counts.byArchetype.get(archetypeId)
  if (existing) return existing
  const created: RowCounts = {
    entries: 0,
    officialRecord: { wins: 0, losses: 0, ties: 0 },
    officialRecordEntries: 0,
    topCutEntries: 0,
    topCutEligible: 0,
  }
  counts.byArchetype.set(archetypeId, created)
  return created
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

function addStandings(counts: ShareCounts, t: MetaTournament, rows: MetaStanding[], resolve: ArchetypeResolver): void {
  const cut = topCutSize(t.phases)
  for (const s of rows) {
    counts.total += 1
    const archetypeId = s.archetype ? resolve(s.archetype.provider, s.archetype.externalId) : null
    if (archetypeId === null) continue
    counts.classified += 1
    const row = rowCounts(counts, archetypeId)
    row.entries += 1
    row.officialRecord.wins += s.record.wins
    row.officialRecord.losses += s.record.losses
    row.officialRecord.ties += s.record.ties
    row.officialRecordEntries += 1
    if (cut === null) continue
    row.topCutEligible += 1
    if (s.placing !== null && s.placing <= cut) row.topCutEntries += 1
  }
}

/**
 * Aggregate rows may leave players out: the tournament total is the larger of the row sum
 * and the declared player count, and the gap counts as unclassified. No rows → no data.
 */
function aggregateTotal(t: MetaTournament, rows: MetaAggregateMeta[]): number {
  if (rows.length === 0) return 0
  const rowSum = rows.reduce((sum, a) => sum + a.entries, 0)
  return Math.max(rowSum, t.players ?? 0)
}

function addAggregates(counts: ShareCounts, t: MetaTournament, rows: MetaAggregateMeta[], resolve: ArchetypeResolver): void {
  counts.total += aggregateTotal(t, rows)
  for (const a of rows) {
    const archetypeId = resolve(a.archetype.provider, a.archetype.externalId)
    if (archetypeId === null) continue
    counts.classified += a.entries
    rowCounts(counts, archetypeId).entries += a.entries
  }
}

/**
 * Multideck events (players register several decks) attribute no entry to one archetype:
 * their entries count in the total and under the multideck exclusion only, never in a
 * share, official record or top cut. `multideck` null (unknown) or false is kept.
 */
function addMultideck(counts: ShareCounts, t: MetaTournament, standings: MetaStanding[], aggregates: MetaAggregateMeta[]): void {
  let entries = 0
  if (t.granularity.includes('standings')) entries = standings.length
  else if (t.granularity.includes('aggregateMetagameCounts')) entries = aggregateTotal(t, aggregates)
  if (entries === 0) return
  counts.total += entries
  counts.multideckEntries += entries
  counts.multideckTournaments += 1
}

/**
 * Meta share = entries(archetype) / classified entries; coverage = classified / total entries.
 * Per tournament: standings when held, else aggregate metagame counts when held, else no data.
 */
export function metaShare(input: {
  tournaments: MetaTournament[]
  standings: MetaStanding[]
  aggregates: MetaAggregateMeta[]
  resolve: ArchetypeResolver
  now: Date
}): MetaShareResult {
  const { tournaments, resolve, now } = input
  const standingsOf = groupByTournament(input.standings)
  const aggregatesOf = groupByTournament(input.aggregates)
  const counts: ShareCounts = {
    total: 0,
    classified: 0,
    tournamentsWithData: 0,
    multideckTournaments: 0,
    multideckEntries: 0,
    byArchetype: new Map(),
  }

  for (const t of tournaments) {
    const before = counts.total
    const standings = standingsOf.get(t.id) ?? []
    const aggregates = aggregatesOf.get(t.id) ?? []
    if (t.multideck === true) addMultideck(counts, t, standings, aggregates)
    else if (t.granularity.includes('standings')) addStandings(counts, t, standings, resolve)
    else if (t.granularity.includes('aggregateMetagameCounts')) addAggregates(counts, t, aggregates, resolve)
    if (counts.total > before) counts.tournamentsWithData += 1
  }

  const coverage = counts.total === 0 ? null : counts.classified / counts.total
  const provisional =
    counts.tournamentsWithData < tournaments.length ||
    tournaments.some((t) => tournamentStatus(t, now) !== 'completed')
  const unclassified = counts.total - counts.classified - counts.multideckEntries
  const exclusions = { unclassified, multideck: counts.multideckEntries }

  const rows: MetaShareRow[] = [...counts.byArchetype.entries()].map(([archetypeId, row]) => ({
    archetypeId,
    entries: row.entries,
    share: { numerator: row.entries, denominator: counts.classified, coverage, provisional, exclusions: { ...exclusions } },
    officialRecord: row.officialRecord,
    officialRecordEntries: row.officialRecordEntries,
    topCut: { entries: row.topCutEntries, eligibleEntries: row.topCutEligible },
  }))
  rows.sort((x, y) => y.entries - x.entries || compareIds(x.archetypeId, y.archetypeId))

  return {
    rows,
    totalEntries: counts.total,
    classifiedEntries: counts.classified,
    tournaments: tournaments.length,
    tournamentsWithData: counts.tournamentsWithData,
    coverage,
    provisional,
    exclusions: {
      unclassified,
      multideck: { tournaments: counts.multideckTournaments, entries: counts.multideckEntries },
    },
  }
}

function compareIds(x: string, y: string): number {
  if (x < y) return -1
  if (x > y) return 1
  return 0
}

function isSwiss(phase: TournamentPhase): boolean {
  return phase.type.toUpperCase() === 'SWISS'
}

/** Size of the cut: the first non-swiss phase (by phase number) → 2^rounds. Null when unknown or absent. */
export function topCutSize(phases: TournamentPhase[] | null): number | null {
  if (phases === null) return null
  const firstCut = [...phases].sort((x, y) => x.phase - y.phase).find((p) => !isSwiss(p))
  if (!firstCut) return null
  return 2 ** firstCut.rounds
}

/** One valid pairing, from player1's side. */
export interface PairingObservation {
  tournamentId: string
  round: number
  phase: number
  a: string
  b: string
  result: 'W' | 'L' | 'T'
  mirror: boolean
}

export interface PairingRecordResult {
  observations: PairingObservation[]
  exclusions: {
    multideck: number
    phaseFiltered: number
    bye: number
    doubleLoss: number
    unknownOutcome: number
    unclassified: number
  }
  /** Pairings of the selected tournaments: observations + every exclusion. */
  total: number
}

function playerKey(tournamentId: string, player: string): string {
  return `${tournamentId}\u0000${player}`
}

export function playerArchetypeIndex(
  standings: MetaStanding[],
  resolve: ArchetypeResolver,
): (tournamentId: string, player: string) => string | null {
  const index = new Map<string, string | null>()
  for (const s of standings) {
    const archetypeId = s.archetype ? resolve(s.archetype.provider, s.archetype.externalId) : null
    index.set(playerKey(s.tournamentId, s.player), archetypeId)
  }
  return (tournamentId, player) => index.get(playerKey(tournamentId, player)) ?? null
}

function inPhase(p: MetaPairing, filter: PhaseFilter, phases: TournamentPhase[] | null): boolean {
  if (filter === 'all') return true
  const known = phases?.find((ph) => ph.phase === p.phase)
  if (!known) return false
  return filter === 'swiss' ? isSwiss(known) : !isSwiss(known)
}

const RESULT_OF: Partial<Record<MetaPairing['outcome'], PairingObservation['result']>> = {
  player1Win: 'W',
  player2Win: 'L',
  tie: 'T',
}

/**
 * Valid competitive pairing record: two players, both archetypes classified, known outcome.
 * Only pairings of `tournaments` (the selection) count. Exclusion precedence:
 * multideck → phaseFiltered → bye → doubleLoss → unknownOutcome → unclassified.
 * Multideck tournaments (`multideck === true`) are excluded because a player's archetype
 * is not known per match; `multideck === null` (details not downloaded) is kept.
 */
export function validPairingRecord(
  pairings: MetaPairing[],
  tournaments: MetaTournament[],
  archetypeOf: (tournamentId: string, player: string) => string | null,
  phase: PhaseFilter,
): PairingRecordResult {
  const selected = new Map(tournaments.map((t) => [t.id, t]))
  const result: PairingRecordResult = {
    observations: [],
    exclusions: { multideck: 0, phaseFiltered: 0, bye: 0, doubleLoss: 0, unknownOutcome: 0, unclassified: 0 },
    total: 0,
  }
  for (const p of pairings) {
    const t = selected.get(p.tournamentId)
    if (!t) continue
    result.total += 1
    if (t.multideck === true) {
      result.exclusions.multideck += 1
      continue
    }
    if (!inPhase(p, phase, t.phases)) {
      result.exclusions.phaseFiltered += 1
      continue
    }
    if (p.player2 === null || p.outcome === 'bye') {
      result.exclusions.bye += 1
      continue
    }
    if (p.outcome === 'doubleLoss') {
      result.exclusions.doubleLoss += 1
      continue
    }
    const outcome = RESULT_OF[p.outcome]
    if (outcome === undefined) {
      result.exclusions.unknownOutcome += 1
      continue
    }
    const a = archetypeOf(p.tournamentId, p.player1)
    const b = archetypeOf(p.tournamentId, p.player2)
    if (a === null || b === null) {
      result.exclusions.unclassified += 1
      continue
    }
    result.observations.push({ tournamentId: p.tournamentId, round: p.round, phase: p.phase, a, b, result: outcome, mirror: a === b })
  }
  return result
}

export interface MatchupCounts {
  wins: number
  losses: number
  ties: number
  n: number
}

const FLIPPED: Record<PairingObservation['result'], PairingObservation['result']> = { W: 'L', L: 'W', T: 'T' }

/**
 * Cell (a, b): every non-mirror pairing between a and b, from a's side. Rates over n
 * count ties as non-wins, so (a, b) + (b, a) = 1 − tieRate. Mirrors use `mirrorStats`.
 */
export function matchupFromSide(obs: PairingObservation[], a: string, b: string): MatchupCounts {
  if (a === b) throw new RangeError('matchupFromSide needs two different archetypes; use mirrorStats for a mirror')
  const counts: MatchupCounts = { wins: 0, losses: 0, ties: 0, n: 0 }
  for (const o of obs) {
    if (o.mirror) continue
    let result: PairingObservation['result']
    if (o.a === a && o.b === b) result = o.result
    else if (o.a === b && o.b === a) result = FLIPPED[o.result]
    else continue
    counts.n += 1
    if (result === 'W') counts.wins += 1
    else if (result === 'L') counts.losses += 1
    else counts.ties += 1
  }
  return counts
}

/** Spec 6.3 mirror contract. D decided, T tied. `matchCount` is the only sample size; no interval. */
export interface MirrorStats {
  matchCount: number
  playerObservations: number
  wins: number
  losses: number
  playerTies: number
  winRate: number | null
}

export function mirrorStats(obs: PairingObservation[], archetypeId: string): MirrorStats {
  let decided = 0
  let tied = 0
  for (const o of obs) {
    if (!o.mirror || o.a !== archetypeId || o.b !== archetypeId) continue
    if (o.result === 'T') tied += 1
    else decided += 1
  }
  const matchCount = decided + tied
  return {
    matchCount,
    playerObservations: 2 * matchCount,
    wins: decided,
    losses: decided,
    playerTies: 2 * tied,
    winRate: matchCount === 0 ? null : decided / (2 * matchCount),
  }
}

export type MetaAnalysis =
  | 'tournamentList'
  | 'filters'
  | 'periodResolution'
  | 'metaShare'
  | 'playerCounts'
  | 'officialRecords'
  | 'placings'
  | 'conversion'
  | 'topCut'
  | 'matchupCells'
  | 'pairingRecords'
  | 'perRound'
  | 'decklists'

/** Spec 6.5: each declared level enables these analyses, and only these. */
export const ANALYSES_BY_LEVEL: Record<DatasetGranularity, MetaAnalysis[]> = {
  tournamentMetadata: ['tournamentList', 'filters', 'periodResolution'],
  aggregateMetagameCounts: ['metaShare', 'playerCounts'],
  aggregateMatchupCounts: ['matchupCells'],
  standings: ['officialRecords', 'placings', 'conversion', 'topCut', 'metaShare'],
  individualPairings: ['pairingRecords', 'matchupCells', 'perRound'],
  decklists: ['decklists'],
}

export function analysesFor(levels: DatasetGranularity[]): Set<MetaAnalysis> {
  return new Set(levels.flatMap((level) => ANALYSES_BY_LEVEL[level]))
}

export type Availability = 'available' | 'queued' | 'not_downloaded' | 'not_in_dataset' | 'not_provided'

const PAIRING_ANALYSES: ReadonlySet<MetaAnalysis> = new Set(['pairingRecords', 'matchupCells', 'perRound'])
const METADATA_ANALYSES: ReadonlySet<MetaAnalysis> = new Set(['tournamentList', 'filters', 'periodResolution'])

/** Endpoints a Limitless Play tournament still needs for an analysis it does not hold. */
function neededEndpoints(t: MetaTournament, analysis: MetaAnalysis): SyncEndpoint[] {
  if (PAIRING_ANALYSES.has(analysis)) return ['pairings']
  if (METADATA_ANALYSES.has(analysis)) return ['details']
  if (analysis !== 'topCut') return ['standings']
  const needed: SyncEndpoint[] = []
  if (!t.granularity.includes('standings')) needed.push('standings')
  if (t.phases === null) needed.push('details')
  return needed
}

/**
 * Whether a tournament can feed an analysis, and if not why. A top cut also needs
 * known phases: held standings without phases cannot place anyone inside a cut.
 */
export function availability(t: MetaTournament, analysis: MetaAnalysis, queued: SyncEndpoint[]): Availability {
  const noCut = analysis === 'topCut' && t.phases !== null && topCutSize(t.phases) === null
  if (noCut) return 'not_provided'
  const held = analysesFor(t.granularity).has(analysis)
  if (held && (analysis !== 'topCut' || t.phases !== null)) return 'available'
  if (t.provider === 'manual-import') return 'not_in_dataset'
  if (analysis === 'decklists' && t.hasDecklists === false) return 'not_provided'
  const needed = neededEndpoints(t, analysis)
  const allQueued = needed.length > 0 && needed.every((endpoint) => queued.includes(endpoint))
  return allQueued ? 'queued' : 'not_downloaded'
}

const LEVEL_RANK: Partial<Record<DatasetGranularity, number>> = {
  individualPairings: 5,
  standings: 4,
  aggregateMatchupCounts: 3,
  aggregateMetagameCounts: 2,
  tournamentMetadata: 1,
}

function granularityRank(t: MetaTournament): number {
  return Math.max(0, ...t.granularity.map((level) => LEVEL_RANK[level] ?? 0))
}

/** True when `x` is the record to keep over `y`. */
function moreGranular(x: MetaTournament, y: MetaTournament): boolean {
  const rank = granularityRank(x) - granularityRank(y)
  if (rank !== 0) return rank > 0
  const levels = x.granularity.length - y.granularity.length
  if (levels !== 0) return levels > 0
  return x.id < y.id
}

/**
 * Counts a linked event once: confirmed links only, followed transitively (also
 * through records outside `ts`), keeping the most granular record of each group.
 */
export function dedupeLinked(ts: MetaTournament[], links: TournamentLink[]): MetaTournament[] {
  const parent = new Map<string, string>()
  const find = (id: string): string => {
    let root = id
    while (parent.has(root) && parent.get(root) !== root) root = parent.get(root) ?? root
    parent.set(id, root)
    return root
  }
  for (const l of links) {
    if (l.status !== 'confirmed') continue
    const ra = find(l.a)
    const rb = find(l.b)
    if (ra !== rb) parent.set(ra, rb)
  }

  const best = new Map<string, MetaTournament>()
  for (const t of ts) {
    const root = find(t.id)
    const current = best.get(root)
    if (!current || moreGranular(t, current)) best.set(root, t)
  }
  const kept = new Set(best.values())
  return ts.filter((t) => kept.has(t))
}
