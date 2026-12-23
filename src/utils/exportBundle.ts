import { z } from 'zod'
import type {
  Archetype,
  ArchetypeMapping,
  CompetitivePeriod,
  Deck,
  DeckCard,
  DeckVersion,
  MatchLog,
  MatchResult,
  MetaSnapshot,
  SeriesEnd,
  SeriesRow,
  Session,
  TestingPlan,
  TournamentPeriodOverride,
} from '../types'
import { matchRecord, matchWinRate } from '../stats/matchStats'
import { groupIntoSeries } from './series'
import type { SeriesStatus } from './series'
import { OfficialDatasetSchema, type OfficialDatasetV1 } from '../meta/officialImport/schema'
import { SnapshotShape } from '../meta/snapshotShape'
import type { AiReview } from '../ai/types'
import { ReviewOutputSchema } from '../../shared/ai/reviewOutput.ts'
import { ToolCallRecordSchema } from '../../shared/ai/tools.ts'

export const BUNDLE_FORMAT = 'lets-get-serious-export'
export const BUNDLE_VERSION = 6

export interface CardDelta {
  name: string
  from: number
  to: number
}

export interface VersionDiff {
  fromVersion: string
  added: CardDelta[]
  removed: CardDelta[]
  changed: CardDelta[]
}

/**
 * What changed between two decklists. This is what lets an analysis attribute
 * a shift in results to a specific list change instead of to the version label.
 */
export function diffDeckCards(previous: DeckCard[] = [], next: DeckCard[] = []): Omit<VersionDiff, 'fromVersion'> {
  const key = (c: DeckCard) => c.name.trim().toLowerCase()
  const before = new Map(previous.map(c => [key(c), c]))
  const after = new Map(next.map(c => [key(c), c]))

  const added: CardDelta[] = []
  const removed: CardDelta[] = []
  const changed: CardDelta[] = []

  for (const [k, card] of after) {
    const was = before.get(k)
    if (!was) added.push({ name: card.name, from: 0, to: card.quantity })
    else if (was.quantity !== card.quantity) changed.push({ name: card.name, from: was.quantity, to: card.quantity })
  }
  for (const [k, card] of before) {
    if (!after.has(k)) removed.push({ name: card.name, from: card.quantity, to: 0 })
  }

  const byName = (a: CardDelta, b: CardDelta) => a.name.localeCompare(b.name)
  return { added: added.sort(byName), removed: removed.sort(byName), changed: changed.sort(byName) }
}

/**
 * Field definitions shipped inside the export. Without this an analysis has to
 * guess what the enums mean and which numbers are self-reported, and it will
 * guess wrong.
 */
