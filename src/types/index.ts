import type { MetaFilters } from '../meta/filters'
import type { DatasetGranularity, OfficialRecord, ProviderId } from '../providers/types'

export type SessionType =
  | 'testing'
  | 'league'
  | 'league_challenge'
  | 'league_cup'
  | 'regional'
  | 'international'
  | 'worlds'
  | 'special'
  | 'prerelease'
  | 'online'
export type MatchResult = 'win' | 'loss' | 'tie'
export type OpponentConfidence = 'certain' | 'likely' | 'unsure'
export type SetupQuality = 1 | 2 | 3 | 4 | 5
export type BrickLevel = 'none' | 'mild' | 'moderate' | 'heavy'
export type GameFormat = 'standard' | 'expanded' | 'unlimited'
export type Familiarity = 'new' | 'some' | 'comfortable' | 'expert'
export type PrizeImpact = 'none' | 'minor' | 'major' | 'decisive'
export type PlayaroundQuality = 'ignored' | 'attempted' | 'well_played'
/** Outcome of what a deck version set out to test. */
export type HypothesisVerdict = 'confirmed' | 'rejected' | 'inconclusive'

export type CardRole =
  | 'starter'
  | 'engine'
  | 'attacker'
  | 'recovery'
  | 'gust'
  | 'stadium'
  | 'draw_search'
  | 'pivot'
  | 'tech'
  | 'finisher'
  | 'energy'
  | 'other'

export interface Session {
  id: string
  type: SessionType
  location: string
  sessionDate: string
  myDeckId: string
  myDeckVersionId: string
  bestOf?: 1 | 3
  goal?: string
  notes?: string
  /** Default testing plan for series logged in this session; a series may override it. */
  testingPlanId?: string
  isActive: boolean
  createdAt: string
}

export interface Deck {
  id: string
  name: string
  archetype: string
  pokemon?: string[]
  /** Competitive archetype this deck plays (spec 6.10); a version may override it. */
  archetypeId?: string
  createdAt: string
}

export interface DeckCard {
  pokewalletId: string
  name: string
  setCode: string
  setName: string
  setId?: string
  cardNumber: string
  quantity: number
  cardType?: string
  role?: CardRole
  isCritical?: boolean
}

export interface DeckVersion {
  id: string
  deckId: string
  versionLabel: string
  deckCards?: DeckCard[]
  cardList?: string
  hypothesis?: string
  /** Whether the hypothesis held up, recorded once the version is superseded. */
  hypothesisVerdict?: HypothesisVerdict
  hypothesisNotes?: string
  intendedMeta?: string
  notes?: string
  /** Overrides the deck's archetypeId for this version. */
  archetypeId?: string
  createdAt: string
}

export type ArchetypeSource = 'seed' | 'limitless' | 'custom'

export interface Archetype {
  id: string
  name: string
  icons: string[]
  source: ArchetypeSource
  updatedAt: string
}

export type SeriesEnd = 'decided' | 'time' | 'concession' | 'administrative' | 'intentional_draw' | 'abandoned'
export type AssessmentScope = 'game' | 'series'

/** Series-level facts, kept on the row so a series with zero games still has context. */
export interface SeriesContext {
  sessionId: string
  sessionDate: string
  sessionType: SessionType
  location: string
  myDeck: string
  myDeckVersion: string
  bestOf?: 1 | 3
  opponentDeck: string
  opponentArchetypeId?: string
  opponentDeckConfidence: OpponentConfidence
  roundNumber?: number
  primaryCause: string
  avoidableLoss?: boolean
  format?: GameFormat
  secondaryCause?: string
  matchupFamiliarity?: Familiarity
}

export type SeriesVerification = 'verified' | 'legacy_assumed'

