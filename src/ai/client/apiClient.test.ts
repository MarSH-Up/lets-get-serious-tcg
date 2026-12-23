import { describe, expect, it, vi } from 'vitest'
import { AiClientError, CLIENT_ROUND_TIMEOUT_MS, fetchStatus, postReview } from './apiClient'
import type { AiStatus, ReviewRequest } from '../../../shared/ai/protocol.ts'

const STATUS: AiStatus = {
  protocol: 1,
  enabled: true,
  configured: true,
  devMock: false,
  access: 'allowed',
  accessReason: null,
  promptVersion: 'p1',
  cardDataVersion: 'cards-1',
  tiers: { quick: 'model-q', deep: 'model-d' },
  limits: { maxInputBytes: 300_000, maxToolRounds: 4, maxToolCalls: 12, maxFindings: 8 },
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const REQUEST: ReviewRequest = { kind: 'continue', state: 'opaque-state', toolResults: [] }

const COMPLETED = {
  status: 'completed',
  review: { summary: 'S', outcomeAssessment: 'mixed', findings: [], limitations: [] },
  meta: {
    reviewId: 'r1',
    tier: 'quick',
    model: 'model-q',
    promptVersion: 'p1',
    cardDataVersion: 'cards-1',
    usage: { inputTokens: 1, outputTokens: 1, rounds: 1 },
    toolCalls: [],
    droppedFindings: 0,
    clampedFindings: 0,
  },
}

describe('fetchStatus', () => {
  it('returns the status for a valid 200 JSON body', async () => {
    const fetchMock = vi.fn(async () => json(STATUS))
    expect(await fetchStatus({ fetch: fetchMock as unknown as typeof fetch, token: null })).toEqual(STATUS)
  })

  it('returns null for an HTML 200, a 404, a network error and a body with extra keys', async () => {
    const html = vi.fn(async () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))
    const notFound = vi.fn(async () => json(STATUS, 404))
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    const extra = vi.fn(async () => json({ ...STATUS, secret: 'x' }))
    for (const f of [html, notFound, offline, extra]) {
      expect(await fetchStatus({ fetch: f as unknown as typeof fetch, token: null })).toBeNull()
    }
  })

  it('sends the token only when given', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json(STATUS))
    await fetchStatus({ fetch: fetchMock as unknown as typeof fetch, token: null })
    await fetchStatus({ fetch: fetchMock as unknown as typeof fetch, token: 'tok-1' })
    const first = fetchMock.mock.calls[0]
    const second = fetchMock.mock.calls[1]
    expect(first[0]).toBe('/api/ai/status')
    expect(first[1]?.redirect).toBe('error')
    expect(new Headers(first[1]?.headers).has('Authorization')).toBe(false)
    expect(new Headers(second[1]?.headers).get('Authorization')).toBe('Bearer tok-1')
  })
})

describe('postReview', () => {
  it('sends JSON with the bearer token to /api/ai/review', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => json(COMPLETED))
    const response = await postReview(REQUEST, { fetch: fetchMock as unknown as typeof fetch, token: 'tok-2' })
    expect(response.status).toBe('completed')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/ai/review')
    expect(init?.method).toBe('POST')
    expect(init?.redirect).toBe('error')
    const headers = new Headers(init?.headers)
    expect(headers.get('Authorization')).toBe('Bearer tok-2')
    expect(headers.get('Content-Type')).toBe('application/json')
    expect(JSON.parse(String(init?.body))).toEqual(REQUEST)
  })

  it('error body maps to AiClientError with its code and retryable flag', async () => {
    const body = { error: { code: 'busy', message: 'raw server text', retryable: true } }
    const fetchMock = vi.fn(async () => json(body, 429))
    const error = await postReview(REQUEST, { fetch: fetchMock as unknown as typeof fetch, token: 't' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AiClientError)
    expect((error as AiClientError).code).toBe('busy')
    expect((error as AiClientError).retryable).toBe(true)
    expect((error as AiClientError).message).not.toContain('raw server text')
  })

  it('an unusable 2xx body marks the model as called; an error body does not', async () => {
    const bad = vi.fn(async () => json({ status: 'completed', review: {} }))
    const badError = await postReview(REQUEST, { fetch: bad as unknown as typeof fetch, token: 't' }).catch((e: unknown) => e)
    expect((badError as AiClientError).modelCalled).toBe(true)
    const refused = vi.fn(async () => json({ error: { code: 'busy', message: 'x', retryable: true } }, 429))
    const refusedError = await postReview(REQUEST, { fetch: refused as unknown as typeof fetch, token: 't' }).catch((e: unknown) => e)
    expect((refusedError as AiClientError).modelCalled).toBe(false)
  })

  it('unparseable 500 maps to protocol', async () => {
    const fetchMock = vi.fn(async () => new Response('Internal Server Error', { status: 500 }))
    const error = await postReview(REQUEST, { fetch: fetchMock as unknown as typeof fetch, token: 't' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AiClientError)
    expect((error as AiClientError).code).toBe('protocol')
    expect((error as AiClientError).retryable).toBe(false)
  })

  it('a 200 body matching neither schema maps to protocol', async () => {
    const fetchMock = vi.fn(async () => json({ status: 'completed', review: {} }))
    const error = await postReview(REQUEST, { fetch: fetchMock as unknown as typeof fetch, token: 't' }).catch((e: unknown) => e)
    expect((error as AiClientError).code).toBe('protocol')
  })

  it('fetch rejection maps to network and never carries the token', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch Bearer tok-secret')
    })
    const error = await postReview(REQUEST, { fetch: fetchMock as unknown as typeof fetch, token: 'tok-secret' }).catch((e: unknown) => e)
    expect((error as AiClientError).code).toBe('network')
    expect((error as AiClientError).message).not.toContain('tok-secret')
  })

  it('a caller abort rejects with an AbortError, not a client error', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn((...[, init]: Parameters<typeof fetch>) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      }),
    )
    const pending = postReview(REQUEST, { fetch: fetchMock as unknown as typeof fetch, token: 't', signal: controller.signal })
    controller.abort()
    const error = await pending.catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(AiClientError)
    expect((error as DOMException).name).toBe('AbortError')
  })

  it('a request that outlives the client timeout maps to upstream_timeout', async () => {
    expect(CLIENT_ROUND_TIMEOUT_MS).toBe(280_000)
    const fetchMock = vi.fn((...[, init]: Parameters<typeof fetch>) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      }),
    )
    const error = await postReview(REQUEST, { fetch: fetchMock as unknown as typeof fetch, token: 't', timeoutMs: 20 }).catch((e: unknown) => e)
    expect((error as AiClientError).code).toBe('upstream_timeout')
    expect((error as AiClientError).retryable).toBe(true)
  })
})