export const CODEBOOK = {
  about:
    'Personal Pokémon TCG testing log. One row per game; games of a best-of-three share a seriesId and count as ONE match.',
  cautions: [
    'Sample sizes are small. Every rate carries a Wilson 95% interval in `summary`; treat a rate without a narrow interval as a hypothesis, not a finding.',
    'setupQuality, brickLevel, pilotScore and avoidableLoss are self-reported by the player after the game and carry hindsight bias.',
    'primaryCause describes the MATCH, not the game: games of a won series carry an empty primaryCause.',
    'opponentDeck was free text before archetypes existed; rows with opponentArchetypeId are the normalized ones. Down-weight rows where opponentDeckConfidence is "unsure".',
    'unseenCards means the card was never named in the game log: it was either prized OR still in the deck. It is NOT the prize pile.',
    'Only prizedCardsRevealed is exact prize knowledge, and only for prizes the player picked up.',
  ],
  fields: {
    seriesId: 'Groups the games of one match. A best-of-one is a series of one.',
    myDeckVersionId:
      'Id of the deck version played. Absent means the version is unknown (a legacy log with no session to infer it from); never guess it from myDeckVersion, which is only a display label.',
    end: 'How the match ended: decided | time | concession | administrative | intentional_draw | abandoned. Absent on legacy matches, where it was never recorded.',
    status:
      'verified (the end was recorded) | legacy_assumed_finalized (no recorded end; counted as finished with the result taken from the games) | not_finalized (abandoned; excluded from match statistics). A match marked `inconsistent: true` (flag row_games_mismatch: its recorded end disagrees with its games, e.g. a decided match whose games are missing) is also excluded from match statistics until fixed; summary.inconsistentMatches counts them.',
    legacy_assumed_finalized:
      'Status of a match logged before series records existed. It is counted as finished and its result comes from its games, but how it ended was never recorded and is not invented. Treat as lower confidence.',
    resultOverride:
      'win | loss | tie. For concession, administrative and intentional_draw ends it replaces the result implied by the games. May exist on a match with zero games.',
    result: 'win | loss | tie — for this GAME. The match result is the majority of its games, unless the series carries a resultOverride (concession, administrative, intentional_draw), which replaces it. In the CSV that is the series_result_override column.',
    firstOrSecond: 'Whether the player took the first turn in this game.',
    setupQuality: '1-5, self-reported. 1 = bricked, 5 = perfect.',
    brickLevel: 'none | mild | moderate | heavy, self-reported.',
    primaryCause:
      'Why the MATCH was lost: setup_brick, prize_trade_lost, misplay, outpaced, matchup_disadvantage, list_issue, prized_key_card, opponent_luck, correct_loss. Empty on won matches.',
    avoidableLoss: 'Player judgement: was the loss within their control.',
    prizeImpactLevel: 'none | minor | major | decisive — how much prize placement mattered.',
    prizePlayaroundQuality: 'ignored | attempted | well_played — how the player responded to it.',
    matchupFamiliarity: 'new | some | comfortable | expert — experience against this deck before the game.',
    pilotScore: '1-5, self-reported play quality.',
    turnCount: 'Turns in the game, read from an imported PTCG Live log.',
    prizesTaken: 'Prizes the player took; 6 means they won on prizes. With opponentPrizesTaken this gives how close the game was.',
    openingHand: 'The seven opening cards, from an imported log.',
    prizedCardsRevealed: 'Prize cards named by the log as the player picked them up. Exact.',
    unseenCards: 'Deck cards never named in the log. Prized OR still in the deck — not distinguishable.',
    gameLog: 'Raw PTCG Live log text, when the game was imported.',
    hypothesis: 'What a deck version set out to test.',
    hypothesisVerdict: 'confirmed | rejected | inconclusive — recorded by the player once the version was superseded.',
    diffFromPrevious: 'Cards added, removed or changed relative to the previous version of the same deck.',
    testingPlans:
      'Testing plans: a hypothesis for one deck version, a format (bo1 | bo3 | mixed) and per-archetype match targets (targetMatches, optional targetWinRate). Plans store no counters or progress: progress and results are derived from the matches that carry their testingPlanId. status is active | completed | archived; verdict (confirmed | rejected | inconclusive) is always set by the player and is independent of the version hypothesisVerdict. revisions lists earlier hypothesis, target and format values.',
    testingPlanId:
      'Id of the testing plan this match belongs to; absent means it is in no plan. Membership is explicit: matches are never assigned to a plan automatically. A matching plan may be missing from testingPlans if it was deleted.',
    addedToPlanAt:
      'On a series row: when the match was explicitly added to its plan; absent on a match logged straight into a plan. Meaningful only together with testingPlanId. A match counts as added retroactively when addedToPlanAt is set and the match was created before the plan (series createdAt earlier than the plan createdAt).',
    archetypeMappings:
      'Which local archetype an external archetype (provider + externalId) counts as. id is `${provider}:${externalId}`. mappedBy is auto (matched by id or exact name) or user (chosen by the player); a user mapping is never replaced by an automatic one.',
    competitivePeriods:
      'Legality windows used to group tournaments: format, platform (live | in_person | any), effectiveFrom and optional effectiveTo (YYYY-MM-DD, inclusive), legal expansions and regulation marks. source is bundled (shipped with the app) or user; verification is verified | unverified; version increases on each edit.',
    tournamentPeriodOverrides:
      'A period chosen by hand for one external tournament; id = tournamentId. It wins over the period inferred from the date and platform.',
    archetypeId:
      'On a deck: the competitive archetype the deck plays. On a deck version: an override of its deck\'s archetypeId. The effective archetype of a version is its own archetypeId, else its deck\'s, else none (the version is left out of "You vs the field"). Absent means not mapped.',
    origin:
      'Where a testing plan came from. kind manual: made by hand. kind meta: built from a saved meta snapshot (snapshotId), with the strategy (share | matchup_risk), its params (budget, topN, minShare, minPerTarget, the allocation per archetype, and for matchup_risk deckArchetypeId, minCellMatches and unknownCells) and a copy of the snapshot\'s methodology. The targets stay the plan\'s own and may have been edited after. A meta plan whose snapshot is not on this device keeps its origin and reads "Snapshot missing".',
    metaSnapshots:
      'Saved meta snapshots: a frozen copy of the meta view (filters, data range, sources, coverage, archetype entries with the name and icons at the time, matchup cells, frozen archetype mappings and the methodology versions). Immutable once saved: a restore adds missing snapshots and never changes one that exists. Matchup cells are from a\'s side; a mirror cell (a = b, D decided and T tied matches) stores { W: D, L: D, T: 2T, n: D + T }, so n is the mirror match count. coverage.exclusions uses prefixed keys (pairing.*, aggregate.*, share.*); a missing key reads as 0.',
    aiReviews:
      'AI reviews of single games, as stored: one row per completed review (kind game; kind series is reserved), with the gameId and seriesId it reviewed, the model output (summary, outcomeAssessment, findings with their evidence, limitations) and the model, tier, prompt, parser and card data versions. A review is a separate record and never changes a match, series, session, deck or plan field. toolCalls records every data request the reviewer made (tool name, arguments, status, size, provenance and coverage), so a finding can be checked against the data it used. feedback holds the player\'s verdict per finding id (agree | disagree | unsure, optional note, at); a restore merges it per finding and the later entry wins. inputHash identifies what was sent (parser, prompt, model, card data and the anonymized game) and avoids paying twice for the same review; contentHash covers only the parser version and the anonymized game and marks the review stale when the game changes. A review whose game is not in the file belongs to a deleted game.',
    officialImports:
      'Optional: manually imported official datasets (format lgs-official-dataset, version 1), verbatim as imported. Present only when the export opted in. Downloaded tournament data (the provider cache) is never exported: it can be downloaded again.',
  },
} as const