export interface SeriesRow {
  /** Equals the seriesId of its games. */
  id: string
  sessionId: string
  myDeckId?: string
  myDeckVersionId?: string
  bestOf?: 1 | 3
  /** 'verified' rows always have `end`; 'legacy_assumed' rows never do. */
  verification: SeriesVerification
  end?: SeriesEnd
  /** Required for concession, administrative and intentional_draw. */
  resultOverride?: MatchResult
  testingPlanId?: string
  addedToPlanAt?: string
  assessmentScope?: AssessmentScope
  context: SeriesContext
  note?: string
  createdAt: string
  updatedAt: string
}

export type PlanFormat = 'bo1' | 'bo3' | 'mixed'
export type PlanStatus = 'active' | 'completed' | 'archived'

export interface PlanTarget {
  archetypeId: string
  archetypeName: string
  targetMatches: number
  targetWinRate?: number
}

export interface PlanRevision {
  at: string
  field: 'hypothesis' | 'targets' | 'format'
  previous: string | PlanTarget[]
}

export interface TestingPlan {
  id: string
  name: string
  deckId: string
  deckVersionId: string
  deckName: string
  versionLabel: string
  baselineVersionId?: string
  baselineVersionLabel?: string
  hypothesis: string
  format: PlanFormat
  targets: PlanTarget[]
  /** Reserved for M8; always empty until then. */
  skillObjectives: never[]
  origin: PlanOrigin
  revisions: PlanRevision[]
  status: PlanStatus
  verdict?: HypothesisVerdict
  verdictNotes?: string
  notes?: string
  conclusions?: string
  createdAt: string
  updatedAt: string
  completedAt?: string
}

export type MetaPlanStrategyKind = 'share' | 'matchup_risk'

export interface MetaPlanParams {
  budget: number
  topN: number | null
  minShare: number
  minPerTarget: number
  deckArchetypeId?: string
  minCellMatches?: number
  unknownCells?: 'minimum' | 'exclude'
  allocation: { archetypeId: string; matches: number }[]
}

/** Where a plan came from. A meta plan copies the snapshot's methodology (spec 6.9). */
export type PlanOrigin =
  | { kind: 'manual' }
  | { kind: 'meta'; snapshotId: string; strategy: MetaPlanStrategyKind; params: MetaPlanParams; methodology: MethodologyVersion }

export interface MatchLog {
  id: string
  /** Groups the games of one match. BO1 logs are a series of one. */
  seriesId?: string
  sessionId: string
  sessionDate: string
  sessionType: SessionType
  location: string
  myDeck: string
  myDeckVersion: string
  myDeckId?: string
  myDeckVersionId?: string
  bestOf?: 1 | 3
  opponentDeck: string
  opponentArchetypeId?: string
  opponentDeckConfidence: OpponentConfidence
  result: MatchResult
  firstOrSecond: 'first' | 'second'
  setupQuality: SetupQuality
  brickLevel: BrickLevel
  primaryCause: string
  avoidableLoss?: boolean
  format?: GameFormat
  roundNumber?: number
  gameNumber?: number
  secondaryCause?: string
  pilotScore?: number
  matchupFamiliarity?: Familiarity
  prizeImpactLevel?: PrizeImpact
  prizeIssueType?: string
  prizePlayaroundQuality?: PlayaroundQuality
  keyPrizedCards?: string
  turningPoint?: string
  keyDecision?: string
  deadCard?: string
  standoutCard?: string
  notes?: string

  // Imported from a PTCG Live game log
  /** Raw log text, kept so the game can be re-analysed when the parser improves. */
  gameLog?: string
  turnCount?: number
  prizesTaken?: number
  opponentPrizesTaken?: number
  openingHand?: string
  /** Prize cards the log revealed as you picked them up. */
  prizedCardsRevealed?: string
  /** Deck cards never named in the log: prized or still in the deck, not distinguishable. */
  unseenCards?: string

  createdAt: string
}

// M3 meta intelligence (personal, synced). Deterministic ids so two devices converge:
// mapping id `${provider}:${externalId}`, override id = tournament id.

