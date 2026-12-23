import { DISCOVERY_PAGE_SIZE, DISCOVERY_QUERY, LIMITLESS_API_URL } from '@/meta/limits'
import type { SyncEndpoint } from '@/meta/types'
import type { ZodType } from 'zod'
import {
  LpDetails,
  LpPairings,
  LpStandings,
  LpTournamentList,
  toPairings,
  toStandings,
  toTournamentDetails,
  toTournamentSummary,
} from './limitlessPlay.schemas'
import type { CompetitiveDataProvider } from './types'

export class ProviderHttpError extends Error {
  readonly status: number
  readonly endpoint: SyncEndpoint

  constructor(status: number, endpoint: SyncEndpoint) {
    super(`Limitless Play ${endpoint} request failed with status ${status}`)
    this.status = status
    this.endpoint = endpoint
    this.name = 'ProviderHttpError'
  }
}

export class RateLimitedError extends ProviderHttpError {
  constructor(endpoint: SyncEndpoint) {
    super(429, endpoint)
    this.name = 'RateLimitedError'
  }
}

export class InvalidPayloadError extends Error {
  readonly endpoint: SyncEndpoint
  readonly issues: string

  constructor(endpoint: SyncEndpoint, issues: string) {
    super(`Limitless Play ${endpoint} returned an invalid payload: ${issues}`)
    this.endpoint = endpoint
    this.issues = issues
    this.name = 'InvalidPayloadError'
  }
}

export class ProviderNetworkError extends Error {
  readonly endpoint: SyncEndpoint

  constructor(endpoint: SyncEndpoint) {
    super(`Limitless Play ${endpoint} request could not reach the network`)
    this.endpoint = endpoint
    this.name = 'ProviderNetworkError'
  }
}

export interface LimitlessPlayOptions {
  fetch?: typeof fetch
  baseUrl?: string
  now?: () => Date
}

export type LimitlessPlayProvider = Required<
  Pick<CompetitiveDataProvider, 'listTournaments' | 'getDetails' | 'getStandings' | 'getPairings'>
> &
  CompetitiveDataProvider

const MAX_ISSUES_SHOWN = 3

/** Invalid JSON is permanent; any other failure while reading the body (a dropped connection) is a network error. */
async function readJson(response: Response, endpoint: SyncEndpoint): Promise<unknown> {
  try {
    return await response.json()
  } catch (err) {
    if (err instanceof SyntaxError) throw new InvalidPayloadError(endpoint, 'response body is not valid JSON')
    throw new ProviderNetworkError(endpoint)
  }
}

function summarizeIssues(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues
    .slice(0, MAX_ISSUES_SHOWN)
    .map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
    .join('; ')
}

export function createLimitlessPlayProvider(opts: LimitlessPlayOptions = {}): LimitlessPlayProvider {
  const baseUrl = opts.baseUrl ?? LIMITLESS_API_URL
  const now = opts.now ?? (() => new Date())
  const doFetch = opts.fetch ?? ((input, init) => fetch(input, init))

  async function request<T>(url: string, endpoint: SyncEndpoint, schema: ZodType<T>): Promise<T> {
    let response: Response
    try {
      response = await doFetch(url, { headers: { Accept: 'application/json' } })
    } catch {
      throw new ProviderNetworkError(endpoint)
    }
    if (response.status === 429) throw new RateLimitedError(endpoint)
    if (!response.ok) throw new ProviderHttpError(response.status, endpoint)
    const parsed = schema.safeParse(await readJson(response, endpoint))
    if (!parsed.success) throw new InvalidPayloadError(endpoint, summarizeIssues(parsed.error))
    return parsed.data
  }

  const tournamentUrl = (id: string, endpoint: SyncEndpoint) =>
    `${baseUrl}/tournaments/${encodeURIComponent(id)}/${endpoint}`

  return {
    id: 'limitless-play',
    status: () => 'ready',
    capabilities: {
      discovery: true,
      details: true,
      standings: true,
      pairings: true,
      decklists: true,
      official: false,
      aggregateMeta: false,
      aggregateMatchups: false,
    },
    async listTournaments({ page, limit }) {
      const query = new URLSearchParams({
        ...DISCOVERY_QUERY,
        limit: String(limit ?? DISCOVERY_PAGE_SIZE),
        page: String(page ?? 1),
      })
      const rows = await request(`${baseUrl}/tournaments?${query}`, 'discovery', LpTournamentList)
      const ctx = { fetchedAt: now().toISOString() }
      return rows.map((row) => toTournamentSummary(row, ctx))
    },
    async getDetails(tournamentId) {
      const raw = await request(tournamentUrl(tournamentId, 'details'), 'details', LpDetails)
      return toTournamentDetails(raw, { fetchedAt: now().toISOString() })
    },
    async getStandings(tournamentId) {
      const raw = await request(tournamentUrl(tournamentId, 'standings'), 'standings', LpStandings)
      return toStandings(raw, { fetchedAt: now().toISOString(), tournamentId })
    },
    async getPairings(tournamentId) {
      const raw = await request(tournamentUrl(tournamentId, 'pairings'), 'pairings', LpPairings)
      return toPairings(raw, { fetchedAt: now().toISOString(), tournamentId })
    },
  }
}
