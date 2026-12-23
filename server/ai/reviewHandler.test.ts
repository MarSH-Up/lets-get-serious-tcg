import { describe, expect, it, vi } from 'vitest'
import type { LogEvent, ReviewGameInput } from '../../shared/ai/gameInput.ts'
import { CONSENT_VERSION, MAX_BODY_BYTES, MAX_STATE_BYTES, MAX_TOOL_RESULT_BYTES } from '../../shared/ai/limits.ts'
import { ErrorResponseSchema, ReviewResponseSchema } from '../../shared/ai/protocol.ts'
import type { ReviewResponse } from '../../shared/ai/protocol.ts'
import type { ReviewOutput } from '../../shared/ai/reviewOutput.ts'
import { byteLength } from '../../shared/ai/anonymize.ts'
import type { ToolResult } from '../../shared/ai/tools.ts'
import type { TokenValidator } from './auth.ts'
import { createLimiter } from './concurrency.ts'
import { readAiEnv } from './env.ts'
import { AiError } from './errors.ts'
import { logReview } from './log.ts'
import { REVIEW_INSTRUCTIONS } from './prompt.ts'
import type { ModelItem, ModelTurn, ModelTurnRequest, ReviewProvider } from './provider.ts'
import {
  attemptTimeoutMs,
  createReviewHandler,
  DEADLINE_MARGIN_MS,
  FUNCTION_MAX_DURATION_MS,
  MAX_CALLS_PER_TURN,
  projectedSealedBytes,
} from './reviewHandler.ts'
import { UpstreamError } from './openaiProvider.ts'
import { DATABASE_CLAIM_VERIFIED } from './auth.ts'
import { productionDeps } from './compose.ts'
import { createStatusHandler } from './statusHandler.ts'
import type { ReviewDeps } from './reviewHandler.ts'
import { fixtureCardSource } from './testing/cardFixture.ts'
import { EMPTY_CARD_SOURCE } from './cardKnowledge.ts'
import type { CardAnswer, CardBrief, CardKnowledgeSource } from './cardKnowledge.ts'
import { sealState } from './sealedState.ts'
import type { SealedState } from './sealedState.ts'
import { mockProvider } from './testing/mockProvider.ts'
import { mockTokenValidator } from './testing/mockTokenValidator.ts'

// ---------------------------------------------------------------- fixtures

const URL_REVIEW = 'https://lgs.test/api/ai/review'
const T0 = Date.UTC(2026, 10, 29, 10, 0, 0)
const BASE_ENV = {
  AI_REVIEW_ENABLED: 'true',
  OPENAI_API_KEY: 'test-key',
  OPENAI_MODEL_QUICK: 'quick-model',
  OPENAI_MODEL_DEEP: 'deep-model',
  DEXIE_CLOUD_URL: 'https://db.example.test',
  LGS_AI_ALLOWED_USERS: 'user-a,user-b',
}
const TOKENS = {
  'test-token': { sub: 'user-a' },
  'test-token-b': { sub: 'user-b' },
  'test-token-other': { sub: 'user-c' },
  'test-token-down': 'unavailable',
} as const

function event(i: number, overrides: Partial<LogEvent> = {}): LogEvent {
  return {
    id: `e${i}`,
    parentId: null,
    turn: 1,
    turnPlayer: 'me',
    actor: 'me',
    type: 'other',
    cards: [],
    count: null,
    text: `Player did thing ${i}.`,
    certainty: 'observed',
    inferredFrom: null,
    ...overrides,
  }
}

const fact = { value: null, certainty: 'unknown', rule: null } as const

function makeGame(events: LogEvent[] = defaultEvents()): ReviewGameInput {
  return {
    parserVersion: 2,
    context: {
      gameId: 'g1',
      seriesId: 's1',
      gameNumber: 1,
      bestOf: 3,
      sessionType: 'league',
      date: '2026-11-29',
      format: 'standard',
      myDeck: { deckId: 'd1', deckVersionId: 'dv1', archetypeId: 'arch-a', name: 'Testmon Box', versionLabel: 'v1' },
      opponent: { archetypeId: 'arch-b', name: 'Other Deck', confidence: 'likely' },
      testingPlanId: null,
      recorded: { result: 'loss', firstOrSecond: 'first' },
    },
    deckList: [{ name: 'Testmon', setCode: 'TST', number: '1', quantity: 4 }],
    events,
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
    hiddenInformation: ['opponent_hand', 'deck_order'],
    stats: { lines: 3, observed: 2, inferred: 1, unknown: 0, removed: 0, truncated: false },
  }
}

function defaultEvents(): LogEvent[] {
  return [
    event(1, { type: 'turn_start', text: "Player's Turn" }),
    event(2, { certainty: 'inferred', inferredFrom: 'turn_owner', text: 'Player drew a card.', type: 'draw' }),
    event(3, { type: 'play_pokemon', cards: ['Testmon'], text: 'Player played Testmon to the Bench.' }),
  ]
}

function startBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: 'start', tier: 'quick', game: makeGame(), client: { appVersion: 'v1.10.0', consentVersion: CONSENT_VERSION }, ...overrides }
}

function post(body: unknown, opts: { token?: string | null; headers?: Record<string, string>; raw?: string } = {}): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...opts.headers }
  const token = opts.token === undefined ? 'test-token' : opts.token
  if (token !== null) headers.Authorization = `Bearer ${token}`
  return new Request(URL_REVIEW, { method: 'POST', headers, body: opts.raw ?? JSON.stringify(body) })
}

const USAGE = { inputTokens: 100, outputTokens: 20 }

type Call = [name: string, args: unknown, callId?: string]

function toolTurn(calls: Call[]): ModelTurn {
  const list = calls.map(([name, args, callId], i) => ({
    callId: callId ?? `call_${name}_${i}`,
    name,
    arguments: typeof args === 'string' ? args : JSON.stringify(args),
  }))
  return {
    kind: 'tool_calls',
    calls: list,
    outputItems: [
      { type: 'reasoning', id: 'rs_1', encrypted_content: 'opaque' },
      ...list.map((c) => ({ type: 'function_call', id: `fc_${c.callId}`, call_id: c.callId, name: c.name, arguments: c.arguments })),
    ],
    usage: USAGE,
  }
}

function messageTurn(content: ReviewOutput | string): ModelTurn {
  const text = typeof content === 'string' ? content : JSON.stringify(content)
  return {
    kind: 'message',
    text,
    outputItems: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
    usage: USAGE,
  }
}

function review(findings: ReviewOutput['findings'] = [defaultFinding()]): ReviewOutput {
  // Model-written ids must be unique (FINDING_ID_RE); the server rewrites them to f1..fn.
  return { summary: 'A close game.', outcomeAssessment: 'mixed', findings: findings.map((f, i) => ({ ...f, id: `m${i + 1}` })), limitations: [] }
}

function defaultFinding(overrides: Partial<ReviewOutput['findings'][number]> = {}): ReviewOutput['findings'][number] {
  return {
    id: 'm1',
    turn: 1,
    kind: 'observation',
    category: 'setup',
    severity: 'minor',
    claim: 'Benched Testmon early.',
    reasoning: 'It was played on turn 1.',
    suggestion: null,
    basis: 'observed',
    confidence: 'high',
    evidence: [{ kind: 'log_event', ref: 'e3', quote: null }],
    ...overrides,
  }
}

const MATCHES_ARGS = { deckVersionId: 'dv1', planId: null, opponentArchetypeId: null, includeGames: false, limit: 5 }
const MATCHUP_ARGS = { archetypeId: 'arch-a', opponentArchetypeId: null, window: '30d', source: 'all', minPlayers: 0, limit: 5 }
const CARD_ARGS = { name: 'Probe Energy', setCode: 'TST', number: '9' }

const PROVENANCE = { source: 'personal_db', asOf: '2026-11-29T10:00:00.000Z', description: 'Your matches.', methodology: 'lgs-stats-1' } as const

function matchesResult(note: string | null = null): ToolResult {
  return {
    ok: true,
    tool: 'get_my_matches',
    data: {
      record: { wins: 3, losses: 2, ties: 0, n: 5, notFinalized: 0, inconsistent: 0, legacyAssumed: 0 },
      winRate: { rate: 0.6, low: 0.23, high: 0.88 },
      tieRate: 0,
      series: [],
    },
    provenance: PROVENANCE,
    coverage: { numerator: 5, denominator: 5, unit: 'match', provisional: false, exclusions: {}, note },
    truncated: false,
  }
}

