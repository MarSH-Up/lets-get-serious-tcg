import { describe, expect, it, vi } from 'vitest'
import { StatusResponseSchema } from '../../shared/ai/protocol.ts'
import type { AiStatus } from '../../shared/ai/protocol.ts'
import { readAiEnv } from './env.ts'
import { createStatusHandler, STATUS_ACCESS_CHECKS_PER_MINUTE } from './statusHandler.ts'
import type { StatusDeps } from './statusHandler.ts'
import { EMPTY_CARD_SOURCE } from './cardKnowledge.ts'
import { fixtureCardSource } from './testing/cardFixture.ts'
import { mockTokenValidator } from './testing/mockTokenValidator.ts'

const URL_STATUS = 'https://lgs.test/api/ai/status'
const T0 = Date.UTC(2026, 10, 29, 10, 0, 0)
const ENV = {
  AI_REVIEW_ENABLED: 'true',
  OPENAI_API_KEY: 'test-key',
  OPENAI_MODEL_QUICK: 'quick-model',
  OPENAI_MODEL_DEEP: 'deep-model',
  DEXIE_CLOUD_URL: 'https://db.example.test',
  LGS_AI_ALLOWED_USERS: 'allowed-user,second-allowed-user',
  AI_MAX_INPUT_BYTES: '200000',
}
const TOKENS = { 'test-token': { sub: 'allowed-user' }, 'test-token-other': { sub: 'someone-else' } }

function setup(overrides: Partial<StatusDeps> & { envVars?: Record<string, string | undefined> } = {}) {
  const cards = vi.fn(async () => fixtureCardSource())
  const validate = vi.fn(mockTokenValidator(TOKENS).validate)
  const deps: StatusDeps = {
    env: readAiEnv(overrides.envVars ?? ENV),
    validator: { validate },
    now: () => T0,
    cards,
    signInVerified: true,
    ...overrides,
  }
  return { handler: createStatusHandler(deps), cards, validate }
}

async function status(handler: (r: Request) => Promise<Response>, token?: string): Promise<{ body: AiStatus; text: string }> {
  const headers: Record<string, string> = token === undefined ? {} : { Authorization: `Bearer ${token}` }
  const response = await handler(new Request(URL_STATUS, { headers }))
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  const text = await response.text()
  return { body: StatusResponseSchema.parse(JSON.parse(text)), text }
}

