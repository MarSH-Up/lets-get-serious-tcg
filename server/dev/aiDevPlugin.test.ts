import { describe, expect, it, vi } from 'vitest'
import { ReviewResponseSchema, StatusResponseSchema } from '../../shared/ai/protocol.ts'
import { DATABASE_CLAIM_VERIFIED } from '../ai/auth.ts'
import { fixtureCardSource } from '../ai/testing/cardFixture.ts'
import { aiDevMock, createDevMockHandlers, DEV_MOCK_TOKEN, devMockAllowed } from './aiDevPlugin.ts'

const ALLOWED = { command: 'serve', mode: 'development', isProduction: false, env: { AI_DEV_MOCK: 'true' } }

const fact = { value: null, certainty: 'unknown', rule: null } as const
const game = {
  parserVersion: 2,
  context: {
    gameId: 'g1',
    seriesId: 's1',
    gameNumber: 1,
    bestOf: 1,
    sessionType: 'testing',
    date: '2026-11-29',
    format: 'standard',
    myDeck: { deckId: 'd1', deckVersionId: 'dv1', archetypeId: null, name: 'Testmon Box', versionLabel: 'v1' },
    opponent: { archetypeId: null, name: 'Other Deck', confidence: 'likely' },
    testingPlanId: null,
    recorded: { result: 'win', firstOrSecond: 'first' },
  },
  deckList: [{ name: 'Testmon', setCode: null, number: null, quantity: 4 }],
  events: [
    {
      id: 'e1',
      parentId: null,
      turn: 1,
      turnPlayer: 'me',
      actor: 'me',
      type: 'turn_start',
      cards: [],
      count: null,
      text: "Player's Turn",
      certainty: 'observed',
      inferredFrom: null,
    },
  ],
  facts: {
    firstOrSecond: fact,
    result: fact,
    endReason: fact,
    turnCount: fact,
    prizesTakenMe: fact,
    prizesTakenOpponent: fact,
    openingHand: fact,
    mulligansMe: fact,
    mulligansOpponent: fact,
  },
  hiddenInformation: [],
  stats: { lines: 1, observed: 1, inferred: 0, unknown: 0, removed: 0, truncated: false },
}

function post(body: unknown, token = DEV_MOCK_TOKEN): Request {
  return new Request('http://localhost:5173/api/ai/review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Origin: 'http://localhost:5173' },
    body: JSON.stringify(body),
  })
}

describe('dev mock fence', () => {
  it('runs only on a development serve with AI_DEV_MOCK=true and no Vercel or production marker', () => {
    expect(devMockAllowed(ALLOWED)).toBe(true)
    expect(devMockAllowed({ ...ALLOWED, command: 'build' })).toBe(false)
    expect(devMockAllowed({ ...ALLOWED, mode: 'production' })).toBe(false)
    expect(devMockAllowed({ ...ALLOWED, isProduction: true })).toBe(false)
    expect(devMockAllowed({ ...ALLOWED, env: {} })).toBe(false)
    expect(devMockAllowed({ ...ALLOWED, env: { AI_DEV_MOCK: '1' } })).toBe(false)
    expect(devMockAllowed({ ...ALLOWED, env: { AI_DEV_MOCK: 'true', VERCEL: '1' } })).toBe(false)
    expect(devMockAllowed({ ...ALLOWED, env: { AI_DEV_MOCK: 'true', VERCEL_ENV: 'preview' } })).toBe(false)
    expect(devMockAllowed({ ...ALLOWED, env: { AI_DEV_MOCK: 'true', NODE_ENV: 'production' } })).toBe(false)
  })

  it('the plugin applies to serve only and mounts nothing when the fence is closed', () => {
    const plugin = aiDevMock()
    expect(plugin.apply).toBe('serve')
    const use = vi.fn()
    const server = { config: { command: 'serve', mode: 'production', isProduction: true, logger: { info: vi.fn() } }, middlewares: { use } }
    const hook = plugin.configureServer
    if (typeof hook !== 'function') throw new Error('configureServer is a function')
    hook.call({} as never, server as never)
    expect(use).not.toHaveBeenCalled()
  })
})

describe('dev mock handlers', () => {
  it('runs a full review while DATABASE_CLAIM_VERIFIED is false', async () => {
    expect(DATABASE_CLAIM_VERIFIED).toBe(false)
    const { review, status } = createDevMockHandlers({ cards: async () => fixtureCardSource() })

    const statusBody = StatusResponseSchema.parse(
      await (await status(new Request('http://localhost:5173/api/ai/status', { headers: { Authorization: `Bearer ${DEV_MOCK_TOKEN}` } }))).json(),
    )
    expect(statusBody).toMatchObject({ enabled: true, configured: true, devMock: true, access: 'allowed' })

    const first = ReviewResponseSchema.parse(
      await (await review(post({ kind: 'start', tier: 'quick', game, client: { appVersion: 'dev', consentVersion: 1 } }))).json(),
    )
    if (first.status !== 'tool_calls') throw new Error('expected tool_calls')
    expect(first.calls.map((c) => c.name)).toEqual(['get_my_matches'])
    expect(first.serverCalls).toEqual([{ name: 'get_card', status: expect.any(String) }])

    const result = {
      ok: true,
      tool: 'get_my_matches',
      data: {
        record: { wins: 1, losses: 0, ties: 0, n: 1, notFinalized: 0, inconsistent: 0, legacyAssumed: 0 },
        winRate: { rate: 1, low: 0.2, high: 1 },
        tieRate: 0,
        series: [],
      },
      provenance: { source: 'personal_db', asOf: '2026-11-29T10:00:00.000Z', description: 'Dev.', methodology: 'dev' },
      coverage: { numerator: 1, denominator: 1, unit: 'match', provisional: false, exclusions: {}, note: null },
      truncated: false,
    }
    const done = ReviewResponseSchema.parse(
      await (await review(post({ kind: 'continue', state: first.state, toolResults: [{ callId: first.calls[0].callId, result }] }))).json(),
    )
    if (done.status !== 'completed') throw new Error('expected completed')
    expect(done.review.findings.map((f) => f.evidence[0].ref)).toEqual(['e1', 'call_dev_matches'])
    expect(done.meta.model).toBe('dev-mock-quick')
  })

  it('refuses any token other than the dev mock token', async () => {
    const { review } = createDevMockHandlers({ cards: async () => fixtureCardSource() })
    const response = await review(post({ kind: 'start', tier: 'quick', game, client: { appVersion: 'dev', consentVersion: 1 } }, 'test-token'))
    expect(response.status).toBe(401)
  })
})
