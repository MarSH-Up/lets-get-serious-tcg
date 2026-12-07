import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../reviews/reviewRepo', async importOriginal => {
  const actual = await importOriginal<typeof import('../reviews/reviewRepo')>()
  return { ...actual, saveReview: vi.fn(actual.saveReview) }
})
import 'fake-indexeddb/auto'
import { db } from '../../db/database'
import type { MatchLog } from '../../types'
import type { ReviewGameInput } from '../../../shared/ai/gameInput.ts'
import { CONSENT_VERSION } from '../../../shared/ai/limits.ts'
import type { AiStatus, ReviewMeta, ReviewRequest, ReviewResponse } from '../../../shared/ai/protocol.ts'
import type { ReviewOutput } from '../../../shared/ai/reviewOutput.ts'
import type { ToolResult } from '../../../shared/ai/tools.ts'
import type { ToolContext } from '../tools/context'
import { createToolContext } from '../tools/context'
import { contentHash, inputHash } from '../reviews/hash'
import { saveReview } from '../reviews/reviewRepo'
import * as reviewRepo from '../reviews/reviewRepo'
import { byteLength } from '../../../shared/ai/anonymize.ts'
import { buildReviewInput } from '../parser/buildReviewInput'
import { AiClientError } from './apiClient'
import {
  describeRunFailure,
  previewReview,
  runGameReview,
  saveUnsavedReview,
  ReviewRunError,
  type ReviewInputBuilder,
  type RunDeps,
  type RunFailure,
  type RunProgress,
} from './runReview'

const USERNAME = 'player-01'
const NOW = new Date('2026-11-29T10:00:00.000Z')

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

function event(n: number, text: string): ReviewGameInput['events'][number] {
  return {
    id: `e${n}`,
    parentId: null,
    turn: 1,
    turnPlayer: 'me',
    actor: 'me',
    type: 'other',
    cards: [],
    count: null,
    text,
    certainty: 'observed',
    inferredFrom: null,
  }
}

const unknownFact = { value: null, certainty: 'unknown' as const, rule: null }

function makeInput(overrides: Partial<ReviewGameInput> = {}): ReviewGameInput {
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
      myDeck: { deckId: 'd1', deckVersionId: 'v1', archetypeId: null, name: 'Testmon', versionLabel: 'v1.0.0' },
      opponent: { archetypeId: null, name: 'Other', confidence: 'unsure' },
      testingPlanId: null,
      recorded: { result: 'win', firstOrSecond: 'first' },
    },
    deckList: [],
    events: [event(1, 'Player drew a card.'), event(2, 'Opponent played Testmon.')],
    facts: {
      firstOrSecond: unknownFact,
      result: unknownFact,
      endReason: unknownFact,
      turnCount: unknownFact,
      prizesTakenMe: unknownFact,
      prizesTakenOpponent: unknownFact,
      openingHand: unknownFact,
      mulligansMe: unknownFact,
      mulligansOpponent: unknownFact,
    },
    hiddenInformation: ['opponent_hand'],
    stats: { lines: 2, observed: 2, inferred: 0, unknown: 0, removed: 0, truncated: false },
    ...overrides,
  }
}

const OUTPUT: ReviewOutput = {
  summary: 'A short review.',
  outcomeAssessment: 'mixed',
  findings: [
    {
      id: 'f1',
      turn: 1,
      kind: 'observation',
      category: 'other',
      severity: 'minor',
      claim: 'Claim',
      reasoning: 'Reasoning',
      suggestion: null,
      basis: 'observed',
      confidence: 'low',
      evidence: [{ kind: 'log_event', ref: 'e1', quote: null }],
    },
  ],
  limitations: [],
}

const META: ReviewMeta = {
  reviewId: 'r1',
  tier: 'quick',
  model: 'model-q',
  promptVersion: 'p1',
  cardDataVersion: 'cards-1',
  usage: { inputTokens: 120, outputTokens: 40, rounds: 2 },
  toolCalls: [
    {
      callId: 'c1',
      name: 'get_deck_list',
      executedBy: 'client',
      status: 'ok',
      error: null,
      arguments: { deckVersionId: 'v1' },
      bytes: 100,
      provenance: null,
      coverage: null,
      truncated: false,
    },
  ],
  droppedFindings: 1,
  clampedFindings: 2,
}

const COMPLETED: ReviewResponse = { status: 'completed', review: OUTPUT, meta: META }

function toolCalls(ids: string[], round = 1): ReviewResponse {
  return {
    status: 'tool_calls',
    state: `sealed-state-${round}`,
    round,
    maxRounds: 4,
    calls: ids.map(id => ({ callId: id, name: 'get_deck_list' as const, arguments: JSON.stringify({ deckVersionId: 'v1' }) })),
    serverCalls: [],
  }
}

const PROVENANCE = { source: 'personal_db' as const, asOf: '2026-11-29', description: 'd', methodology: 'm' }
const COVERAGE = { numerator: 1, denominator: 1, unit: 'cards', provisional: false, exclusions: {}, note: null }

/** A schema-valid get_deck_list result; `label` and `exclusions` are the places a test hides text. */
function okResult(label = 'v1.0.0', exclusions: Record<string, number> = {}): ToolResult {
  return {
    ok: true,
    tool: 'get_deck_list',
    data: { deckVersionId: 'v1', label, cardCount: 0, cards: [] },
    provenance: PROVENANCE,
    coverage: { ...COVERAGE, exclusions },
    truncated: false,
  }
}

const MATCHUP_NOTE =
  "Coverage counts every pairing of the selected tournaments, not this archetype's. A cell's sample is its own n. Valid pairing record from the asked side; ties are non-wins."

function matchupResult(): ToolResult {
  return {
    ok: true,
    tool: 'get_meta_matchup',
    data: {
      filter: { window: '30d', from: '2026-11-01', to: '2026-11-29', source: 'all', minPlayers: 0, periodId: null },
      archetype: { id: 'a1', name: 'Testmon' },
      cells: [],
    },
    provenance: { source: 'meta_cache', asOf: '2026-11-29', description: 'd', methodology: 'm' },
    coverage: { ...COVERAGE, unit: 'matches', note: MATCHUP_NOTE },
    truncated: false,
  }
}

const RECORD = { wins: 1, losses: 1, ties: 0, n: 2 }
const RATE = { rate: 0.5, low: 0.1, high: 0.9 }

function planResult(): ToolResult {
  return {
    ok: true,
    tool: 'get_plan_progress',
    data: {
      plan: {
        id: 'p1',
        name: 'Plan',
        hypothesis: 'Going second won more games',
        format: null,
        status: null,
        verdict: null,
        originKind: null,
        deckVersionId: 'v1',
        versionLabel: 'v1.0.0',
        baselineVersionLabel: null,
      },
      progress: { ratio: 0.5, countedTotal: 2, targetTotal: 4, retroactive: 0, notFinalized: 0, targets: [], offPlan: RECORD },
      analysis: {
        overall: { record: RECORD, winRate: RATE, tieRate: null },
        onTargets: { record: RECORD, winRate: RATE },
        firstSecond: { first: { wins: 1, games: 1 }, second: { wins: 0, games: 1 } },
        baseline: null,
      },
    },
    provenance: PROVENANCE,
    coverage: COVERAGE,
    truncated: false,
  }
}

const GAME = { id: 'g1' } as unknown as MatchLog

