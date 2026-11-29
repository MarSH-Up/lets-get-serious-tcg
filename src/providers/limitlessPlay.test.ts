import { describe, expect, it, vi } from 'vitest'
import tournamentsFixture from './__fixtures__/tournaments.json'
import detailsFixture from './__fixtures__/details.json'
import standingsFixture from './__fixtures__/standings.json'
import pairingsFixture from './__fixtures__/pairings.json'
import {
  InvalidPayloadError,
  ProviderHttpError,
  ProviderNetworkError,
  RateLimitedError,
  createLimitlessPlayProvider,
} from './limitlessPlay'

const TOURNAMENT_ID = '6b09cc81ada8eea1c94d4083'
const NOW = new Date('2026-11-29T12:00:00.000Z')

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

function setup(respond: () => Response | Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(async () => respond())
  const provider = createLimitlessPlayProvider({ fetch: fetchMock, now: () => NOW })
  return { fetchMock, provider }
}

describe('limitless play provider', () => {
  it('discovery URL', async () => {
    const { fetchMock, provider } = setup(() => jsonResponse(tournamentsFixture))
    const list = await provider.listTournaments({ page: 2, limit: 5 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://play.limitlesstcg.com/api/tournaments?game=PTCG&format=STANDARD&limit=5&page=2',
    )
    expect(list).toHaveLength(5)
    expect(list[0].provenance.sourceUrl).toBe(
      `https://play.limitlesstcg.com/tournament/${TOURNAMENT_ID}`,
    )
    expect(list[0].provenance.fetchedAt).toBe(NOW.toISOString())
  })

  it('discovery defaults to page 1 and the discovery page size, ignoring since', async () => {
    const { fetchMock, provider } = setup(() => jsonResponse(tournamentsFixture))
    await provider.listTournaments({ since: '2026-01-01' })
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://play.limitlesstcg.com/api/tournaments?game=PTCG&format=STANDARD&limit=500&page=1',
    )
  })

  it('only an Accept header is sent', async () => {
    const { fetchMock, provider } = setup(() => jsonResponse(standingsFixture))
    await provider.getStandings(TOURNAMENT_ID)
    expect(fetchMock.mock.calls[0][1]).toEqual({ headers: { Accept: 'application/json' } })
  })

  describe('details mapping', () => {
    it('maps the fixture', async () => {
      const { fetchMock, provider } = setup(() => jsonResponse(detailsFixture))
      const details = await provider.getDetails(TOURNAMENT_ID)
      expect(fetchMock.mock.calls[0][0]).toBe(
        `https://play.limitlesstcg.com/api/tournaments/${TOURNAMENT_ID}/details`,
      )
      expect(details.classification.setting).toBe('online')
      expect(details.classification.official).toBe('no')
      expect(details.classification.status).toBe('unknown')
      expect(details.phases[0].mode).toBe('BO1')
      expect(details.organizerName).toBe('Shiny Eevee Tourneys')
      expect(details.hasDecklists).toBe(true)
    })

    it('maps isOnline false to in_person and absent to unknown', async () => {
      const inPerson = setup(() => jsonResponse({ ...detailsFixture, isOnline: false }))
      expect((await inPerson.provider.getDetails(TOURNAMENT_ID)).classification.setting).toBe(
        'in_person',
      )
      const { isOnline: _removed, ...withoutFlag } = detailsFixture
      void _removed
      const unknown = setup(() => jsonResponse(withoutFlag))
      expect((await unknown.provider.getDetails(TOURNAMENT_ID)).classification.setting).toBe(
        'unknown',
      )
    })
  })

  it('standings keep decklists', async () => {
    const { fetchMock, provider } = setup(() => jsonResponse(standingsFixture))
    const standings = await provider.getStandings(TOURNAMENT_ID)
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://play.limitlesstcg.com/api/tournaments/${TOURNAMENT_ID}/standings`,
    )
    expect(standings).toHaveLength(10)
    const first = standings.find((s) => s.player === 'player-01')
    expect(first?.decklist?.length).toBeGreaterThan(0)
    expect(first?.archetype?.externalId).toBe('talonflame-dusknoir')
  })

  it('pairings outcomes', async () => {
    const { fetchMock, provider } = setup(() => jsonResponse(pairingsFixture))
    const pairings = await provider.getPairings(TOURNAMENT_ID)
    expect(fetchMock.mock.calls[0][0]).toBe(
      `https://play.limitlesstcg.com/api/tournaments/${TOURNAMENT_ID}/pairings`,
    )
    expect(pairings).toHaveLength(18)
    const count = (outcome: string) => pairings.filter((p) => p.outcome === outcome).length
    expect(count('bye')).toBe(4)
    expect(count('tie')).toBe(1)
    expect(count('doubleLoss')).toBe(1)
  })

  describe('errors', () => {
    it('429 throws RateLimitedError', async () => {
      const { provider } = setup(() => jsonResponse({}, 429))
      const error = await provider.getStandings(TOURNAMENT_ID).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(RateLimitedError)
      expect(error).toBeInstanceOf(ProviderHttpError)
      expect((error as RateLimitedError).status).toBe(429)
    })

    it('503 throws ProviderHttpError with status and endpoint', async () => {
      const { provider } = setup(() => jsonResponse({}, 503))
      const error = await provider.getStandings(TOURNAMENT_ID).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ProviderHttpError)
      expect(error).not.toBeInstanceOf(RateLimitedError)
      expect(error).toMatchObject({ status: 503, endpoint: 'standings' })
    })

    it('rejected fetch throws ProviderNetworkError', async () => {
      const { provider } = setup(() => Promise.reject(new TypeError('Failed to fetch')))
      const error = await provider.getPairings(TOURNAMENT_ID).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ProviderNetworkError)
      expect(error).toMatchObject({ endpoint: 'pairings' })
    })

    it('malformed standings throw InvalidPayloadError naming standings', async () => {
      const { provider } = setup(() => jsonResponse([{ player: 'player-01' }]))
      const error = await provider.getStandings(TOURNAMENT_ID).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(InvalidPayloadError)
      expect(error).toMatchObject({ endpoint: 'standings' })
      expect((error as InvalidPayloadError).issues.length).toBeGreaterThan(0)
    })

    it('non-JSON body throws InvalidPayloadError', async () => {
      const { provider } = setup(() => new Response('<html>oops</html>', { status: 200 }))
      const error = await provider.listTournaments({}).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(InvalidPayloadError)
      expect(error).toMatchObject({ endpoint: 'discovery' })
    })

    it('a network drop while reading the body throws ProviderNetworkError, not InvalidPayloadError', async () => {
      const dropped = new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('[{"id":'))
            controller.error(new TypeError('network error'))
          },
        }),
        { status: 200 },
      )
      const { provider } = setup(() => dropped)
      const error = await provider.getStandings(TOURNAMENT_ID).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(ProviderNetworkError)
      expect(error).toMatchObject({ endpoint: 'standings' })
    })
  })

  it('capabilities and status', () => {
    const { provider } = setup(() => jsonResponse([]))
    expect(provider.id).toBe('limitless-play')
    expect(provider.status()).toBe('ready')
    expect(provider.capabilities).toEqual({
      discovery: true,
      details: true,
      standings: true,
      pairings: true,
      decklists: true,
      official: false,
      aggregateMeta: false,
      aggregateMatchups: false,
    })
  })
})