export interface ExportBundle {
  format: typeof BUNDLE_FORMAT
  version: number
  exportedAt: string
  codebook: typeof CODEBOOK
  summary: Record<string, unknown>
  /** Series-level records. Matches logged before these existed have no row. */
  seriesRows: SeriesRow[]
  testingPlans: TestingPlan[]
  archetypes: Archetype[]
  decks: (Deck & { versions: (DeckVersion & { cardCount: number; diffFromPrevious?: VersionDiff })[] })[]
  sessions: Session[]
  archetypeMappings: ArchetypeMapping[]
  competitivePeriods: CompetitivePeriod[]
  tournamentPeriodOverrides: TournamentPeriodOverride[]
  metaSnapshots: MetaSnapshot[]
  aiReviews: AiReview[]
  /** Only when the export opted in. */
  officialImports?: unknown[]
  matches: {
    seriesId: string
    result: string
    gamesWon: number
    gamesLost: number
    date: string
    opponentDeck: string
    opponentArchetypeId?: string
    myDeck: string
    myDeckVersion: string
    end?: SeriesEnd
    status: SeriesStatus
    resultOverride?: MatchResult
    testingPlanId?: string
    /** True when the recorded end disagrees with the games; excluded from statistics. */
    inconsistent?: true
    /** Empty for a series recorded with no games (an intentional draw, say). */
    games: MatchLog[]
  }[]
}