interface Harness {
  deps: RunDeps
  post: ReturnType<typeof vi.fn<RunDeps['post']>>
  getToken: ReturnType<typeof vi.fn<RunDeps['getToken']>>
  executeTool: ReturnType<typeof vi.fn<RunDeps['executeTool']>>
  createContext: ReturnType<typeof vi.fn<RunDeps['createContext']>>
  loadGame: ReturnType<typeof vi.fn<RunDeps['loadGame']>>
  build: ReturnType<typeof vi.fn<ReviewInputBuilder>>
}

function harness(
  script: Array<ReviewResponse | Error | ((body: ReviewRequest, token: string, signal: AbortSignal) => Promise<ReviewResponse>)>,
  overrides: Partial<RunDeps> = {},
  input: ReviewGameInput = makeInput(),
): Harness {
  const queue = [...script]
  const post = vi.fn<RunDeps['post']>(async (body, token, signal) => {
    const next = queue.shift()
    if (next === undefined) throw new Error('unexpected extra post')
    if (next instanceof Error) throw next
    if (typeof next === 'function') return next(body, token, signal)
    return next
  })
  const getToken = vi.fn<RunDeps['getToken']>(async forceRefresh => (forceRefresh ? 'tok-fresh' : 'tok-1'))
  const executeTool = vi.fn<RunDeps['executeTool']>(async () => okResult())
  const createContext = vi.fn<RunDeps['createContext']>(opts => createToolContext(opts))
  const loadGame = vi.fn<RunDeps['loadGame']>(async () => ({ game: GAME, seriesRow: null, deckVersion: null, myArchetypeId: null }))
  const build = vi.fn<ReviewInputBuilder>(() => ({ ok: true, input, deviceOnlyNames: [] }))
  const deps: RunDeps = {
    status: STATUS,
    loadGame,
    username: () => USERNAME,
    build,
    executeTool,
    createContext,
    scrubber: () => text => text,
    getToken,
    post,
    hasConsent: () => true,
    now: () => NOW,
    appVersion: '1.10.0',
    ...overrides,
  }
  return { deps, post, getToken, executeTool, createContext, loadGame, build }
}

async function rejection(promise: Promise<unknown>): Promise<ReviewRunError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(ReviewRunError)
  return error as ReviewRunError
}

