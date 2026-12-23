import { DEFAULT_MAX_INPUT_BYTES, MAX_FINDINGS, MAX_TOOL_CALLS_PER_REVIEW, MAX_TOOL_ROUNDS, PROTOCOL_VERSION } from '../../shared/ai/limits.ts'
import { StatusResponseSchema } from '../../shared/ai/protocol.ts'
import type { AiStatus } from '../../shared/ai/protocol.ts'
import { authenticate } from './auth.ts'
import { AiError, errorResponse, json } from './errors.ts'
import { PROMPT_VERSION } from './prompt.ts'
import type { ReviewDeps } from './reviewHandler.ts'

/**
 * GET /api/ai/status: safe metadata only. Never the allowlist, the database
 * URL, which variable is missing, or any env value other than the model names
 * (and those only when the feature is ready).
 *
 * Sign-in verification pending (auth.ts DATABASE_CLAIM_VERIFIED false outside
 * the dev mock): `configured: false`, `access: 'denied'`,
 * `accessReason: 'verification_pending'`, so the client can show
 * "Sign-in verification pending".
 */

/** Token checks the status endpoint makes per instance and minute; beyond it access is reported as unknown. */
export const STATUS_ACCESS_CHECKS_PER_MINUTE = 30
const WINDOW_MS = 60_000

/** A fixed-window counter: at most `max` takes per window of `windowMs`. */
function createRateLimit(max: number, windowMs: number, now: () => number): () => boolean {
  let windowStart = Number.NEGATIVE_INFINITY
  let used = 0
  return () => {
    const t = now()
    if (t - windowStart >= windowMs) {
      windowStart = t
      used = 0
    }
    if (used >= max) return false
    used += 1
    return true
  }
}

export type StatusDeps = Pick<ReviewDeps, 'env' | 'validator' | 'now' | 'cards' | 'signInVerified'> & { devMock?: boolean }

export function createStatusHandler(deps: StatusDeps): (request: Request) => Promise<Response> {
  const takeAccessCheck = createRateLimit(STATUS_ACCESS_CHECKS_PER_MINUTE, WINDOW_MS, deps.now)
  // Not cached here: deps.cards() keeps a successful load for the instance and retries a transient read error,
  // so status and review of one instance always report the same card data version.
  const loadCardDataVersion = (): Promise<string> =>
    deps.cards().then(
      (cards) => cards.dataVersion,
      () => 'none',
    )

  return async (request) => {
    try {
      if (request.method !== 'GET') {
        const base = errorResponse(new AiError('bad_request'))
        const headers = new Headers(base.headers)
        headers.set('Allow', 'GET')
        return new Response(base.body, { status: 405, headers })
      }
      const { env } = deps
      const config = env.enabled && env.configured ? env.config : null
      const pending = config !== null && deps.signInVerified !== true
      const ready = config !== null && !pending

      let access: AiStatus['access'] = 'unknown'
      let accessReason: AiStatus['accessReason'] = null
      if (pending) {
        access = 'denied'
        accessReason = 'verification_pending'
      } else if (ready && request.headers.has('authorization') && takeAccessCheck()) {
        const auth = await authenticate(request, { validator: deps.validator, allowedUsers: config.allowedUsers, now: deps.now })
        access = auth.ok ? 'allowed' : 'denied'
        accessReason = auth.ok ? null : auth.reason === 'missing_token' ? 'invalid_token' : auth.reason
      }

      const body: AiStatus = {
        protocol: PROTOCOL_VERSION,
        enabled: env.enabled,
        configured: env.configured && !pending,
        devMock: deps.devMock === true,
        access,
        accessReason,
        promptVersion: ready ? PROMPT_VERSION : null,
        cardDataVersion: ready ? await loadCardDataVersion() : null,
        tiers: ready ? { quick: config.modelQuick, deep: config.modelDeep } : { quick: null, deep: null },
        limits: {
          maxInputBytes: ready ? config.maxInputBytes : DEFAULT_MAX_INPUT_BYTES,
          maxToolRounds: MAX_TOOL_ROUNDS,
          maxToolCalls: MAX_TOOL_CALLS_PER_REVIEW,
          maxFindings: MAX_FINDINGS,
        },
      }
      if (!StatusResponseSchema.safeParse(body).success) throw new AiError('internal', 'status schema')
      return json(body)
    } catch (error) {
      return errorResponse(error)
    }
  }
}