export interface ArchetypeMapping {
  id: string
  provider: ProviderId
  externalId: string
  archetypeId: string
  mappedBy: 'auto' | 'user'
  createdAt: string
  updatedAt: string
}

export type PeriodPlatform = 'live' | 'in_person' | 'any'

/** A legality window. Dates are YYYY-MM-DD, both ends inclusive. */
export interface CompetitivePeriod {
  id: string
  name: string
  format: string
  platform: PeriodPlatform
  effectiveFrom: string
  effectiveTo?: string
  legalExpansions: string[]
  regulationMarks: string[]
  source: 'bundled' | 'user'
  verification: 'verified' | 'unverified'
  version: number
}

export interface TournamentPeriodOverride {
  id: string
  tournamentId: string
  periodId: string
  createdAt: string
  updatedAt: string
}

// M4 connected testing (personal, synced).

/**
 * One matrix cell from a's side. Non-mirror: n = W + L + T. Mirror (a === b, D decided,
 * T tied): { W: D, L: D, T: 2T, n: D + T }, so W / (W + L + T) is the 6.3 mirror rate
 * and n is matchCount.
 */
export interface MatchupCell {
  a: string
  b: string
  W: number
  L: number
  T: number
  n: number
}

/** Versions of every rule a figure was computed with (spec 6.9). */
export interface MethodologyVersion {
  statsDefinitions: string
  aggregationRules: string
  exclusionRules: string
  allocationAlgorithm: string
  period: { id: string; version: number } | null
  mappingSet: string
}

export interface FrozenMapping {
  provider: ProviderId
  externalId: string
  archetypeId: string
}

export interface SnapshotSource {
  provider: ProviderId
  externalId: string
  name: string
  date: string
  granularity: DatasetGranularity[]
}

export interface SnapshotArchetype {
  archetypeId: string
  nameAtTime: string
  iconsAtTime: string[]
  entries: number
  record: OfficialRecord
  officialRecordEntries: number
}

export interface SnapshotCoverage {
  tournaments: number
  tournamentsWithData: number
  totalEntries: number
  classifiedEntries: number
  /**
   * Filled from `matrix.tournamentsWithData`: tournaments with matchup data, which also counts
   * tournaments that only have aggregate matchup counts (not pairings alone).
   */
  pairingTournamentsWithData: number
  totalPairings: number
  validPairings: number
  /** Matches that came from aggregate matchup rows; absent in snapshots saved before this field. */
  aggregateMatches?: number
  /**
   * Prefixed keys, read through src/meta/snapshotExclusions.ts: pairing.multideck, pairing.phaseFiltered,
   * pairing.bye, pairing.doubleLoss, pairing.unknownOutcome, pairing.unclassified, aggregate.mirror,
   * aggregate.unmapped, aggregate.duplicate, aggregate.phaseUnknown, share.unclassified, share.multideck.
   * Older snapshots may lack a key; read it as 0.
   */
  exclusions: Record<string, number>
  provisional: boolean
}

/** Immutable once saved: rendering it never reads lgs-meta, mappings or the live catalog. */
export interface MetaSnapshot {
  id: string
  name: string
  createdAt: string
  methodology: MethodologyVersion
  filters: MetaFilters
  /** Sorted by date, then provider:externalId. */
  sources: SnapshotSource[]
  period: { id: string; name: string; version: number } | null
  coverage: SnapshotCoverage
  /** Entries desc, then archetypeId; matrix-only ids with entries 0. */
  archetypes: SnapshotArchetype[]
  /** n > 0 only. */
  matchupCells: MatchupCell[]
  /** Sorted by provider, externalId. */
  frozenMappings: FrozenMapping[]
  /** All four are YYYY-MM-DD UTC days: the filter window and the first and last event in `sources`. */
  dataRange: { from: string; to: string; firstEvent: string | null; lastEvent: string | null }
}