beforeEach(async () => {
  await db.aiReviews.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('runGameReview', () => {
  it('happy path: start, one tool round, completed saves the review with hashes, tool calls and usage', async () => {
    const h = harness([toolCalls(['c1']), COMPLETED])
    const { review, reused } = await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)

    expect(reused).toBe(false)
    expect(h.post).toHaveBeenCalledTimes(2)
    const [start, startToken] = h.post.mock.calls[0]
    expect(start).toMatchObject({ kind: 'start', tier: 'quick', client: { appVersion: '1.10.0', consentVersion: CONSENT_VERSION } })
    expect(startToken).toBe('tok-1')
    const [cont] = h.post.mock.calls[1]
    expect(cont).toEqual({ kind: 'continue', state: 'sealed-state-1', toolResults: [{ callId: 'c1', result: okResult() }] })

    const input = makeInput()
    expect(review.inputHash).toBe(
      await inputHash({ promptVersion: 'p1', model: 'model-q', tier: 'quick', cardDataVersion: 'cards-1', input }),
    )
    expect(review.contentHash).toBe(await contentHash(input))
    expect(review).toMatchObject({
      kind: 'game',
      gameId: 'g1',
      seriesId: 's1',
      tier: 'quick',
      model: 'model-q',
      promptVersion: 'p1',
      cardDataVersion: 'cards-1',
      parserVersion: 2,
      toolCalls: META.toolCalls,
      usage: META.usage,
      droppedFindings: 1,
      clampedFindings: 2,
      output: OUTPUT,
    })
    expect(await db.aiReviews.count()).toBe(1)
  })

  it('deep tier uses the deep model in the hash', async () => {
    const deep: ReviewResponse = { status: 'completed', review: OUTPUT, meta: { ...META, tier: 'deep', model: 'model-d' } }
    const h = harness([deep])
    const { review, statusMismatch } = await runGameReview({ gameId: 'g1', tier: 'deep' }, h.deps)
    expect(statusMismatch).toBe(false)
    expect(review.inputHash).toBe(
      await inputHash({ promptVersion: 'p1', model: 'model-d', tier: 'deep', cardDataVersion: 'cards-1', input: makeInput() }),
    )
    expect(h.post.mock.calls[0][0]).toMatchObject({ kind: 'start', tier: 'deep' })
  })

  it('no consent: no request is made and nothing is loaded', async () => {
    const h = harness([COMPLETED], { hasConsent: () => false })
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('no_consent')
    expect(h.post).not.toHaveBeenCalled()
    expect(h.getToken).not.toHaveBeenCalled()
    expect(h.loadGame).not.toHaveBeenCalled()
  })

  it('existing inputHash: reused, no request and no token read', async () => {
    const h = harness([])
    const key = await inputHash({ promptVersion: 'p1', model: 'model-q', tier: 'quick', cardDataVersion: 'cards-1', input: makeInput() })
    const stored = await saveReview({
      kind: 'game',
      gameId: 'g1',
      seriesId: 's1',
      inputHash: key,
      contentHash: await contentHash(makeInput()),
      parserVersion: 2,
      promptVersion: 'p1',
      model: 'model-q',
      tier: 'quick',
      cardDataVersion: 'cards-1',
      output: OUTPUT,
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1, rounds: 1 },
      droppedFindings: 0,
      clampedFindings: 0,
    })
    const result = await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(result.reused).toBe(true)
    expect(result.review.id).toBe(stored.id)
    expect(h.post).not.toHaveBeenCalled()
    expect(h.getToken).not.toHaveBeenCalled()
  })

  it('second run with the same hash joins the first', async () => {
    let release: (response: ReviewResponse) => void = () => undefined
    const gate = new Promise<ReviewResponse>(resolve => {
      release = resolve
    })
    const h = harness([() => gate])
    const first = runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    const second = runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    await vi.waitFor(() => expect(h.post).toHaveBeenCalledTimes(1))
    release(COMPLETED)
    const [a, b] = await Promise.all([first, second])
    expect(h.post).toHaveBeenCalledTimes(1)
    expect(a.review.id).toBe(b.review.id)
    expect(await db.aiReviews.count()).toBe(1)
  })

  it('a finished run frees the slot: the next call is answered from the store', async () => {
    const h = harness([COMPLETED])
    const first = await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    const again = await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(again.reused).toBe(true)
    expect(again.review.id).toBe(first.review.id)
    expect(h.post).toHaveBeenCalledTimes(1)
  })

  it('a failed run frees the slot: a retry starts clean', async () => {
    const h = harness([new AiClientError('upstream_unavailable', true), COMPLETED])
    await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    const result = await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(result.reused).toBe(false)
    expect(h.post).toHaveBeenCalledTimes(2)
  })

  it('consent withdrawn during a run: no further request, no_consent, and the paid step is reported', async () => {
    let consent = true
    const h = harness([toolCalls(['c1']), COMPLETED], {
      hasConsent: () => consent,
      executeTool: async () => {
        consent = false
        return okResult()
      },
    })
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('no_consent')
    expect(error.earlierTurnsPaid).toBe(true)
    expect(h.post).toHaveBeenCalledTimes(1)
    expect(await db.aiReviews.count()).toBe(0)
  })

  it('tool calls run sequentially with one shared context', async () => {
    const log: string[] = []
    const contexts: ToolContext[] = []
    const h = harness([toolCalls(['c1', 'c2'], 1), toolCalls(['c3'], 2), COMPLETED], {
      executeTool: async (call, ctx) => {
        contexts.push(ctx)
        log.push(`start ${call.name}`)
        await new Promise(resolve => setTimeout(resolve, 5))
        log.push('end')
        return okResult()
      },
    })
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(log).toEqual(['start get_deck_list', 'end', 'start get_deck_list', 'end', 'start get_deck_list', 'end'])
    expect(h.createContext).toHaveBeenCalledTimes(1)
    expect(new Set(contexts).size).toBe(1)
    expect(h.post.mock.calls[1][0]).toMatchObject({ kind: 'continue', toolResults: [{ callId: 'c1' }, { callId: 'c2' }] })
  })

  it('an empty calls round still posts continue', async () => {
    const h = harness([toolCalls([], 1), COMPLETED])
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(h.post.mock.calls[1][0]).toEqual({ kind: 'continue', state: 'sealed-state-1', toolResults: [] })
    expect(h.executeTool).not.toHaveBeenCalled()
  })

  it('401 between rounds retries the same round once with a refreshed token', async () => {
    const h = harness([toolCalls(['c1']), new AiClientError('unauthorized', false), COMPLETED])
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(h.getToken).toHaveBeenCalledWith(true)
    expect(h.post).toHaveBeenCalledTimes(3)
    expect(h.post.mock.calls[1][1]).toBe('tok-1')
    expect(h.post.mock.calls[2][1]).toBe('tok-fresh')
    expect(h.post.mock.calls[2][0]).toEqual(h.post.mock.calls[1][0])
  })

  it('a second 401 fails with sign_in_again and stores nothing', async () => {
    const h = harness([toolCalls(['c1']), new AiClientError('unauthorized', false), new AiClientError('unauthorized', false)])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('sign_in_again')
    expect(h.post).toHaveBeenCalledTimes(3)
    expect(await db.aiReviews.count()).toBe(0)
  })

  it('a refresh that yields no token fails with sign_in_again without a retry', async () => {
    const h = harness([new AiClientError('unauthorized', false), COMPLETED], { getToken: async force => (force ? null : 'tok-1') })
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('sign_in_again')
    expect(h.post).toHaveBeenCalledTimes(1)
  })

  it('no token at the start fails with sign_in_again before any request', async () => {
    const h = harness([COMPLETED], { getToken: async () => null })
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('sign_in_again')
    expect(h.post).not.toHaveBeenCalled()
  })

  it.each([
    ['busy', true],
    ['upstream_unavailable', true],
    ['upstream_timeout', true],
    ['network', true],
    ['spend_limit', false],
  ] as const)('%s is not retried automatically', async (code, retryable) => {
    const h = harness([new AiClientError(code, retryable), COMPLETED])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe(code)
    expect(error.retryable).toBe(retryable)
    expect(h.post).toHaveBeenCalledTimes(1)
    expect(await db.aiReviews.count()).toBe(0)
  })

  it('aborted run stores nothing', async () => {
    const controller = new AbortController()
    const h = harness([
      toolCalls(['c1'], 1),
      (_body, _token, signal) =>
        new Promise<ReviewResponse>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
          controller.abort()
        }),
    ])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick', signal: controller.signal }, h.deps))
    expect(error.reason).toBe('cancelled')
    expect(await db.aiReviews.count()).toBe(0)
  })

  it('an abort before the first request sends nothing', async () => {
    const controller = new AbortController()
    controller.abort()
    const h = harness([COMPLETED])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick', signal: controller.signal }, h.deps))
    expect(error.reason).toBe('cancelled')
    expect(h.post).not.toHaveBeenCalled()
  })

  it('an abort while tools run stops before the next request', async () => {
    const controller = new AbortController()
    const h = harness([toolCalls(['c1', 'c2']), COMPLETED], {
      executeTool: async () => {
        controller.abort()
        return okResult()
      },
    })
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick', signal: controller.signal }, h.deps))
    expect(error.reason).toBe('cancelled')
    expect(h.post).toHaveBeenCalledTimes(1)
    expect(await db.aiReviews.count()).toBe(0)
  })

  it('a second caller that cancels stops waiting without cancelling the first run', async () => {
    let release: (response: ReviewResponse) => void = () => undefined
    const gate = new Promise<ReviewResponse>(resolve => {
      release = resolve
    })
    const h = harness([() => gate])
    const first = runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    const controller = new AbortController()
    const second = runGameReview({ gameId: 'g1', tier: 'quick', signal: controller.signal }, h.deps)
    await vi.waitFor(() => expect(h.post).toHaveBeenCalledTimes(1))
    controller.abort()
    expect((await rejection(second)).reason).toBe('cancelled')
    release(COMPLETED)
    expect((await first).reused).toBe(false)
    expect(await db.aiReviews.count()).toBe(1)
  })

  it('server keeps answering tool_calls: too_many_rounds once the round passes maxToolRounds', async () => {
    const script = Array.from({ length: 10 }, (_, i) => toolCalls([], i + 1))
    const h = harness(script)
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('too_many_rounds')
    expect(h.post).toHaveBeenCalledTimes(STATUS.limits.maxToolRounds + 1)
    expect(await db.aiReviews.count()).toBe(0)
  })

  it('a round number that does not increase is a protocol error', async () => {
    const h = harness([toolCalls([], 1), toolCalls([], 1), COMPLETED])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('protocol')
    expect(h.post).toHaveBeenCalledTimes(2)
  })

  it('the caps are the smaller of the status limits and the shared constants', async () => {
    const lax = { ...STATUS, limits: { ...STATUS.limits, maxToolRounds: 99, maxToolCalls: 99 } }
    const rounds = harness(Array.from({ length: 10 }, (_, i) => toolCalls([], i + 1)), { status: lax })
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, rounds.deps))).reason).toBe('too_many_rounds')
    const calls = harness([toolCalls(Array.from({ length: 13 }, (_, i) => `c${i}`)), COMPLETED], { status: lax })
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, calls.deps))).reason).toBe('protocol')
  })

  it('a round number above maxToolRounds is refused at once', async () => {
    const h = harness([toolCalls([], 5), COMPLETED])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('too_many_rounds')
    expect(h.post).toHaveBeenCalledTimes(1)
  })

  it('more relayed calls than maxToolCalls is a protocol error', async () => {
    const ids = Array.from({ length: 13 }, (_, i) => `c${i}`)
    const h = harness([toolCalls(ids), COMPLETED])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('protocol')
    expect(h.executeTool).not.toHaveBeenCalled()
    expect(h.post).toHaveBeenCalledTimes(1)
  })

  it('duplicate call ids in one round are a protocol error', async () => {
    const h = harness([toolCalls(['c1', 'c1']), COMPLETED])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('protocol')
    expect(h.executeTool).not.toHaveBeenCalled()
  })

  it('username not in the log stops before any request', async () => {
    const h = harness([COMPLETED])
    h.build.mockReturnValue({ ok: false, reason: 'username_not_in_log' })
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('username_not_in_log')
    expect(h.post).not.toHaveBeenCalled()
    expect(h.getToken).not.toHaveBeenCalled()
  })

  it.each(['opponent_not_found', 'name_too_short', 'name_conflicts_with_log_words', 'invalid_game', 'empty', 'no_log', 'username_missing'] as const)(
    'builder reason %s stops before any request and is not retryable',
    async reason => {
      const h = harness([COMPLETED])
      h.build.mockReturnValue({ ok: false, reason })
      const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
      expect(error.reason).toBe(reason)
      expect(error.retryable).toBe(false)
      expect(h.post).not.toHaveBeenCalled()
      expect(h.getToken).not.toHaveBeenCalled()
      expect(await db.aiReviews.count()).toBe(0)
    },
  )

  it('a missing game stops before any request', async () => {
    const h = harness([COMPLETED])
    h.loadGame.mockResolvedValue(null)
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('game_not_found')
    expect(h.post).not.toHaveBeenCalled()
  })

  it('hands the loaded game and the username to the builder', async () => {
    const h = harness([COMPLETED])
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(h.loadGame).toHaveBeenCalledWith('g1')
    expect(h.build).toHaveBeenCalledWith({
      game: GAME,
      seriesRow: null,
      deckVersion: null,
      myArchetypeId: null,
      username: USERNAME,
      vouchDeckList: true,
      maxBytes: 200_000,
    })
  })

  it('without card data on the server the deck list vouches for nothing, here and in the build', async () => {
    const none: AiStatus = { ...STATUS, cardDataVersion: 'none' }
    const h = harness([COMPLETED], { status: none })
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(h.build).toHaveBeenCalledWith(expect.objectContaining({ vouchDeckList: false }))
    const own = makeInput({
      deckList: [{ name: "Carol's Othermon", setCode: null, number: null, quantity: 1 }],
      events: [{ ...event(1, "Player attached Probe Energy to Carol's Othermon."), cards: ["Carol's Othermon"] }],
    })
    const refused = harness([COMPLETED], { status: none }, own)
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, refused.deps))).reason).toBe('leak')
    expect(refused.post).not.toHaveBeenCalled()
  })

  it("the game's byte budget follows the server's input cap: two thirds of it, never above the default", async () => {
    const h = harness([COMPLETED], { status: { ...STATUS, limits: { ...STATUS.limits, maxInputBytes: 30_000 } } })
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(h.build).toHaveBeenCalledWith(expect.objectContaining({ maxBytes: 20_000 }))
  })

  it('a long game is trimmed on the device under the budget of a low server cap', async () => {
    const filler = Array.from({ length: 600 }, () => 'player-01 drew a card.')
    const log = [
      'player-01 drew 7 cards for the opening hand.',
      'player-02 drew 7 cards for the opening hand.',
      "player-01's Turn",
      "player-02's Turn",
      ...filler,
    ].join('\n')
    const longGame = {
      id: 'g1',
      sessionDate: '2026-11-29',
      sessionType: 'league',
      myDeck: 'Testmon',
      opponentDeck: 'Other',
      opponentDeckConfidence: 'unsure',
      result: 'win',
      firstOrSecond: 'first',
      gameLog: log,
    } as unknown as MatchLog
    const h = harness([COMPLETED], {
      status: { ...STATUS, limits: { ...STATUS.limits, maxInputBytes: 30_000 } },
      build: buildReviewInput,
      loadGame: async () => ({ game: longGame, seriesRow: null, deckVersion: null, myArchetypeId: null }),
    })
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    const start = h.post.mock.calls[0][0]
    if (start.kind !== 'start') throw new Error('expected a start request')
    expect(byteLength(start.game)).toBeLessThanOrEqual(20_000)
    expect(start.game.stats.truncated).toBe(true)
  })

  it.each<[string, Partial<AiStatus>]>([
    ['disabled', { enabled: false }],
    ['not configured', { configured: false }],
    ['no model for the tier', { tiers: { quick: null, deep: 'model-d' } }],
    ['no prompt version', { promptVersion: null }],
    ['no card data version', { cardDataVersion: null }],
  ])('status %s is not_ready before any request', async (_name, patch) => {
    const h = harness([COMPLETED], { status: { ...STATUS, ...patch } })
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('not_ready')
    expect(h.post).not.toHaveBeenCalled()
  })

  it('the request body contains no username and no diagnosis marker', async () => {
    const h = harness([toolCalls(['c1']), COMPLETED])
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    for (const [body] of h.post.mock.calls) {
      const text = JSON.stringify(body)
      expect(text).not.toContain(USERNAME)
      expect(text).not.toContain('ZZ-DIAG')
    }
  })

  it('an input that leaks an actor name stops before any request', async () => {
    const leaky = makeInput({ events: [event(1, 'player-01 played Testmon.')] })
    const h = harness([COMPLETED], {}, leaky)
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('leak')
    expect(h.post).not.toHaveBeenCalled()
  })

  it('an input with an e-mail address or an extra field stops before any request', async () => {
    const mail = harness([COMPLETED], {}, makeInput({ events: [event(1, 'Player wrote someone@example.com')] }))
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, mail.deps))).reason).toBe('leak')
    const extra = harness([COMPLETED], {}, { ...makeInput(), notes: 'ZZ-DIAG' } as unknown as ReviewGameInput)
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, extra.deps))).reason).toBe('leak')
    expect(mail.post).not.toHaveBeenCalled()
    expect(extra.post).not.toHaveBeenCalled()
  })

  it('a tool result holding an e-mail address is replaced by an error result before it is sent', async () => {
    const leaky: ToolResult = okResult('ask someone@example.com')
    const h = harness([toolCalls(['c1']), COMPLETED], { executeTool: async () => leaky })
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    const sent = JSON.stringify(h.post.mock.calls[1][0])
    expect(sent).not.toContain('someone@example.com')
    expect(h.post.mock.calls[1][0]).toMatchObject({ toolResults: [{ callId: 'c1', result: { ok: false, error: 'unavailable' } }] })
  })

  it('the signed state is passed back unchanged', async () => {
    const response: ReviewResponse = { ...(toolCalls(['c1']) as Extract<ReviewResponse, { status: 'tool_calls' }>), state: 'AbC.d3F_-==.sig' }
    const h = harness([response, COMPLETED])
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(h.post.mock.calls[1][0]).toMatchObject({ state: 'AbC.d3F_-==.sig' })
  })

  it('progress reports preparing, waiting, tools with names and saving', async () => {
    const h = harness([toolCalls(['c1']), COMPLETED])
    const seen: RunProgress[] = []
    await runGameReview({ gameId: 'g1', tier: 'quick', onProgress: p => seen.push(p) }, h.deps)
    expect(seen[0]).toEqual({ phase: 'preparing' })
    expect(seen).toContainEqual({ phase: 'waiting', round: 1, maxRounds: 4 })
    expect(seen).toContainEqual({ phase: 'tools', round: 1, names: ['get_deck_list'] })
    expect(seen).toContainEqual({ phase: 'waiting', round: 2, maxRounds: 4 })
    expect(seen[seen.length - 1]).toEqual({ phase: 'saving' })
  })

  it('a review that fails to save is kept on the error and saves again without a request', async () => {
    vi.spyOn(db.aiReviews, 'add').mockRejectedValueOnce(new Error('quota exceeded'))
    const h = harness([COMPLETED])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('save_failed')
    expect(error.unsaved).not.toBeNull()
    expect(error.unsaved?.draft.output).toEqual(OUTPUT)
    expect(await db.aiReviews.count()).toBe(0)
    expect(h.post).toHaveBeenCalledTimes(1)

    const saved = await saveUnsavedReview(error.unsaved as NonNullable<typeof error.unsaved>)
    expect(saved.review.output).toEqual(OUTPUT)
    expect(await db.aiReviews.count()).toBe(1)
    const again = await saveUnsavedReview(error.unsaved as NonNullable<typeof error.unsaved>)
    expect(again.review.id).toBe(saved.review.id)
    expect(await db.aiReviews.count()).toBe(1)
    expect(h.post).toHaveBeenCalledTimes(1)
  })

  it('save again that fails keeps the review on the new error', async () => {
    vi.spyOn(db.aiReviews, 'add').mockRejectedValue(new Error('closed'))
    const h = harness([COMPLETED])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    const again = await saveUnsavedReview(error.unsaved as NonNullable<typeof error.unsaved>).catch((e: unknown) => e)
    expect(again).toBeInstanceOf(ReviewRunError)
    expect((again as ReviewRunError).unsaved).toBe(error.unsaved)
  })

  it('a finished run whose save failed frees the slot: a tap runs again from the store state', async () => {
    vi.spyOn(db.aiReviews, 'add').mockRejectedValueOnce(new Error('quota exceeded'))
    const h = harness([COMPLETED, COMPLETED])
    await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(await db.aiReviews.count()).toBe(1)
  })

  it('a local error before anything is sent is not_ready, with no charge sentence and no request', async () => {
    const throwing = harness([COMPLETED])
    throwing.build.mockImplementation(() => {
      throw new Error('boom player-01')
    })
    const built = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, throwing.deps))
    expect(built.reason).toBe('not_ready')
    expect(built.earlierTurnsPaid).toBe(false)
    expect(describeRunFailure(built.reason)).not.toMatch(/charged/)
    expect(throwing.post).not.toHaveBeenCalled()

    const tokenThrows = harness([COMPLETED], {
      getToken: async () => {
        throw new Error('boom')
      },
    })
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, tokenThrows.deps))).reason).toBe('not_ready')
    expect(tokenThrows.post).not.toHaveBeenCalled()
  })

  it('an unexpected error from a dependency becomes a safe unavailable failure', async () => {
    const h = harness([new Error('boom tok-1 secret text')])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('unavailable')
    expect(error.message).not.toContain('tok-1')
    expect(error.message).not.toContain('boom')
  })
})

