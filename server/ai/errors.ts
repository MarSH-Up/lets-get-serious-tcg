import { AI_ERROR_CODES } from '../../shared/ai/protocol.ts'
import type { AiErrorCode, ErrorResponse } from '../../shared/ai/protocol.ts'

/** A failure with a public code. The message stays on the server; clients get a fixed text per code. */
export class AiError extends Error {
  readonly code: AiErrorCode

  constructor(code: AiErrorCode, message?: string) {
    super(message ?? code)
    this.name = 'AiError'
    this.code = code
  }
}

export const HTTP_STATUS: Record<AiErrorCode, number> = {
  disabled: 503,
  not_configured: 503,
  unauthorized: 401,
  auth_unavailable: 503,
  forbidden: 403,
  bad_request: 400,
  payload_too_large: 413,
  not_anonymized: 422,
  state_invalid: 400,
  state_expired: 400,
  state_too_large: 413,
  busy: 429,
  upstream_unavailable: 502,
  upstream_timeout: 504,
  spend_limit: 503,
  refused: 422,
  incomplete: 502,
  internal: 500,
}

export const RETRYABLE: ReadonlySet<AiErrorCode> = new Set<AiErrorCode>(['busy', 'upstream_unavailable', 'upstream_timeout'])

const PUBLIC_MESSAGES: Record<AiErrorCode, string> = {
  disabled: 'AI review is turned off.',
  not_configured: 'AI review is not configured on the server.',
  unauthorized: 'Sign in to Dexie Cloud again to use AI review.',
  auth_unavailable: 'Sign-in could not be checked right now. Try again later.',
  forbidden: 'This account is not allowed to use AI review.',
  bad_request: 'The review request was not valid.',
  payload_too_large: 'The game is too large to review.',
  not_anonymized: 'The game still contains a player name. Nothing was sent to the model.',
  state_invalid: 'The review could not continue. Start it again.',
  state_expired: 'The review took too long. Start it again.',
  state_too_large: 'The review grew too large to continue.',
  busy: 'Too many reviews are running. Try again in a moment.',
  upstream_unavailable: 'The AI service is unavailable. Try again later.',
  upstream_timeout: 'The AI service took too long to answer.',
  spend_limit: 'The AI spending limit has been reached.',
  refused: 'The model declined to review this game.',
  incomplete: 'The model did not finish the review.',
  internal: 'Something went wrong on the server.',
}

function isKnownCode(code: unknown): code is AiErrorCode {
  return typeof code === 'string' && (AI_ERROR_CODES as readonly string[]).includes(code)
}

/** A JSON response that is never cached. */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

/** Maps any thrown value to the public error body. Unknown errors become 'internal' and their message is dropped. */
export function errorResponse(error: unknown): Response {
  const code: AiErrorCode = error instanceof AiError && isKnownCode(error.code) ? error.code : 'internal'
  const body: ErrorResponse = { error: { code, message: PUBLIC_MESSAGES[code], retryable: RETRYABLE.has(code) } }
  return json(body, HTTP_STATUS[code])
}