describe('status endpoint', () => {
  it('GET only', async () => {
    const { handler } = setup()
    const response = await handler(new Request(URL_STATUS, { method: 'POST', body: '{}' }))
    expect(response.status).toBe(405)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('disabled env: enabled false, tiers and cardDataVersion null, no access check, cards never loaded', async () => {
    const { handler, cards, validate } = setup({ envVars: { ...ENV, AI_REVIEW_ENABLED: 'false' } })
    const { body } = await status(handler, 'test-token')
    expect(body).toMatchObject({
      enabled: false,
      configured: true,
      access: 'unknown',
      accessReason: null,
      promptVersion: null,
      cardDataVersion: null,
      tiers: { quick: null, deep: null },
    })
    expect(cards).not.toHaveBeenCalled()
    expect(validate).not.toHaveBeenCalled()
  })

  it('not configured: configured false and nothing else', async () => {
    const { handler, cards } = setup({ envVars: { ...ENV, OPENAI_API_KEY: undefined } })
    const { body } = await status(handler, 'test-token')
    expect(body).toMatchObject({ enabled: true, configured: false, access: 'unknown', tiers: { quick: null, deep: null }, cardDataVersion: null })
    expect(cards).not.toHaveBeenCalled()
  })

  it('ready without token: access unknown and cardDataVersion fixture-1', async () => {
    const { handler, validate } = setup()
    const { body } = await status(handler)
    expect(body).toMatchObject({
      protocol: 1,
      enabled: true,
      configured: true,
      devMock: false,
      access: 'unknown',
      accessReason: null,
      promptVersion: 'm6-1',
      cardDataVersion: 'fixture-1',
      tiers: { quick: 'quick-model', deep: 'deep-model' },
      limits: { maxInputBytes: 200_000, maxToolRounds: 4, maxToolCalls: 12, maxFindings: 8 },
    })
    expect(validate).not.toHaveBeenCalled()
  })

  it('cardDataVersion follows the card source, so a transient failure is not kept by the status endpoint', async () => {
    const answers = [EMPTY_CARD_SOURCE, fixtureCardSource()]
    const { handler } = setup({ cards: async () => answers.shift() ?? fixtureCardSource() })
    expect((await status(handler)).body.cardDataVersion).toBe('none')
    expect((await status(handler)).body.cardDataVersion).toBe('fixture-1')
  })

  it('allowlisted token: allowed', async () => {
    const { handler } = setup()
    const { body } = await status(handler, 'test-token')
    expect(body.access).toBe('allowed')
    expect(body.accessReason).toBeNull()
  })

  it('other user: denied not_allowlisted', async () => {
    const { handler } = setup()
    const { body } = await status(handler, 'test-token-other')
    expect(body).toMatchObject({ access: 'denied', accessReason: 'not_allowlisted' })
    const unknown = await status(handler, 'not-a-known-token')
    expect(unknown.body).toMatchObject({ access: 'denied', accessReason: 'invalid_token' })
  })

  it('an unreachable sign-in check is auth_unavailable, distinct from invalid_token', async () => {
    const { handler } = setup({ validator: mockTokenValidator({ 'test-token': 'unavailable' }) })
    const { body } = await status(handler, 'test-token')
    expect(body).toMatchObject({ access: 'denied', accessReason: 'auth_unavailable' })
  })

  it('token checks are rate limited per instance; over the limit the access stays unknown', async () => {
    let now = T0
    const { handler, validate } = setup({ now: () => now })
    for (let i = 0; i < STATUS_ACCESS_CHECKS_PER_MINUTE; i += 1) expect((await status(handler, 'test-token')).body.access).toBe('allowed')
    const limited = await status(handler, 'test-token')
    expect(limited.body).toMatchObject({ access: 'unknown', accessReason: null })
    expect(validate).toHaveBeenCalledTimes(STATUS_ACCESS_CHECKS_PER_MINUTE)
    now += 60_000
    expect((await status(handler, 'test-token')).body.access).toBe('allowed')
  })

  it('sign-in verification pending: unavailable, with the pending signature, no access check, no card read', async () => {
    const { handler, cards, validate } = setup({ signInVerified: undefined })
    const { body } = await status(handler, 'test-token')
    expect(body).toMatchObject({
      enabled: true,
      configured: false,
      access: 'denied',
      accessReason: 'verification_pending',
      promptVersion: null,
      cardDataVersion: null,
      tiers: { quick: null, deep: null },
    })
    expect(validate).not.toHaveBeenCalled()
    expect(cards).not.toHaveBeenCalled()
  })

  it('body matches StatusResponseSchema and contains none of: allowlist entries, database URL, key', async () => {
    for (const envVars of [ENV, { ...ENV, AI_REVIEW_ENABLED: 'false' }, { ...ENV, LGS_AI_ALLOWED_USERS: '' }]) {
      const { handler } = setup({ envVars })
      for (const token of [undefined, 'test-token', 'test-token-other']) {
        const { text } = await status(handler, token)
        for (const secret of ['allowed-user', 'someone-else', 'db.example.test', 'test-key', 'test-token', 'LGS_AI_ALLOWED_USERS', 'OPENAI']) {
          expect(text).not.toContain(secret)
        }
      }
    }
  })

  it('devMock is false unless passed', async () => {
    expect((await status(setup().handler)).body.devMock).toBe(false)
    expect((await status(setup({ devMock: true }).handler)).body.devMock).toBe(true)
  })
})