describe('runGameReview: device-only names', () => {
  it('scrubs tool results with the username and the builder names, and keeps the names off the wire', async () => {
    const h = harness([toolCalls(['c1']), COMPLETED])
    h.build.mockReturnValue({ ok: true, input: makeInput(), deviceOnlyNames: ['rival-77', 'Ash Ketchum'] })
    const scrubber = vi.fn(() => (text: string) => text)
    await runGameReview({ gameId: 'g1', tier: 'quick' }, { ...h.deps, scrubber })
    expect(scrubber).toHaveBeenCalledWith([USERNAME, 'rival-77', 'Ash Ketchum'])
    for (const [body] of h.post.mock.calls) {
      const text = JSON.stringify(body).toLowerCase()
      expect(text).not.toContain('rival-77')
      expect(text).not.toContain('ash ketchum')
    }
    expect(JSON.stringify(await db.aiReviews.toArray()).toLowerCase()).not.toContain('rival-77')
  })

  it('a start input that still holds a device-only name stops with leak before any request', async () => {
    const h = harness([COMPLETED], {}, makeInput({ events: [event(1, 'Player drew a card.'), { ...event(2, 'Opponent played Testmon.'), cards: ['Testmon'] }] }))
    h.build.mockReturnValue({
      ok: true,
      input: makeInput({ context: { ...makeInput().context, opponent: { archetypeId: null, name: 'rival-77 deck', confidence: 'unsure' } } }),
      deviceOnlyNames: ['rival-77'],
    })
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('leak')
    expect(h.post).not.toHaveBeenCalled()
    expect(h.getToken).not.toHaveBeenCalled()
  })

  it('a tool result holding a device-only name in a value or a key is replaced by an unavailable error', async () => {
    const inValue: ToolResult = okResult("lost to RIVAL-77's Charizard")
    const inKey: ToolResult = okResult('v1.0.0', { 'notes about rival-77': 1 })
    const clean = okResult()
    const results = [inValue, inKey, clean]
    const h = harness([toolCalls(['c1', 'c2', 'c3']), COMPLETED], { executeTool: async () => results.shift() as ToolResult })
    h.build.mockReturnValue({ ok: true, input: makeInput(), deviceOnlyNames: ['rival-77'] })
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    const sent = h.post.mock.calls[1][0]
    expect(JSON.stringify(sent).toLowerCase()).not.toContain('rival-77')
    expect(sent).toMatchObject({
      toolResults: [
        { callId: 'c1', result: { ok: false, error: 'unavailable' } },
        { callId: 'c2', result: { ok: false, error: 'unavailable' } },
        { callId: 'c3', result: { ok: true } },
      ],
    })
  })

  it('ordinary prose in a result (the matchup coverage note, a plan hypothesis) is sent unchanged', async () => {
    const results = [matchupResult(), planResult()]
    const relay = toolCalls(['c1', 'c2']) as Extract<ReviewResponse, { status: 'tool_calls' }>
    relay.calls[0] = { callId: 'c1', name: 'get_meta_matchup', arguments: '{}' }
    relay.calls[1] = { callId: 'c2', name: 'get_plan_progress', arguments: '{}' }
    const h = harness([relay, COMPLETED], { executeTool: async () => results.shift() as ToolResult })
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(h.post.mock.calls[1][0]).toMatchObject({
      toolResults: [
        { callId: 'c1', result: matchupResult() },
        { callId: 'c2', result: planResult() },
      ],
    })
  })

  it('a result that does not match its shared schema is replaced by an invalid_result error', async () => {
    const broken = { ...okResult(), data: { nope: true } } as ToolResult
    const h = harness([toolCalls(['c1']), COMPLETED], { executeTool: async () => broken })
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(h.post.mock.calls[1][0]).toMatchObject({ toolResults: [{ callId: 'c1', result: { ok: false, error: 'invalid_result' } }] })
  })

  it('with no usable name, text that only needs normalizing is not flagged', async () => {
    const results = [okResult('Zero\u200Bwidth label')]
    const h = harness([toolCalls(['c1']), COMPLETED], { executeTool: async () => results.shift() as ToolResult })
    h.build.mockReturnValue({ ok: true, input: makeInput(), deviceOnlyNames: [] })
    await runGameReview({ gameId: 'g1', tier: 'quick' }, { ...h.deps, username: () => 'ab' })
    expect(h.post.mock.calls[1][0]).toMatchObject({ toolResults: [{ callId: 'c1', result: { ok: true } }] })
  })

  it('a card group cannot vouch for its own possessive in the start input', async () => {
    const vouching = makeInput({
      events: [{ ...event(1, "Player attached Probe Energy to Carol's Othermon."), cards: ["Carol's Othermon"] }],
    })
    const h = harness([COMPLETED], {}, vouching)
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('leak')
    expect(h.post).not.toHaveBeenCalled()
  })

  it('a typed label with a possessive name is refused locally with leak, as the server would refuse it', async () => {
    const context = makeInput().context
    const h = harness([COMPLETED], {}, makeInput({ context: { ...context, opponent: { ...context.opponent, name: "Zorbo's Zekrom" } } }))
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('leak')
    expect(h.post).not.toHaveBeenCalled()
  })

  it('a deck list card name may vouch for its possessive', async () => {
    const own = makeInput({
      deckList: [{ name: "Carol's Othermon", setCode: null, number: null, quantity: 1 }],
      events: [{ ...event(1, "Player attached Probe Energy to Carol's Othermon."), cards: ["Carol's Othermon"] }],
    })
    const h = harness([COMPLETED], {}, own)
    await expect(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)).resolves.toMatchObject({ reused: false })
  })

  it('the aliases are not treated as names', async () => {
    const h = harness([COMPLETED])
    h.build.mockReturnValue({ ok: true, input: makeInput(), deviceOnlyNames: ['Player', 'Opponent'] })
    await expect(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)).resolves.toMatchObject({ reused: false })
  })

  it('a start input whose only name is inside a custom archetype id stops with leak before any request', async () => {
    const context = makeInput().context
    const h = harness([COMPLETED])
    h.build.mockReturnValue({
      ok: true,
      input: makeInput({ context: { ...context, opponent: { ...context.opponent, archetypeId: 'custom-rival-seven-lugia' } } }),
      deviceOnlyNames: ['Rival Seven'],
    })
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('leak')
    expect(h.post).not.toHaveBeenCalled()
  })

  it('a tool result holding a name inside a custom archetype id is replaced by an unavailable error', async () => {
    const results = [okResult('custom-rival-seven-lugia'), okResult()]
    const h = harness([toolCalls(['c1', 'c2']), COMPLETED], { executeTool: async () => results.shift() as ToolResult })
    h.build.mockReturnValue({ ok: true, input: makeInput(), deviceOnlyNames: ['Rival Seven'] })
    await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    const sent = h.post.mock.calls[1][0]
    expect(JSON.stringify(sent).toLowerCase()).not.toContain('rival')
    expect(sent).toMatchObject({
      toolResults: [
        { callId: 'c1', result: { ok: false, error: 'unavailable' } },
        { callId: 'c2', result: { ok: true } },
      ],
    })
  })
})

