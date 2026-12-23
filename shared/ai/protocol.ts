import { z } from 'zod'
import { ReviewGameInputSchema } from './gameInput.ts'
import { MAX_BODY_BYTES, MAX_TOOL_CALLS_PER_REVIEW, PROTOCOL_VERSION } from './limits.ts'
import { ReviewOutputSchema } from './reviewOutput.ts'
import { CLIENT_TOOLS, ToolCallRecordSchema } from './tools.ts'

/**
 * The review endpoint's wire contract. Requests are strict: the client picks
 * only the tier; it cannot choose a model, send instructions or change limits.
 */
const S = z.strictObject

export const ReviewRequestSchema = z.discriminatedUnion('kind', [
  S({
    kind: z.literal('start'),
    tier: z.enum(['quick', 'deep']),
    game: ReviewGameInputSchema,
    client: S({ appVersion: z.string().max(20), consentVersion: z.number().int() }),
  }),
  S({
    kind: z.literal('continue'),
    state: z.string().max(MAX_BODY_BYTES),
    toolResults: z.array(S({ callId: z.string().max(80), result: z.unknown() })).max(MAX_TOOL_CALLS_PER_REVIEW),
  }),
])

/** A call the client must execute. arguments: JSON text already validated by the server. */
export const ToolCallSchema = S({ callId: z.string(), name: z.enum(CLIENT_TOOLS), arguments: z.string() })

export const ReviewMetaSchema = S({
  reviewId: z.string(),
  tier: z.enum(['quick', 'deep']),
  model: z.string(),
  promptVersion: z.string(),
  cardDataVersion: z.string(),
  usage: S({ inputTokens: z.number(), outputTokens: z.number(), rounds: z.number().int() }),
  toolCalls: z.array(ToolCallRecordSchema),
  droppedFindings: z.number().int(),
  clampedFindings: z.number().int(),
})

export const ReviewResponseSchema = z.discriminatedUnion('status', [
  S({
    status: z.literal('tool_calls'),
    state: z.string(),
    round: z.number().int(),
    maxRounds: z.number().int(),
    calls: z.array(ToolCallSchema),
    serverCalls: z.array(S({ name: z.string(), status: z.enum(['ok', 'error']) })),
  }),
  S({ status: z.literal('completed'), review: ReviewOutputSchema, meta: ReviewMetaSchema }),
])

/**
 * Public error codes. 'unauthorized': the token is invalid or expired (sign in
 * again). 'auth_unavailable': the token could not be checked because the
 * validation service failed; the client must not auto-resend.
 */
export const AI_ERROR_CODES = [
  'disabled',
  'not_configured',
  'unauthorized',
  'auth_unavailable',
  'forbidden',
  'bad_request',
  'payload_too_large',
  'not_anonymized',
  'state_invalid',
  'state_expired',
  'state_too_large',
  'busy',
  'upstream_unavailable',
  'upstream_timeout',
  'spend_limit',
  'refused',
  'incomplete',
  'internal',
] as const

export const ErrorResponseSchema = S({
  error: S({ code: z.enum(AI_ERROR_CODES), message: z.string(), retryable: z.boolean() }),
})

/**
 * Why access is denied or unknown. 'verification_pending': the server has not
 * yet been confirmed to bind sign-in tokens to this app's database, so every
 * real review request is refused.
 */
export const ACCESS_REASONS = ['invalid_token', 'expired', 'not_allowlisted', 'auth_unavailable', 'verification_pending'] as const

/** GET /api/ai/status: safe metadata only. */
export const StatusResponseSchema = S({
  protocol: z.literal(PROTOCOL_VERSION),
  enabled: z.boolean(),
  configured: z.boolean(),
  devMock: z.boolean(),
  access: z.enum(['unknown', 'allowed', 'denied']),
  accessReason: z.enum(ACCESS_REASONS).nullable(),
  promptVersion: z.string().nullable(),
  /** M5a dataVersion, 'none' without an artifact. */
  cardDataVersion: z.string().nullable(),
  tiers: S({ quick: z.string().nullable(), deep: z.string().nullable() }),
  limits: S({
    maxInputBytes: z.number(),
    maxToolRounds: z.number(),
    maxToolCalls: z.number(),
    maxFindings: z.number(),
  }),
})

export type ReviewRequest = z.infer<typeof ReviewRequestSchema>
export type ReviewResponse = z.infer<typeof ReviewResponseSchema>
export type ToolCall = z.infer<typeof ToolCallSchema>
export type ReviewMeta = z.infer<typeof ReviewMetaSchema>
export type AiErrorCode = (typeof AI_ERROR_CODES)[number]
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>
export type AiStatus = z.infer<typeof StatusResponseSchema>
export type AccessReason = (typeof ACCESS_REASONS)[number]
export type { ToolCallRecord } from './tools.ts'
