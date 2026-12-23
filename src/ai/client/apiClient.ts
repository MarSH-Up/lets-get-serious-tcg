import {
  ErrorResponseSchema,
  ReviewResponseSchema,
  StatusResponseSchema,
  type AiErrorCode,
  type AiStatus,
  type ReviewRequest,
  type ReviewResponse,
} from '../../../shared/ai/protocol.ts'

/** The Vercel function allows up to 300 s; the client gives up a little earlier. */
export const CLIENT_ROUND_TIMEOUT_MS = 280_000

const STATUS_URL = '/api/ai/status'
const REVIEW_URL = '/api/ai/review'

export type AiClientErrorCode = AiErrorCode | 'network' | 'unavailable' | 'protocol'

/** Never carries server text, request content or the token: the message is built from the code only. */
export class AiClientError extends Error {
  readonly code: AiClientErrorCode
  readonly retryable: boolean
  /** True when a 2xx body arrived (the model was called, so the turn is paid) but could not be used. */
  readonly modelCalled: boolean

  constructor(code: AiClientErrorCode, retryable: boolean, modelCalled = false) {
    super(`AI request failed (${code})`)
    this.name = 'AiClientError'
    this.code = code
    this.retryable = retryable
    this.modelCalled = modelCalled
  }
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` }
}

/**
 * Safe server metadata. Null whenever the endpoint is absent or unusable: a non-200, a body that is not
 * JSON (the Vite dev server answers index.html), a schema mismatch (extra keys included) or a network error.
 */
export async function fetchStatus(deps: { fetch: typeof fetch; token: string | null }): Promise<AiStatus | null> {
  try {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (deps.token !== null) Object.assign(headers, bearer(deps.token))
    const response = await deps.fetch(STATUS_URL, { method: 'GET', headers, redirect: 'error' })
    if (response.status !== 200) return null
    const parsed = StatusResponseSchema.safeParse(await response.json())
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function abortError(): DOMException {
  return new DOMException('The review was cancelled', 'AbortError')
}

/**
 * One review round trip. The body is parsed with the shared schemas: a success body must be a ReviewResponse,
 * an error body an ErrorResponse (mapped to AiClientError by code, the server's message is dropped), anything
 * else is a protocol error. A caller abort rejects with an AbortError; the client timeout is `upstream_timeout`.
 * The token only goes into the Authorization header of this one request.
 */
export async function postReview(
  body: ReviewRequest,
  deps: { fetch: typeof fetch; token: string; signal?: AbortSignal; timeoutMs?: number },
): Promise<ReviewResponse> {
  const controller = new AbortController()
  let timedOut = false
  const onCallerAbort = (): void => controller.abort()
  if (deps.signal?.aborted) throw abortError()
  deps.signal?.addEventListener('abort', onCallerAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, deps.timeoutMs ?? CLIENT_ROUND_TIMEOUT_MS)

  try {
    let response: Response
    try {
      response = await deps.fetch(REVIEW_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...bearer(deps.token) },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: 'error',
      })
    } catch {
      if (deps.signal?.aborted) throw abortError()
      if (timedOut) throw new AiClientError('upstream_timeout', true)
      throw new AiClientError('network', true)
    }

    let json: unknown
    try {
      json = await response.json()
    } catch {
      if (deps.signal?.aborted) throw abortError()
      if (timedOut) throw new AiClientError('upstream_timeout', true)
      json = undefined
    }

    if (response.ok) {
      const parsed = ReviewResponseSchema.safeParse(json)
      if (!parsed.success) throw new AiClientError('protocol', false, true)
      return parsed.data
    }
    const failure = ErrorResponseSchema.safeParse(json)
    if (!failure.success) throw new AiClientError('protocol', false)
    throw new AiClientError(failure.data.error.code, failure.data.error.retryable)
  } finally {
    clearTimeout(timer)
    deps.signal?.removeEventListener('abort', onCallerAbort)
  }
}
