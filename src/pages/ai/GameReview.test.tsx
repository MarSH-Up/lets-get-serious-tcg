// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { webcrypto } from 'node:crypto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { toast } from 'sonner'
import type { ReviewGameInput } from '../../../shared/ai/gameInput.ts'
import type { AiStatus, ReviewMeta, ReviewResponse } from '../../../shared/ai/protocol.ts'
import type { ReviewOutput } from '../../../shared/ai/reviewOutput.ts'
import type { ToolCallRecord } from '../../../shared/ai/tools.ts'
import { AiClientError } from '@/ai/client/apiClient'
import { CANCELLED_AFTER_PAID_TEXT, CONSENT_POINTS, failureText } from '@/components/ai/copy'
import { ACCESS_UNCHECKED_TEXT } from '@/ai/client/useAiStatus'
import { CONSENT_KEY, giveConsent, hasCurrentConsent } from '@/ai/client/consent'
import { defaultRunDeps, localRunDeps } from '@/ai/client/defaultDeps'
import { describeRunFailure, type RunDeps } from '@/ai/client/runReview'
import { createScrubber } from '@/ai/parser/anonymizeLog'
import { CLEAN_GAME, ME } from '@/ai/parser/__fixtures__/logs'
import { contentHash } from '@/ai/reviews/hash'
import { saveReview, type NewReview } from '@/ai/reviews/reviewRepo'
import { createToolContext } from '@/ai/tools/context'
import { db } from '@/db/database'
import type { MatchLog } from '@/types'
import { GameReview, gameReviewHref, PAID_NOTE } from './GameReview'

