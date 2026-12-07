import { describe, it, expect, vi } from 'vitest'
import { ErrorResponseSchema } from '../../shared/ai/protocol.ts'
import { authenticate, createDexieTokenValidator, DATABASE_CLAIM_VERIFIED } from './auth.ts'
import type { TokenValidator } from './auth.ts'
import { AiError, errorResponse, HTTP_STATUS, json, RETRYABLE } from './errors.ts'
import { logReview } from './log.ts'
import type { ReviewLog } from './log.ts'
import { mockTokenValidator } from './testing/mockTokenValidator.ts'

const DB_URL = 'https://example-db.dexie.test'
const TOKEN = 'test-token'
const NOW = 1_800_000_000_000
const ALLOWED = ['player-01@example.test']

function request(headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}` }): Request {
  return new Request('https://app.example.test/api/ai/review', { method: 'POST', headers })
}

function jsonReply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function fetchReturning(reply: () => Promise<Response>) {
  return vi.fn<typeof fetch>(() => reply())
}

function deps(validator: TokenValidator, allowedUsers = ALLOWED) {
  return { validator, allowedUsers, now: () => NOW }
}

function dexie(fetchImpl: typeof fetch, timeoutMs?: number): TokenValidator {
  return createDexieTokenValidator({ databaseUrl: DB_URL, fetch: fetchImpl, timeoutMs })
}

describe('authenticate', () => {
  it('valid allowlisted token passes', async () => {
    const fetchImpl = fetchReturning(async () =>
      jsonReply({ valid: true, claims: { sub: 'player-01@example.test', exp: NOW / 1000 + 3600, extra: 'x' } }),
    )
    expect(await authenticate(request(), deps(dexie(fetchImpl)))).toEqual({ ok: true, userId: 'player-01@example.test' })

    const mock = mockTokenValidator({ [TOKEN]: { sub: 'player-01@example.test' } })
    expect(await authenticate(request(), deps(mock))).toEqual({ ok: true, userId: 'player-01@example.test' })
  })

  it('no header, "Basic x" and empty bearer are unauthorized', async () => {
    const validator = mockTokenValidator({ [TOKEN]: { sub: 'player-01@example.test' } })
    const spy = vi.spyOn(validator, 'validate')
    const cases: Record<string, string>[] = [{}, { Authorization: 'Basic x' }, { Authorization: 'Bearer ' }, { Authorization: 'Bearer' }, { Authorization: `Bearer ${TOKEN} extra` }]
    for (const headers of cases) {
      expect(await authenticate(request(headers), deps(validator))).toEqual({
        ok: false,
        code: 'unauthorized',
        reason: 'missing_token',
      })
    }
    expect(await authenticate(request({ Authorization: `Bearer ${'a'.repeat(10_000)}` }), deps(validator))).toMatchObject({
      reason: 'missing_token',
    })
    expect(spy).not.toHaveBeenCalled()
  })

  it('validator 401 → unauthorized invalid_token', async () => {
    for (const status of [401, 403]) {
      const fetchImpl = fetchReturning(async () => jsonReply({ error: 'nope' }, status))
      expect(await authenticate(request(), deps(dexie(fetchImpl)))).toEqual({
        ok: false,
        code: 'unauthorized',
        reason: 'invalid_token',
      })
    }
    const validFalse = fetchReturning(async () => jsonReply({ valid: false }))
    expect(await authenticate(request(), deps(dexie(validFalse)))).toEqual({
      ok: false,
      code: 'unauthorized',
      reason: 'invalid_token',
    })
    const mock = mockTokenValidator({ [TOKEN]: 'invalid' })
    expect(await authenticate(request(), deps(mock))).toMatchObject({ code: 'unauthorized', reason: 'invalid_token' })
    expect(await authenticate(request({ Authorization: 'Bearer unknown-token' }), deps(mock))).toMatchObject({
      reason: 'invalid_token',
    })
  })

  it('validator 500, timeout and thrown fetch → auth_unavailable (fail closed)', async () => {
    const unavailable = { ok: false, code: 'auth_unavailable', reason: 'auth_unavailable' }
    const status500 = fetchReturning(async () => jsonReply({ error: 'boom' }, 500))
    expect(await authenticate(request(), deps(dexie(status500)))).toEqual(unavailable)

    for (const status of [400, 404, 429]) {
      const other4xx = fetchReturning(async () => jsonReply({ error: 'nope' }, status))
      expect(await authenticate(request(), deps(dexie(other4xx))), String(status)).toEqual(unavailable)
    }

    const hanging = fetchReturning(() => new Promise<Response>(() => {}))
    expect(await authenticate(request(), deps(dexie(hanging, 20)))).toEqual(unavailable)

    let seenSignal: AbortSignal | null | undefined
    const abortable = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise<Response>((_, reject) => {
          seenSignal = init?.signal
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    )
    expect(await authenticate(request(), deps(dexie(abortable, 20)))).toEqual(unavailable)
    expect(seenSignal?.aborted).toBe(true)

    const huge = fetchReturning(async () =>
      jsonReply({ valid: true, claims: { sub: 'player-01@example.test', padding: 'x'.repeat(70_000) } }),
    )
    expect(await authenticate(request(), deps(dexie(huge)))).toEqual(unavailable)

    let pulled = 0
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        controller.enqueue(new Uint8Array(16_384).fill(32))
      },
    })
    const streaming = fetchReturning(async () => new Response(endless, { status: 200 }))
    expect(await authenticate(request(), deps(dexie(streaming)))).toEqual(unavailable)
    expect(pulled).toBeLessThan(10)

    const thrown = fetchReturning(async () => {
      throw new TypeError('network down')
    })
    expect(await authenticate(request(), deps(dexie(thrown)))).toEqual(unavailable)

    const redirect = fetchReturning(async () => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.test' } }))
    expect(await authenticate(request(), deps(dexie(redirect)))).toEqual(unavailable)

    const throwingValidator: TokenValidator = {
      validate: async () => {
        throw new Error('validator crashed')
      },
    }
    expect(await authenticate(request(), deps(throwingValidator))).toEqual(unavailable)

    const mock = mockTokenValidator({ [TOKEN]: 'unavailable' })
    expect(await authenticate(request(), deps(mock))).toEqual(unavailable)
  })

  it('valid false body, missing claims.sub and HTML body are rejected', async () => {
    const bodies: (() => Response)[] = [
      () => jsonReply({ valid: false }),
      () => jsonReply({ valid: true, claims: {} }),
      () => jsonReply({ valid: true, claims: { sub: '' } }),
      () => jsonReply({ valid: true, claims: { sub: 42 } }),
      () => jsonReply({ valid: true }),
      () => jsonReply({ valid: 'true', claims: { sub: 'player-01@example.test' } }),
      () => jsonReply({ valid: true, claims: { sub: 'player-01@example.test', exp: 'soon' } }),
      () => jsonReply(null),
      () => new Response('<html><body>Login</body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    ]
    for (const body of bodies) {
      const result = await authenticate(request(), deps(dexie(fetchReturning(async () => body()))))
      expect(result.ok).toBe(false)
      if (!result.ok) expect(['unauthorized', 'auth_unavailable']).toContain(result.code)
    }
  })

  it('exp in the past is expired', async () => {
    const past = mockTokenValidator({ [TOKEN]: { sub: 'player-01@example.test', exp: NOW / 1000 - 1 } })
    expect(await authenticate(request(), deps(past))).toEqual({ ok: false, code: 'unauthorized', reason: 'expired' })
    const exact = mockTokenValidator({ [TOKEN]: { sub: 'player-01@example.test', exp: NOW / 1000 } })
    expect(await authenticate(request(), deps(exact))).toMatchObject({ reason: 'expired' })
    const future = mockTokenValidator({ [TOKEN]: { sub: 'player-01@example.test', exp: NOW / 1000 + 1 } })
    expect(await authenticate(request(), deps(future))).toEqual({ ok: true, userId: 'player-01@example.test' })
  })

  it('an implausible exp is an invalid token', async () => {
    const invalid = { ok: false, code: 'unauthorized', reason: 'invalid_token' }
    for (const exp of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, NOW, NOW / 1000 + 86_400 + 1]) {
      const validator = mockTokenValidator({ [TOKEN]: { sub: 'player-01@example.test', exp } })
      expect(await authenticate(request(), deps(validator)), String(exp)).toEqual(invalid)
    }
    const dayAhead = mockTokenValidator({ [TOKEN]: { sub: 'player-01@example.test', exp: NOW / 1000 + 86_400 } })
    expect(await authenticate(request(), deps(dayAhead))).toMatchObject({ ok: true })
    const noExp = mockTokenValidator({ [TOKEN]: { sub: 'player-01@example.test' } })
    expect(await authenticate(request(), deps(noExp))).toMatchObject({ ok: true })
  })

  it('valid token of a user outside the allowlist is forbidden', async () => {
    const outsider = mockTokenValidator({ [TOKEN]: { sub: 'player-99@example.test' } })
    expect(await authenticate(request(), deps(outsider))).toEqual({ ok: false, code: 'forbidden', reason: 'not_allowlisted' })
    const insider = mockTokenValidator({ [TOKEN]: { sub: 'player-01@example.test' } })
    expect(await authenticate(request(), deps(insider, []))).toEqual({ ok: false, code: 'forbidden', reason: 'not_allowlisted' })
  })

  it('allowlist compare ignores case', async () => {
    const upper = mockTokenValidator({ [TOKEN]: { sub: 'Player-01@Example.TEST' } })
    expect(await authenticate(request(), deps(upper))).toEqual({ ok: true, userId: 'Player-01@Example.TEST' })
    const lower = mockTokenValidator({ [TOKEN]: { sub: 'player-01@example.test' } })
    expect(await authenticate(request(), deps(lower, ['PLAYER-01@example.test']))).toMatchObject({ ok: true })
  })

  it('allowlist compare folds ASCII case only', async () => {
    const kelvin = mockTokenValidator({ [TOKEN]: { sub: 'player-01@example.testK' } })
    expect(await authenticate(request(), deps(kelvin, ['player-01@example.testk']))).toEqual({
      ok: false,
      code: 'forbidden',
      reason: 'not_allowlisted',
    })
    const dotted = mockTokenValidator({ [TOKEN]: { sub: 'İplayer@example.test' } })
    expect(await authenticate(request(), deps(dotted, ['i̇player@example.test']))).toMatchObject({ ok: false })
  })

  it('a database claim that names another database is rejected', async () => {
    expect(DATABASE_CLAIM_VERIFIED).toBe(false)
    const invalid = { ok: false, code: 'unauthorized', reason: 'invalid_token' }
    const other = 'https://other-db.dexie.test'
    for (const claims of [
      { aud: other },
      { aud: [other, 'something-else'] },
      { iss: other },
      { db: 'other-db' },
      { dbUrl: other },
      { aud: 42 },
      { aud: [] },
      { aud: DB_URL, iss: other },
    ]) {
      const fetchImpl = fetchReturning(async () => jsonReply({ valid: true, claims: { sub: 'player-01@example.test', ...claims } }))
      expect(await authenticate(request(), deps(dexie(fetchImpl))), JSON.stringify(claims)).toEqual(invalid)
    }
  })

  it('a database claim that names the configured database passes, and no claim keeps today behaviour', async () => {
    for (const claims of [
      {},
      { aud: DB_URL },
      { aud: `${DB_URL}/` },
      { aud: 'HTTPS://Example-DB.dexie.test' },
      { aud: ['other', DB_URL] },
      { iss: DB_URL, db: 'example-db' },
      { dbUrl: 'example-db.dexie.test' },
      { realm: 'rlm-public' },
    ]) {
      const fetchImpl = fetchReturning(async () => jsonReply({ valid: true, claims: { sub: 'player-01@example.test', ...claims } }))
      expect(await authenticate(request(), deps(dexie(fetchImpl))), JSON.stringify(claims)).toEqual({
        ok: true,
        userId: 'player-01@example.test',
      })
    }
  })

  it('validate calls only the configured database host and forwards Origin', async () => {
    const fetchImpl = fetchReturning(async () => jsonReply({ valid: true, claims: { sub: 'player-01@example.test' } }))
    const req = request({
      Authorization: `Bearer ${TOKEN}`,
      Origin: 'https://app.example.test',
      Host: 'attacker.test',
      'X-Forwarded-Host': 'attacker.test',
    })
    await authenticate(req, deps(dexie(fetchImpl)))
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0]
    expect(String(url)).toBe(`${DB_URL}/token/validate`)
    const headers = new Headers(init?.headers)
    expect(init?.method).toBe('GET')
    expect(init?.redirect).toBe('error')
    expect(headers.get('Authorization')).toBe(`Bearer ${TOKEN}`)
    expect(headers.get('Origin')).toBe('https://app.example.test')

    const trailing = fetchReturning(async () => jsonReply({ valid: true, claims: { sub: 'player-01@example.test' } }))
    await createDexieTokenValidator({ databaseUrl: `${DB_URL}/`, fetch: trailing }).validate(TOKEN, null)
    const [trailingUrl, trailingInit] = trailing.mock.calls[0]
    expect(String(trailingUrl)).toBe(`${DB_URL}/token/validate`)
    expect(new Headers(trailingInit?.headers).has('Origin')).toBe(false)
  })

  it('the token never appears in thrown errors or logReview output', async () => {
    const leakyFetch = fetchReturning(async () => {
      throw new Error(`request failed for ${TOKEN}`)
    })
    const fromFetch = await dexie(leakyFetch).validate(TOKEN, null)
    expect(JSON.stringify(fromFetch)).not.toContain(TOKEN)

    const leakyValidator: TokenValidator = {
      validate: async (token) => {
        throw new Error(`bad token ${token}`)
      },
    }
    const result = await authenticate(request(), deps(leakyValidator))
    expect(JSON.stringify(result)).not.toContain(TOKEN)

    const response = errorResponse(new Error(`internal failure with ${TOKEN}`))
    const text = await response.text()
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain('internal failure')

    const lines: string[] = []
    const entry = { reviewId: 'r-1', round: 1, tier: 'quick', outcome: 'error', code: 'unauthorized', ms: 12, tools: [], token: TOKEN, authorization: `Bearer ${TOKEN}` }
    logReview(entry as ReviewLog, (line) => lines.push(line))
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain(TOKEN)
    expect(Object.keys(JSON.parse(lines[0]))).toEqual(['reviewId', 'round', 'tier', 'outcome', 'code', 'ms', 'tools'])
  })
})

describe('errors', () => {
  it('errorResponse carries the code, a fixed public message and no-store', async () => {
    const response = errorResponse(new AiError('busy', 'internal detail about the queue'))
    expect(response.status).toBe(429)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    const body = ErrorResponseSchema.parse(await response.json())
    expect(body.error.code).toBe('busy')
    expect(body.error.retryable).toBe(true)
    expect(body.error.message).not.toContain('internal detail')

    const unavailable = errorResponse(new AiError('auth_unavailable', 'validator timed out'))
    expect(unavailable.status).toBe(503)
    expect(unavailable.headers.get('Cache-Control')).toBe('no-store')
    expect(ErrorResponseSchema.parse(await unavailable.json()).error).toEqual({
      code: 'auth_unavailable',
      message: 'Sign-in could not be checked right now. Try again later.',
      retryable: false,
    })

    const unknown = errorResponse('a string')
    expect(unknown.status).toBe(500)
    expect(ErrorResponseSchema.parse(await unknown.json()).error).toMatchObject({ code: 'internal', retryable: false })
  })

  it('every code has a status, and only transient codes are retryable', () => {
    expect(HTTP_STATUS).toMatchObject({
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
    })
    expect([...RETRYABLE].sort()).toEqual(['busy', 'upstream_timeout', 'upstream_unavailable'])
  })

  it('json sets the status and content type', async () => {
    const response = json({ ok: true }, 201)
    expect(response.status).toBe(201)
    expect(response.headers.get('Content-Type')).toContain('application/json')
    expect(await response.json()).toEqual({ ok: true })
    expect(json({}).status).toBe(200)
  })

  it('logReview keeps optional token counts and caps tool names', () => {
    const lines: string[] = []
    logReview(
      { reviewId: 'r-2', round: 2, tier: 'deep', outcome: 'tool_calls', ms: 5, inputTokens: 10, outputTokens: 3, tools: ['get_card', 'x'.repeat(500)] },
      (line) => lines.push(line),
    )
    const parsed: unknown = JSON.parse(lines[0])
    expect(parsed).toMatchObject({ inputTokens: 10, outputTokens: 3 })
    expect(lines[0].length).toBeLessThan(300)
    expect(() => logReview({ reviewId: 'r', round: 1, tier: 'quick', outcome: 'completed', ms: 1, tools: [] }, () => {
      throw new Error('sink down')
    })).not.toThrow()
  })
})