export interface BundleInput {
  matches: MatchLog[]
  seriesRows?: SeriesRow[]
  testingPlans?: TestingPlan[]
  sessions: Session[]
  decks: Deck[]
  versions: DeckVersion[]
  archetypes: Archetype[]
  archetypeMappings?: ArchetypeMapping[]
  competitivePeriods?: CompetitivePeriod[]
  tournamentPeriodOverrides?: TournamentPeriodOverride[]
  metaSnapshots?: MetaSnapshot[]
  aiReviews?: AiReview[]
  /** Stored official import documents; written only with includeOfficialImports. */
  officialImports?: unknown[]
  exportedAt: string
  includeGameLogs?: boolean
  includeOfficialImports?: boolean
}

export function buildExportBundle(input: BundleInput): ExportBundle {
  const {
    matches, seriesRows = [], testingPlans = [], sessions, decks, versions, archetypes, exportedAt, includeGameLogs = true,
    archetypeMappings = [], competitivePeriods = [], tournamentPeriodOverrides = [], metaSnapshots = [], officialImports = [],
    aiReviews = [], includeOfficialImports = false,
  } = input

  const series = groupIntoSeries(matches, seriesRows)
  const record = matchRecord(series)
  const overall = matchWinRate(record)

  const decksWithVersions = decks.map(deck => {
    // Oldest first, so each diff describes the change that created that version.
    const own = versions
      .filter(v => v.deckId === deck.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))

    return {
      ...deck,
      versions: own.map((v, i) => {
        const previous = own[i - 1]
        const cardCount = (v.deckCards ?? []).reduce((sum, c) => sum + c.quantity, 0)
        if (!previous) return { ...v, cardCount }
        return {
          ...v,
          cardCount,
          diffFromPrevious: { fromVersion: previous.versionLabel, ...diffDeckCards(previous.deckCards, v.deckCards) },
        }
      }),
    }
  })

  return {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    exportedAt,
    codebook: CODEBOOK,
    summary: {
      matches: series.length,
      games: matches.length,
      sessions: sessions.length,
      decks: decks.length,
      testingPlans: testingPlans.length,
      metaSnapshots: metaSnapshots.length,
      aiReviews: aiReviews.length,
      notFinalizedMatches: record.notFinalized,
      inconsistentMatches: record.inconsistent,
      legacyAssumedMatches: record.legacyAssumed,
      overallWinRate: overall && {
        wins: record.wins,
        matches: record.n,
        rate: Number(overall.rate.toFixed(4)),
        low95: Number(overall.low.toFixed(4)),
        high95: Number(overall.high.toFixed(4)),
      },
      importedFromGameLogs: matches.filter(m => m.gameLog).length,
    },
    seriesRows,
    testingPlans,
    archetypes,
    decks: decksWithVersions,
    sessions,
    archetypeMappings,
    competitivePeriods,
    tournamentPeriodOverrides,
    metaSnapshots,
    aiReviews,
    ...(includeOfficialImports ? { officialImports } : {}),
    matches: series.map(s => ({
      seriesId: s.seriesId,
      result: s.result,
      gamesWon: s.wins,
      gamesLost: s.losses,
      date: s.context.sessionDate,
      opponentDeck: s.context.opponentDeck,
      opponentArchetypeId: s.context.opponentArchetypeId,
      myDeck: s.context.myDeck,
      myDeckVersion: s.context.myDeckVersion,
      end: s.end,
      status: s.status,
      resultOverride: s.row?.resultOverride,
      testingPlanId: s.row?.testingPlanId,
      inconsistent: s.suspicious.includes('row_games_mismatch') || undefined,
      games: s.games.map(g => (includeGameLogs ? g : { ...g, gameLog: undefined })),
    })),
  }
}

