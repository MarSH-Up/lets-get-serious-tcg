// Polite TCGdex client. Polite by construction: request starts are spaced by at
// least delayMs, at most `concurrency` requests are in flight, the total number
// of network requests is capped, retries are bounded and only for transient
// failures, and a persistent HTTP 429 stops the whole run. fetch, the cache, the
// clock and sleep are injected so tests never touch the network.

export const TCGDEX_API_BASE = 'https://api.tcgdex.net/v2/en'
export const DEFAULT_DELAY_MS = 250
export const DEFAULT_CONCURRENCY = 2
export const MAX_ATTEMPTS = 3
export const DEFAULT_MAX_REQUESTS = 8000
export const MAX_CONSECUTIVE_FAILURES = 5
export const DEFAULT_PROGRESS_EVERY = 100

const MAX_RETRY_AFTER_MS = 60_000
const REQUEST_HEADERS = { Accept: 'application/json', 'User-Agent': 'lgs-card-builder' }

export interface CachedResponse {
  retrievedAt: string
  body: unknown
}

export interface ResponseCache {
  get(path: string): Promise<CachedResponse | null>
  set(path: string, value: CachedResponse): Promise<void>
}

export interface TcgdexClientOptions {
  fetch: typeof fetch
  cache: ResponseCache
  now: () => Date
  sleep: (ms: number) => Promise<void>
  delayMs?: number
  concurrency?: number
  maxRequests?: number
  maxConsecutiveFailures?: number
  progressEvery?: number
  onProgress?: (stats: ClientStats) => void
  refresh?: (path: string) => boolean
}

export type FetchOutcome =
  | { ok: true; retrievedAt: string; body: unknown; fromCache: boolean; afterFailedRefresh?: true }
  | { ok: false; status: number | null; reason: 'not_found' | 'http_error' }

export interface ClientStats {
  requests: number
  cacheHits: number
  servedFromCacheAfterFailedRefresh: number
}

export interface TcgdexClient {
  get(path: string): Promise<FetchOutcome>
  getMany(paths: string[]): Promise<Map<string, FetchOutcome>>
  stats(): ClientStats
}

export class TcgdexRateLimitError extends Error {
  constructor(path: string) {
    super(`TCGdex answered HTTP 429 (rate limited) for ${path} after ${MAX_ATTEMPTS} attempts. Stopping the run. Wait a while, then run the same command again with a larger --delay-ms (for example --delay-ms 1000); cached responses are kept, so the rerun resumes.`)
    this.name = 'TcgdexRateLimitError'
  }
}

export class TcgdexConsecutiveFailureError extends Error {
  constructor(count: number) {
    super(`${count} requests in a row failed after their retries. TCGdex looks unavailable, so the run was stopped instead of continuing to send requests. Nothing was lost: a rerun resumes from the cache once the service is back. If it keeps failing, try a larger --delay-ms.`)
    this.name = 'TcgdexConsecutiveFailureError'
  }
}

export class TcgdexRequestCapError extends Error {
  constructor(cap: number) {
    super(`Request cap of ${cap} network requests reached. Stopping the run; cached responses are kept, run again to continue.`)
    this.name = 'TcgdexRequestCapError'
  }
}

type Attempt =
  | { kind: 'ok'; body: unknown }
  | { kind: 'not_found' }
  | { kind: 'final'; status: number | null }
  | { kind: 'retry'; status: number | null; retryAfterMs: number }

function retryAfterMsOf(res: Response): number {
  const seconds = Number(res.headers.get('Retry-After'))
  if (!Number.isFinite(seconds) || seconds <= 0) return 0
  return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS)
}

