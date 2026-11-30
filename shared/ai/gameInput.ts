import { z } from 'zod'
import { MAX_EVENT_TEXT_CHARS, MAX_LOG_EVENTS } from './limits.ts'

/**
 * The one game the client sends for review: parsed, anonymized, bounded.
 * Every object is strict (unknown keys rejected), so nothing beyond these
 * fields, and in particular none of PLAYER_DIAGNOSIS_FIELDS, can reach the model.
 */
const S = z.strictObject

export type Certainty = 'observed' | 'inferred' | 'unknown'
export type Actor = 'me' | 'opponent' | 'unknown'

export const CertaintySchema = z.enum(['observed', 'inferred', 'unknown'])
export const ActorSchema = z.enum(['me', 'opponent', 'unknown'])

export const EVENT_TYPES = [
  'coin',
  'opening_hand',
  'mulligan',
  'turn_start',
  'draw',
  'play_pokemon',
  'play_trainer',
  'attach',
  'evolve',
  'use',
  'retreat',
  'switch',
  'damage',
  'knockout',
  'prize',
  'discard',
  'shuffle',
  'to_hand',
  'turn_end',
  'result',
  'other',
] as const

const EVENT_ID_RE = /^e\d+$/

export const LogEventSchema = S({
  id: z.string().regex(EVENT_ID_RE),
  parentId: z.string().regex(EVENT_ID_RE).nullable(),
  turn: z.number().int().min(0),
  turnPlayer: ActorSchema,
  actor: ActorSchema,
  type: z.enum(EVENT_TYPES),
  cards: z.array(z.string().max(80)).max(20),
  count: z.number().int().nullable(),
  text: z.string().max(MAX_EVENT_TEXT_CHARS),
  certainty: CertaintySchema,
  inferredFrom: z.enum(['turn_owner', 'previous_line', 'repair']).nullable(),
})

const fact = <T extends z.ZodType>(v: T) =>
  S({ value: v.nullable(), certainty: CertaintySchema, rule: z.string().max(40).nullable() })

export const GameFactsSchema = S({
  firstOrSecond: fact(z.enum(['first', 'second'])),
  result: fact(z.enum(['win', 'loss', 'tie'])),
  endReason: fact(z.enum(['prizes', 'concession', 'deck_out', 'no_pokemon', 'other'])),
  turnCount: fact(z.number().int()),
  prizesTakenMe: fact(z.number().int()),
  prizesTakenOpponent: fact(z.number().int()),
  openingHand: fact(z.array(z.string().max(80)).max(8)),
  mulligansMe: fact(z.number().int()),
  mulligansOpponent: fact(z.number().int()),
})

export const HIDDEN_INFORMATION = [
  'opponent_hand',
  'opponent_prizes',
  'opponent_deck_list',
  'my_unrevealed_prizes',
  'deck_order',
] as const

/** The app's SessionType values (src/types). */
export const SESSION_TYPES = [
  'testing',
  'league',
  'league_challenge',
  'league_cup',
  'regional',
  'international',
  'worlds',
  'special',
  'prerelease',
  'online',
] as const

/** The app's GameFormat values (src/types). */
export const GAME_FORMATS = ['standard', 'expanded', 'unlimited'] as const

export const ReviewGameInputSchema = S({
  parserVersion: z.literal(2),
  context: S({
    gameId: z.string().max(64),
    seriesId: z.string().max(64),
    gameNumber: z.number().int().nullable(),
    bestOf: z.union([z.literal(1), z.literal(3)]).nullable(),
    sessionType: z.enum(SESSION_TYPES),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    format: z.enum(GAME_FORMATS).nullable(),
    myDeck: S({
      deckId: z.string().max(64).nullable(),
      deckVersionId: z.string().max(64).nullable(),
      /** M4 6.10 mapping, null when unmapped. */
      archetypeId: z.string().max(80).nullable(),
      name: z.string().max(80),
      versionLabel: z.string().max(40),
    }),
    opponent: S({
      archetypeId: z.string().max(80).nullable(),
      name: z.string().max(80),
      confidence: z.enum(['certain', 'likely', 'unsure']),
    }),
    testingPlanId: z.string().max(64).nullable(),
    recorded: S({ result: z.enum(['win', 'loss', 'tie']), firstOrSecond: z.enum(['first', 'second']) }),
  }),
  deckList: z
    .array(
      S({
        name: z.string().max(80),
        setCode: z.string().max(10).nullable(),
        number: z.string().max(10).nullable(),
        quantity: z.number().int().min(1).max(60),
      }),
    )
    .max(60),
  events: z.array(LogEventSchema).min(1).max(MAX_LOG_EVENTS),
  facts: GameFactsSchema,
  hiddenInformation: z.array(z.enum(HIDDEN_INFORMATION)).max(HIDDEN_INFORMATION.length),
  stats: S({
    lines: z.number().int(),
    observed: z.number().int(),
    inferred: z.number().int(),
    unknown: z.number().int(),
    removed: z.number().int(),
    truncated: z.boolean(),
  }),
})

export type LogEvent = z.infer<typeof LogEventSchema>
export type GameFacts = z.infer<typeof GameFactsSchema>
export type ReviewGameInput = z.infer<typeof ReviewGameInputSchema>

/** MatchLog fields that hold the player's own judgement of the game. Never sent to the model in M6 (spec 6.13). */
export const PLAYER_DIAGNOSIS_FIELDS = [
  'primaryCause',
  'secondaryCause',
  'avoidableLoss',
  'pilotScore',
  'turningPoint',
  'keyDecision',
  'deadCard',
  'standoutCard',
  'notes',
  'setupQuality',
  'brickLevel',
  'prizeImpactLevel',
  'prizeIssueType',
  'prizePlayaroundQuality',
  'keyPrizedCards',
] as const