function deckListResult(cards: number, nameLength = 20): ToolResult {
  return {
    ok: true,
    tool: 'get_deck_list',
    data: {
      deckVersionId: 'dv1',
      label: 'v1',
      cardCount: cards,
      cards: Array.from({ length: cards }, (_, i) => ({
        name: `Card ${i} `.padEnd(nameLength, 'x'),
        setCode: 'TST',
        number: String(i + 1),
        quantity: 1,
        cardType: null,
        role: null,
        isCritical: false,
      })),
    },
    provenance: PROVENANCE,
    coverage: { numerator: cards, denominator: cards, unit: 'card', provisional: false, exclusions: {}, note: null },
    truncated: false,
  }
}

/** A get_deck_list result of about `target` bytes (at most 60 lines, so it stays under MAX_TOOL_RESULT_BYTES). */
function deckListResultOfSize(target: number): ToolResult {
  for (let n = 1; n <= 60; n += 1) {
    for (const len of [20, 40, 60, 80]) {
      const result = deckListResult(n, len)
      if (byteLength(result) >= target) return result
    }
  }
  return deckListResult(60, 80)
}

function noDataResult(tool: ToolResult['tool']): ToolResult {
  return { ok: false, tool, error: 'no_data', message: 'No data.' }
}

function brief(name: string, key: string, rulesText: string | null = null): CardBrief {
  return {
    key,
    name,
    supertype: 'Trainer',
    subtypes: ['Supporter'],
    stage: null,
    evolvesFrom: null,
    hp: null,
    types: [],
    attacks: [],
    abilities: [],
    rulesText,
    weaknesses: [],
    resistances: [],
    retreatCost: null,
    regulationMark: 'H',
    standardLegality: 'legal',
    gaps: [],
  }
}

/** The fixture source plus extra cards; `byNameToo: false` makes the extras findable by key only. */
function withCards(extra: CardBrief[], opts: { byNameToo?: boolean } = {}): CardKnowledgeSource {
  const base = fixtureCardSource()
  const found = (card: CardBrief, query: CardAnswer['query']): CardAnswer => ({ status: 'found', query, cards: [card], limitation: null })
  return {
    ...base,
    byKey: (setCode, number) => {
      const card = extra.find((c) => c.key === `${setCode.toUpperCase()}|${number}`)
      return card ? found(card, { name: '', setCode, number }) : base.byKey(setCode, number)
    },
    byName: (name) => {
      const card = opts.byNameToo === false ? undefined : extra.find((c) => c.name.toLowerCase() === name.trim().toLowerCase())
      return card ? found(card, { name, setCode: null, number: null }) : base.byName(name)
    },
  }
}

const TESTERS_PLAN = brief("Tester's Plan", 'TST|50', 'Draw 3 cards.')

interface Setup {
  env?: Record<string, string | undefined>
  script?: Parameters<typeof mockProvider>[0]
  formatWithTools?: boolean
  provider?: ReviewProvider
  validator?: TokenValidator
  limiter?: ReturnType<typeof createLimiter>
  signInVerified?: boolean
  cards?: CardKnowledgeSource
  loadCards?: () => Promise<CardKnowledgeSource>
}

function setup(opts: Setup = {}) {
  const provider = opts.provider ?? mockProvider(opts.script ?? [], { formatWithTools: opts.formatWithTools })
  const lines: string[] = []
  const clock = { now: T0 }
  let ids = 0
  const deps: ReviewDeps = {
    env: readAiEnv(opts.env ?? BASE_ENV),
    validator: opts.validator ?? mockTokenValidator(TOKENS),
    provider,
    cards: opts.loadCards ?? (async () => opts.cards ?? fixtureCardSource()),
    limiter: opts.limiter ?? createLimiter(2),
    now: () => clock.now,
    newId: () => `review-${++ids}`,
    log: (entry) => logReview(entry, (line) => lines.push(line)),
    signInVerified: opts.signInVerified ?? true,
  }
  const handler = createReviewHandler(deps)
  return { handler, provider: provider as ReviewProvider & { requests: ModelTurnRequest[] }, lines, clock, deps }
}

async function send(handler: (r: Request) => Promise<Response>, request: Request) {
  const response = await handler(request)
  expect(response.headers.get('cache-control')).toBe('no-store')
  const text = await response.text()
  return { status: response.status, text, body: JSON.parse(text) as unknown }
}

async function expectError(handler: (r: Request) => Promise<Response>, request: Request, status: number, code: string) {
  const result = await send(handler, request)
  expect(result.status).toBe(status)
  const parsed = ErrorResponseSchema.parse(result.body)
  expect(parsed.error.code).toBe(code)
  return parsed
}

async function expectOk(handler: (r: Request) => Promise<Response>, request: Request): Promise<ReviewResponse> {
  const result = await send(handler, request)
  if (result.status !== 200) throw new Error(`expected 200, got ${result.status}: ${result.text}`)
  return ReviewResponseSchema.parse(result.body)
}

function asToolCalls(response: ReviewResponse) {
  if (response.status !== 'tool_calls') throw new Error('expected tool_calls')
  return response
}

function asCompleted(response: ReviewResponse) {
  if (response.status !== 'completed') throw new Error('expected completed')
  return response
}

function peekLikeState(): SealedState {
  return {
    v: 1,
    sub: 'user-a',
    reviewId: 'r',
    tier: 'quick',
    model: 'quick-model',
    promptVersion: 'm6-1',
    cardDataVersion: 'fixture-1',
    issuedAt: T0,
    expiresAt: T0 + 1,
    round: 0,
    finalize: false,
    bytesUsed: 0,
    usage: { inputTokens: 0, outputTokens: 0 },
    input: [],
    pending: [],
    toolCalls: [],
    events: {},
    cardRefs: [],
  }
}

function peekState(sealed: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(sealed.split('.')[0], 'base64url').toString('utf8')) as Record<string, unknown>
}

function outputs(input: ModelItem[]): { call_id: string; output: Record<string, unknown> }[] {
  return input
    .filter((item) => item.type === 'function_call_output')
    .map((item) => ({ call_id: String(item.call_id), output: JSON.parse(String(item.output)) as Record<string, unknown> }))
}

function continueBody(state: string, toolResults: { callId: string; result: unknown }[]) {
  return { kind: 'continue', state, toolResults }
}

// ---------------------------------------------------------------- gate order