describe('runGameReview: access', () => {
  it('access denied is not_ready before the game is even loaded', async () => {
    const h = harness([COMPLETED], { status: { ...STATUS, access: 'denied', accessReason: 'not_allowlisted' } })
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('not_ready')
    expect(h.loadGame).not.toHaveBeenCalled()
    expect(h.post).not.toHaveBeenCalled()
  })

  it('access unknown is not_ready, except in the dev mock', async () => {
    const unknown: AiStatus = { ...STATUS, access: 'unknown' }
    const blocked = harness([COMPLETED], { status: unknown })
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, blocked.deps))).reason).toBe('not_ready')
    expect(blocked.post).not.toHaveBeenCalled()
    const mock = harness([COMPLETED], { status: { ...unknown, devMock: true } })
    await expect(runGameReview({ gameId: 'g1', tier: 'quick' }, mock.deps)).resolves.toMatchObject({ reused: false })
  })

  it('verification pending never starts, whatever the access value says', async () => {
    const pending: AiStatus = { ...STATUS, access: 'unknown', accessReason: 'verification_pending' }
    const h = harness([COMPLETED], { status: pending })
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))).reason).toBe('not_ready')
    expect(h.post).not.toHaveBeenCalled()
  })
})

describe('runGameReview: cancel', () => {
  it('a finished review that arrives as Cancel is pressed is saved and the outcome says so', async () => {
    const controller = new AbortController()
    const h = harness([
      async () => {
        controller.abort()
        return COMPLETED
      },
    ])
    const outcome = await runGameReview({ gameId: 'g1', tier: 'quick', signal: controller.signal }, h.deps)
    expect(outcome.savedAfterCancel).toBe(true)
    expect(outcome.reused).toBe(false)
    expect(await db.aiReviews.count()).toBe(1)
  })

  it('a normal finish says savedAfterCancel false', async () => {
    const h = harness([COMPLETED])
    expect((await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)).savedAfterCancel).toBe(false)
  })

  it('Cancel returns control even when a dependency hangs, and the next tap starts fresh', async () => {
    const controller = new AbortController()
    const hung = harness([COMPLETED], { getToken: () => new Promise<string | null>(() => undefined) })
    const first = runGameReview({ gameId: 'g1', tier: 'quick', signal: controller.signal }, hung.deps)
    await vi.waitFor(() => expect(hung.build).toHaveBeenCalled())
    await new Promise(resolve => setTimeout(resolve, 10))
    controller.abort()
    expect((await rejection(first)).reason).toBe('cancelled')

    const fresh = harness([COMPLETED])
    const second = await runGameReview({ gameId: 'g1', tier: 'quick' }, fresh.deps)
    expect(second.reused).toBe(false)
    expect(fresh.post).toHaveBeenCalledTimes(1)
    expect(await db.aiReviews.count()).toBe(1)
  })
})

