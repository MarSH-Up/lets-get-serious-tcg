import { describe, expect, it, vi } from 'vitest'
import {
  createTcgdexClient,
  DEFAULT_CONCURRENCY,
  DEFAULT_DELAY_MS,
  MAX_ATTEMPTS,
  TCGDEX_API_BASE,
  MAX_CONSECUTIVE_FAILURES,
  TcgdexConsecutiveFailureError,
  TcgdexRateLimitError,
  TcgdexRequestCapError,
} from './tcgdexClient.ts'
import type { CachedResponse, ResponseCache, TcgdexClientOptions } from './tcgdexClient.ts'

function memoryCache(): ResponseCache & { store: Map<string, CachedResponse> } {
  const store = new Map<string, CachedResponse>()
  return {
    store,
    get: async (path) => store.get(path) ?? null,
    set: async (path, value) => {
      store.set(path, value)
    },
  }
}

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), { status: 200, ...init })
}

const NOW = new Date('2026-11-29T10:00:00.000Z')

function setup(
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
  overrides: Partial<TcgdexClientOptions> = {},
) {
  const fetchMock = vi.fn(fetchImpl)
  const cache = memoryCache()
  const sleep = vi.fn(async (ms: number) => {
    void ms
  })
  const client = createTcgdexClient({
    fetch: fetchMock as unknown as typeof fetch,
    cache,
    now: () => NOW,
    sleep,
    ...overrides,
  })
  return { client, fetchMock, cache, sleep }
}