export interface RestorePayload {
  matches: MatchLog[]
  series: SeriesRow[]
  testingPlans: TestingPlan[]
  sessions: Session[]
  decks: Deck[]
  versions: DeckVersion[]
  archetypes: Archetype[]
  archetypeMappings: ArchetypeMapping[]
  competitivePeriods: CompetitivePeriod[]
  tournamentPeriodOverrides: TournamentPeriodOverride[]
  metaSnapshots: MetaSnapshot[]
  aiReviews: AiReview[]
  officialImports: OfficialDatasetV1[]
}

const MALFORMED_SERIES = 'This backup has malformed match data and was not restored'

function isSeriesRow(value: unknown): value is SeriesRow {
  if (typeof value !== 'object' || value === null) return false
  const row = value as Record<string, unknown>
  const isObject = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v)
  return (
    ['id', 'sessionId', 'createdAt', 'updatedAt'].every(key => typeof row[key] === 'string') &&
    isObject(row.context) &&
    (row.verification === 'verified' || row.verification === 'legacy_assumed')
  )
}

const MALFORMED_PLANS = 'This backup has malformed testing plans and was not restored'

const PlanTargetShape = z.looseObject({
  archetypeId: z.string(),
  archetypeName: z.string(),
  targetMatches: z.number().int().min(1),
  targetWinRate: z.number().optional(),
})

// Validation only: the original rows are returned, so fields a newer app added survive.
const PlanShape = z.looseObject({
  id: z.string(),
  name: z.string(),
  deckId: z.string(),
  deckVersionId: z.string(),
  deckName: z.string(),
  versionLabel: z.string(),
  hypothesis: z.string(),
  format: z.enum(['bo1', 'bo3', 'mixed']),
  status: z.enum(['active', 'completed', 'archived']),
  targets: z.array(PlanTargetShape),
  revisions: z.array(z.unknown()).optional(),
  skillObjectives: z.array(z.unknown()).optional(),
  origin: z.looseObject({ kind: z.string() }).optional(),
  verdict: z.enum(['confirmed', 'rejected', 'inconclusive']).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})

/**
 * revisions, skillObjectives and origin may be absent in an older or hand-made
 * file. They are left absent here so a restore keeps the local values; restore
 * fills the defaults only for plans this device does not have.
 */
function parseTestingPlans(value: unknown): TestingPlan[] {
  if (value === undefined) return []
  if (!z.array(PlanShape).safeParse(value).success) throw new Error(MALFORMED_PLANS)
  return value as TestingPlan[]
}

const MappingShape = z.looseObject({
  id: z.string(),
  provider: z.string(),
  externalId: z.string(),
  archetypeId: z.string(),
  mappedBy: z.enum(['auto', 'user']),
})

const PeriodShape = z.looseObject({
  id: z.string(),
  name: z.string(),
  format: z.string(),
  platform: z.enum(['live', 'in_person', 'any']),
  effectiveFrom: z.string(),
  effectiveTo: z.string().optional(),
  legalExpansions: z.array(z.string()),
  regulationMarks: z.array(z.string()),
  source: z.enum(['bundled', 'user']),
  verification: z.enum(['verified', 'unverified']),
  version: z.number(),
})

const OverrideShape = z.looseObject({
  id: z.string(),
  tournamentId: z.string(),
  periodId: z.string(),
})

/** One stored feedback entry: the merge rule reads `at`, the finding tile reads `verdict`. */
const FeedbackShape = z.looseObject({
  verdict: z.enum(['agree', 'disagree', 'unsure']),
  at: z.string(),
})

/**
 * Validation only, like plans: the fields restore, the merge rule and the review screen rely on. The output is the
 * shared review schema (every finding, its id and evidence, the limitations), the tool calls are the shared record
 * schema, and every feedback entry is checked, so a damaged file is refused before anything is written instead of
 * failing inside the merge or on the review screen. A game review must name its game.
 */