describe('runGameReview: a save that hangs', () => {
  it('Cancel hands the paid review back as unsaved instead of hanging, and Save again works', async () => {
    const controller = new AbortController()
    vi.spyOn(db.aiReviews, 'add').mockImplementationOnce(() => new Promise(() => undefined) as ReturnType<typeof db.aiReviews.add>)
    const h = harness([COMPLETED], { saveGraceMs: 20 })
    const running = runGameReview({ gameId: 'g1', tier: 'quick', signal: controller.signal }, h.deps)
    await vi.waitFor(() => expect(db.aiReviews.add).toHaveBeenCalled())
    controller.abort()
    const error = await rejection(running)
    expect(error.reason).toBe('save_failed')
    expect(error.unsaved?.draft.output).toEqual(OUTPUT)
    expect(h.post).toHaveBeenCalledTimes(1)
  })
})

describe('runGameReview: tokens', () => {
  it('a refresh that returns the token just refused does not resend', async () => {
    const h = harness([new AiClientError('unauthorized', false), COMPLETED], { getToken: async () => 'tok-1' })
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('sign_in_again')
    expect(h.post).toHaveBeenCalledTimes(1)
  })

  it('auth_unavailable (the token check is down) is not retried and does not ask to sign in', async () => {
    const h = harness([new AiClientError('auth_unavailable', true), COMPLETED])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('auth_unavailable')
    expect(error.retryable).toBe(true)
    expect(describeRunFailure(error.reason)).not.toBe(describeRunFailure('sign_in_again'))
    expect(h.getToken).not.toHaveBeenCalledWith(true)
    expect(h.post).toHaveBeenCalledTimes(1)
  })
})

