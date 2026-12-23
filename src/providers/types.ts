export type ProviderId = 'limitless-play' | 'limitless-labs' | 'manual-import'

export type ProviderStatus = 'ready' | 'not_configured' | 'unavailable'

export interface ProviderCapabilities {
  discovery: boolean
  details: boolean
  standings: boolean
  pairings: boolean
  decklists: boolean
  official: boolean
  aggregateMeta: boolean
  aggregateMatchups: boolean
}

/** Levels of detail a dataset can declare; each level enables specific analyses (spec 6.5). */
export type DatasetGranularity =
  | 'tournamentMetadata'
  | 'aggregateMetagameCounts'
  | 'aggregateMatchupCounts'
  | 'standings'
  | 'individualPairings'
  | 'decklists'

export interface Provenance {
  provider: ProviderId
  externalId: string
  fetchedAt?: string
  importedAt?: string
  sourceUrl: string | null
  sourceName: string
}

/** Independent axes, never collapsed into one another. */
export interface TournamentClassification {
  setting: 'online' | 'in_person' | 'unknown'
  official: 'yes' | 'no' | 'unknown'
  status: 'live' | 'completed' | 'unknown'
}

export interface TournamentSummary {
  id: string
  name: string
  date: string
  format: string
  players: number
  organizerId: string | null
  classification: TournamentClassification
  provenance: Provenance
}

export interface TournamentPhase {
  phase: number
  type: string
  rounds: number
  mode: string
}

export interface TournamentDetails extends TournamentSummary {
  organizerName: string | null
  platform: string | null
  hasDecklists: boolean
  multideck: boolean
  phases: TournamentPhase[]
}

export interface ExternalArchetype {
  provider: ProviderId
  externalId: string
  name: string
  icons: string[]
}

export interface DecklistEntry {
  section: 'pokemon' | 'trainer' | 'energy'
  count: number
  set: string
  number: string
  name: string
}

/** The organizer-recorded W-L-T. Not the same thing as the valid pairing record. */
export interface OfficialRecord {
  wins: number
  losses: number
  ties: number
}

export interface Standing {
  player: string
  displayName: string
  country: string | null
  placing: number | null
  record: OfficialRecord
  dropRound: number | null
  archetype: ExternalArchetype | null
  decklist: DecklistEntry[] | null
  provenance: Provenance
}

/**
 * Only player1Win, player2Win and tie belong to the valid competitive pairing record.
 * doubleLoss, bye and unknown are excluded from matchup statistics and counted separately.
 */
export type PairingOutcome =
  | 'player1Win'
  | 'player2Win'
  | 'tie'
  | 'doubleLoss'
  | 'bye'
  | 'unknown'

export interface Pairing {
  round: number
  phase: number
  table: number | null
  player1: string
  player2: string | null
  outcome: PairingOutcome
  provenance: Provenance
}

export interface TournamentQuery {
  since?: string
  limit?: number
  page?: number
}

/** One optional method per capability. A provider implements the ones its capabilities declare. */
export interface CompetitiveDataProvider {
  id: ProviderId
  status(): ProviderStatus
  capabilities: ProviderCapabilities
  listTournaments?(query: TournamentQuery): Promise<TournamentSummary[]>
  getDetails?(tournamentId: string): Promise<TournamentDetails>
  getStandings?(tournamentId: string): Promise<Standing[]>
  getPairings?(tournamentId: string): Promise<Pairing[]>
}