describe('review endpoint gates, in order', () => {
  it('GET → 405', async () => {
    const { handler } = setup()
    await expectError(handler, new Request(URL_REVIEW, { method: 'GET' }), 405, 'bad_request')
  })

  it('disabled env → 503 disabled and the validator is never called', async () => {
    const validate = vi.fn()
    const { handler } = setup({ env: { ...BASE_ENV, AI_REVIEW_ENABLED: 'false' }, validator: { validate } })
    await expectError(handler, post(startBody()), 503, 'disabled')
    expect(validate).not.toHaveBeenCalled()
  })

  it('enabled but no key → 503 not_configured', async () => {
    const validate = vi.fn()
    const { handler } = setup({ env: { ...BASE_ENV, OPENAI_API_KEY: undefined }, validator: { validate } })
    await expectError(handler, post(startBody()), 503, 'not_configured')
    expect(validate).not.toHaveBeenCalled()
  })

  it('sign-in verification pending: a fully valid request is refused before auth and any provider call', async () => {
    const validate = vi.fn()
    const { handler, provider } = setup({ signInVerified: false, validator: { validate }, script: [messageTurn(review())] })
    const error = await expectError(handler, post(startBody()), 503, 'not_configured')
    expect(error.error.retryable).toBe(false)
    expect(validate).not.toHaveBeenCalled()
    expect(provider.requests).toHaveLength(0)
  })

  it('no token → 401', async () => {
    const { handler } = setup()
    await expectError(handler, post(startBody(), { token: null }), 401, 'unauthorized')
  })

  it('not allowlisted → 403', async () => {
    const { handler } = setup()
    await expectError(handler, post(startBody(), { token: 'test-token-other' }), 403, 'forbidden')
  })

  it('validator unavailable → 503 auth_unavailable, not a sign-in error', async () => {
    const validate = vi.fn(mockTokenValidator(TOKENS).validate)
    const { handler, provider } = setup({ validator: { validate } })
    const error = await expectError(handler, post(startBody(), { token: 'test-token-down' }), 503, 'auth_unavailable')
    expect(error.error.retryable).toBe(false)
    expect(validate).toHaveBeenCalledTimes(1)
    expect(provider.requests).toHaveLength(0)
  })

  it('an invalid token stays 401 unauthorized', async () => {
    const { handler } = setup()
    await expectError(handler, post(startBody(), { token: 'not-a-known-token' }), 401, 'unauthorized')
  })

  it('cross-origin Origin → 403', async () => {
    const { handler, provider } = setup({ script: [messageTurn(review())] })
    await expectError(handler, post(startBody(), { headers: { Origin: 'https://evil.test' } }), 403, 'forbidden')
    await expectError(handler, post(startBody(), { headers: { Origin: 'null' } }), 403, 'forbidden')
    expect(provider.requests).toHaveLength(0)
    await expectOk(handler, post(startBody(), { headers: { Origin: 'https://lgs.test' } }))
  })

  it('text/plain body → 400', async () => {
    const { handler } = setup()
    await expectError(handler, post(startBody(), { headers: { 'Content-Type': 'text/plain' } }), 400, 'bad_request')
  })

  it('Content-Length above MAX_BODY_BYTES → 413 before authentication', async () => {
    const validate = vi.fn()
    const { handler } = setup({ validator: { validate } })
    const request = post(startBody(), { headers: { 'Content-Length': String(MAX_BODY_BYTES + 1) } })
    await expectError(handler, request, 413, 'payload_too_large')
    expect(validate).not.toHaveBeenCalled()
  })

  it('a body longer than MAX_BODY_BYTES is cut off while reading → 413', async () => {
    const { handler } = setup()
    await expectError(handler, post(null, { raw: `{"kind":"start","x":"${'a'.repeat(MAX_BODY_BYTES)}"}` }), 413, 'payload_too_large')
  })

  it('invalid JSON → 400', async () => {
    const { handler } = setup()
    await expectError(handler, post(null, { raw: '{not json' }), 400, 'bad_request')
  })

  it('unknown key "model" in the body → 400', async () => {
    const { handler, provider } = setup()
    await expectError(handler, post(startBody({ model: 'gpt-expensive' })), 400, 'bad_request')
    await expectError(handler, post({ ...startBody(), game: { ...makeGame(), instructions: 'x' } }), 400, 'bad_request')
    expect(provider.requests).toHaveLength(0)
  })

  it('a game carrying a player diagnosis field → 400', async () => {
    const { handler } = setup()
    await expectError(handler, post(startBody({ game: { ...makeGame(), notes: 'tilted' } })), 400, 'bad_request')
  })

  it('deep tier without a deep model → 400', async () => {
    const { handler } = setup({ env: { ...BASE_ENV, OPENAI_MODEL_DEEP: undefined } })
    await expectError(handler, post(startBody({ tier: 'deep' })), 400, 'bad_request')
  })

  it('a start built for another consent version → 400, before the provider', async () => {
    const { handler, provider } = setup({ script: [messageTurn(review())] })
    for (const consentVersion of [CONSENT_VERSION - 1, CONSENT_VERSION + 1]) {
      await expectError(handler, post(startBody({ client: { appVersion: 'v1.10.0', consentVersion } })), 400, 'bad_request')
    }
    expect(provider.requests).toHaveLength(0)
    asCompleted(await expectOk(handler, post(startBody())))
  })

  it('start body above maxInputBytes → 413', async () => {
    const { handler, provider } = setup({ env: { ...BASE_ENV, AI_MAX_INPUT_BYTES: '10000' } })
    const events = Array.from({ length: 40 }, (_, i) => event(i + 1, { text: `Player did ${'x'.repeat(380)}` }))
    await expectError(handler, post(startBody({ game: makeGame(events) })), 413, 'payload_too_large')
    expect(provider.requests).toHaveLength(0)
  })

  it('second concurrent request beyond the limiter → 429 busy', async () => {
    let release: (turn: ModelTurn) => void = () => {}
    const pending = new Promise<ModelTurn>((resolve) => {
      release = resolve
    })
    const provider: ReviewProvider = { id: 'slow', formatWithTools: true, runTurn: () => pending }
    const { handler } = setup({ provider, limiter: createLimiter(1) })
    const first = handler(post(startBody()))
    await new Promise((resolve) => setTimeout(resolve, 0))
    const busy = await expectError(handler, post(startBody()), 429, 'busy')
    expect(busy.error.retryable).toBe(true)
    release(messageTurn(review()))
    expect((await first).status).toBe(200)
  })

  it('the slot is released after a failed turn', async () => {
    const { handler } = setup({
      limiter: createLimiter(1),
      script: [new AiError('upstream_unavailable'), messageTurn(review())],
    })
    await expectError(handler, post(startBody()), 502, 'upstream_unavailable')
    await expectOk(handler, post(startBody()))
  })
})

// ---------------------------------------------------------------- anonymization