describe('runGameReview: server answers', () => {
  it('the runner validates every response itself, whatever deps.post did', async () => {
    const garbage = { status: 'completed', review: { summary: 1 } } as unknown as ReviewResponse
    const h = harness([garbage])
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))).reason).toBe('protocol')
    expect(await db.aiReviews.count()).toBe(0)
  })

  const OTHER: ReviewResponse = {
    status: 'completed',
    review: OUTPUT,
    meta: { ...META, model: 'model-other', promptVersion: 'p2', cardDataVersion: 'cards-2' },
  }

  it('a response whose versions differ from the status keeps the requested hash and records the server values', async () => {
    const h = harness([OTHER])
    const outcome = await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    expect(outcome.statusMismatch).toBe(true)
    expect(outcome.review).toMatchObject({ model: 'model-other', promptVersion: 'p2', cardDataVersion: 'cards-2', tier: 'quick' })
    expect(outcome.review.inputHash).toBe(
      await inputHash({ promptVersion: 'p1', model: 'model-q', tier: 'quick', cardDataVersion: 'cards-1', input: makeInput() }),
    )
    expect(await db.aiReviews.count()).toBe(1)
  })

  it('after a mismatch, the next run with the same status reuses the stored review and sends nothing', async () => {
    const first = harness([OTHER])
    await runGameReview({ gameId: 'g1', tier: 'quick' }, first.deps)
    const second = harness([COMPLETED])
    const again = await runGameReview({ gameId: 'g1', tier: 'quick' }, second.deps)
    expect(again.reused).toBe(true)
    expect(second.post).not.toHaveBeenCalled()
    expect(await db.aiReviews.count()).toBe(1)
  })

  it('a second tab waiting on the lock reuses a review saved after a mismatch', async () => {
    const names: string[] = []
    let releaseOtherTab: () => void = () => undefined
    const otherTab = new Promise<void>(resolve => {
      releaseOtherTab = resolve
    })
    vi.stubGlobal('navigator', {
      locks: {
        request: async (name: string, _options: unknown, callback: () => Promise<unknown>) => {
          names.push(name)
          await otherTab
          return callback()
        },
      },
    })
    const waiting = harness([COMPLETED])
    const running = runGameReview({ gameId: 'g1', tier: 'quick' }, waiting.deps)
    const key = await inputHash({ promptVersion: 'p1', model: 'model-q', tier: 'quick', cardDataVersion: 'cards-1', input: makeInput() })
    await vi.waitFor(() => expect(names).toEqual([`lgs-ai-review:${key}`]))
    // The other tab finished with a mismatching response, stored under the requested key.
    await saveReview({
      kind: 'game',
      gameId: 'g1',
      seriesId: 's1',
      inputHash: key,
      contentHash: await contentHash(makeInput()),
      parserVersion: 2,
      promptVersion: 'p2',
      model: 'model-other',
      tier: 'quick',
      cardDataVersion: 'cards-2',
      output: OUTPUT,
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1, rounds: 1 },
      droppedFindings: 0,
      clampedFindings: 0,
    })
    releaseOtherTab()
    const outcome = await running
    expect(outcome.reused).toBe(true)
    expect(waiting.post).not.toHaveBeenCalled()
  })

  it('a matching response reports no mismatch', async () => {
    const h = harness([COMPLETED])
    expect((await runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)).statusMismatch).toBe(false)
  })
})

describe('runGameReview: other tabs', () => {
  it('waits for the cross-tab lock, then finds the review the other tab saved and sends nothing', async () => {
    const names: string[] = []
    let releaseOtherTab: () => void = () => undefined
    const otherTab = new Promise<void>(resolve => {
      releaseOtherTab = resolve
    })
    const h = harness([COMPLETED])
    vi.stubGlobal('navigator', {
      locks: {
        request: async (name: string, _options: unknown, callback: () => Promise<unknown>) => {
          names.push(name)
          await otherTab
          return callback()
        },
      },
    })
    const running = runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)
    const key = await inputHash({ promptVersion: 'p1', model: 'model-q', tier: 'quick', cardDataVersion: 'cards-1', input: makeInput() })
    await vi.waitFor(() => expect(names).toEqual([`lgs-ai-review:${key}`]))
    await saveReview({
      kind: 'game',
      gameId: 'g1',
      seriesId: 's1',
      inputHash: key,
      contentHash: await contentHash(makeInput()),
      parserVersion: 2,
      promptVersion: 'p1',
      model: 'model-q',
      tier: 'quick',
      cardDataVersion: 'cards-1',
      output: OUTPUT,
      toolCalls: [],
      usage: { inputTokens: 1, outputTokens: 1, rounds: 1 },
      droppedFindings: 0,
      clampedFindings: 0,
    })
    releaseOtherTab()
    const outcome = await running
    expect(outcome.reused).toBe(true)
    expect(h.post).not.toHaveBeenCalled()
  })

  it('runs without the Web Locks API', async () => {
    vi.stubGlobal('navigator', {})
    const h = harness([COMPLETED])
    await expect(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps)).resolves.toMatchObject({ reused: false })
  })
})

describe('runGameReview: size and anonymity refusals', () => {
  it('state_too_large on the start request: nothing was paid and the text says so', async () => {
    const h = harness([new AiClientError('state_too_large', false)])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('state_too_large')
    expect(error.retryable).toBe(false)
    expect(error.earlierTurnsPaid).toBe(false)
    expect(describeRunFailure(error.reason, error.earlierTurnsPaid)).toBe('This game is too long to review in one pass. Nothing was charged.')
    expect(h.post).toHaveBeenCalledTimes(1)
    expect(await db.aiReviews.count()).toBe(0)
  })

  it('state_too_large on a continue request: earlier turns were paid, not retried', async () => {
    const h = harness([toolCalls(['c1']), new AiClientError('state_too_large', false), COMPLETED])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('state_too_large')
    expect(error.earlierTurnsPaid).toBe(true)
    expect(error.retryable).toBe(false)
    expect(describeRunFailure(error.reason, error.earlierTurnsPaid)).toContain('already charged')
    expect(h.post).toHaveBeenCalledTimes(2)
    expect(await db.aiReviews.count()).toBe(0)
  })

  it('not_anonymized on the start request says the server could not confirm anonymity and nothing was charged', async () => {
    const h = harness([new AiClientError('not_anonymized', false)])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('not_anonymized')
    expect(error.earlierTurnsPaid).toBe(false)
    const text = describeRunFailure(error.reason, error.earlierTurnsPaid)
    expect(text).toContain('could not confirm')
    expect(text).toContain('Nothing was charged')
    expect(h.post).toHaveBeenCalledTimes(1)
  })

  it('incomplete is not resent', async () => {
    const h = harness([new AiClientError('incomplete', false), COMPLETED])
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))).reason).toBe('incomplete')
    expect(h.post).toHaveBeenCalledTimes(1)
  })

  it('a failure with no response yet reports no earlier paid turn', async () => {
    const h = harness([new AiClientError('busy', true)])
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))).earlierTurnsPaid).toBe(false)
  })
})

