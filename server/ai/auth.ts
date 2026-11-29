import { z } from 'zod'

export type TokenValidation =
  | { valid: true; sub: string; exp: number | null }
  | { valid: false; reason: 'invalid_token' | 'auth_unavailable' }

export interface TokenValidator {
  validate(token: string, origin: string | null): Promise<TokenValidation>
}

export type AuthResult =
  | { ok: true; userId: string }
  | {
      ok: false
      code: 'unauthorized' | 'forbidden'
      reason: 'missing_token' | 'invalid_token' | 'expired' | 'not_allowlisted' | 'auth_unavailable'
    }

const DEFAULT_VALIDATE_TIMEOUT_MS = 5_000
const MAX_TOKEN_CHARS = 8_192
const MAX_VALIDATE_BODY_CHARS = 65_536
/** RFC 6750 b64token. */
const BEARER_RE = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/

/** Fields beyond these are ignored; anything missing or of another type rejects (verify first V4). */
const ValidateBodySchema = z.object({
  valid: z.literal(true),
  claims: z.object({ sub: z.string().min(1), exp: z.number().finite().optional() }),
})

const UNAVAILABLE: TokenValidation = { valid: false, reason: 'auth_unavailable' }
const INVALID: TokenValidation = { valid: false, reason: 'invalid_token' }

function interpret(status: number, bodyText: string): TokenValidation {
  if (status >= 400 && status < 500) return INVALID
  if (status !== 200 || bodyText.length > MAX_VALIDATE_BODY_CHARS) return UNAVAILABLE
  let body: unknown
  try {
    body = JSON.parse(bodyText)
  } catch {
    return UNAVAILABLE
  }
  const parsed = ValidateBodySchema.safeParse(body)
  if (!parsed.success) return UNAVAILABLE
  return { valid: true, sub: parsed.data.claims.sub, exp: parsed.data.claims.exp ?? null }
}

/**
 * Validates a Dexie Cloud access token against the configured database host only.
 * Never throws: network errors, timeouts, redirects and unexpected bodies are auth_unavailable.
 */
export function createDexieTokenValidator(opts: { databaseUrl: string; fetch?: typeof fetch; timeoutMs?: number }): TokenValidator {
  const url = `${opts.databaseUrl.replace(/\/+$/, '')}/token/validate`
  const timeoutMs = opts.timeoutMs ?? DEFAULT_VALIDATE_TIMEOUT_MS

  return {
    async validate(token, origin) {
      const doFetch = opts.fetch ?? fetch
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          controller.abort()
          resolve(null)
        }, timeoutMs)
      })
      const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json' }
      if (origin !== null) headers.Origin = origin

      try {
        const call = (async () => {
          const response = await doFetch(url, {
            method: 'GET',
            headers,
            redirect: 'error',
            cache: 'no-store',
            signal: controller.signal,
          })
          return interpret(response.status, await response.text())
        })()
        // The race keeps the timeout effective even if the fetch ignores the abort signal.
        call.catch(() => {})
        const result = await Promise.race([call, timeout])
        return result ?? UNAVAILABLE
      } catch {
        return UNAVAILABLE
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

/** Fail-closed request authentication: bearer token, validator, expiry, then allowlist. */
export async function authenticate(
  request: Request,
  deps: { validator: TokenValidator; allowedUsers: string[]; now: () => number },
): Promise<AuthResult> {
  const header = request.headers.get('authorization') ?? ''
  const match = header.length <= MAX_TOKEN_CHARS + 7 ? BEARER_RE.exec(header) : null
  if (match === null) return { ok: false, code: 'unauthorized', reason: 'missing_token' }
  const token = match[1]

  let validation: TokenValidation
  try {
    validation = await deps.validator.validate(token, request.headers.get('origin'))
  } catch {
    return { ok: false, code: 'unauthorized', reason: 'auth_unavailable' }
  }

  if (validation.valid !== true) {
    const reason = validation.reason === 'invalid_token' ? 'invalid_token' : 'auth_unavailable'
    return { ok: false, code: 'unauthorized', reason }
  }
  const { sub, exp } = validation
  if (typeof sub !== 'string' || sub.trim() === '') return { ok: false, code: 'unauthorized', reason: 'invalid_token' }
  if (exp !== null && (typeof exp !== 'number' || !Number.isFinite(exp))) {
    return { ok: false, code: 'unauthorized', reason: 'invalid_token' }
  }
  if (exp !== null && exp * 1000 <= deps.now()) return { ok: false, code: 'unauthorized', reason: 'expired' }

  const allowed = new Set(deps.allowedUsers.map((user) => user.trim().toLowerCase()))
  if (!allowed.has(sub.toLowerCase())) return { ok: false, code: 'forbidden', reason: 'not_allowlisted' }

  return { ok: true, userId: sub }
}