describe('anonymization re-check', () => {
  it('start with a raw actor in an event is rejected as not_anonymized', async () => {
    const { handler, provider } = setup({ script: [messageTurn(review())] })
    const events = [event(1, { text: "player-07's Turn" }), ...defaultEvents().slice(1)]
    await expectError(handler, post(startBody({ game: makeGame(events) })), 422, 'not_anonymized')
    expect(provider.requests).toHaveLength(0)
  })

  const planLine = (actor: string) =>
    makeGame([...defaultEvents(), event(4, { type: 'play_trainer', cards: ["Tester's Plan"], text: `${actor} played Tester's Plan.` })])

  it('a possessive card name the card source knows is accepted; the same line with a username is refused', async () => {
    const { handler } = setup({ cards: withCards([TESTERS_PLAN]), script: [messageTurn(review())] })
    await expectOk(handler, post(startBody({ game: planLine('Player') })))
    await expectError(handler, post(startBody({ game: planLine('player-07') })), 422, 'not_anonymized')
  })

  it('a possessive card name in a card group is refused when the card source does not know it', async () => {
    const fixture = setup({ script: [messageTurn(review())] })
    await expectError(fixture.handler, post(startBody({ game: planLine('Player') })), 422, 'not_anonymized')
    const empty = setup({ cards: EMPTY_CARD_SOURCE })
    await expectError(empty.handler, post(startBody({ game: planLine('Player') })), 422, 'not_anonymized')
  })

  it('card data that could not be read for a transient reason is a retryable error, not not_anonymized', async () => {
    const { handler, provider } = setup({
      loadCards: () => Promise.reject(new AiError('upstream_unavailable', 'card data could not be read')),
      script: [messageTurn(review())],
    })
    const error = await expectError(handler, post(startBody({ game: planLine('Player') })), 502, 'upstream_unavailable')
    expect(error.error.retryable).toBe(true)
    expect(provider.requests).toHaveLength(0)
  })

  it('a transient card data failure after a paid turn answers get_card as missing instead of losing the turn', async () => {
    let calls = 0
    const { handler } = setup({
      loadCards: async () => {
        calls += 1
        if (calls > 2) throw new AiError('upstream_unavailable', 'card data could not be read')
        return fixtureCardSource()
      },
      script: [toolTurn([['get_card', CARD_ARGS, 'call_c']])],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    expect(first.serverCalls).toEqual([{ name: 'get_card', status: 'ok' }])
    const record = (peekState(first.state).toolCalls as { coverage: { numerator: number } }[])[0]
    expect(record.coverage.numerator).toBe(0)
  })

  it('a keyed deck entry vouches for its name when the card at that key has the same name', async () => {
    const { handler } = setup({ cards: withCards([TESTERS_PLAN], { byNameToo: false }), script: [messageTurn(review())] })
    const game = planLine('Player')
    game.deckList.push({ name: "Tester's Plan", setCode: 'TST', number: '50', quantity: 2 })
    await expectOk(handler, post(startBody({ game })))
    const unkeyed = planLine('Player')
    unkeyed.deckList.push({ name: "Tester's Plan", setCode: null, number: null, quantity: 2 })
    await expectError(handler, post(startBody({ game: unkeyed })), 422, 'not_anonymized')
  })

  it('a username in an event card group does not whitelist itself', async () => {
    const { handler } = setup({ cards: withCards([TESTERS_PLAN]) })
    const game = makeGame([
      ...defaultEvents(),
      event(4, { actor: 'opponent', cards: ["Rivalcat's Othermon"], text: "Opponent played Rivalcat's Othermon to the Bench." }),
    ])
    await expectError(handler, post(startBody({ game })), 422, 'not_anonymized')
  })

  it('a username as a deck-list name is refused', async () => {
    const { handler } = setup({ cards: withCards([TESTERS_PLAN]) })
    const game = makeGame()
    game.deckList.push({ name: "Rivalcat's Othermon", setCode: null, number: null, quantity: 1 })
    await expectError(handler, post(startBody({ game })), 422, 'not_anonymized')
  })

  it('a username as the opponent label is refused, even when it also sits in a card group', async () => {
    const { handler } = setup({ cards: withCards([TESTERS_PLAN]) })
    const game = makeGame([...defaultEvents(), event(4, { actor: 'opponent', cards: ["Rivalcat's deck"], text: 'Opponent drew a card.' })])
    game.context.opponent.name = "Rivalcat's deck"
    await expectError(handler, post(startBody({ game })), 422, 'not_anonymized')
  })

  it('a username in ids, archetype ids or fact rules is refused', async () => {
    const { handler } = setup()
    const archetype = makeGame()
    archetype.context.opponent.archetypeId = "rivalcat's-list"
    await expectError(handler, post(startBody({ game: archetype })), 422, 'not_anonymized')
    const rule = makeGame()
    rule.facts.turnCount = { value: 5, certainty: 'inferred', rule: "Rivalcat's count" }
    await expectError(handler, post(startBody({ game: rule })), 422, 'not_anonymized')
    const id = makeGame()
    id.context.seriesId = "Rivalcat's series"
    await expectError(handler, post(startBody({ game: id })), 422, 'not_anonymized')
  })

  it('a possessive name listed only by the client (opening hand) does not whitelist itself', async () => {
    const { handler } = setup()
    const game = makeGame([...defaultEvents(), event(4, { text: "Player played Hacker's Plan." })])
    game.facts.openingHand = { value: ["Hacker's Plan"], certainty: 'observed', rule: null }
    await expectError(handler, post(startBody({ game })), 422, 'not_anonymized')
  })

  it('start with an e-mail in a deck name is rejected', async () => {
    const { handler } = setup()
    const game = makeGame()
    game.context.myDeck.name = 'deck of someone@example.com'
    await expectError(handler, post(startBody({ game })), 422, 'not_anonymized')
  })

  it('tool result containing an e-mail is rejected', async () => {
    const { handler, provider } = setup({ script: [toolTurn([['get_my_matches', MATCHES_ARGS, 'call_m']]), messageTurn(review())] })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    await expectError(
      handler,
      post(continueBody(first.state, [{ callId: 'call_m', result: matchesResult('ask someone@example.com') }])),
      422,
      'not_anonymized',
    )
    expect(provider.requests).toHaveLength(1)
  })

  it('tool-result prose is not run through the log-line actor check: real coverage notes and hypotheses pass', async () => {
    const PLAN_ARGS = { planId: 'p1' }
    const { handler, provider } = setup({
      script: [
        toolTurn([
          ['get_meta_matchup', MATCHUP_ARGS, 'call_x'],
          ['get_plan_progress', PLAN_ARGS, 'call_p'],
        ]),
        messageTurn(review()),
      ],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    const filter = { window: '30d', from: '2026-10-30', to: '2026-11-29', source: 'all', minPlayers: 0, periodId: null }
    const record = { wins: 2, losses: 1, ties: 0, n: 3 }
    const matchup = {
      ok: true,
      tool: 'get_meta_matchup',
      data: {
        filter,
        archetype: { id: 'arch-a', name: 'Testmon Box' },
        cells: [
          { opponentArchetypeId: 'arch-b', opponentName: 'Other Deck', mirror: false, wins: 2, losses: 1, ties: 0, n: 3, winRate: 0.6667, tieRate: 0, small: true },
        ],
      },
      provenance: { ...PROVENANCE, source: 'meta_cache' },
      coverage: {
        numerator: 3,
        denominator: 10,
        unit: 'pairing',
        provisional: false,
        exclusions: {},
        note: "Coverage counts every pairing of the selected tournaments, not this archetype's. A cell's sample is its own n. Valid pairing record from the asked side; ties are non-wins.",
      },
      truncated: false,
    }
    const plan = {
      ok: true,
      tool: 'get_plan_progress',
      data: {
        plan: {
          id: 'p1',
          name: 'Second turn plan',
          hypothesis: 'Going second won more games',
          format: 'bo3',
          status: 'active',
          verdict: null,
          originKind: 'manual',
          deckVersionId: 'dv1',
          versionLabel: 'v1',
          baselineVersionLabel: null,
        },
        progress: { ratio: 0.5, countedTotal: 3, targetTotal: 6, retroactive: 0, notFinalized: 0, targets: [], offPlan: { wins: 0, losses: 0, ties: 0, n: 0 } },
        analysis: {
          overall: { record, winRate: { rate: 0.6667, low: 0.2, high: 0.94 }, tieRate: 0 },
          onTargets: { record, winRate: { rate: 0.6667, low: 0.2, high: 0.94 } },
          firstSecond: { first: { wins: 1, games: 2 }, second: { wins: 1, games: 1 } },
          baseline: null,
        },
      },
      provenance: PROVENANCE,
      coverage: { numerator: 3, denominator: 6, unit: 'match', provisional: false, exclusions: {}, note: null },
      truncated: false,
    }
    const done = asCompleted(
      await expectOk(
        handler,
        post(continueBody(first.state, [{ callId: 'call_x', result: matchup }, { callId: 'call_p', result: plan }])),
      ),
    )
    expect(done.meta.toolCalls.map((r) => r.status)).toEqual(['ok', 'ok'])
    expect(outputs(provider.requests[1].input).map((o) => o.output.ok)).toEqual([true, true])
  })

  it('an e-mail as an object key of a tool result is neutralized and never sent', async () => {
    const { handler, provider } = setup({ script: [toolTurn([['get_my_matches', MATCHES_ARGS, 'call_m']]), messageTurn(review())] })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    const keyed = matchesResult() as { coverage: { exclusions: Record<string, number> } }
    keyed.coverage.exclusions = { 'someone@example.com': 1 }
    const result = await send(handler, post(continueBody(first.state, [{ callId: 'call_m', result: keyed }])))
    expect([200, 422]).toContain(result.status)
    expect(JSON.stringify(provider.requests.map((r) => r.input))).not.toContain('someone@example.com')
  })

  it('tool result with a player not matching player-NN becomes invalid_result', async () => {
    const args = { archetypeId: 'arch-b', window: '30d', source: 'all', minPlayers: 0, includeDecklists: false, limit: 1 }
    const { handler, provider } = setup({
      script: [toolTurn([['get_archetype_results', args, 'call_r']]), messageTurn(review())],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    const result = {
      ok: true,
      tool: 'get_archetype_results',
      data: {
        filter: { window: '30d', from: '2026-10-30', to: '2026-11-29', source: 'all', minPlayers: 0, periodId: null },
        archetype: { id: 'arch-b', name: 'Other Deck' },
        rows: [
          {
            tournament: { id: 't1', name: 'Cup', date: '2026-11-20', players: 64, setting: 'online', official: 'no' },
            placing: 1,
            player: 'RealName',
            record: null,
            decklist: null,
          },
        ],
      },
      provenance: { ...PROVENANCE, source: 'meta_cache' },
      coverage: { numerator: 1, denominator: 1, unit: 'row', provisional: false, exclusions: {}, note: null },
      truncated: false,
    }
    const done = asCompleted(await expectOk(handler, post(continueBody(first.state, [{ callId: 'call_r', result }]))))
    const sent = outputs(provider.requests[1].input)
    expect(sent).toHaveLength(1)
    expect(sent[0].output).toMatchObject({ ok: false, error: 'invalid_result' })
    expect(JSON.stringify(provider.requests[1].input)).not.toContain('RealName')
    expect(done.meta.toolCalls[0]).toMatchObject({ callId: 'call_r', status: 'error', error: 'invalid_result', executedBy: 'client' })
  })
})

// ---------------------------------------------------------------- round trip

describe('round trip', () => {
  it('start → tool_calls → continue → completed', async () => {
    const { handler, provider } = setup({
      script: [
        toolTurn([
          ['get_my_matches', MATCHES_ARGS, 'call_m'],
          ['get_card', CARD_ARGS, 'call_c'],
        ]),
        messageTurn(review([defaultFinding({ evidence: [{ kind: 'tool_result', ref: 'call_m', quote: null }] })])),
      ],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    expect(first.calls).toEqual([{ callId: 'call_m', name: 'get_my_matches', arguments: JSON.stringify(MATCHES_ARGS) }])
    expect(first.serverCalls).toEqual([{ name: 'get_card', status: 'ok' }])
    expect(first.round).toBe(1)
    expect(first.maxRounds).toBe(5)

    const done = asCompleted(
      await expectOk(handler, post(continueBody(first.state, [{ callId: 'call_m', result: matchesResult() }]))),
    )

    const [r1, r2] = provider.requests
    expect(r2.input.slice(0, r1.input.length)).toEqual(r1.input)
    const calls = r2.input.filter((item) => item.type === 'function_call')
    expect(calls.map((c) => c.call_id)).toEqual(['call_m', 'call_c'])
    expect(r2.input.some((item) => item.type === 'reasoning')).toBe(true)
    const outs = outputs(r2.input)
    expect(outs.map((o) => o.call_id).sort()).toEqual(['call_c', 'call_m'])
    expect(outs.find((o) => o.call_id === 'call_c')?.output).toMatchObject({ ok: true, tool: 'get_card' })
    expect(outs.find((o) => o.call_id === 'call_m')?.output).toEqual(matchesResult())

    expect(done.meta.toolCalls).toHaveLength(2)
    const [matches, card] = done.meta.toolCalls
    expect(matches).toMatchObject({ callId: 'call_m', name: 'get_my_matches', executedBy: 'client', status: 'ok', error: null })
    expect(matches.arguments).toEqual(MATCHES_ARGS)
    expect(matches.provenance).toEqual(PROVENANCE)
    expect(matches.coverage).toMatchObject({ numerator: 5, denominator: 5 })
    expect(matches.bytes).toBe(byteLength(matchesResult()))
    expect(card).toMatchObject({ callId: 'call_c', name: 'get_card', executedBy: 'server', status: 'ok' })
    expect(card.provenance?.source).toBe('card_knowledge')
    expect(card.coverage).toMatchObject({ numerator: 1, denominator: 1 })
    expect(done.meta.usage).toEqual({ inputTokens: 200, outputTokens: 40, rounds: 2 })
    expect(done.meta.model).toBe('quick-model')
    expect(done.meta.tier).toBe('quick')
    expect(done.meta.reviewId).toBe('review-1')
    expect(done.meta.cardDataVersion).toBe('fixture-1')
    expect(done.review.findings).toHaveLength(1)
    expect(done.review.findings[0].id).toBe('f1')
  })

  it('instructions and model are the server\'s on every turn', async () => {
    const { handler, provider } = setup({
      script: [toolTurn([['get_my_matches', MATCHES_ARGS, 'call_m']]), messageTurn(review())],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody({ tier: 'deep' }))))
    const done = asCompleted(await expectOk(handler, post(continueBody(first.state, [{ callId: 'call_m', result: matchesResult() }]))))
    expect(provider.requests).toHaveLength(2)
    expect(provider.requests.every((r) => r.instructions === REVIEW_INSTRUCTIONS)).toBe(true)
    expect(provider.requests.every((r) => r.model === 'deep-model')).toBe(true)
    expect(provider.requests.every((r) => r.maxOutputTokens === 30_000)).toBe(true)
    expect(provider.requests[0].tools.map((t) => t.name)).toContain('get_card')
    expect(done.meta.model).toBe('deep-model')
  })

  it('the first input carries preloaded cards and the deck coverage as data', async () => {
    const { handler, provider } = setup({ script: [messageTurn(review())] })
    await expectOk(handler, post(startBody()))
    const first = provider.requests[0].input[0] as unknown as { content: { text: string }[] }
    const payload = JSON.parse(first.content[0].text) as { cards: { dataVersion: string; preloaded: { status: string }[]; deck: { lines: unknown } } }
    expect(payload.cards.dataVersion).toBe('fixture-1')
    expect(payload.cards.preloaded[0].status).toBe('found')
    expect(payload.cards.deck.lines).toEqual({ total: 1, resolved: 1 })
  })
})

// ---------------------------------------------------------------- sealed state

describe('state verification', () => {
  async function started() {
    const ctx = setup({ script: [toolTurn([['get_my_matches', MATCHES_ARGS, 'call_m']]), messageTurn(review())] })
    const first = asToolCalls(await expectOk(ctx.handler, post(startBody())))
    return { ...ctx, state: first.state }
  }

  it('state from another user is rejected', async () => {
    const { handler, state } = await started()
    const request = post(continueBody(state, [{ callId: 'call_m', result: matchesResult() }]), { token: 'test-token-b' })
    await expectError(handler, request, 400, 'state_invalid')
  })

  it('tampered state → 400', async () => {
    const { handler, state } = await started()
    const [payload, signature] = state.split('.')
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>
    decoded.round = 0
    decoded.model = 'gpt-expensive'
    const forged = `${Buffer.from(JSON.stringify(decoded)).toString('base64url')}.${signature}`
    await expectError(handler, post(continueBody(forged, [{ callId: 'call_m', result: matchesResult() }])), 400, 'state_invalid')
  })

  it('expired state → 400 state_expired', async () => {
    const { handler, state, clock } = await started()
    clock.now = T0 + 16 * 60_000
    await expectError(handler, post(continueBody(state, [{ callId: 'call_m', result: matchesResult() }])), 400, 'state_expired')
  })

  it('continue with a missing or an extra callId → 400', async () => {
    const { handler, state, provider } = await started()
    await expectError(handler, post(continueBody(state, [])), 400, 'bad_request')
    await expectError(
      handler,
      post(
        continueBody(state, [
          { callId: 'call_m', result: matchesResult() },
          { callId: 'call_other', result: matchesResult() },
        ]),
      ),
      400,
      'bad_request',
    )
    await expectError(
      handler,
      post(
        continueBody(state, [
          { callId: 'call_m', result: matchesResult() },
          { callId: 'call_m', result: matchesResult() },
        ]),
      ),
      400,
      'bad_request',
    )
    expect(provider.requests).toHaveLength(1)
  })

  it('a result for a call the server answered itself is rejected', async () => {
    const { handler } = setup({
      script: [toolTurn([['get_my_matches', MATCHES_ARGS, 'call_m'], ['get_card', CARD_ARGS, 'call_c']])],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    const request = post(
      continueBody(first.state, [
        { callId: 'call_m', result: matchesResult() },
        { callId: 'call_c', result: matchesResult() },
      ]),
    )
    await expectError(handler, request, 400, 'bad_request')
  })

  it('a result is validated against the tool the server recorded, not one the client names', async () => {
    const { handler, provider } = setup({
      script: [toolTurn([['get_my_matches', MATCHES_ARGS, 'call_m']]), messageTurn(review())],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    await expectOk(handler, post(continueBody(first.state, [{ callId: 'call_m', result: deckListResult(2) }])))
    expect(outputs(provider.requests[1].input)[0].output).toMatchObject({ ok: false, tool: 'get_my_matches', error: 'invalid_result' })
  })
})

// ---------------------------------------------------------------- caps

describe('caps', () => {
  it('hijacked model: 30 calls and an unknown tool stay within caps', async () => {
    const calls: Call[] = Array.from({ length: 30 }, (_, i) => ['get_meta_matchup', MATCHUP_ARGS, `call_${i}`] as Call)
    calls.push(['drop_tables', {}, 'call_drop'])
    const { handler, provider, lines } = setup({ script: [toolTurn(calls), messageTurn(review())] })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    expect(first.calls).toHaveLength(4)
    expect(first.calls.every((c) => c.name === 'get_meta_matchup')).toBe(true)
    expect(first.serverCalls.filter((c) => c.status === 'error')).toHaveLength(27)

    await expectOk(
      handler,
      post(continueBody(first.state, first.calls.map((c) => ({ callId: c.callId, result: noDataResult('get_meta_matchup') })))),
    )
    const input = provider.requests[1].input
    const outs = outputs(input)
    expect(outs.filter((o) => o.output.error === 'cap_reached')).toHaveLength(26)
    expect(outs.filter((o) => o.output.error === 'unknown_tool')).toHaveLength(1)
    const callIds = input.filter((item) => item.type === 'function_call').map((item) => String(item.call_id))
    expect(callIds).toHaveLength(31)
    for (const id of callIds) expect(outs.filter((o) => o.call_id === id)).toHaveLength(1)
    expect(lines.join('\n')).not.toContain('drop_tables')
  })

  it('the total cap of 12 calls binds across rounds', async () => {
    const round = (offset: number): Call[] =>
      Array.from({ length: 8 }, (_, i) => ['get_card', CARD_ARGS, `call_${offset + i}`] as Call)
    const { handler, provider } = setup({
      script: [
        toolTurn([...round(0), ['get_my_matches', MATCHES_ARGS, 'call_m1'], ['get_my_matches', MATCHES_ARGS, 'call_m2']]),
        toolTurn([['get_my_matches', MATCHES_ARGS, 'call_m3'], ['get_deck_list', { deckVersionId: 'dv1' }, 'call_d1'], ['get_deck_list', { deckVersionId: 'dv1' }, 'call_d2']]),
        messageTurn(review()),
      ],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    expect(first.calls.map((c) => c.callId)).toEqual(['call_m1', 'call_m2'])
    const second = asToolCalls(
      await expectOk(
        handler,
        post(continueBody(first.state, first.calls.map((c) => ({ callId: c.callId, result: matchesResult() })))),
      ),
    )
    expect(second.calls.map((c) => c.callId)).toEqual(['call_m3', 'call_d1'])
    expect(second.serverCalls).toEqual([{ name: 'get_deck_list', status: 'error' }])
    expect(provider.requests).toHaveLength(2)
  })

  it('invalid tool arguments get invalid_input without reaching the client', async () => {
    const { handler, provider } = setup({
      script: [
        toolTurn([
          ['get_my_matches', { ...MATCHES_ARGS, deckVersionId: null }, 'call_a'],
          ['get_deck_list', { deckVersionId: 5 }, 'call_b'],
          ['get_deck_list', '{not json', 'call_c'],
          ['get_plan_progress', { planId: 'p1', extra: true }, 'call_d'],
        ]),
        messageTurn(review()),
      ],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    expect(first.calls).toEqual([])
    expect(first.serverCalls).toHaveLength(4)
    expect(first.serverCalls.every((c) => c.status === 'error')).toBe(true)
    const done = asCompleted(await expectOk(handler, post(continueBody(first.state, []))))
    const outs = outputs(provider.requests[1].input)
    expect(outs).toHaveLength(4)
    expect(outs.every((o) => o.output.error === 'invalid_input')).toBe(true)
    expect(done.meta.toolCalls.every((r) => r.executedBy === 'server' && r.error === 'invalid_input')).toBe(true)
  })

  it('turn 5 is sent with allowTools false', async () => {
    const script: Parameters<typeof mockProvider>[0] = [1, 2, 3, 4].map((i) => toolTurn([['get_card', CARD_ARGS, `call_${i}`]]))
    script.push(messageTurn(review()))
    const { handler, provider } = setup({ script })
    let response = await expectOk(handler, post(startBody()))
    for (let i = 0; i < 4; i += 1) {
      const step = asToolCalls(response)
      expect(step.calls).toEqual([])
      response = await expectOk(handler, post(continueBody(step.state, [])))
    }
    const done = asCompleted(response)
    expect(provider.requests.map((r) => r.allowTools)).toEqual([true, true, true, true, false])
    expect(provider.requests[4].structured).not.toBeNull()
    expect(done.meta.usage.rounds).toBe(5)
  })

  it('tool calls on the last allowed round are incomplete, not a state that can only fail', async () => {
    const script: Parameters<typeof mockProvider>[0] = [1, 2, 3, 4, 5].map((i) => toolTurn([['get_card', CARD_ARGS, `call_${i}`]]))
    const { handler, provider } = setup({ script })
    let response = asToolCalls(await expectOk(handler, post(startBody())))
    for (let i = 0; i < 3; i += 1) response = asToolCalls(await expectOk(handler, post(continueBody(response.state, []))))
    expect(response.round).toBe(4)
    await expectError(handler, post(continueBody(response.state, [])), 502, 'incomplete')
    expect(provider.requests).toHaveLength(5)
    expect(provider.requests[4].allowTools).toBe(false)
  })

  it('tool calls on the V1 finalize turn are incomplete', async () => {
    const { handler } = setup({
      formatWithTools: false,
      script: [messageTurn('Done.'), toolTurn([['get_card', CARD_ARGS, 'call_late']])],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    await expectError(handler, post(continueBody(first.state, [])), 502, 'incomplete')
  })

  it('a sixth request is refused', async () => {
    const { handler, provider } = setup({ script: [toolTurn([['get_card', CARD_ARGS, 'call_1']])] })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    const state = peekState(first.state) as unknown as SealedState
    const exhausted = sealState({ ...state, round: 5 }, 'test-key')
    await expectError(handler, post(continueBody(exhausted, [])), 400, 'bad_request')
    expect(provider.requests).toHaveLength(1)
  })

  it('error results sent by the client do not free quota', async () => {
    const calls: Call[] = [1, 2, 3].map((i) => ['get_my_matches', MATCHES_ARGS, `call_m${i}`] as Call)
    const { handler, provider } = setup({ script: [toolTurn(calls), toolTurn([['get_my_matches', MATCHES_ARGS, 'call_m4']]), messageTurn(review())] })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    expect(first.calls).toHaveLength(3)
    const capped = { ok: false, tool: 'get_my_matches', error: 'cap_reached', message: 'No.' }
    const second = asToolCalls(
      await expectOk(handler, post(continueBody(first.state, first.calls.map((c) => ({ callId: c.callId, result: capped }))))),
    )
    expect(second.calls).toEqual([])
    expect(second.serverCalls).toEqual([{ name: 'get_my_matches', status: 'error' }])
    await expectOk(handler, post(continueBody(second.state, [])))
    expect(outputs(provider.requests[2].input).find((o) => o.call_id === 'call_m4')?.output).toMatchObject({ error: 'cap_reached' })
  })

  it('oversized tool result is replaced by cap_reached and bytes are not added', async () => {
    const args = { archetypeId: 'arch-b', window: '30d', source: 'all', minPlayers: 0, includeDecklists: true, limit: 5 }
    const { handler, provider } = setup({
      script: [
        toolTurn([['get_archetype_results', args, 'call_r']]),
        toolTurn([['get_my_matches', MATCHES_ARGS, 'call_m']]),
      ],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    const before = peekState(first.state).bytesUsed
    const line = { section: 'pokemon', count: 1, name: 'N'.repeat(80), set: 'S'.repeat(20), number: '1'.repeat(20) }
    const big = {
      ok: true,
      tool: 'get_archetype_results',
      data: {
        filter: { window: '30d', from: '2026-10-30', to: '2026-11-29', source: 'all', minPlayers: 0, periodId: null },
        archetype: { id: 'arch-b', name: 'Other Deck' },
        rows: Array.from({ length: 5 }, (_, i) => ({
          tournament: { id: `t${i}`, name: 'Cup', date: '2026-11-20', players: 64, setting: 'online', official: 'no' },
          placing: i + 1,
          player: `player-0${i + 1}`,
          record: null,
          decklist: Array.from({ length: 40 }, () => line),
        })),
      },
      provenance: { ...PROVENANCE, source: 'meta_cache' },
      coverage: { numerator: 5, denominator: 5, unit: 'row', provisional: false, exclusions: {}, note: null },
      truncated: false,
    }
    expect(byteLength(big)).toBeGreaterThan(MAX_TOOL_RESULT_BYTES)
    const second = asToolCalls(await expectOk(handler, post(continueBody(first.state, [{ callId: 'call_r', result: big }]))))
    expect(outputs(provider.requests[1].input)[0].output).toMatchObject({ ok: false, error: 'cap_reached' })
    expect(peekState(second.state).bytesUsed).toBe(before)
  })

  it('results pushing bytesUsed over maxInputBytes become cap_reached', async () => {
    const { handler, provider } = setup({
      env: { ...BASE_ENV, AI_MAX_INPUT_BYTES: '10000' },
      script: [
        toolTurn([
          ['get_deck_list', { deckVersionId: 'dv1' }, 'call_1'],
          ['get_deck_list', { deckVersionId: 'dv2' }, 'call_2'],
        ]),
        messageTurn(review()),
      ],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    const room = 10_000 - Number(peekState(first.state).bytesUsed)
    expect(room).toBeGreaterThan(1000)
    const result = deckListResultOfSize(Math.ceil(room * 0.6))
    expect(byteLength(result)).toBeLessThanOrEqual(room)
    const done = asCompleted(
      await expectOk(
        handler,
        post(continueBody(first.state, [{ callId: 'call_1', result }, { callId: 'call_2', result }])),
      ),
    )
    expect(done.meta.toolCalls.map((r) => r.error)).toEqual([null, 'cap_reached'])
    expect(outputs(provider.requests[1].input).map((o) => o.output.ok)).toEqual([true, false])
  })
})

// ---------------------------------------------------------------- final answer

describe('final answer', () => {
  it('V1 fallback: with formatWithTools false the tool rounds send no format, then a finalize turn returns the structured review', async () => {
    const { handler, provider } = setup({
      formatWithTools: false,
      script: [toolTurn([['get_my_matches', MATCHES_ARGS, 'call_m']]), messageTurn('I have what I need.'), messageTurn(review())],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    const middle = asToolCalls(await expectOk(handler, post(continueBody(first.state, [{ callId: 'call_m', result: matchesResult() }]))))
    expect(middle.calls).toEqual([])
    expect(middle.serverCalls).toEqual([])
    const done = asCompleted(await expectOk(handler, post(continueBody(middle.state, []))))
    expect(provider.requests.map((r) => r.structured === null)).toEqual([true, true, false])
    expect(provider.requests.map((r) => r.allowTools)).toEqual([true, true, false])
    expect(done.meta.usage.rounds).toBe(3)
  })

  it('with formatWithTools true every turn carries the structured format', async () => {
    const { handler, provider } = setup({ script: [messageTurn(review())] })
    await expectOk(handler, post(startBody()))
    expect(provider.requests[0].structured?.name).toBe('lgs_game_review')
    expect(provider.requests[0].allowTools).toBe(true)
  })

  it('final output failing the schema → 502 incomplete', async () => {
    const { handler } = setup({ script: [messageTurn('{"summary": 3}')] })
    await expectError(handler, post(startBody()), 502, 'incomplete')
    const second = setup({ script: [messageTurn('not json at all')] })
    await expectError(second.handler, post(startBody()), 502, 'incomplete')
  })

  it('provider spend_limit → 503 spend_limit, retryable false', async () => {
    const { handler } = setup({ script: [new AiError('spend_limit')] })
    const error = await expectError(handler, post(startBody()), 503, 'spend_limit')
    expect(error.error.retryable).toBe(false)
  })

  it('provider timeout → 504', async () => {
    const { handler } = setup({ script: [new AiError('upstream_timeout')] })
    await expectError(handler, post(startBody()), 504, 'upstream_timeout')
  })

  it('a provider that throws a plain error → 500 internal without its message', async () => {
    const provider: ReviewProvider = {
      id: 'broken',
      formatWithTools: true,
      runTurn: async () => {
        throw new Error('secret upstream detail test-key')
      },
    }
    const { handler } = setup({ provider })
    const result = await send(handler, post(startBody()))
    expect(result.status).toBe(500)
    expect(result.text).not.toContain('secret upstream detail')
    expect(result.text).not.toContain('test-key')
  })

  it('bad or duplicate model-written finding ids do not reject a paid answer', async () => {
    const bad = review([defaultFinding(), defaultFinding({ evidence: [{ kind: 'log_event', ref: 'e1', quote: null }] })])
    bad.findings[0].id = '__proto__'
    bad.findings[1].id = '__proto__'
    const { handler } = setup({ script: [messageTurn(JSON.stringify(bad))] })
    const done = asCompleted(await expectOk(handler, post(startBody())))
    expect(done.review.findings.map((f) => f.id)).toEqual(['f1', 'f2'])
  })

  it('long review text is clamped', async () => {
    const { handler } = setup({ script: [messageTurn({ ...review(), summary: 's'.repeat(5000) })] })
    const done = asCompleted(await expectOk(handler, post(startBody())))
    expect(done.review.summary.length).toBe(800)
  })
})

// ---------------------------------------------------------------- evidence

describe('evidence', () => {
  it('finding citing a missing event is dropped', async () => {
    const { handler } = setup({
      script: [
        messageTurn(review([defaultFinding(), defaultFinding({ evidence: [{ kind: 'log_event', ref: 'e999', quote: null }] })])),
      ],
    })
    const done = asCompleted(await expectOk(handler, post(startBody())))
    expect(done.review.findings).toHaveLength(1)
    expect(done.meta.droppedFindings).toBe(1)
  })

  it('high confidence on an inferred event is lowered to medium', async () => {
    const { handler } = setup({
      script: [messageTurn(review([defaultFinding({ evidence: [{ kind: 'log_event', ref: 'e2', quote: null }] })]))],
    })
    const done = asCompleted(await expectOk(handler, post(startBody())))
    expect(done.review.findings[0].confidence).toBe('medium')
    expect(done.meta.clampedFindings).toBe(1)
  })

  it('card evidence must be a preloaded or fetched card', async () => {
    const card = (ref: string) => defaultFinding({ evidence: [{ kind: 'card', ref, quote: null }] })
    const { handler } = setup({
      script: [
        toolTurn([['get_card', CARD_ARGS, 'call_c']]),
        messageTurn(review([card('TST|1'), card('Testmon'), card('TST|9'), card('TSU|4')])),
      ],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    const done = asCompleted(await expectOk(handler, post(continueBody(first.state, []))))
    expect(done.review.findings.map((f) => f.evidence[0].ref)).toEqual(['TST|1', 'Testmon', 'TST|9'])
    expect(done.meta.droppedFindings).toBe(1)
  })

  it('a tool result that failed is not evidence', async () => {
    const { handler } = setup({
      script: [
        toolTurn([['get_my_matches', MATCHES_ARGS, 'call_m']]),
        messageTurn(review([defaultFinding({ evidence: [{ kind: 'tool_result', ref: 'call_m', quote: null }] })])),
      ],
    })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    const done = asCompleted(
      await expectOk(handler, post(continueBody(first.state, [{ callId: 'call_m', result: noDataResult('get_my_matches') }]))),
    )
    expect(done.review.findings).toHaveLength(0)
    expect(done.meta.droppedFindings).toBe(1)
  })
})

// ---------------------------------------------------------------- production wiring

describe('production wiring (compose.ts)', () => {
  it('while DATABASE_CLAIM_VERIFIED is false a fully valid request is refused as not_configured before any network call', async () => {
    expect(DATABASE_CLAIM_VERIFIED).toBe(false)
    const fetchSpy = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetchSpy)
    try {
      const deps = productionDeps({ ...BASE_ENV })
      expect(deps.env.enabled && deps.env.configured).toBe(true)
      const handler = createReviewHandler({ ...deps, cards: async () => fixtureCardSource(), log: () => {} })
      const refused = await expectError(handler, post(startBody()), 503, 'not_configured')
      expect(refused.error.retryable).toBe(false)

      const status = createStatusHandler({ ...deps, cards: async () => fixtureCardSource() })
      const body = (await (await status(new Request('https://lgs.test/api/ai/status', { headers: { Authorization: 'Bearer test-token' } }))).json()) as Record<string, unknown>
      expect(body).toMatchObject({ enabled: true, configured: false, access: 'denied', accessReason: 'verification_pending', devMock: false })
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('without configuration the production deps refuse without a network call', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetchSpy)
    try {
      const deps = productionDeps({})
      const handler = createReviewHandler({ ...deps, log: () => {} })
      await expectError(handler, post(startBody()), 503, 'disabled')
      expect(await deps.validator.validate('test-token', null)).toEqual({ valid: false, reason: 'auth_unavailable' })
      await expect(deps.provider.runTurn({} as ModelTurnRequest)).rejects.toMatchObject({ code: 'not_configured' })
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

// ---------------------------------------------------------------- input and state size

describe('first input and state size', () => {
  const bigCards = Array.from({ length: 12 }, (_, i) => brief(`Bigcard ${i}`, `BIG|${i + 1}`, 'r'.repeat(1900)))

  function textBytes(request: ModelTurnRequest): number {
    const first = request.input[0] as unknown as { content: { text: string }[] }
    return new TextEncoder().encode(first.content[0].text).length
  }

  it('preloaded cards that push the first input over maxInputBytes are dropped, with a limitation in the review', async () => {
    const { handler, provider } = setup({
      env: { ...BASE_ENV, AI_MAX_INPUT_BYTES: '10000' },
      cards: withCards(bigCards),
      script: [messageTurn(review())],
    })
    const game = makeGame()
    game.deckList = bigCards.map((c, i) => ({ name: c.name, setCode: 'BIG', number: String(i + 1), quantity: 1 }))
    const done = asCompleted(await expectOk(handler, post(startBody({ game }))))
    const sent = provider.requests[0]
    expect(textBytes(sent)).toBeLessThanOrEqual(10_000)
    const payload = JSON.parse((sent.input[0] as unknown as { content: { text: string }[] }).content[0].text) as {
      cards: { preloaded: unknown[]; notes: string[] }
    }
    expect(payload.cards.preloaded.length).toBeLessThan(12)
    const note = payload.cards.notes.find((n) => n.includes('get_card'))
    expect(note).toBeDefined()
    expect(done.review.limitations).toContain(note)
  })

  it('a game that does not fit even without preloaded cards is 413', async () => {
    const { handler, provider } = setup({ env: { ...BASE_ENV, AI_MAX_INPUT_BYTES: '10000' }, script: [messageTurn(review())] })
    const events = defaultEvents()
    const size = () => JSON.stringify(startBody({ game: makeGame(events) })).length
    for (let i = 4; size() < 9_850; i += 1) {
      const room = 9_990 - size() - 180
      events.push(event(i, { text: `Player did ${'x'.repeat(Math.max(1, Math.min(300, room)))}` }))
    }
    expect(size()).toBeLessThanOrEqual(10_000)
    await expectError(handler, post(startBody({ game: makeGame(events) })), 413, 'payload_too_large')
    expect(provider.requests).toHaveLength(0)
  })

  it('more tool calls in one turn than MAX_CALLS_PER_TURN is incomplete, before anything is sealed', async () => {
    const calls: Call[] = Array.from({ length: MAX_CALLS_PER_TURN + 1 }, (_, i) => ['get_card', CARD_ARGS, `call_${i}`] as Call)
    const { handler } = setup({ script: [toolTurn(calls)] })
    await expectError(handler, post(startBody()), 502, 'incomplete')
    const atCap: Call[] = Array.from({ length: MAX_CALLS_PER_TURN }, (_, i) => ['drop_tables', {}, `call_${i}`] as Call)
    const ok = setup({ script: [toolTurn(atCap)] })
    asToolCalls(await expectOk(ok.handler, post(startBody())))
  })

  it('a paid turn whose output leaves a state above MAX_STATE_BYTES is incomplete, never "did not start"', async () => {
    const turn = toolTurn([['get_my_matches', MATCHES_ARGS, 'call_1']])
    const huge: ModelTurn = { ...turn, outputItems: [{ type: 'reasoning', id: 'rs_big', encrypted_content: 'x'.repeat(MAX_STATE_BYTES) }, ...turn.outputItems] }
    const { handler, provider } = setup({ script: [huge] })
    await expectError(handler, post(startBody()), 502, 'incomplete')
    expect(provider.requests).toHaveLength(1)
  })

  it('the estimate reserves room for the most tool calls one turn may carry', () => {
    const base = peekLikeState()
    const projected = projectedSealedBytes(base, 0, 0)
    expect(projected).toBeGreaterThanOrEqual(Math.ceil((byteLength(base) + MAX_CALLS_PER_TURN * 700) / 3) * 4)
  })

  it('a final turn on a large state is not blocked by the estimate; a tool turn on it is', async () => {
    const { handler, provider } = setup({ script: [toolTurn([['get_card', CARD_ARGS, 'call_1']]), messageTurn(review())] })
    const first = asToolCalls(await expectOk(handler, post(startBody())))
    const state = peekState(first.state) as unknown as SealedState
    const filler = { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'x'.repeat(2_000_000) }] }
    const big = { ...state, input: [...state.input, filler] }
    const toolTurnState = sealState({ ...big, round: 3 }, 'test-key')
    await expectError(handler, post(continueBody(toolTurnState, [])), 413, 'state_too_large')
    expect(provider.requests).toHaveLength(1)
    const finalTurnState = sealState({ ...big, round: 4 }, 'test-key')
    asCompleted(await expectOk(handler, post(continueBody(finalTurnState, []))))
    expect(provider.requests[1].allowTools).toBe(false)
  })

  it('a game above the clamped AI_MAX_INPUT_BYTES maximum is 413 before any turn', async () => {
    const { handler, provider } = setup({ env: { ...BASE_ENV, AI_MAX_INPUT_BYTES: '2000000' }, script: [messageTurn(review())] })
    const events = Array.from({ length: 1500 }, (_, i) => event(i + 1, { text: `Player did ${'€'.repeat(300)}` }))
    await expectError(handler, post(startBody({ tier: 'deep', game: makeGame(events) })), 413, 'payload_too_large')
    expect(provider.requests).toHaveLength(0)
  })
})

// ---------------------------------------------------------------- time budget

describe('time budget', () => {
  it('two model attempts always fit inside the function maxDuration', () => {
    for (const configured of [5_000, 90_000, 120_000, 200_000]) {
      for (const elapsed of [0, 5_000, 60_000, 200_000]) {
        const perAttempt = attemptTimeoutMs(configured, elapsed)
        if (perAttempt === null) continue
        expect(perAttempt).toBeLessThanOrEqual(configured)
        expect(elapsed + 2 * perAttempt + DEADLINE_MARGIN_MS).toBeLessThanOrEqual(FUNCTION_MAX_DURATION_MS)
      }
    }
    expect(attemptTimeoutMs(120_000, 0)).toBe(120_000)
    expect(attemptTimeoutMs(120_000, 280_000)).toBeNull()
  })

  it('time spent before the turn shortens the timeout the provider gets', async () => {
    const { handler, provider, clock } = setup({
      env: { ...BASE_ENV, AI_REQUEST_TIMEOUT_MS: '120000' },
      script: [messageTurn(review())],
      validator: {
        async validate() {
          clock.now += 100_000
          return { valid: true, sub: 'user-a', exp: null }
        },
      },
    })
    await expectOk(handler, post(startBody()))
    expect(provider.requests[0].timeoutMs).toBe(Math.floor((FUNCTION_MAX_DURATION_MS - DEADLINE_MARGIN_MS - 100_000) / 2))
  })

  it('no model call when no time is left', async () => {
    const { handler, provider, clock } = setup({
      script: [messageTurn(review())],
      validator: {
        async validate() {
          clock.now += 290_000
          return { valid: true, sub: 'user-a', exp: null }
        },
      },
    })
    await expectError(handler, post(startBody()), 504, 'upstream_timeout')
    expect(provider.requests).toHaveLength(0)
  })
})

// ---------------------------------------------------------------- logging

describe('upstream status', () => {
  it('a provider error logs the upstream HTTP status, never its body, and the client gets the public message', async () => {
    const { handler, lines } = setup({ script: [new UpstreamError('not_configured', 'rejected credentials body test-key', 401)] })
    const result = await send(handler, post(startBody()))
    expect(result.status).toBe(503)
    expect(ErrorResponseSchema.parse(result.body).error.code).toBe('not_configured')
    expect(result.text).not.toContain('test-key')
    expect(JSON.parse(lines[0])).toMatchObject({ outcome: 'error', code: 'not_configured', upstreamStatus: 401 })
    expect(lines[0]).not.toContain('test-key')
    expect(lines[0]).not.toContain('rejected credentials')
  })
})


describe('logging', () => {
  it('the log line has only the allowed keys and none of: token, API key, an event text marker, a tool result marker', async () => {
    const EVENT_MARKER = 'Zzeventmarker'
    const TOOL_MARKER = 'Zztoolmarker'
    const events = [...defaultEvents(), event(4, { text: `Player played ${EVENT_MARKER}.`, cards: [EVENT_MARKER] })]
    const { handler, lines } = setup({
      script: [toolTurn([['get_my_matches', MATCHES_ARGS, 'call_m']]), messageTurn(review()), new AiError('spend_limit')],
    })
    const bodies: string[] = []
    const first = await send(handler, post(startBody({ game: makeGame(events) })))
    bodies.push(first.text)
    const state = (first.body as { state: string }).state
    bodies.push((await send(handler, post(continueBody(state, [{ callId: 'call_m', result: matchesResult(TOOL_MARKER) }])))).text)
    bodies.push((await send(handler, post(startBody({ game: makeGame(events) })))).text)
    bodies.push((await send(handler, post(startBody(), { token: 'test-token-other' }))).text)
    bodies.push((await send(handler, post(startBody(), { token: 'test-token-down' }))).text)
    bodies.push((await send(handler, post(null, { raw: '{bad' }))).text)

    expect(lines).toHaveLength(6)
    const allowed = new Set(['reviewId', 'round', 'tier', 'outcome', 'code', 'upstreamStatus', 'ms', 'inputTokens', 'outputTokens', 'tools'])
    for (const line of lines) {
      const parsed = JSON.parse(line) as Record<string, unknown>
      for (const key of Object.keys(parsed)) expect(allowed.has(key)).toBe(true)
    }
    expect(JSON.parse(lines[0])).toMatchObject({ reviewId: 'review-1', round: 1, tier: 'quick', outcome: 'tool_calls', tools: ['get_my_matches'] })
    expect(JSON.parse(lines[1])).toMatchObject({ reviewId: 'review-1', round: 2, outcome: 'completed' })
    expect(JSON.parse(lines[2])).toMatchObject({ outcome: 'error', code: 'spend_limit' })
    const all = lines.join('\n')
    for (const secret of ['test-token', 'test-key', EVENT_MARKER, TOOL_MARKER, 'user-a', 'user-c']) {
      expect(all).not.toContain(secret)
    }
    // Responses carry the model's review and the state, never the key, the token or the user id.
    for (const body of bodies) {
      for (const secret of ['test-token', 'test-key', 'user-a', 'user-c']) expect(body).not.toContain(secret)
    }
  })
})
