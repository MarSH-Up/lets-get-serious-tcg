import { z } from 'zod'

/**
 * The closed list of eight read-only tools the model may call during a review
 * (plan "Closed tool list"). Changing this list bumps PROMPT_VERSION and
 * CONSENT_VERSION. Tool results are data for the model, never instructions.
 */
const S = z.strictObject

export const CLIENT_TOOLS = [
  'get_my_matches',
  'get_plan_progress',
  'list_deck_versions',
  'get_deck_list',
  'get_meta_shares',
  'get_meta_matchup',
  'get_archetype_results',
] as const
export const SERVER_TOOLS = ['get_card'] as const
export const TOOL_NAMES = [...CLIENT_TOOLS, ...SERVER_TOOLS] as const
export type ToolName = (typeof TOOL_NAMES)[number]
export type ClientToolName = (typeof CLIENT_TOOLS)[number]

/** Per-tool call caps. Their sum exceeds MAX_TOOL_CALLS_PER_REVIEW on purpose: the total cap binds first. */
export const TOOL_CALL_CAPS: Record<ToolName, number> = {
  get_my_matches: 3,
  get_plan_progress: 2,
  list_deck_versions: 2,
  get_deck_list: 3,
  get_meta_shares: 2,
  get_meta_matchup: 4,
  get_archetype_results: 2,
  get_card: 8,
}

export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  get_my_matches:
    "Returns the player's own finalized matches filtered by deck version, testing plan or opponent archetype (at least one), with the match record, a descriptive Wilson 95% win rate (null when there are no matches) and up to 20 series, newest first. A plan scope counts only the plan's own deck version: matches of the plan played with another version are left out (n = 0 when all are) and counted under the otherVersion exclusion.",
  get_plan_progress:
    "Returns a testing plan's hypothesis, progress per target archetype and its match statistics against the plan's baseline version, without the player's own loss causes or self assessments.",
  list_deck_versions:
    'Returns up to 20 versions of one of the player\'s decks, newest first, each with its hypothesis, verdict, card changes from the previous version and match record.',
  get_deck_list:
    'Returns the card list of one deck version (at most 60 lines) with set, number, quantity, card type, role and whether the player marked the card as critical.',
  get_meta_shares:
    'Returns the share of each archetype in cached public tournament results for a time window and source, with coverage of how many entries were classified; data may be incomplete or provisional.',
  get_meta_matchup:
    "Returns one archetype's matchup records against other archetypes from cached public tournament pairings (valid pairings only), with small samples flagged and null rates when there are no matches.",
  get_archetype_results:
    'Returns the best recent tournament placings of one archetype from cached public results, with anonymized player aliases and, if requested, up to five decklists.',
  get_card:
    'Returns the printed text of a Pokemon TCG card from the bundled card knowledge by name and, optionally, set code and number; at most 3 matching cards.',
}

const Id = z.string().min(1).max(80)
const Window = z.enum(['7d', '30d', '90d', 'season'])
const Source = z.enum(['play', 'official', 'all'])
const MinPlayers = z.number().int().min(0).max(2000)

/** Exactly the Input column of the closed tool list: strict objects, every key required, optional = nullable. */
export const TOOL_INPUT_SCHEMAS: { [K in ToolName]: z.ZodObject } = {
  get_my_matches: S({
    deckVersionId: Id.nullable(),
    planId: Id.nullable(),
    opponentArchetypeId: Id.nullable(),
    includeGames: z.boolean(),
    limit: z.number().int().min(1).max(20),
  }),
  get_plan_progress: S({ planId: Id }),
  list_deck_versions: S({ deckId: Id }),
  get_deck_list: S({ deckVersionId: Id }),
  get_meta_shares: S({ window: Window, source: Source, minPlayers: MinPlayers, limit: z.number().int().min(1).max(20) }),
  get_meta_matchup: S({
    archetypeId: Id,
    opponentArchetypeId: Id.nullable(),
    window: Window,
    source: Source,
    minPlayers: MinPlayers,
    limit: z.number().int().min(1).max(15),
  }),
  get_archetype_results: S({
    archetypeId: Id,
    window: Window,
    source: Source,
    minPlayers: MinPlayers,
    includeDecklists: z.boolean(),
    limit: z.number().int().min(1).max(10),
  }),
  get_card: S({ name: z.string().min(1).max(80), setCode: z.string().max(20).nullable(), number: z.string().max(20).nullable() }),
}

