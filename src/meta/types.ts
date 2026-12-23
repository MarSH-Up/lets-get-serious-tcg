import type {
  DatasetGranularity,
  DecklistEntry,
  ExternalArchetype,
  OfficialRecord,
  PairingOutcome,
  Provenance,
  ProviderId,
  TournamentClassification,
  TournamentPhase,
} from '../providers/types'

/** Row types of the `lgs-meta` database: an external cache, never synced. */

export interface MetaTournament {
  /** `${provider}:${externalId}`; imports use `manual-import:${sourceSlug}:${externalId}`. */
  id: string
  provider: ProviderId
  externalId: string
  name: string
  date: string
  format: string
  players: number | null
  organizerId: string | null
  organizerName: string | null
  country: string | null
  city: string | null
  platform: string | null
  classification: TournamentClassification
  /** null = details not downloaded yet. */
  phases: TournamentPhase[] | null
  hasDecklists: boolean | null
  /** Players may register several decks: excluded from matchup stats. null = details not downloaded yet. */
  multideck: boolean | null
  /** Levels this record holds now. */
  granularity: DatasetGranularity[]
  importId: string | null
  /** Manual official imports are pinned: cache cleanup never deletes them. */
  pinned: boolean
  provenance: Provenance
  discoveredAt: string
  updatedAt: string
}

export interface MetaStanding {
  /** `${tournamentId}:${player}` */
  id: string
  tournamentId: string
  player: string
  displayName: string
  country: string | null
  placing: number | null
  record: OfficialRecord
  dropRound: number | null
  archetype: ExternalArchetype | null
  provenance: Provenance
}

export interface MetaDecklist {
  id: string
  tournamentId: string
  player: string
  cards: DecklistEntry[]
}

export interface MetaPairing {
  /** `${tournamentId}:${phase}:${round}:${table ?? player1}` */
  id: string
  tournamentId: string
  round: number
  phase: number
  table: number | null
  player1: string
  player2: string | null
  outcome: PairingOutcome
  provenance: Provenance
}

export interface MetaAggregateMeta {
  id: string
  tournamentId: string
  archetype: ExternalArchetype
  entries: number
}

/** Counts from `a`'s side. */
export interface MetaAggregateMatchup {
  id: string
  tournamentId: string
  a: ExternalArchetype
  b: ExternalArchetype
  wins: number
  losses: number
  ties: number
}

export interface ExternalArchetypeSeen {
  id: string
  provider: ProviderId
  externalId: string
  name: string
  icons: string[]
  firstSeenAt: string
  lastSeenAt: string
}

export type SyncEndpoint = 'discovery' | 'details' | 'standings' | 'pairings'
export type SyncJobStatus = 'pending' | 'leased' | 'done' | 'failed' | 'paused' | 'cancelled'
export type SyncReason = 'manual' | 'discovery' | 'recent128' | 'recent64' | 'window' | 'revalidate'

/**
 * One HTTP request. Endpoint payload status lives here (`status`, `fetchedAt`,
 * `lastError: 'invalid_payload: …'`). Times are epoch ms.
 */
export interface SyncJob {
  id: string
  provider: ProviderId
  endpoint: SyncEndpoint
  tournamentId: string | null
  page: number | null
  windowFrom: string | null
  runId: string | null
  status: SyncJobStatus
  priority: number
  reason: SyncReason
  attempts: number
  leaseOwner: string | null
  leaseUntil: number | null
  nextAttemptAt: number
  lastError: string | null
  fetchedAt: string | null
  createdAt: number
  updatedAt: number
}

export interface DiscoveryRun {
  id: string
  provider: ProviderId
  startedAt: string
  finishedAt: string | null
  windowFrom: string
  pages: number
  seen: number
  added: number
  reachedWindowStart: boolean
  error: string | null
  /**
   * Oldest tournament date of each page counted so far, keyed by page number
   * (null for an empty page). A page that brings nothing older than the pages
   * before it stops the run; a page already counted is not counted again.
   */
  oldestByPage: Record<string, string | null>
}

/** Queue-wide state. `paused` is the user's Pause downloads: nothing is leased until Resume. */
export interface SyncQueueState {
  id: 'queue'
  paused: boolean
  updatedAt: number
}

export interface RateBudgetState {
  id: ProviderId
  /** Epoch ms of the requests inside the rolling window. */
  requests: number[]
  pausedUntil: number | null
  lastSuccessAt: string | null
  last429At: number | null
}

export interface OfficialImport {
  id: string
  importedAt: string
  sourceName: string
  sourceUrl: string | null
  granularity: DatasetGranularity[]
  tournamentIds: string[]
  /** The validated dataset, kept verbatim for export. */
  document: unknown
}

export interface TournamentLink {
  /** Sorted `${a}|${b}`. */
  id: string
  a: string
  b: string
  status: 'suggested' | 'confirmed' | 'rejected'
  score: number
  createdAt: string
  updatedAt: string
}

export interface PeriodResolution {
  periodId: string | null
  confidence: 'verified' | 'inferred' | 'unknown'
}

export type PhaseFilter = 'all' | 'swiss' | 'top_cut'

export type ArchetypeResolver = (provider: ProviderId, externalId: string) => string | null