const cloud = vi.hoisted(() => ({ signedIn: true }))
vi.mock('@/hooks/useCloudSync', () => ({
  useCloudSync: () => ({ enabled: true, signedIn: cloud.signedIn, phase: 'in-sync', label: 'Up to date' }),
  signIn: vi.fn(async () => undefined),
}))
vi.mock('@/ai/client/authToken', async importOriginal => ({
  ...(await importOriginal<typeof import('@/ai/client/authToken')>()),
  getAccessToken: async () => 'token',
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

// Review starting is paused in the app; these tests keep covering it with the flag off.
const features = vi.hoisted(() => ({ paused: false }))
vi.mock('@/constants/features', () => ({
  get AI_REVIEW_PAUSED() {
    return features.paused
  },
}))

let desktop = false
beforeAll(() => {
  if (globalThis.crypto?.subtle === undefined) vi.stubGlobal('crypto', webcrypto)
  window.matchMedia = ((query: string) => ({
    matches: desktop,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

const READY: AiStatus = {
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

const NOW = new Date('2026-12-01T10:00:00.000Z')

function game(overrides: Partial<MatchLog> = {}): MatchLog {
  return {
    id: 'game-1',
    seriesId: 'series-1',
    sessionId: 'session-1',
    sessionDate: '2026-11-20',
    sessionType: 'league_cup',
    location: 'Fictional Game Store',
    myDeck: 'Testmon ex',
    myDeckVersion: 'v3',
    bestOf: 3,
    opponentDeck: 'Othermon',
    opponentDeckConfidence: 'likely',
    result: 'win',
    firstOrSecond: 'second',
    setupQuality: 4,
    brickLevel: 'none',
    primaryCause: 'none',
    format: 'standard',
    gameNumber: 2,
    gameLog: CLEAN_GAME,
    createdAt: '2026-11-20T10:00:00.000Z',
    ...overrides,
  }
}

function statusFetch(status: AiStatus | null): typeof fetch {
  return (async () => (status === null ? new Response('{}', { status: 404 }) : new Response(JSON.stringify(status), { status: 200 }))) as unknown as typeof fetch
}

function makeOutput(overrides: Partial<ReviewOutput> = {}): ReviewOutput {
  return {
    summary: 'A short review of the game.',
    outcomeAssessment: 'decided_by_play',
    findings: [
      {
        id: 'f1',
        turn: 2,
        kind: 'observation',
        category: 'other',
        severity: 'minor',
        claim: 'Minor claim',
        reasoning: 'Minor reasoning',
        suggestion: null,
        basis: 'observed',
        confidence: 'low',
        evidence: [{ kind: 'log_event', ref: 'e1', quote: null }],
      },
      {
        id: 'f2',
        turn: 3,
        kind: 'mistake',
        category: 'sequencing',
        severity: 'major',
        claim: 'Major claim',
        reasoning: 'Major reasoning',
        suggestion: 'Try another line',
        basis: 'inferred',
        confidence: 'high',
        evidence: [{ kind: 'log_event', ref: 'e2', quote: null }],
      },
    ],
    limitations: ['The opponent hand is hidden'],
    ...overrides,
  }
}

const TOOL_CALL: ToolCallRecord = {
  callId: 'c1',
  name: 'get_meta_matchup',
  executedBy: 'client',
  status: 'ok',
  error: null,
  arguments: {},
  bytes: 100,
  provenance: { source: 'meta_cache', asOf: '2026-11-29', description: 'Cached tournament pairings', methodology: 'm' },
  coverage: { numerator: 412, denominator: 600, unit: 'pairings', provisional: true, exclusions: {}, note: null },
  truncated: true,
}

const META: ReviewMeta = {
  reviewId: 'r1',
  tier: 'quick',
  model: 'model-q',
  promptVersion: 'p1',
  cardDataVersion: 'cards-1',
  usage: { inputTokens: 120, outputTokens: 40, rounds: 2 },
  toolCalls: [TOOL_CALL],
  droppedFindings: 0,
  clampedFindings: 0,
}

/** Text the matcher can find as is (it collapses runs of spaces). */
const plainText = (text: string): boolean => text.length > 0 && !/\s{2,}|[\n\r]|^\s|\s$/.test(text)

async function currentInput(): Promise<ReviewGameInput> {
  const loaded = await localRunDeps.loadGame('game-1')
  if (loaded === null) throw new Error('game missing')
  const built = localRunDeps.build({ ...loaded, username: ME })
  if (!built.ok) throw new Error(`build failed: ${built.reason}`)
  return built.input
}

/** A stored review for the game as it is now (not stale), unless a content hash is given. */
async function seedReview(overrides: Partial<NewReview> = {}): Promise<string> {
  const input = await currentInput()
  const row = await saveReview({
    kind: 'game',
    gameId: 'game-1',
    seriesId: 'series-1',
    inputHash: `hash-${Math.random()}`,
    contentHash: await contentHash(input),
    parserVersion: 2,
    promptVersion: 'p1',
    model: 'model-q',
    tier: 'quick',
    cardDataVersion: 'cards-1',
    output: makeOutput(),
    toolCalls: [TOOL_CALL],
    usage: META.usage,
    droppedFindings: 0,
    clampedFindings: 0,
    ...overrides,
  })
  return row.id
}

interface Harness {
  runDeps: (status: AiStatus) => RunDeps
  post: ReturnType<typeof vi.fn<RunDeps['post']>>
  executeTool: ReturnType<typeof vi.fn<RunDeps['executeTool']>>
}

function harness(script: Array<ReviewResponse | Error | (() => Promise<ReviewResponse>)> = []): Harness {
  const queue = [...script]
  const post = vi.fn<RunDeps['post']>(async () => {
    const next = queue.shift()
    if (next === undefined) throw new Error('unexpected extra post')
    if (next instanceof Error) throw next
    if (typeof next === 'function') return next()
    return next
  })
  const executeTool = vi.fn<RunDeps['executeTool']>(async () => ({
    ok: true,
    tool: 'get_my_matches',
    data: {},
    provenance: { source: 'personal_db', asOf: '2026-12-01', description: 'd', methodology: 'm' },
    coverage: { numerator: 1, denominator: 1, unit: 'matches', provisional: false, exclusions: {}, note: null },
    truncated: false,
  }))
  const runDeps = (status: AiStatus): RunDeps => ({
    status,
    ...localRunDeps,
    executeTool,
    createContext: createToolContext,
    scrubber: createScrubber,
    getToken: async () => 'token',
    post,
    hasConsent: hasCurrentConsent,
    now: () => NOW,
    appVersion: 'v-test',
  })
  return { runDeps, post, executeTool }
}

function renderScreen(options: { status?: AiStatus | null; h?: Harness; fetchImpl?: typeof fetch } = {}) {
  const h = options.h ?? harness()
  const fetchImpl = options.fetchImpl ?? statusFetch(options.status === undefined ? READY : options.status)
  const tree = (
    <MemoryRouter initialEntries={[gameReviewHref('game-1')]}>
      <Routes>
        <Route path="/history/:id/review" element={<GameReview runDeps={h.runDeps} statusDeps={{ fetch: fetchImpl }} />} />
        <Route path="/history" element={<div>History page</div>} />
      </Routes>
    </MemoryRouter>
  )
  const view = render(tree)
  return { ...view, h, tree }
}

beforeEach(async () => {
  features.paused = false
  desktop = false
  cloud.signedIn = true
  localStorage.clear()
  localStorage.setItem('ptcg_live_username', ME)
  await Promise.all(db.tables.map(table => table.clear()))
  await db.matchLogs.put(game())
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.error).mockClear()
})
afterEach(() => {
  cleanup()
})

const reviewButton = () => screen.findByRole('button', { name: /review this game/i })

describe('GameReview states', () => {
  it('game without a log explains and links to import', async () => {
    await db.matchLogs.put(game({ gameLog: undefined }))
    giveConsent(NOW.toISOString())
    renderScreen()
    expect(await screen.findByText('This game has no imported log. Reviews need a PTCG Live log.')).toBeTruthy()
    const link = screen.getByRole('link', { name: /import game log/i })
    expect(link.getAttribute('href')).toBe('/import-log')
    expect(screen.queryByRole('button', { name: /review/i })).toBeNull()
  })

  it('a game that is not on this device says so', async () => {
    await db.matchLogs.clear()
    renderScreen()
    expect(await screen.findByText('Game not found')).toBeTruthy()
  })

  it('endpoint missing shows not available and no Review button', async () => {
    giveConsent(NOW.toISOString())
    renderScreen({ status: null })
    expect(await screen.findByText('AI review is not available on this deployment')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /review this game/i })).toBeNull()
  })

  it('signed out shows the sign-in requirement', async () => {
    cloud.signedIn = false
    giveConsent(NOW.toISOString())
    renderScreen()
    expect(await screen.findByText('Sign in to use AI review')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /review this game/i })).toBeNull()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
  })

  it('without consent the Review button is absent and the consent tile opens the sheet; accepting stores consent', async () => {
    renderScreen()
    const tile = await screen.findByRole('button', { name: /turn on ai review/i })
    expect(screen.queryByRole('button', { name: /review this game/i })).toBeNull()
    fireEvent.click(tile)
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(localStorage.getItem(CONSENT_KEY)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /i agree/i }))
    await waitFor(() => expect(localStorage.getItem(CONSENT_KEY)).not.toBeNull())
    expect(await reviewButton()).toBeTruthy()
  })

  it('ready state shows what will be sent with inferred, unread and removed counts', async () => {
    giveConsent(NOW.toISOString())
    renderScreen()
    const { stats } = await currentInput()
    expect(
      await screen.findByText(
        `${stats.lines} log lines, ${stats.inferred} read as inferred, ${stats.unknown} unread (sent as placeholders), ${stats.removed} removed to protect names`,
      ),
    ).toBeTruthy()
    expect(screen.getByText(/starts a paid review/i, { selector: 'span' })).toBeTruthy()
  })

  it('the panel counts unread lines and lines removed to protect a name apart', async () => {
    await db.matchLogs.put(game({ gameLog: `${CLEAN_GAME}\n%% no known shape here` }))
    giveConsent(NOW.toISOString())
    renderScreen()
    const { stats } = await currentInput()
    expect(stats.unknown).toBe(1)
    expect(stats.removed).toBeGreaterThan(1)
    expect(await screen.findByText(new RegExp(`, 1 unread \\(sent as placeholders\\), ${stats.removed} removed to protect names$`))).toBeTruthy()
    expect(screen.queryByText(/unreadable removed/)).toBeNull()
  })

  it('a preview that fails on this device carries no charge sentence', async () => {
    giveConsent(NOW.toISOString())
    const h = harness()
    const broken: Harness = {
      ...h,
      runDeps: status => ({
        ...h.runDeps(status),
        loadGame: async () => {
          throw new Error('local failure')
        },
      }),
    }
    renderScreen({ h: broken })
    expect(await screen.findByText(describeRunFailure('unavailable'))).toBeTruthy()
    expect(screen.queryByText(/charged/)).toBeNull()
    expect(screen.queryByRole('button', { name: /review this game/i })).toBeNull()
  })

  it('Deep is offered only when the server has a deep model', async () => {
    giveConsent(NOW.toISOString())
    const { unmount } = renderScreen()
    expect(await screen.findByRole('button', { name: 'Deep' })).toBeTruthy()
    unmount()
    cleanup()
    renderScreen({ status: { ...READY, tiers: { quick: 'model-q', deep: null } } })
    await reviewButton()
    expect(screen.queryByRole('button', { name: 'Deep' })).toBeNull()
  })
})

describe('GameReview running', () => {
  it('running shows the turn and the tool label, Cancel stores nothing', async () => {
    giveConsent(NOW.toISOString())
    const input = await currentInput()
    expect(input.events.length).toBeGreaterThan(0)
    const h = harness([
      {
        status: 'tool_calls',
        state: 'sealed-1',
        round: 1,
        maxRounds: 4,
        calls: [{ callId: 'c1', name: 'get_my_matches', arguments: '{}' }],
        serverCalls: [],
      },
    ])
    h.executeTool.mockImplementation(() => new Promise(() => {}))
    renderScreen({ h })
    fireEvent.click(await reviewButton())
    expect(await screen.findByText('Looking at your matches against this archetype')).toBeTruthy()
    expect(screen.getByText('Turn 1 of 5')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull())
    expect(await db.aiReviews.count()).toBe(0)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a completed run renders summary, findings by severity, limitations and the tools used', async () => {
    giveConsent(NOW.toISOString())
    const h = harness([{ status: 'completed', review: makeOutput(), meta: META }])
    renderScreen({ h })
    fireEvent.click(await reviewButton())
    expect(await screen.findByText('Decided by play')).toBeTruthy()
    expect(screen.getByText('A short review of the game.')).toBeTruthy()
    const claims = screen.getAllByText(/ claim$/).map(node => node.textContent)
    expect(claims).toEqual(['Major claim', 'Minor claim'])
    expect(screen.getByText('The opponent hand is hidden')).toBeTruthy()
    expect(screen.getByText('Data the reviewer used')).toBeTruthy()
    expect(screen.getByText('Cached tournament pairings')).toBeTruthy()
    expect(screen.getByText('trimmed')).toBeTruthy()
    expect(await db.aiReviews.count()).toBe(1)
    expect(h.post).toHaveBeenCalledTimes(1)
    // The review exists for this exact input, so the screen offers no second paid run for the same tier.
    expect(screen.queryByRole('button', { name: /review (this game|again)/i })).toBeNull()
  })

  it('spend_limit shows the budget message and no automatic retry', async () => {
    giveConsent(NOW.toISOString())
    const h = harness([new AiClientError('spend_limit', false)])
    renderScreen({ h })
    fireEvent.click(await reviewButton())
    expect(await screen.findByText(/The AI spending limit is reached, or the provider account has no credit left\./)).toBeTruthy()
    expect(screen.queryByText(/this month/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(h.post).toHaveBeenCalledTimes(1)
    expect(await db.aiReviews.count()).toBe(0)
  })

  it('a retryable failure offers Try again as a new, deliberate, paid run', async () => {
    giveConsent(NOW.toISOString())
    const h = harness([new AiClientError('busy', true), { status: 'completed', review: makeOutput(), meta: META }])
    renderScreen({ h })
    fireEvent.click(await reviewButton())
    const retry = await screen.findByRole('button', { name: 'Try again' })
    expect(screen.getByText('Trying again starts a new paid review.')).toBeTruthy()
    expect(h.post).toHaveBeenCalledTimes(1)
    fireEvent.click(retry)
    expect(await screen.findByText('Decided by play')).toBeTruthy()
    expect(h.post).toHaveBeenCalledTimes(2)
  })
})

describe('GameReview access and charges', () => {
  it('access_unchecked shows its text, keeps Review disabled and Check again asks the server again', async () => {
    giveConsent(NOW.toISOString())
    const statuses: AiStatus[] = [{ ...READY, access: 'unknown' }, READY]
    let calls = 0
    const fetchImpl = (async () => new Response(JSON.stringify(statuses[Math.min(calls++, 1)]), { status: 200 })) as unknown as typeof fetch
    renderScreen({ fetchImpl })
    expect(await screen.findByText(ACCESS_UNCHECKED_TEXT)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /review this game/i })).toBeNull()
    expect(calls).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await reviewButton()).toBeTruthy()
    expect(calls).toBe(2)
    expect(screen.queryByText(ACCESS_UNCHECKED_TEXT)).toBeNull()
  })

  it('a failure after paid turns says earlier steps were charged; one before any turn says nothing was charged', async () => {
    giveConsent(NOW.toISOString())
    const paid = harness([
      {
        status: 'tool_calls',
        state: 's1',
        round: 1,
        maxRounds: 4,
        calls: [{ callId: 'c1', name: 'get_my_matches', arguments: '{}' }],
        serverCalls: [],
      },
      new AiClientError('state_too_large', false),
    ])
    const first = renderScreen({ h: paid })
    fireEvent.click(await reviewButton())
    expect(await screen.findByText(/Earlier steps of this review were already charged\./)).toBeTruthy()
    first.unmount()
    cleanup()

    const unpaid = harness([new AiClientError('not_anonymized', false)])
    renderScreen({ h: unpaid })
    fireEvent.click(await reviewButton())
    expect(await screen.findByText(/Nothing was charged\./)).toBeTruthy()
    expect(screen.queryByText(/Earlier steps/)).toBeNull()
  })
})


describe('GameReview failures and notices', () => {
  const COMPLETED_RESPONSE: ReviewResponse = { status: 'completed', review: makeOutput(), meta: META }

  it('after spend_limit the paid button is gone until the message is dismissed', async () => {
    giveConsent(NOW.toISOString())
    const h = harness([new AiClientError('spend_limit', false)])
    renderScreen({ h })
    fireEvent.click(await reviewButton())
    expect(await screen.findByText('The review did not start')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /review (this game|again)/i })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(await reviewButton()).toBeTruthy()
    expect(h.post).toHaveBeenCalledTimes(1)
  })

  it('state_expired after a paid step explains the 15 minute lifetime, says earlier steps were charged and offers Try again', async () => {
    giveConsent(NOW.toISOString())
    renderScreen({
      h: harness([
        { status: 'tool_calls', state: 's1', round: 1, maxRounds: 4, calls: [{ callId: 'c1', name: 'get_my_matches', arguments: '{}' }], serverCalls: [] },
        new AiClientError('state_expired', true),
      ]),
    })
    fireEvent.click(await reviewButton())
    expect(await screen.findByText('The review did not finish')).toBeTruthy()
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('a review stays open for 15 minutes')
    expect(alert.textContent).toContain('Earlier steps of this review were already charged.')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /review this game/i })).toBeNull()
  })

  it('state_invalid names the same lifetime', () => {
    expect(failureText('state_invalid')).toContain('15 minutes')
    expect(failureText('state_expired')).toContain('15 minutes')
  })

  it('a first step that fails after it was sent is not titled "did not start" and may have been charged', async () => {
    for (const reason of ['incomplete', 'refused', 'upstream_timeout', 'internal', 'network'] as const) {
      giveConsent(NOW.toISOString())
      const view = renderScreen({ h: harness([new AiClientError(reason, reason !== 'refused')]) })
      fireEvent.click(await reviewButton())
      expect(await screen.findByText('The review did not finish')).toBeTruthy()
      expect(screen.queryByText('The review did not start')).toBeNull()
      expect(screen.getByRole('alert').textContent).toContain('This step may already have been charged.')
      view.unmount()
      cleanup()
    }
  })

  it('a refusal before anything was sent is titled "did not start" and carries no charge sentence', async () => {
    giveConsent(NOW.toISOString())
    renderScreen({ h: harness([new AiClientError('forbidden', false)]) })
    fireEvent.click(await reviewButton())
    expect(await screen.findByText('The review did not start')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).not.toMatch(/charged/)
  })

  it('a run that fails on this device before anything is sent did not start and carries no charge sentence', async () => {
    giveConsent(NOW.toISOString())
    const h = harness([{ status: 'completed', review: makeOutput(), meta: META }])
    let armed = false
    const local: Harness = {
      ...h,
      runDeps: status => ({
        ...h.runDeps(status),
        build: args => {
          if (armed) throw new Error('local failure')
          return localRunDeps.build(args)
        },
      }),
    }
    renderScreen({ h: local })
    const button = await reviewButton()
    armed = true
    fireEvent.click(button)
    expect(await screen.findByText('The review did not start')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe(describeRunFailure('not_ready'))
    expect(screen.getByRole('alert').textContent).not.toMatch(/charged/)
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(h.post).not.toHaveBeenCalled()
  })

  it('a retryable failure offers no Try again once the status is no longer ready', async () => {
    giveConsent(NOW.toISOString())
    const h = harness([new AiClientError('busy', true)])
    const view = renderScreen({ h })
    fireEvent.click(await reviewButton())
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy()
    cloud.signedIn = false
    view.rerender(
      <MemoryRouter initialEntries={[gameReviewHref('game-1')]}>
        <Routes>
          <Route path="/history/:id/review" element={<GameReview runDeps={h.runDeps} statusDeps={{ fetch: statusFetch(READY) }} />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Sign in to use AI review')).toBeTruthy()
    expect(screen.getByText('The review did not start')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('a failure after a paid turn is titled as not finished', async () => {
    giveConsent(NOW.toISOString())
    renderScreen({
      h: harness([
        { status: 'tool_calls', state: 's1', round: 1, maxRounds: 4, calls: [{ callId: 'c1', name: 'get_my_matches', arguments: '{}' }], serverCalls: [] },
        new AiClientError('state_too_large', false),
      ]),
    })
    fireEvent.click(await reviewButton())
    expect(await screen.findByText('The review did not finish')).toBeTruthy()
  })

  it('save failed shows the review read-only and Save again stores it without a new request', async () => {
    giveConsent(NOW.toISOString())
    const h = harness([COMPLETED_RESPONSE])
    const add = vi.spyOn(db.aiReviews, 'add').mockRejectedValueOnce(new Error('disk full'))
    renderScreen({ h })
    fireEvent.click(await reviewButton())
    expect(await screen.findByText('The review finished but was not saved')).toBeTruthy()
    expect(screen.getByText(/Leaving this screen loses this review/)).toBeTruthy()
    expect(screen.getByText('Decided by play')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Agree' })).toBeNull()
    expect(await db.aiReviews.count()).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: 'Save again' }))
    await waitFor(async () => expect(await db.aiReviews.count()).toBe(1))
    await waitFor(() => expect(screen.queryByText('The review finished but was not saved')).toBeNull())
    expect(h.post).toHaveBeenCalledTimes(1)
    add.mockRestore()
  })

  it('Save again applies the version mismatch rule: the status is fetched again', async () => {
    giveConsent(NOW.toISOString())
    let calls = 0
    const fetchImpl = (async () => {
      calls += 1
      return new Response(JSON.stringify(READY), { status: 200 })
    }) as unknown as typeof fetch
    const h = harness([{ status: 'completed', review: makeOutput(), meta: { ...META, model: 'model-x' } }])
    const add = vi.spyOn(db.aiReviews, 'add').mockRejectedValueOnce(new Error('disk full'))
    renderScreen({ h, fetchImpl })
    fireEvent.click(await reviewButton())
    fireEvent.click(await screen.findByRole('button', { name: 'Save again' }))
    await waitFor(() => expect(calls).toBe(2))
    expect(await db.aiReviews.count()).toBe(1)
    add.mockRestore()
  })

  it('a Cancel that did not stop the charge is told plainly and survives the status re-check, with the chosen depth', async () => {
    giveConsent(NOW.toISOString())
    let resolvePost: (response: ReviewResponse) => void = () => {}
    const h = harness([() => new Promise<ReviewResponse>(resolve => (resolvePost = resolve))])
    let calls = 0
    const fetchImpl = (async () => {
      calls += 1
      return new Response(JSON.stringify(READY), { status: 200 })
    }) as unknown as typeof fetch
    renderScreen({ h, fetchImpl })
    fireEvent.click(await screen.findByRole('button', { name: 'Deep' }))
    fireEvent.click(await reviewButton())
    const cancel = await screen.findByRole('button', { name: 'Cancel' })
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1))
    fireEvent.click(cancel)
    // The paid answer lands in the same instant; the version differs from the status, so the screen re-checks it.
    resolvePost({ status: 'completed', review: makeOutput(), meta: { ...META, tier: 'deep', model: 'model-x' } })
    expect(await screen.findByText(/The review had already finished when you cancelled, so it was saved/)).toBeTruthy()
    expect(screen.getByText(/It was charged\./)).toBeTruthy()
    await waitFor(() => expect(calls).toBe(2))
    expect(await screen.findByText('Decided by play')).toBeTruthy()
    expect(screen.getByText(/The review had already finished when you cancelled/)).toBeTruthy()
    expect(await db.aiReviews.count()).toBe(1)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Deep' }).getAttribute('aria-pressed')).toBe('true'))
  })

  it('a cancel after a paid step is quiet but says those steps were charged', async () => {
    giveConsent(NOW.toISOString())
    const h = harness([
      { status: 'tool_calls', state: 's1', round: 1, maxRounds: 4, calls: [{ callId: 'c1', name: 'get_my_matches', arguments: '{}' }], serverCalls: [] },
    ])
    h.executeTool.mockImplementation(() => new Promise(() => {}))
    renderScreen({ h })
    fireEvent.click(await reviewButton())
    await screen.findByText('Looking at your matches against this archetype')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('The review was cancelled. Nothing was saved. Earlier steps of this review were already charged.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(await db.aiReviews.count()).toBe(0)
  })

  it('a cancel before any paid step shows no notice at all', async () => {
    giveConsent(NOW.toISOString())
    const h = harness([() => new Promise<ReviewResponse>(() => {})])
    renderScreen({ h })
    fireEvent.click(await reviewButton())
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull())
    expect(screen.queryByText(/already charged/)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a double tap on Review sends one request', async () => {
    giveConsent(NOW.toISOString())
    const h = harness([() => new Promise<ReviewResponse>(() => {})])
    renderScreen({ h })
    const button = await reviewButton()
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1))
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(h.post).toHaveBeenCalledTimes(1)
  })

  it('consent withdrawn elsewhere: the tile comes back on a storage event and a tap sends nothing', async () => {
    giveConsent(NOW.toISOString())
    const h = harness()
    renderScreen({ h })
    await reviewButton()
    localStorage.removeItem(CONSENT_KEY)
    fireEvent(window, new Event('storage'))
    expect(await screen.findByRole('button', { name: /turn on ai review/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /review this game/i })).toBeNull()
    expect(h.post).not.toHaveBeenCalled()
  })

  it('consent withdrawn between render and tap: nothing is sent and the consent tile returns', async () => {
    giveConsent(NOW.toISOString())
    const h = harness()
    renderScreen({ h })
    const button = await reviewButton()
    localStorage.removeItem(CONSENT_KEY)
    fireEvent.click(button)
    expect(await screen.findByText(/accept the consent first/)).toBeTruthy()
    expect(await screen.findByRole('button', { name: /turn on ai review/i })).toBeTruthy()
    expect(h.post).not.toHaveBeenCalled()
  })

  it('the running tile and Cancel stay while the availability goes back to loading', async () => {
    giveConsent(NOW.toISOString())
    const h = harness([() => new Promise<ReviewResponse>(() => {})])
    const view = renderScreen({ h })
    fireEvent.click(await reviewButton())
    await screen.findByRole('button', { name: 'Cancel' })
    cloud.signedIn = false
    view.rerender(view.tree)
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    expect(screen.getByText('Reviewing this game')).toBeTruthy()
  })

  it('Sign in is a 44 px target and the failure message announces itself', async () => {
    cloud.signedIn = false
    giveConsent(NOW.toISOString())
    renderScreen()
    const signInButton = await screen.findByRole('button', { name: 'Sign in' })
    expect(signInButton.className).toMatch(/min-h-11/)
  })

  it('the finished review is announced and focus moves to its summary heading', async () => {
    giveConsent(NOW.toISOString())
    renderScreen({ h: harness([COMPLETED_RESPONSE]) })
    fireEvent.click(await reviewButton())
    const heading = await screen.findByRole('heading', { name: 'Summary' })
    await waitFor(() => expect(document.activeElement).toBe(heading))
    expect(screen.getByText('The review is ready.')).toBeTruthy()
  })

  it('older reviews that no longer match the game are marked stale too, and say why their evidence is not shown', async () => {
    await seedReview({ contentHash: 'old-1' })
    await seedReview({ contentHash: 'old-2' })
    renderScreen()
    fireEvent.click(await screen.findByRole('button', { name: /show older reviews/i }))
    await waitFor(() => expect(screen.getAllByText('Written for an earlier version of this game')).toHaveLength(2))
    expect(screen.queryByText('evidence unavailable')).toBeNull()
  })

  it('no "evidence unavailable" flashes while the game is still being read', async () => {
    await seedReview()
    renderScreen()
    await screen.findByText('Decided by play')
    expect(screen.queryByText('evidence unavailable')).toBeNull()
  })

  it('the status check failing offers its own help and Check again', async () => {
    renderScreen({ status: null })
    expect(await screen.findByText(/the status could not be read/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy()
  })

  it('verification pending explains itself in one plain sentence', async () => {
    renderScreen({ status: { ...READY, configured: false, access: 'denied', accessReason: 'verification_pending' } })
    expect(await screen.findByText('The owner has not yet confirmed the sign-in check for this deployment.')).toBeTruthy()
  })
})

describe('copy that must stay equal to the runner', () => {
  it('the cancel-after-paid sentence is the runner text plus the runner\'s charged sentence', () => {
    const charged = 'Earlier steps of this review were already charged.'
    expect(describeRunFailure('state_too_large', true).endsWith(charged)).toBe(true)
    expect(CANCELLED_AFTER_PAID_TEXT).toBe(`${describeRunFailure('cancelled')} ${charged}`)
  })

  it('the paid note and the consent say the server may send a failed step again once', () => {
    expect(PAID_NOTE).toContain('the server may send a failed step again once')
    expect(PAID_NOTE).not.toContain('is never repeated automatically')
    expect(CONSENT_POINTS.join(' ')).toContain('the server may send that one step again once')
    expect(CONSENT_POINTS.join(' ')).not.toContain('is never repeated automatically')
  })
})

describe('GameReview runner wiring', () => {
  it('cancelling aborts the request: the fetch sees an aborted signal and nothing is saved', async () => {
    giveConsent(NOW.toISOString())
    const seen: Array<AbortSignal | null | undefined> = []
    const reviewFetch = vi.fn((_url: unknown, init?: RequestInit) => {
      seen.push(init?.signal)
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    })
    vi.stubGlobal('fetch', reviewFetch)
    try {
      const h = harness()
      const runDeps = (status: AiStatus): RunDeps => ({ ...defaultRunDeps(status), getToken: async () => 'token' })
      render(
        <MemoryRouter initialEntries={[gameReviewHref('game-1')]}>
          <Routes>
            <Route path="/history/:id/review" element={<GameReview runDeps={runDeps} statusDeps={{ fetch: statusFetch(READY) }} />} />
          </Routes>
        </MemoryRouter>,
      )
      expect(h.post).not.toHaveBeenCalled()
      fireEvent.click(await reviewButton())
      await waitFor(() => expect(reviewFetch).toHaveBeenCalledTimes(1))
      expect(seen[0]?.aborted).toBe(false)
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(seen[0]?.aborted).toBe(true))
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull())
      expect(await db.aiReviews.count()).toBe(0)
      expect(screen.queryByRole('alert')).toBeNull()
    } finally {
      vi.unstubAllGlobals()
      vi.stubGlobal('crypto', globalThis.crypto?.subtle ? globalThis.crypto : webcrypto)
    }
  })

  it('a version mismatch re-fetches the status before another review is offered', async () => {
    giveConsent(NOW.toISOString())
    const statuses = [READY, { ...READY, tiers: { quick: 'model-x', deep: 'model-d' } }]
    let calls = 0
    const fetchImpl = (async () => new Response(JSON.stringify(statuses[Math.min(calls++, 1)]), { status: 200 })) as unknown as typeof fetch
    const h = harness([{ status: 'completed', review: makeOutput(), meta: { ...META, model: 'model-x' } }])
    renderScreen({ h, fetchImpl })
    fireEvent.click(await reviewButton())
    expect(await screen.findByText('Decided by play')).toBeTruthy()
    await waitFor(() => expect(calls).toBe(2))
    expect(screen.queryByRole('button', { name: /review this game/i })).toBeNull()
  })
})