describe('previewReview', () => {
  const ARGS = { gameId: 'g1', tier: 'quick' as const }

  it('its inputKey is the inputHash of the row a run then stores, and it sends and stores nothing', async () => {
    const h = harness([COMPLETED])
    const preview = await previewReview(ARGS, h.deps)
    expect(preview.ok).toBe(true)
    if (!preview.ok) return
    expect(preview.existing).toBeNull()
    expect(preview.events).toEqual(makeInput().events)
    expect(preview.stats).toEqual(makeInput().stats)
    expect(preview.contentKey).toBe(await contentHash(makeInput()))
    expect(h.post).not.toHaveBeenCalled()
    expect(h.getToken).not.toHaveBeenCalled()
    expect(await db.aiReviews.count()).toBe(0)

    const { review } = await runGameReview(ARGS, h.deps)
    expect(review.inputHash).toBe(preview.inputKey)
    expect(review.contentHash).toBe(preview.contentKey)
  })

  it('works without the stored consent (it sends nothing)', async () => {
    const h = harness([], { hasConsent: () => false })
    expect((await previewReview(ARGS, h.deps)).ok).toBe(true)
  })

  it.each(['opponent_not_found', 'name_too_short', 'leak', 'username_not_in_log'] as const)('a build failure %s is returned as the reason, with no request', async reason => {
    const h = harness([COMPLETED])
    h.build.mockReturnValue({ ok: false, reason })
    expect(await previewReview(ARGS, h.deps)).toEqual({ ok: false, reason })
    expect(h.post).not.toHaveBeenCalled()
    expect(h.getToken).not.toHaveBeenCalled()
  })

  it('runs the same local sendability checks: a leaking input, a not-ready status, a missing game', async () => {
    const leaky = harness([COMPLETED], {}, makeInput({ events: [event(1, 'player-01 played Testmon.')] }))
    expect(await previewReview(ARGS, leaky.deps)).toEqual({ ok: false, reason: 'leak' })
    const notReady = harness([COMPLETED], { status: { ...STATUS, access: 'denied' } })
    expect(await previewReview(ARGS, notReady.deps)).toEqual({ ok: false, reason: 'not_ready' })
    const missing = harness([COMPLETED])
    missing.loadGame.mockResolvedValue(null)
    expect(await previewReview(ARGS, missing.deps)).toEqual({ ok: false, reason: 'game_not_found' })
  })

  it('returns an existing completed review', async () => {
    const h = harness([COMPLETED])
    const { review } = await runGameReview(ARGS, h.deps)
    const preview = await previewReview(ARGS, harness([]).deps)
    expect(preview.ok && preview.existing?.id).toBe(review.id)
  })

  it('never contains a device-only name, and never throws', async () => {
    const h = harness([COMPLETED])
    h.build.mockReturnValue({ ok: true, input: makeInput(), deviceOnlyNames: ['rival-77', 'Ash Ketchum'] })
    const text = JSON.stringify(await previewReview(ARGS, h.deps)).toLowerCase()
    expect(text).not.toContain('rival-77')
    expect(text).not.toContain('ash ketchum')
    expect(text).not.toContain(USERNAME)
    h.loadGame.mockRejectedValue(new Error('boom'))
    expect(await previewReview(ARGS, h.deps)).toEqual({ ok: false, reason: 'unavailable' })
  })
})

describe('runGameReview: exact earlierTurnsPaid', () => {
  it('a response that fails the runner schema check still counts as a paid turn', async () => {
    const garbage = { status: 'completed', review: { summary: 1 } } as unknown as ReviewResponse
    const h = harness([garbage])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))
    expect(error.reason).toBe('protocol')
    expect(error.earlierTurnsPaid).toBe(true)
  })

  it('a 2xx body the client could not use (modelCalled) counts as a paid turn', async () => {
    const h = harness([new AiClientError('protocol', false, true)])
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))).earlierTurnsPaid).toBe(true)
  })

  it('an error answer (no model call) does not', async () => {
    const h = harness([new AiClientError('protocol', false)])
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))).earlierTurnsPaid).toBe(false)
  })

  it("the owner's own Cancel after a paid round reports it", async () => {
    const controller = new AbortController()
    const h = harness([
      toolCalls(['c1'], 1),
      (_body, _token, signal) =>
        new Promise<ReviewResponse>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
          controller.abort()
        }),
    ])
    const error = await rejection(runGameReview({ gameId: 'g1', tier: 'quick', signal: controller.signal }, h.deps))
    expect(error.reason).toBe('cancelled')
    expect(error.earlierTurnsPaid).toBe(true)
  })

  it("the owner's Cancel while a dependency hangs after a paid turn reports it, and before any turn does not", async () => {
    const controller = new AbortController()
    const hangingTool = vi.fn<RunDeps['executeTool']>(() => new Promise<ToolResult>(() => undefined))
    const h = harness([toolCalls(['c1'], 1)], { executeTool: hangingTool })
    const running = runGameReview({ gameId: 'g1', tier: 'quick', signal: controller.signal }, h.deps)
    await vi.waitFor(() => expect(hangingTool).toHaveBeenCalled())
    controller.abort()
    expect((await rejection(running)).earlierTurnsPaid).toBe(true)

    const early = new AbortController()
    const hung = harness([COMPLETED], { getToken: () => new Promise<string | null>(() => undefined) })
    const first = runGameReview({ gameId: 'g1', tier: 'deep', signal: early.signal }, hung.deps)
    await vi.waitFor(() => expect(hung.build).toHaveBeenCalled())
    await new Promise(resolve => setTimeout(resolve, 10))
    early.abort()
    expect((await rejection(first)).earlierTurnsPaid).toBe(false)
  })

  it('state_too_large after a paid start turn reports it', async () => {
    const h = harness([toolCalls(['c1']), new AiClientError('state_too_large', false)])
    expect((await rejection(runGameReview({ gameId: 'g1', tier: 'quick' }, h.deps))).earlierTurnsPaid).toBe(true)
  })
})

describe('runGameReview: late saves and reused mismatch', () => {
  it('a save that finished but never reported back is a saved review, not save_failed', async () => {
    const controller = new AbortController()
    vi.mocked(reviewRepo.saveReview).mockImplementationOnce(async (draft, now) => {
      const { saveReview: real } = await vi.importActual<typeof import('../reviews/reviewRepo')>('../reviews/reviewRepo')
      await real(draft, now)
      controller.abort()
      return new Promise(() => undefined)
    })
    const h = harness([COMPLETED], { saveGraceMs: 20 })
    const outcome = await runGameReview({ gameId: 'g1', tier: 'quick', signal: controller.signal }, h.deps)
    expect(outcome.reused).toBe(false)
    expect(outcome.savedAfterCancel).toBe(true)
    expect(await db.aiReviews.count()).toBe(1)
  })

  it('a reused review reports statusMismatch by comparing its row with the current status', async () => {
    const first = harness([{ status: 'completed', review: OUTPUT, meta: { ...META, model: 'model-other' } }])
    await runGameReview({ gameId: 'g1', tier: 'quick' }, first.deps)
    const again = await runGameReview({ gameId: 'g1', tier: 'quick' }, harness([]).deps)
    expect(again.reused).toBe(true)
    expect(again.statusMismatch).toBe(true)

    await db.aiReviews.clear()
    await runGameReview({ gameId: 'g1', tier: 'quick' }, harness([COMPLETED]).deps)
    const same = await runGameReview({ gameId: 'g1', tier: 'quick' }, harness([]).deps)
    expect(same.reused).toBe(true)
    expect(same.statusMismatch).toBe(false)
  })
})

describe('describeRunFailure', () => {
  const REASONS: RunFailure[] = [
    'no_consent',
    'not_ready',
    'sign_in_again',
    'game_not_found',
    'no_log',
    'username_missing',
    'username_not_in_log',
    'empty',
    'leak',
    'opponent_not_found',
    'name_too_short',
    'name_conflicts_with_log_words',
    'invalid_game',
    'cancelled',
    'save_failed',
    'auth_unavailable',
    'too_many_rounds',
    'network',
    'unavailable',
    'protocol',
    'disabled',
    'not_configured',
    'unauthorized',
    'forbidden',
    'bad_request',
    'payload_too_large',
    'not_anonymized',
    'state_invalid',
    'state_expired',
    'state_too_large',
    'busy',
    'upstream_unavailable',
    'upstream_timeout',
    'spend_limit',
    'refused',
    'incomplete',
    'internal',
  ]

  it('every reason has a safe text without em dashes', () => {
    for (const reason of REASONS) {
      const text = describeRunFailure(reason)
      expect(text.length).toBeGreaterThan(10)
      expect(text).not.toContain('—')
    }
  })

  it('the texts are distinct per advice, never the server message', () => {
    expect(describeRunFailure('sign_in_again')).toBe(describeRunFailure('unauthorized'))
    expect(describeRunFailure('busy')).not.toBe(describeRunFailure('spend_limit'))
  })
})
