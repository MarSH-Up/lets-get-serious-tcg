import type { ProviderId } from '../providers/types'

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
  origin: { kind: 'manual' }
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