describe('createTcgdexClient', () => {
  it('exposes the documented defaults', () => {
    expect(TCGDEX_API_BASE).toBe('https://api.tcgdex.net/v2/en')
    expect(DEFAULT_DELAY_MS).toBe(250)
    expect(DEFAULT_CONCURRENCY).toBe(2)
    expect(MAX_ATTEMPTS).toBe(3)
  })

  it('requests the v2 English API with only Accept and User-Agent', async () => {
    const { client, fetchMock, cache } = setup(async () => json({ id: 'me03' }))
    const outcome = await client.get('/sets/me03')
    expect(outcome).toEqual({
      ok: true,
      retrievedAt: NOW.toISOString(),
      body: { id: 'me03' },
      fromCache: false,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.tcgdex.net/v2/en/sets/me03')
    expect(init?.headers).toEqual({ Accept: 'application/json', 'User-Agent': 'lgs-card-builder' })
    expect(cache.store.get('/sets/me03')).toEqual({ retrievedAt: NOW.toISOString(), body: { id: 'me03' } })
    expect(client.stats()).toEqual({ requests: 1, cacheHits: 0, servedFromCacheAfterFailedRefresh: 0 })
  })

  it('cache hit sends no request', async () => {
    const { client, fetchMock, cache } = setup(async () => json({}))
    cache.store.set('/sets/me03', { retrievedAt: '2026-11-01T00:00:00.000Z', body: { id: 'cached' } })
    const outcome = await client.get('/sets/me03')
    expect(outcome).toEqual({
      ok: true,
      retrievedAt: '2026-11-01T00:00:00.000Z',
      body: { id: 'cached' },
      fromCache: true,
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(client.stats()).toEqual({ requests: 0, cacheHits: 1, servedFromCacheAfterFailedRefresh: 0 })
  })

  it('refresh predicate bypasses the cache', async () => {
    const { client, fetchMock, cache } = setup(async () => json({ id: 'fresh' }), {
      refresh: (path) => path === '/sets/me03',
    })
    cache.store.set('/sets/me03', { retrievedAt: '2026-11-01T00:00:00.000Z', body: { id: 'old' } })
    cache.store.set('/sets/me04', { retrievedAt: '2026-11-01T00:00:00.000Z', body: { id: 'old' } })
    const refreshed = await client.get('/sets/me03')
    const kept = await client.get('/sets/me04')
    expect(refreshed).toMatchObject({ ok: true, body: { id: 'fresh' }, fromCache: false })
    expect(kept).toMatchObject({ ok: true, body: { id: 'old' }, fromCache: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(cache.store.get('/sets/me03')?.body).toEqual({ id: 'fresh' })
  })

  it('404 returns not_found and is not cached', async () => {
    const { client, fetchMock, cache } = setup(async () => new Response('', { status: 404 }))
    const outcome = await client.get('/cards/zzz-1')
    expect(outcome).toEqual({ ok: false, status: 404, reason: 'not_found' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(cache.store.size).toBe(0)
  })

  it('other 4xx is an http_error without retries', async () => {
    const { client, fetchMock } = setup(async () => new Response('', { status: 400 }))
    expect(await client.get('/cards/x')).toEqual({ ok: false, status: 400, reason: 'http_error' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('429 with Retry-After 2 waits 2000 ms then succeeds', async () => {
    let calls = 0
    const { client, fetchMock, sleep } = setup(async () => {
      calls += 1
      return calls === 1 ? new Response('', { status: 429, headers: { 'Retry-After': '2' } }) : json({ ok: 1 })
    })
    const outcome = await client.get('/sets/me03')
    expect(outcome).toMatchObject({ ok: true, body: { ok: 1 } })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledWith(2000)
  })

  it('backs off at least delay times a power of two when Retry-After is absent', async () => {
    let calls = 0
    const { client, sleep } = setup(async () => {
      calls += 1
      return calls < 3 ? new Response('', { status: 503 }) : json({ ok: 1 })
    })
    await client.get('/sets/me03')
    const waits = sleep.mock.calls.map(([ms]) => ms)
    expect(waits).toContain(DEFAULT_DELAY_MS * 2)
    expect(waits).toContain(DEFAULT_DELAY_MS * 4)
  })

  it('three 503s return http_error after MAX_ATTEMPTS', async () => {
    const { client, fetchMock } = setup(async () => new Response('', { status: 503 }))
    const outcome = await client.get('/cards/me03-001')
    expect(outcome).toEqual({ ok: false, status: 503, reason: 'http_error' })
    expect(fetchMock).toHaveBeenCalledTimes(MAX_ATTEMPTS)
  })

  it('rejected fetch retries then returns http_error with status null', async () => {
    const { client, fetchMock } = setup(async () => {
      throw new TypeError('network down')
    })
    const outcome = await client.get('/cards/me03-001')
    expect(outcome).toEqual({ ok: false, status: null, reason: 'http_error' })
    expect(fetchMock).toHaveBeenCalledTimes(MAX_ATTEMPTS)
  })

  it('a body that is not JSON is an http_error and is not cached', async () => {
    const { client, cache } = setup(async () => new Response('<html>', { status: 200 }))
    expect(await client.get('/cards/x')).toEqual({ ok: false, status: 200, reason: 'http_error' })
    expect(cache.store.size).toBe(0)
  })

  it('persistent 429 stops the whole run with a clear error', async () => {
    const { client, fetchMock } = setup(async () => new Response('', { status: 429 }))
    await expect(client.get('/cards/a')).rejects.toBeInstanceOf(TcgdexRateLimitError)
    await expect(client.get('/cards/a')).rejects.toThrow(/HTTP 429/)
    await expect(client.get('/cards/a')).rejects.toThrow(/--delay-ms/)
    await expect(client.get('/cards/b')).rejects.toBeInstanceOf(TcgdexRateLimitError)
    expect(fetchMock).toHaveBeenCalledTimes(MAX_ATTEMPTS)
  })

  it('stops with an error once the request cap is reached', async () => {
    const { client, fetchMock } = setup(async () => json({}), { maxRequests: 2 })
    await client.get('/a')
    await client.get('/b')
    await expect(client.get('/c')).rejects.toBeInstanceOf(TcgdexRequestCapError)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('stops the run after MAX_CONSECUTIVE_FAILURES failed paths in a row', async () => {
    const { client, fetchMock } = setup(async () => new Response('', { status: 503 }))
    for (let i = 1; i < MAX_CONSECUTIVE_FAILURES; i += 1) {
      expect(await client.get(`/cards/${i}`)).toMatchObject({ ok: false, reason: 'http_error' })
    }
    await expect(client.get('/cards/last')).rejects.toBeInstanceOf(TcgdexConsecutiveFailureError)
    await expect(client.get('/cards/after')).rejects.toThrow(/rerun resumes from the cache/)
    expect(fetchMock).toHaveBeenCalledTimes(MAX_CONSECUTIVE_FAILURES * MAX_ATTEMPTS)
  })

  it('a success or a 404 resets the consecutive failure count', async () => {
    let mode: 'fail' | 'ok' | 'missing' = 'fail'
    const { client } = setup(async () => {
      if (mode === 'ok') return json({})
      return new Response('', { status: mode === 'missing' ? 404 : 503 })
    })
    for (let round = 0; round < 3; round += 1) {
      mode = 'fail'
      for (let i = 0; i < MAX_CONSECUTIVE_FAILURES - 1; i += 1) await client.get(`/f/${round}/${i}`)
      mode = round % 2 === 0 ? 'ok' : 'missing'
      await client.get(`/r/${round}`)
    }
    expect(client.stats().requests).toBeGreaterThan(0)
  })

  it('reports progress every progressEvery network requests', async () => {
    const seen: number[] = []
    const { client } = setup(async () => json({}), {
      progressEvery: 2,
      onProgress: (stats) => seen.push(stats.requests),
    })
    for (const p of ['/a', '/b', '/c', '/d', '/e']) await client.get(p)
    expect(seen).toEqual([2, 4])
  })

  it('pauses delayMs between request starts but not before the first', async () => {
    const { client, sleep } = setup(async () => json({}), { delayMs: 40 })
    await client.get('/a')
    expect(sleep).not.toHaveBeenCalled()
    await client.get('/b')
    expect(sleep).toHaveBeenCalledWith(40)
  })

  it('a failed refresh falls back to the cached copy and counts it', async () => {
    const { client, cache } = setup(async () => new Response('', { status: 503 }), { refresh: () => true })
    cache.store.set('/cards/x', { retrievedAt: '2026-11-01T00:00:00.000Z', body: { id: 'old' } })
    const outcome = await client.get('/cards/x')
    expect(outcome).toEqual({
      ok: true,
      retrievedAt: '2026-11-01T00:00:00.000Z',
      body: { id: 'old' },
      fromCache: true,
      afterFailedRefresh: true,
    })
    expect(client.stats()).toEqual({ requests: MAX_ATTEMPTS, cacheHits: 0, servedFromCacheAfterFailedRefresh: 1 })
    expect(cache.store.get('/cards/x')?.body).toEqual({ id: 'old' })
  })

  it('a failed refresh without a cached copy is an http_error, and a refreshed 404 stays not_found', async () => {
    const failing = setup(async () => new Response('', { status: 503 }), { refresh: () => true })
    expect(await failing.client.get('/cards/x')).toEqual({ ok: false, status: 503, reason: 'http_error' })
    const missing = setup(async () => new Response('', { status: 404 }), { refresh: () => true })
    missing.cache.store.set('/cards/y', { retrievedAt: '2026-11-01T00:00:00.000Z', body: {} })
    expect(await missing.client.get('/cards/y')).toEqual({ ok: false, status: 404, reason: 'not_found' })
  })

  it('getMany fetches a repeated path once', async () => {
    const { client, fetchMock } = setup(async () => json({}))
    const results = await client.getMany(['/a', '/a', '/b'])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect([...results.keys()]).toEqual(['/a', '/b'])
  })

  it('getMany never exceeds the concurrency', async () => {
    const waiting: Array<() => void> = []
    let inFlight = 0
    let peak = 0
    const { client, fetchMock } = setup(
      () => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        return new Promise<Response>((resolve) => {
          waiting.push(() => {
            inFlight -= 1
            resolve(json({ done: true }))
          })
        })
      },
      { concurrency: 2 },
    )
    const paths = ['/a', '/b', '/c', '/d', '/e']
    const pending = client.getMany(paths)

    let finished = false
    void pending.then(() => {
      finished = true
    })
    while (!finished) {
      for (let i = 0; i < 20; i += 1) await Promise.resolve()
      waiting.shift()?.()
    }
    const results = await pending
    expect(peak).toBe(2)
    expect(fetchMock).toHaveBeenCalledTimes(5)
    expect([...results.keys()]).toEqual(paths)
    expect(results.get('/c')).toMatchObject({ ok: true })
  })
})