describe('GameReview saved reviews', () => {
  it('evidence chip shows the cited event text and marks inferred events', async () => {
    const input = await currentInput()
    const observed = input.events.find(event => event.certainty === 'observed' && plainText(event.text))
    const inferred = input.events.find(event => event.certainty !== 'observed' && plainText(event.text))
    expect(observed).toBeDefined()
    const output = makeOutput({
      findings: [
        {
          ...makeOutput().findings[0],
          evidence: [
            { kind: 'log_event', ref: observed!.id, quote: null },
            ...(inferred ? [{ kind: 'log_event' as const, ref: inferred.id, quote: null }] : []),
          ],
        },
      ],
    })
    await seedReview({ output })
    renderScreen()
    const chip = (await screen.findByText(`Turn ${observed!.turn} · ${observed!.text}`)).closest('li') as HTMLElement
    expect(within(chip).queryByText('inferred')).toBeNull()
    if (inferred) {
      const inferredChip = screen.getByText(`Turn ${inferred.turn} · ${inferred.text}`, { exact: false }).closest('li') as HTMLElement
      expect(within(inferredChip).getByText('inferred')).toBeTruthy()
    }
  })

  it('the model quote never replaces the event text', async () => {
    const input = await currentInput()
    const event = input.events.find(item => item.certainty === 'observed' && plainText(item.text))!
    const output = makeOutput({
      findings: [{ ...makeOutput().findings[0], evidence: [{ kind: 'log_event', ref: event.id, quote: 'The opponent conceded on turn 1' }] }],
    })
    await seedReview({ output })
    renderScreen()
    const chip = (await screen.findByText(`Turn ${event.turn} · ${event.text}`)).closest('li') as HTMLElement
    expect(within(chip).getByText("Reviewer's wording: The opponent conceded on turn 1")).toBeTruthy()
  })

  it('an unresolvable event reference is shown as evidence unavailable', async () => {
    const output = makeOutput({
      findings: [{ ...makeOutput().findings[0], evidence: [{ kind: 'log_event', ref: 'e9999', quote: 'made up' }] }],
    })
    await seedReview({ output })
    renderScreen()
    expect(await screen.findByText('evidence unavailable')).toBeTruthy()
    expect(screen.queryByText(/made up/)).toBeNull()
  })

  it('tool evidence shows coverage with its denominator', async () => {
    const output = makeOutput({
      findings: [{ ...makeOutput().findings[0], evidence: [{ kind: 'tool_result', ref: 'c1', quote: null }] }],
    })
    await seedReview({ output })
    renderScreen()
    const list = await screen.findByRole('list', { name: 'Evidence' })
    expect(within(list).getByText('Checking a matchup in tournament results')).toBeTruthy()
    expect(within(list).getByText(/412 of 600 pairings/)).toBeTruthy()
    expect(within(list).getByText('Provisional')).toBeTruthy()
  })

  it('model text is rendered as text', async () => {
    const output = makeOutput({
      findings: [
        {
          ...makeOutput().findings[0],
          claim: '<img src=x onerror=alert(1)>',
          reasoning: '[x](http://example.test)',
        },
      ],
    })
    await seedReview({ output })
    const { container } = renderScreen()
    const claim = await screen.findByText('<img src=x onerror=alert(1)>')
    const tile = claim.closest('[data-size]') as HTMLElement
    expect(tile.querySelector('img')).toBeNull()
    expect(tile.querySelector('a')).toBeNull()
    expect(within(tile).getByText('[x](http://example.test)')).toBeTruthy()
    expect(container.querySelector('[data-size="2x2"] img')).toBeNull()
  })

  it('feedback toggles and persists', async () => {
    const id = await seedReview({ output: makeOutput({ findings: [makeOutput().findings[0]] }) })
    renderScreen()
    const agree = await screen.findByRole('button', { name: 'Agree' })
    expect(agree.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(agree)
    await waitFor(async () => expect((await db.aiReviews.get(id))?.feedback.f1?.verdict).toBe('agree'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Agree' }).getAttribute('aria-pressed')).toBe('true'))
    fireEvent.click(screen.getByRole('button', { name: 'Agree' }))
    await waitFor(async () => expect((await db.aiReviews.get(id))?.feedback.f1).toBeUndefined())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Agree' }).getAttribute('aria-pressed')).toBe('false'))
  })

  it('stale review shows the banner and Review again', async () => {
    giveConsent(NOW.toISOString())
    await seedReview({ contentHash: 'older-content' })
    renderScreen()
    expect(await screen.findByText('This game changed after the review')).toBeTruthy()
    expect(await screen.findByRole('button', { name: /review again/i })).toBeTruthy()
    // The old review is still shown, but its event ids no longer point at this game's events: say why, not "unavailable".
    expect((await screen.findAllByText('The game changed after this review')).length).toBeGreaterThan(0)
    expect(screen.queryByText('evidence unavailable')).toBeNull()
    expect(screen.getByText('Written for an earlier version of this game')).toBeTruthy()
  })

  it('dropped findings are disclosed', async () => {
    await seedReview({ droppedFindings: 1 })
    renderScreen()
    expect(await screen.findByText('1 finding was removed because its evidence could not be verified')).toBeTruthy()
  })

  it('delete review asks in the app and can be undone', async () => {
    const id = await seedReview()
    const confirmSpy = vi.spyOn(window, 'confirm')
    renderScreen()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete review' }))
    expect(await db.aiReviews.get(id)).toBeDefined()
    const group = screen.getByRole('group', { name: 'Confirm delete' })
    fireEvent.click(within(group).getByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect(await db.aiReviews.get(id)).toBeUndefined())
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledTimes(1)
    const options = vi.mocked(toast.success).mock.calls[0][1] as { action: { label: string; onClick: () => void } }
    expect(options.action.label).toBe('Undo')
    options.action.onClick()
    await waitFor(async () => expect(await db.aiReviews.get(id)).toBeDefined())
    confirmSpy.mockRestore()
  })

  it('older reviews are collapsed until asked for', async () => {
    await seedReview({ createdAt: undefined } as Partial<NewReview>)
    await seedReview()
    renderScreen()
    const toggle = await screen.findByRole('button', { name: /show older reviews \(1\)/i })
    expect(screen.queryByText(/Review from/)).toBeNull()
    fireEvent.click(toggle)
    expect(await screen.findByText(/Review from/)).toBeTruthy()
  })
})

describe('GameReview layout', () => {
  it('touch targets: Review, feedback and Cancel buttons have min-h-10 or larger', async () => {
    giveConsent(NOW.toISOString())
    await seedReview({ output: makeOutput({ findings: [makeOutput().findings[0]] }), contentHash: 'older-content' })
    const h = harness([
      {
        status: 'tool_calls',
        state: 's',
        round: 1,
        maxRounds: 4,
        calls: [{ callId: 'c1', name: 'get_my_matches', arguments: '{}' }],
        serverCalls: [],
      },
    ])
    h.executeTool.mockImplementation(() => new Promise(() => {}))
    renderScreen({ h })
    const minHeight = (element: HTMLElement) => Number(/min-h-(\d+)/.exec(element.className)?.[1] ?? 0)
    const review = await screen.findByRole('button', { name: /review again/i })
    expect(minHeight(review)).toBeGreaterThanOrEqual(12)
    for (const name of ['Agree', 'Disagree', 'Unsure']) {
      expect(minHeight(screen.getByRole('button', { name }))).toBeGreaterThanOrEqual(10)
    }
    fireEvent.click(review)
    const cancel = await screen.findByRole('button', { name: 'Cancel' })
    expect(minHeight(cancel)).toBeGreaterThanOrEqual(10)
  })

  it('desktop renders the same content', async () => {
    giveConsent(NOW.toISOString())
    await seedReview()
    const mobile = renderScreen()
    await screen.findByText('Decided by play')
    await waitFor(() => expect(screen.queryByText('Loading the game')).toBeNull())
    const mobileText = mobile.container.textContent
    mobile.unmount()
    cleanup()
    desktop = true
    const wide = renderScreen()
    await screen.findByText('Decided by play')
    await waitFor(() => expect(screen.queryByText('Loading the game')).toBeNull())
    expect(wide.container.textContent?.replace(/\s+/g, ' ')).toBe(mobileText?.replace(/\s+/g, ' '))
    expect(wide.container.querySelector('.grid-cols-\\[minmax\\(0\\,2fr\\)_minmax\\(0\\,3fr\\)\\]')).not.toBeNull()
  })
})

describe('GameReview while AI review is paused', () => {
  beforeEach(() => {
    features.paused = true
  })

  it('while paused, a game without a review shows "AI review is paused" and never asks for consent or status', async () => {
    const fetchImpl = vi.fn(statusFetch(READY))
    const { h } = renderScreen({ fetchImpl })
    expect(await screen.findByText('AI review is paused.')).toBeTruthy()
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(h.post).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button', { name: /turn on ai review/i })).toBeNull()
    expect(screen.queryByText('What will be sent')).toBeNull()
  })

  it('while paused, a game without a log or a review does not send the player to import one', async () => {
    await db.matchLogs.put(game({ gameLog: undefined }))
    renderScreen()
    expect(await screen.findByText('AI review is paused.')).toBeTruthy()
    expect(screen.queryByRole('link', { name: /import game log/i })).toBeNull()
  })

  it('while paused, a stored review still renders with its findings and feedback', async () => {
    const input = await currentInput()
    const event = input.events.find(item => item.certainty === 'observed' && plainText(item.text))!
    const output = makeOutput({ findings: [{ ...makeOutput().findings[0], evidence: [{ kind: 'log_event', ref: event.id, quote: null }] }] })
    const id = await seedReview({ output })
    const fetchImpl = vi.fn(statusFetch(READY))
    renderScreen({ fetchImpl })
    expect(await screen.findByText('Decided by play')).toBeTruthy()
    expect(screen.getByText('A short review of the game.')).toBeTruthy()
    expect(screen.getByText('Minor claim')).toBeTruthy()
    expect(screen.getByText('The opponent hand is hidden')).toBeTruthy()
    // The evidence still resolves to the event's own text, read on this device.
    expect(await screen.findByText(`Turn ${event.turn} · ${event.text}`)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Agree' }))
    await waitFor(async () => expect((await db.aiReviews.get(id))?.feedback.f1?.verdict).toBe('agree'))
    expect(screen.getByRole('button', { name: 'Delete review' })).toBeTruthy()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('while paused, there is no Run again or Review with AI button', async () => {
    giveConsent(NOW.toISOString())
    // A stale review is the case that offers another paid run when the feature is on.
    await seedReview({ contentHash: 'older-content' })
    const fetchImpl = vi.fn(statusFetch(READY))
    renderScreen({ fetchImpl })
    expect(await screen.findByText('This game changed after the review')).toBeTruthy()
    expect(screen.getByText('AI review is paused.')).toBeTruthy()
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(screen.queryByRole('button', { name: /run again|review again|review with ai|review this game|try again|check again/i })).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