export function createTcgdexClient(opts: TcgdexClientOptions): TcgdexClient {
  const delayMs = opts.delayMs ?? DEFAULT_DELAY_MS
  const concurrency = Math.max(1, opts.concurrency ?? DEFAULT_CONCURRENCY)
  const maxRequests = opts.maxRequests ?? DEFAULT_MAX_REQUESTS
  let requests = 0
  let cacheHits = 0
  let staleServed = 0
  let consecutiveFailures = 0
  const maxConsecutiveFailures = opts.maxConsecutiveFailures ?? MAX_CONSECUTIVE_FAILURES
  const progressEvery = opts.progressEvery ?? DEFAULT_PROGRESS_EVERY
  let started = false
  let gate: Promise<void> = Promise.resolve()
  let fatal: Error | null = null

  function currentStats(): ClientStats {
    return { requests, cacheHits, servedFromCacheAfterFailedRefresh: staleServed }
  }

  async function waitForTurn(): Promise<void> {
    const previous = gate
    let release: () => void = () => {}
    gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous
    if (started) await opts.sleep(delayMs)
    started = true
    release()
  }

  async function attempt(url: string): Promise<Attempt> {
    await waitForTurn()
    if (fatal) throw fatal
    if (requests >= maxRequests) {
      fatal = new TcgdexRequestCapError(maxRequests)
      throw fatal
    }
    requests += 1
    if (opts.onProgress && requests % progressEvery === 0) opts.onProgress(currentStats())
    let res: Response
    try {
      res = await opts.fetch(url, { headers: REQUEST_HEADERS })
    } catch {
      return { kind: 'retry', status: null, retryAfterMs: 0 }
    }
    if (res.status === 404) return { kind: 'not_found' }
    if (res.status === 429) return { kind: 'retry', status: 429, retryAfterMs: retryAfterMsOf(res) }
    if (res.status >= 500) return { kind: 'retry', status: res.status, retryAfterMs: retryAfterMsOf(res) }
    if (!res.ok) return { kind: 'final', status: res.status }
    try {
      return { kind: 'ok', body: await res.json() }
    } catch {
      return { kind: 'final', status: res.status }
    }
  }

  async function fetchWithRetries(path: string): Promise<FetchOutcome> {
    const url = `${TCGDEX_API_BASE}${path}`
    let last: Attempt = { kind: 'final', status: null }
    for (let n = 1; n <= MAX_ATTEMPTS; n += 1) {
      last = await attempt(url)
      if (last.kind !== 'retry') break
      if (n < MAX_ATTEMPTS) await opts.sleep(Math.max(last.retryAfterMs, delayMs * 2 ** n))
    }
    if (last.kind === 'ok' || last.kind === 'not_found') consecutiveFailures = 0
    if (last.kind === 'ok') {
      const retrievedAt = opts.now().toISOString()
      await opts.cache.set(path, { retrievedAt, body: last.body })
      return { ok: true, retrievedAt, body: last.body, fromCache: false }
    }
    if (last.kind === 'not_found') return { ok: false, status: 404, reason: 'not_found' }
    if (last.kind === 'retry' && last.status === 429) {
      fatal = new TcgdexRateLimitError(path)
      throw fatal
    }
    consecutiveFailures += 1
    if (consecutiveFailures >= maxConsecutiveFailures) {
      fatal = new TcgdexConsecutiveFailureError(consecutiveFailures)
      throw fatal
    }
    return { ok: false, status: last.kind === 'final' || last.kind === 'retry' ? last.status : null, reason: 'http_error' }
  }

  async function get(path: string): Promise<FetchOutcome> {
    if (fatal) throw fatal
    const refreshing = opts.refresh?.(path) === true
    const cached = await opts.cache.get(path)
    if (cached && !refreshing) {
      cacheHits += 1
      return { ok: true, retrievedAt: cached.retrievedAt, body: cached.body, fromCache: true }
    }
    const outcome = await fetchWithRetries(path)
    if (!outcome.ok && outcome.reason === 'http_error' && cached) {
      staleServed += 1
      return { ok: true, retrievedAt: cached.retrievedAt, body: cached.body, fromCache: true, afterFailedRefresh: true }
    }
    return outcome
  }

  async function getMany(paths: string[]): Promise<Map<string, FetchOutcome>> {
    const results = new Map<string, FetchOutcome>()
    const unique = [...new Set(paths)]
    let next = 0
    let failed = false
    async function worker(): Promise<void> {
      while (!failed && next < unique.length) {
        const path = unique[next]
        next += 1
        try {
          results.set(path, await get(path))
        } catch (error) {
          failed = true
          throw error
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, worker))
    return new Map(unique.map((path) => [path, results.get(path) as FetchOutcome]))
  }

  return { get, getMany, stats: currentStats }
}
