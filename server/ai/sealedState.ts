import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { MAX_STATE_BYTES, STATE_TTL_MS } from '../../shared/ai/limits.ts'
import { ToolCallRecordSchema } from '../../shared/ai/tools.ts'
import type { ToolCallRecord } from '../../shared/ai/tools.ts'
import { AiError } from './errors.ts'

/** Everything the server needs to run the next turn. Signed, not encrypted: the client may read it but cannot alter it. */
export interface SealedState {
  v: 1
  sub: string
  reviewId: string
  tier: 'quick' | 'deep'
  model: string
  promptVersion: string
  cardDataVersion: string
  issuedAt: number
  expiresAt: number
  round: number
  finalize: boolean
  bytesUsed: number
  usage: { inputTokens: number; outputTokens: number }
  input: Record<string, unknown>[]
  pending: { callId: string; name: string }[]
  toolCalls: ToolCallRecord[]
  events: Record<string, 'o' | 'i' | 'u'>
  cardRefs: string[]
}

const SealedStateSchema: z.ZodType<SealedState> = z.strictObject({
  v: z.literal(1),
  sub: z.string().min(1),
  reviewId: z.string(),
  tier: z.enum(['quick', 'deep']),
  model: z.string(),
  promptVersion: z.string(),
  cardDataVersion: z.string(),
  issuedAt: z.number(),
  expiresAt: z.number(),
  round: z.number().int(),
  finalize: z.boolean(),
  bytesUsed: z.number(),
  usage: z.strictObject({ inputTokens: z.number(), outputTokens: z.number() }),
  input: z.array(z.record(z.string(), z.unknown())),
  pending: z.array(z.strictObject({ callId: z.string(), name: z.string() })),
  toolCalls: z.array(ToolCallRecordSchema),
  events: z.record(z.string(), z.enum(['o', 'i', 'u'])),
  cardRefs: z.array(z.string()),
})

/** Tolerated clock difference between server instances for issuedAt. */
export const STATE_CLOCK_SKEW_MS = 60_000

const KEY_LABEL = 'lgs-ai-state-v1'
const SEALED_RE = /^([A-Za-z0-9_-]+)\.([0-9a-f]{64})$/

/** key = HMAC-SHA256(OPENAI_API_KEY, 'lgs-ai-state-v1'): the API key itself never signs or leaves the server. */
function stateKey(apiKey: string): Buffer {
  if (apiKey === '') throw new AiError('not_configured', 'empty state key')
  return createHmac('sha256', apiKey).update(KEY_LABEL).digest()
}

function sign(payload: string, key: Buffer): Buffer {
  return createHmac('sha256', key).update(payload).digest()
}

/** base64url(JSON(state)) + '.' + hex(HMAC-SHA256(key, payload)). Throws state_too_large above MAX_STATE_BYTES. */
export function sealState(state: SealedState, apiKey: string): string {
  const key = stateKey(apiKey)
  const payload = Buffer.from(JSON.stringify(state), 'utf8').toString('base64url')
  const sealed = `${payload}.${sign(payload, key).toString('hex')}`
  if (sealed.length > MAX_STATE_BYTES) throw new AiError('state_too_large', 'sealed state above MAX_STATE_BYTES')
  return sealed
}

/** Verifies format, signature (constant time), shape, owner and lifetime (at most STATE_TTL_MS, not issued in the future), then expiry. */
export function openState(sealed: string, apiKey: string, expect: { sub: string; now: number }): SealedState {
  const key = stateKey(apiKey)
  if (sealed.length > MAX_STATE_BYTES) throw new AiError('state_invalid', 'state too long')
  const match = SEALED_RE.exec(sealed)
  if (match === null) throw new AiError('state_invalid', 'state format')
  const [, payload, signatureHex] = match

  const expected = sign(payload, key)
  const given = Buffer.from(signatureHex, 'hex')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new AiError('state_invalid', 'state signature')
  }

  let decoded: unknown
  try {
    decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    throw new AiError('state_invalid', 'state payload')
  }
  const parsed = SealedStateSchema.safeParse(decoded)
  if (!parsed.success) throw new AiError('state_invalid', 'state shape')
  const state = parsed.data
  if (state.sub !== expect.sub) throw new AiError('state_invalid', 'state owner')
  // Defense in depth: a caller bug cannot widen the replay window beyond one TTL.
  if (state.expiresAt - state.issuedAt > STATE_TTL_MS) throw new AiError('state_invalid', 'state lifetime')
  if (state.issuedAt > expect.now + STATE_CLOCK_SKEW_MS) throw new AiError('state_invalid', 'state issued in the future')
  if (expect.now >= state.expiresAt) throw new AiError('state_expired', 'state expired')
  return state
}