const ReviewShape = z
  .looseObject({
    id: z.string(),
    kind: z.enum(['game', 'series']),
    gameId: z.string().optional(),
    seriesId: z.string(),
    inputHash: z.string(),
    contentHash: z.string(),
    parserVersion: z.number(),
    promptVersion: z.string(),
    model: z.string(),
    tier: z.enum(['quick', 'deep']),
    cardDataVersion: z.string(),
    output: ReviewOutputSchema,
    feedback: z.record(z.string(), FeedbackShape),
    toolCalls: z.array(ToolCallRecordSchema),
    usage: z.looseObject({ inputTokens: z.number(), outputTokens: z.number(), rounds: z.number() }),
    droppedFindings: z.number(),
    clampedFindings: z.number(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .refine(row => row.kind !== 'game' || row.gameId !== undefined, { message: 'A game review names its game.', path: ['gameId'] })

/** Validation only, like plans: an absent table is empty, a malformed one refuses the whole file. */
function parseRows<T>(value: unknown, shape: z.ZodType, what: string): T[] {
  if (value === undefined) return []
  if (!z.array(shape).safeParse(value).success) throw new Error(`This backup has malformed ${what} and was not restored`)
  return value as T[]
}

function parseOfficialImports(value: unknown): OfficialDatasetV1[] {
  if (value === undefined) return []
  const parsed = z.array(OfficialDatasetSchema).safeParse(value)
  if (!parsed.success) throw new Error('This backup has malformed official datasets and was not restored')
  return parsed.data
}

function parseSeriesRows(value: unknown): SeriesRow[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.every(isSeriesRow)) throw new Error(MALFORMED_SERIES)
  return value
}

/**
 * Turns a bundle back into flat tables. Throws on anything that is not a
 * bundle this app wrote, rather than half-importing a stranger's file.
 */
export function parseExportBundle(text: string): RestorePayload {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('That file is not valid JSON')
  }

  const bundle = data as Partial<ExportBundle>
  if (bundle?.format !== BUNDLE_FORMAT) {
    throw new Error('That file is not a Let’s Get Serious export')
  }
  if (typeof bundle.version !== 'number' || bundle.version > BUNDLE_VERSION) {
    throw new Error('That export was written by a newer version of the app')
  }
  if (!Array.isArray(bundle.matches) || !Array.isArray(bundle.decks)) {
    throw new Error('That export is missing its matches or decks')
  }

  const versions: DeckVersion[] = []
  const decks: Deck[] = []
  for (const deck of bundle.decks) {
    const { versions: deckVersions, ...rest } = deck
    decks.push(rest as Deck)
    for (const v of deckVersions ?? []) {
      // cardCount and diffFromPrevious are derived for the export; they are
      // not part of the stored record and must not be written back.
      const version = { ...v } as Partial<DeckVersion & { cardCount: number; diffFromPrevious: VersionDiff }>
      delete version.cardCount
      delete version.diffFromPrevious
      versions.push(version as DeckVersion)
    }
  }

  return {
    matches: bundle.matches.flatMap(m => m.games ?? []),
    series: parseSeriesRows(bundle.seriesRows),
    testingPlans: parseTestingPlans(bundle.testingPlans),
    sessions: bundle.sessions ?? [],
    decks,
    versions,
    archetypes: bundle.archetypes ?? [],
    archetypeMappings: parseRows<ArchetypeMapping>(bundle.archetypeMappings, MappingShape, 'archetype mappings'),
    competitivePeriods: parseRows<CompetitivePeriod>(bundle.competitivePeriods, PeriodShape, 'competitive periods'),
    tournamentPeriodOverrides: parseRows<TournamentPeriodOverride>(
      bundle.tournamentPeriodOverrides,
      OverrideShape,
      'period overrides',
    ),
    // Every field the snapshot pages read is checked: a stored snapshot is never changed, so a bad one would stay.
    metaSnapshots: parseRows<MetaSnapshot>(bundle.metaSnapshots, SnapshotShape, 'meta snapshots'),
    aiReviews: parseRows<AiReview>(bundle.aiReviews, ReviewShape, 'AI reviews'),
    officialImports: parseOfficialImports(bundle.officialImports),
  }
}