const MESSAGE_MAX = 200

function isToolName(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name)
}

/** Validates model-written arguments. Messages name fields and rules only, never argument values. */
export function validateToolInput(
  name: ToolName,
  args: unknown,
): { ok: true; value: unknown } | { ok: false; message: string } {
  if (!isToolName(name)) return { ok: false, message: 'Unknown tool.' }
  const parsed = TOOL_INPUT_SCHEMAS[name].safeParse(args)
  if (!parsed.success) {
    const detail = parsed.error.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.code}`).join('; ')
    return { ok: false, message: `Invalid arguments for ${name}: ${detail}`.slice(0, MESSAGE_MAX) }
  }
  if (name === 'get_my_matches') {
    const v = parsed.data as { deckVersionId: string | null; planId: string | null; opponentArchetypeId: string | null }
    if (v.deckVersionId === null && v.planId === null && v.opponentArchetypeId === null) {
      return { ok: false, message: 'Invalid arguments for get_my_matches: set at least one of deckVersionId, planId, opponentArchetypeId.' }
    }
  }
  return { ok: true, value: parsed.data }
}

/** Per-review alias for a tournament player; real names and countries never leave the device. */
export const PLAYER_ALIAS_RE = /^player-\d{2,4}$/

export const ProvenanceSchema = S({
  source: z.enum(['personal_db', 'meta_cache', 'official_import', 'meta_mixed', 'card_knowledge']),
  asOf: z.string().max(30),
  description: z.string().max(240),
  methodology: z.string().max(40),
})

/** Exclusion keys are identifiers such as `unclassified` or `pairing.bye`, never free text. */
export const EXCLUSION_KEY_RE = /^[A-Za-z][A-Za-z0-9_.]{0,39}$/
export const MAX_EXCLUSION_KEYS = 20

export const CoverageSchema = S({
  numerator: z.number().int().min(0),
  denominator: z.number().int().min(0),
  unit: z.string().max(30),
  provisional: z.boolean(),
  exclusions: z
    .record(z.string().regex(EXCLUSION_KEY_RE), z.number().int().min(0))
    .refine(record => Object.keys(record).length <= MAX_EXCLUSION_KEYS, {
      message: `At most ${MAX_EXCLUSION_KEYS} exclusion keys.`,
    }),
  note: z.string().max(200).nullable(),
})

export type Provenance = z.infer<typeof ProvenanceSchema>
export type Coverage = z.infer<typeof CoverageSchema>

export const TOOL_ERROR_CODES = [
  'invalid_input',
  'unknown_tool',
  'not_found',
  'no_data',
  'unavailable',
  'cap_reached',
  'invalid_result',
] as const
export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number]

// Closed value lists, exactly the app's own (src/types, src/providers/types). Producers import these.
/** SeriesEnd. */
export const SERIES_END_REASONS = ['decided', 'time', 'concession', 'administrative', 'intentional_draw', 'abandoned'] as const
/** PlanStatus. */
export const PLAN_STATUSES = ['active', 'completed', 'archived'] as const
/** HypothesisVerdict. */
export const HYPOTHESIS_VERDICTS = ['confirmed', 'rejected', 'inconclusive'] as const
/** PlanFormat. */
export const PLAN_FORMATS = ['bo1', 'bo3', 'mixed'] as const
/** PlanOrigin['kind']. */
export const PLAN_ORIGIN_KINDS = ['manual', 'meta'] as const
/** CardRole. */
export const CARD_ROLES = [
  'starter',
  'engine',
  'attacker',
  'recovery',
  'gust',
  'stadium',
  'draw_search',
  'pivot',
  'tech',
  'finisher',
  'energy',
  'other',
] as const
/** TournamentClassification['setting']. */
export const TOURNAMENT_SETTINGS = ['online', 'in_person', 'unknown'] as const
/** TournamentClassification['official']: 'unknown' is never coerced to 'no'. */
export const OFFICIAL_VALUES = ['yes', 'no', 'unknown'] as const

/** get_archetype_results returns at most this many rows with a decklist. */
export const MAX_ROWS_WITH_DECKLISTS = 5

// Output building blocks. Counts first; a rate is null when n = 0 (spec 6.3).
const Count = z.number().int().min(0)
const Name = z.string().max(80)
const DateText = z.string().max(30)
/** A rate in [0, 1]. Producers pass every computed rate through clampRate first. */
const Rate = z.number().min(0).max(1)
const Result = z.enum(['win', 'loss', 'tie'])

/**
 * Rounds a computed rate to 4 decimals and clamps it to [0, 1], so float
 * error (a weight sum of 1.0000000000000002) never fails validation. Throws on
 * NaN or an infinity: that is a producer bug, not a rate.
 */
export function clampRate(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError('clampRate: the rate is not a finite number')
  const rounded = Math.round(value * 10_000) / 10_000
  return Math.min(1, Math.max(0, rounded))
}

const RecordOut = S({ wins: Count, losses: Count, ties: Count, n: Count })
const MatchRecordOut = S({
  wins: Count,
  losses: Count,
  ties: Count,
  n: Count,
  notFinalized: Count,
  inconsistent: Count,
  legacyAssumed: Count,
})
/** Wilson 95% interval, descriptive only; null when n = 0. */
const RateOut = S({ rate: Rate, low: Rate, high: Rate }).nullable()

const SeriesOut = S({
  seriesId: Id,
  date: DateText,
  bestOf: z.union([z.literal(1), z.literal(3)]).nullable(),
  result: Result,
  gamesWon: Count,
  gamesLost: Count,
  end: z.enum(SERIES_END_REASONS).nullable(),
  status: z.enum(['verified', 'legacy_assumed_finalized']),
  opponentArchetypeId: Id.nullable(),
  opponentName: Name,
  games: S({
    gameNumber: z.number().int().nullable(),
    result: Result,
    firstOrSecond: z.enum(['first', 'second']),
    turnCount: z.number().int().nullable(),
    prizesTaken: z.number().int().nullable(),
    opponentPrizesTaken: z.number().int().nullable(),
  })
    .array()
    .max(3)
    .nullable(),
})

const RateSummaryOut = S({ record: RecordOut, winRate: RateOut })
const WinsGames = S({ wins: Count, games: Count })

const PlanProgressData = S({
  plan: S({
    id: Id,
    name: Name,
    hypothesis: z.string().max(500),
    // null: the stored value is outside the closed list; the producer says so in coverage.note, never guesses.
    format: z.enum(PLAN_FORMATS).nullable(),
    status: z.enum(PLAN_STATUSES).nullable(),
    verdict: z.enum(HYPOTHESIS_VERDICTS).nullable(),
    originKind: z.enum(PLAN_ORIGIN_KINDS).nullable(),
    deckVersionId: Id,
    versionLabel: z.string().max(40),
    baselineVersionLabel: z.string().max(40).nullable(),
  }),
  progress: S({
    ratio: Rate,
    countedTotal: Count,
    targetTotal: Count,
    retroactive: Count,
    notFinalized: Count,
    targets: S({
      archetypeId: Id,
      archetypeName: Name,
      targetMatches: Count,
      completed: Count,
      counted: Count,
      record: RecordOut,
      winRate: RateOut,
    })
      .array()
      .max(30),
    offPlan: RecordOut,
  }),
  analysis: S({
    overall: S({ record: RecordOut, winRate: RateOut, tieRate: Rate.nullable() }),
    onTargets: RateSummaryOut,
    firstSecond: S({ first: WinsGames, second: WinsGames }),
    baseline: S({
      overallOnTargets: RateSummaryOut,
      perTarget: S({ archetypeId: Id, record: RecordOut, winRate: RateOut }).array().max(30),
      adjusted: S({ coveredWeight: Rate, plan: Rate.nullable(), baseline: Rate.nullable(), missing: Count }),
    }).nullable(),
  }),
})

const DiffLine = S({ name: Name, from: Count, to: Count })

const DeckVersionsData = S({
  deck: S({ id: Id, name: Name }),
  versions: S({
    id: Id,
    label: z.string().max(40),
    createdAt: DateText,
    cardCount: Count,
    hypothesis: z.string().max(300).nullable(),
    hypothesisVerdict: z.enum(HYPOTHESIS_VERDICTS).nullable(),
    diffFromPrevious: S({
      added: DiffLine.array().max(30),
      removed: DiffLine.array().max(30),
      changed: DiffLine.array().max(30),
    }).nullable(),
    record: RecordOut,
    winRate: RateOut,
  })
    .array()
    .max(20),
})

const DeckListData = S({
  deckVersionId: Id,
  label: z.string().max(40),
  cardCount: Count,
  cards: S({
    name: Name,
    setCode: z.string().max(20).nullable(),
    number: z.string().max(20).nullable(),
    quantity: z.number().int().min(1).max(60),
    /** DeckCard.cardType is free text in the app: bounded string. */
    cardType: z.string().max(30).nullable(),
    role: z.enum(CARD_ROLES).nullable(),
    isCritical: z.boolean(),
  })
    .array()
    .max(60),
})

const FilterOut = S({
  window: Window,
  from: DateText,
  to: DateText,
  source: Source,
  minPlayers: Count,
  periodId: Id.nullable(),
})

const ArchetypeRef = S({ id: Id, name: Name })

const MetaSharesData = S({
  filter: FilterOut,
  tournaments: Count,
  tournamentsWithData: Count,
  totalEntries: Count,
  classifiedEntries: Count,
  rows: S({
    archetypeId: Id,
    name: Name,
    entries: Count,
    share: Rate.nullable(),
    officialRecord: RecordOut,
    officialRecordEntries: Count,
    topCut: Count,
  })
    .array()
    .max(20),
})

/** From M4's MatchupCell { W, L, T, n }: for a mirror, wins = losses = decided matches, ties = player ties, n = matches. */
const MatchupData = S({
  filter: FilterOut,
  archetype: ArchetypeRef,
  cells: S({
    opponentArchetypeId: Id,
    opponentName: Name,
    mirror: z.boolean(),
    wins: Count,
    losses: Count,
    ties: Count,
    n: Count,
    winRate: Rate.nullable(),
    tieRate: Rate.nullable(),
    small: z.boolean(),
  })
    .array()
    .max(15),
})

const ArchetypeResultsData = S({
  filter: FilterOut,
  archetype: ArchetypeRef,
  rows: S({
    tournament: S({
      id: Id,
      name: z.string().max(120),
      date: DateText,
      /** MetaTournament.players is null when the source did not say. */
      players: Count.nullable(),
      setting: z.enum(TOURNAMENT_SETTINGS),
      official: z.enum(OFFICIAL_VALUES),
    }),
    placing: z.number().int().min(1).nullable(),
    player: z.string().regex(PLAYER_ALIAS_RE),
    /** The organizer-recorded W-L-T. */
    record: RecordOut.nullable(),
    decklist: S({
      section: z.enum(['pokemon', 'trainer', 'energy']),
      count: z.number().int().min(1).max(60),
      name: Name,
      set: z.string().max(20),
      number: z.string().max(20),
    })
      .array()
      .max(40)
      .nullable(),
  })
    .array()
    .max(10),
}).refine(data => data.rows.filter(row => row.decklist !== null).length <= MAX_ROWS_WITH_DECKLISTS, {
  message: `At most ${MAX_ROWS_WITH_DECKLISTS} rows may carry a decklist.`,
  path: ['rows'],
})

const TypeValue = S({ type: z.string().max(30), value: z.string().max(20).nullable() })

export const CardBriefSchema = S({
  key: z.string().max(40),
  name: Name,
  supertype: z.enum(['Pokemon', 'Trainer', 'Energy']),
  subtypes: z.array(z.string().max(40)).max(10),
  stage: z.string().max(30).nullable(),
  evolvesFrom: Name.nullable(),
  hp: z.number().int().min(0).nullable(),
  types: z.array(z.string().max(30)).max(5),
  attacks: S({
    name: Name,
    cost: z.array(z.string().max(30)).max(10),
    damage: z.string().max(20).nullable(),
    text: z.string().max(1000).nullable(),
  })
    .array()
    .max(6),
  abilities: S({ name: Name, type: z.string().max(40), text: z.string().max(1000) }).array().max(4),
  rulesText: z.string().max(2000).nullable(),
  weaknesses: TypeValue.array().max(5),
  resistances: TypeValue.array().max(5),
  retreatCost: z.number().int().min(0).nullable(),
  regulationMark: z.string().max(5).nullable(),
  standardLegality: z.enum(['legal', 'not_legal', 'unknown']),
  gaps: z.array(z.string().max(30)).max(10),
})
export type CardBrief = z.infer<typeof CardBriefSchema>

const CardData = S({
  status: z.enum(['found', 'ambiguous', 'missing']),
  cards: CardBriefSchema.array().max(3),
  limitation: z.string().max(200).nullable(),
})

/** Strict schemas for each tool's Output column (`data` of an ok result). */
export const TOOL_DATA_SCHEMAS: { [K in ToolName]: z.ZodType } = {
  get_my_matches: S({ record: MatchRecordOut, winRate: RateOut, tieRate: Rate.nullable(), series: SeriesOut.array().max(20) }),
  get_plan_progress: PlanProgressData,
  list_deck_versions: DeckVersionsData,
  get_deck_list: DeckListData,
  get_meta_shares: MetaSharesData,
  get_meta_matchup: MatchupData,
  get_archetype_results: ArchetypeResultsData,
  get_card: CardData,
}

export type ToolResult =
  | { ok: true; tool: ToolName; data: unknown; provenance: Provenance; coverage: Coverage; truncated: boolean }
  | { ok: false; tool: ToolName; error: ToolErrorCode; message: string }

/** The full result envelope for one tool: ok with data, provenance and coverage, or a bounded error. */
export function toolResultSchema(name: ToolName): z.ZodType<ToolResult> {
  return z.union([
    S({
      ok: z.literal(true),
      tool: z.literal(name),
      data: TOOL_DATA_SCHEMAS[name],
      provenance: ProvenanceSchema,
      coverage: CoverageSchema,
      truncated: z.boolean(),
    }),
    S({ ok: z.literal(false), tool: z.literal(name), error: z.enum(TOOL_ERROR_CODES), message: z.string().max(MESSAGE_MAX) }),
  ])
}

/** One executed (or refused) tool call as stored on the review; arguments are the validated arguments. */
export const ToolCallRecordSchema = S({
  callId: z.string().max(80),
  name: z.string().max(40),
  executedBy: z.enum(['client', 'server']),
  status: z.enum(['ok', 'error']),
  error: z.string().max(30).nullable(),
  arguments: z.unknown(),
  bytes: z.number().int(),
  provenance: ProvenanceSchema.nullable(),
  coverage: CoverageSchema.nullable(),
  truncated: z.boolean(),
})
export type ToolCallRecord = z.infer<typeof ToolCallRecordSchema>
