import { z } from 'zod'
import { asciiLowerCase } from './env.ts'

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
      code: 'unauthorized' | 'auth_unavailable' | 'forbidden'
      reason: 'missing_token' | 'invalid_token' | 'expired' | 'not_allowlisted' | 'auth_unavailable'
    }

/**
 * False until the owner check passes: AI_REVIEW.md, Mario's checklist step 7, the blocking database binding
 * check (verify first V4; the five steps are under "Authentication fails closed"). With a real token minted
 * for a SECOND Dexie Cloud database (for example through client credentials with an allowlisted `sub`),
 * call our host's `GET /token/validate` and confirm it is refused (4xx or `valid: false`); record the
 * claim names it returns. The public docs (https://dexie.org/cloud/docs/rest-api) show only
 * `{ valid: true, claims: { ...claims } }` and name no database claim, so today the only binding is the
 * host we call plus the defensive rule on DATABASE_CLAIM_NAMES below. Do not enable AI review with real
 * credentials before this check passes; once it does, set this to true and require the database claim
 * that the host actually returns.
 */
export const DATABASE_CLAIM_VERIFIED = false

/** Claims that could name a database. Any of them present and naming another database rejects. */
export const DATABASE_CLAIM_NAMES = ['aud', 'iss', 'db', 'dbUrl', 'databaseUrl'] as const

const DEFAULT_VALIDATE_TIMEOUT_MS = 5_000
const MAX_TOKEN_CHARS = 8_192
const MAX_VALIDATE_BODY_BYTES = 65_536
/** exp is in seconds; a larger value reads as milliseconds. */
const MAX_EXP_SECONDS = 1e11
/** Dexie Cloud tokens last one hour; anything valid for more than a day is implausible. */
const MAX_EXP_AHEAD_MS = 24 * 60 * 60 * 1000
/** RFC 6750 b64token. */
const BEARER_RE = /^Bearer ([A-Za-z0-9\-._~+/]+=*)$/

/** Extra claims are kept for the database check; anything missing or of another type rejects (verify first V4). */
const ValidBodySchema = z.object({
  valid: z.literal(true),
  claims: z.looseObject({ sub: z.string().min(1), exp: z.number().finite().optional() }),
})
const InvalidBodySchema = z.object({ valid: z.literal(false) })

const UNAVAILABLE: TokenValidation = { valid: false, reason: 'auth_unavailable' }
const INVALID: TokenValidation = { valid: false, reason: 'invalid_token' }

function normalizeDatabaseRef(value: string): string {
  return asciiLowerCase(value.trim()).replace(/\/+$/, '')
}

/** Forms a claim may use for the configured database: full URL, origin, host, database id (first host label). */
function databaseForms(databaseUrl: string): Set<string> {
  const forms = new Set([normalizeDatabaseRef(databaseUrl)])
  try {
    const url = new URL(databaseUrl)
    forms.add(normalizeDatabaseRef(url.origin))
    forms.add(normalizeDatabaseRef(url.host))
    forms.add(normalizeDatabaseRef(url.hostname.split('.')[0]))
  } catch {
    // The full string form above is all we can compare with.
  }
  return forms
}

function claimNamesDatabase(value: unknown, forms: Set<string>): boolean {
  if (typeof value === 'string') return forms.has(normalizeDatabaseRef(value))
  if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string')) {
    return value.some((item: string) => forms.has(normalizeDatabaseRef(item)))
  }
  return false
}

function databaseClaimsMatch(claims: Record<string, unknown>, forms: Set<string>): boolean {
  return DATABASE_CLAIM_NAMES.every((name) => !Object.hasOwn(claims, name) || claimNamesDatabase(claims[name], forms))
}

/** Reads at most maxBytes, cancelling the stream past the cap. null when over the cap. Throws on invalid UTF-8. */
async function readCapped(response: Response, maxBytes: number): Promise<string | null> {
  if (response.body === null) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let total = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
}

async function interpret(response: Response, forms: Set<string>): Promise<TokenValidation> {
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {})
    return response.status === 401 || response.status === 403 ? INVALID : UNAVAILABLE
  }
  const text = await readCapped(response, MAX_VALIDATE_BODY_BYTES)
  if (text === null) return UNAVAILABLE
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return UNAVAILABLE
  }
  if (InvalidBodySchema.safeParse(body).success) return INVALID
  const parsed = ValidBodySchema.safeParse(body)
  if (!parsed.success) return UNAVAILABLE
  if (!databaseClaimsMatch(parsed.data.claims, forms)) return INVALID
  return { valid: true, sub: parsed.data.claims.sub, exp: parsed.data.claims.exp ?? null }
}

/**
 * Validates a Dexie Cloud access token against the configured database host only.
 * 401 / 403 and `{ valid: false }` are invalid_token, as is a database claim naming another database;
 * other statuses, network errors, timeouts, redirects, oversized or unexpected bodies are auth_unavailable.
 * Never throws.
 */
export function createDexieTokenValidator(opts: { databaseUrl: string; fetch?: typeof fetch; timeoutMs?: number }): TokenValidator {
  const url = `${opts.databaseUrl.replace(/\/+$/, '')}/token/validate`
  const forms = databaseForms(opts.databaseUrl)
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
          return interpret(response, forms)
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

/** exp must be a positive number of seconds, not milliseconds, and at most a day ahead. */
function plausibleExp(exp: unknown, now: number): boolean {
  return (
    typeof exp === 'number' && Number.isFinite(exp) && exp > 0 && exp <= MAX_EXP_SECONDS && exp * 1000 <= now + MAX_EXP_AHEAD_MS
  )
}

/**
 * Fail-closed request authentication: bearer token, validator, expiry, then allowlist (ASCII case-insensitive).
 * `code` is the public error code: an unreachable or unexpected validator is 'auth_unavailable' (503, not retryable);
 * a missing, invalid or expired token is 'unauthorized'; a user outside the allowlist is 'forbidden'.
 */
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
    return { ok: false, code: 'auth_unavailable', reason: 'auth_unavailable' }
  }

  if (validation.valid !== true) {
    return validation.reason === 'invalid_token'
      ? { ok: false, code: 'unauthorized', reason: 'invalid_token' }
      : { ok: false, code: 'auth_unavailable', reason: 'auth_unavailable' }
  }
  const { sub, exp } = validation
  if (typeof sub !== 'string' || sub.trim() === '') return { ok: false, code: 'unauthorized', reason: 'invalid_token' }
  const now = deps.now()
  if (exp !== null && !plausibleExp(exp, now)) return { ok: false, code: 'unauthorized', reason: 'invalid_token' }
  if (exp !== null && exp * 1000 <= now) return { ok: false, code: 'unauthorized', reason: 'expired' }

  const allowed = new Set(deps.allowedUsers.map((user) => asciiLowerCase(user.trim())))
  if (!allowed.has(asciiLowerCase(sub))) return { ok: false, code: 'forbidden', reason: 'not_allowlisted' }

  return { ok: true, userId: sub }
}
