import type { DeckVersion, MatchLog, SeriesRow } from '../../types'
import { findActorLeaks, findEmailLeaks } from '../../../shared/ai/anonymize.ts'
import { ReviewGameInputSchema, type ReviewGameInput } from '../../../shared/ai/gameInput.ts'
import { CONSENT_VERSION } from '../../../shared/ai/limits.ts'
import { ReviewRequestSchema, type AiStatus, type ReviewRequest, type ReviewResponse } from '../../../shared/ai/protocol.ts'
import { clampReviewText } from '../../../shared/ai/reviewOutput.ts'
import type { ToolResult } from '../../../shared/ai/tools.ts'
import { assertHashingAvailable, contentHash, inputHash } from '../reviews/hash'
import { findByInputHash, saveReview } from '../reviews/reviewRepo'
import type { ToolContext } from '../tools/context'
import type { AiReview, ReviewTier } from '../types'
import { AiClientError, type AiClientErrorCode } from './apiClient'

/** Reasons of the log parser's input builder (Task 5). Declared here so the runner needs no parser import. */
export type BuildFailure = 'no_log' | 'username_missing' | 'username_not_in_log' | 'empty' | 'leak'

export type ReviewInputBuilder = (args: {
  game: MatchLog
  seriesRow: SeriesRow | null
  deckVersion: DeckVersion | null
  myArchetypeId: string | null
  username: string
}) => { ok: true; input: ReviewGameInput } | { ok: false; reason: BuildFailure }

export type RunProgress =
  | { phase: 'preparing' }
  | { phase: 'waiting'; round: number; maxRounds: number }
  | { phase: 'tools'; round: number; names: string[] }
  | { phase: 'saving' }

export type RunFailure =
  | 'no_consent'
  | 'not_ready'
  | 'sign_in_again'
  | 'game_not_found'
  | BuildFailure
  | AiClientErrorCode
  | 'too_many_rounds'
  | 'cancelled'
  | 'save_failed'

export class ReviewRunError extends Error {
  readonly reason: RunFailure
  /** True when the server or the network says a later attempt may work. The user decides: the runner never retries a paid request. */
  readonly retryable: boolean

  constructor(reason: RunFailure, retryable = false) {
    super(`AI review failed (${reason})`)
    this.name = 'ReviewRunError'
    this.reason = reason
    this.retryable = retryable
  }
}

export interface RunDeps {
  status: AiStatus
  loadGame: (gameId: string) => Promise<{
    game: MatchLog
    seriesRow: SeriesRow | null
    deckVersion: DeckVersion | null
    myArchetypeId: string | null
  } | null>
  username: () => string
  build: ReviewInputBuilder
  executeTool: (call: { name: string; arguments: string }, ctx: ToolContext) => Promise<ToolResult>
  createContext: (opts: { now: Date; scrub: (text: string) => string }) => ToolContext
  scrubber: (names: string[]) => (text: string) => string
  getToken: (forceRefresh: boolean) => Promise<string | null>
  post: (body: ReviewRequest, token: string, signal: AbortSignal) => Promise<ReviewResponse>
  hasConsent: () => boolean
  now: () => Date
  appVersion: string
}

export interface RunOutcome {
  review: AiReview
  reused: boolean
}

/** Fixed, safe user texts. The server's own message is never shown. */
const FAILURE_TEXT: Record<RunFailure, string> = {
  no_consent: 'Turn on AI review in Settings and accept the consent first.',
  not_ready: 'AI review is not ready right now. Try again later.',
  sign_in_again: 'Sign in again to use AI review.',
  game_not_found: 'This game could not be found on this device.',
  no_log: 'This game has no log to review.',
  username_missing: 'Set your PTCG Live username in Settings first.',
  username_not_in_log: 'Your username was not found in this log. Check it in Settings.',
  empty: 'No game events could be read from this log.',
  leak: 'This log could not be anonymized safely, so nothing was sent.',
  cancelled: 'The review was cancelled. Nothing was saved.',
  save_failed: 'The review finished but could not be saved on this device.',
  too_many_rounds: 'The reviewer asked for more steps than allowed, so the review was stopped.',
  network: 'Could not reach the server. Check your connection and try again.',
  unavailable: 'AI review is not available right now. Try again later.',
  protocol: 'The server sent an answer this app does not understand. Try again later.',
  disabled: 'AI review is turned off.',
  not_configured: 'AI review is not set up on the server yet.',
  unauthorized: 'Sign in again to use AI review.',
  forbidden: 'AI review is not enabled for your account.',
  bad_request: 'The request was not accepted. Try again later.',
  payload_too_large: 'This game is too large to review.',
  not_anonymized: 'The server found data that was not anonymized, so the review was refused.',
  state_invalid: 'The review lost its place on the server. Start it again.',
  state_expired: 'The review took too long and expired. Start it again.',
  state_too_large: 'This review grew too large to continue. Start it again.',
  busy: 'The reviewer is busy right now. Try again in a moment.',
  upstream_unavailable: 'The AI service is not answering. Try again later.',
  upstream_timeout: 'The AI service took too long. Try again.',
  spend_limit: 'The AI budget limit has been reached. Try again later.',
  refused: 'The AI declined to review this game.',
  incomplete: 'The AI did not finish a complete review. Try again.',
  internal: 'Something went wrong on the server. Try again later.',
}

export function describeRunFailure(reason: RunFailure): string {
  return FAILURE_TEXT[reason]
}

function fail(reason: RunFailure, retryable = false): never {
  throw new ReviewRunError(reason, retryable)
}

function isAbort(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'
}

/** Maps anything a dependency throws to a ReviewRunError whose text never contains the original message. */
function toRunError(error: unknown, signal: AbortSignal): ReviewRunError {
  if (error instanceof ReviewRunError) return error
  if (signal.aborted || isAbort(error)) return new ReviewRunError('cancelled')
  if (error instanceof AiClientError) return new ReviewRunError(error.code, error.retryable)
  return new ReviewRunError('unavailable')
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) fail('cancelled')
}

/** Lines the server's actor check reads: every event text, split on the bullet-joined newlines. */
function actorLines(input: ReviewGameInput): string[] {
  return input.events.flatMap(event => event.text.split('\n'))
}

/** The shared checks, run locally before anything leaves the device; the server re-checks. */
function assertSendable(candidate: ReviewGameInput): ReviewGameInput {
  const parsed = ReviewGameInputSchema.safeParse(candidate)
  if (!parsed.success) return fail('leak')
  if (findActorLeaks(actorLines(parsed.data)).length > 0) return fail('leak')
  if (findEmailLeaks(parsed.data).length > 0) return fail('leak')
  return parsed.data
}

interface Prepared {
  input: ReviewGameInput
  model: string
  promptVersion: string
  cardDataVersion: string
  inputKey: string
  contentKey: string
}

/** Every local precondition, in order, before the first request: consent, status, hashing, game, anonymization. */
async function prepare(args: { gameId: string; tier: ReviewTier; signal: AbortSignal; onProgress?: (p: RunProgress) => void }, deps: RunDeps): Promise<Prepared> {
  if (!deps.hasConsent()) fail('no_consent')
  throwIfAborted(args.signal)
  args.onProgress?.({ phase: 'preparing' })

  const { status } = deps
  const model = status.tiers[args.tier]
  const { promptVersion, cardDataVersion } = status
  if (!status.enabled || !status.configured || model === null || promptVersion === null || cardDataVersion === null) fail('not_ready')

  try {
    assertHashingAvailable()
  } catch {
    return fail('not_ready')
  }

  const loaded = await deps.loadGame(args.gameId)
  throwIfAborted(args.signal)
  if (loaded === null) fail('game_not_found')

  const built = deps.build({
    game: loaded.game,
    seriesRow: loaded.seriesRow,
    deckVersion: loaded.deckVersion,
    myArchetypeId: loaded.myArchetypeId,
    username: deps.username(),
  })
  if (!built.ok) fail(built.reason)
  const input = assertSendable(built.input)

  const [inputKey, contentKey] = await Promise.all([
    inputHash({ promptVersion, model, tier: args.tier, cardDataVersion, input }),
    contentHash(input),
  ])
  return { input, model, promptVersion, cardDataVersion, inputKey, contentKey }
}

/** A result that could carry an e-mail address is replaced by a typed error, so the request never fails as not_anonymized. */
function sendableResult(result: ToolResult, toolName: Extract<ToolResult, { ok: false }>['tool']): ToolResult {
  if (findEmailLeaks(result).length === 0) return result
  return { ok: false, tool: toolName, error: 'unavailable', message: 'This data could not be read' }
}

/** One in-flight run per input hash: a second call (a double tap) joins the first instead of paying again. */
const inFlight = new Map<string, Promise<RunOutcome>>()

async function execute(
  args: { gameId: string; tier: ReviewTier; signal: AbortSignal; onProgress?: (p: RunProgress) => void },
  prepared: Prepared,
  deps: RunDeps,
): Promise<RunOutcome> {
  const { signal, onProgress, tier } = args
  const { status } = deps

  const existing = await findByInputHash(prepared.inputKey)
  if (existing !== undefined) return { review: existing, reused: true }

  throwIfAborted(signal)
  const firstToken = await deps.getToken(false)
  if (firstToken === null) fail('sign_in_again')
  let token: string = firstToken

  const ctx = deps.createContext({ now: deps.now(), scrub: deps.scrubber([deps.username()]) })

  const send = async (request: ReviewRequest): Promise<ReviewResponse> => {
    if (!ReviewRequestSchema.safeParse(request).success) fail('protocol')
    throwIfAborted(signal)
    try {
      return await deps.post(request, token, signal)
    } catch (error) {
      const mapped = toRunError(error, signal)
      if (mapped.reason !== 'unauthorized') throw mapped
    }
    // The token expired or was refused: one refresh, then the same request once more. Never a second retry.
    const fresh = await deps.getToken(true)
    if (fresh === null) fail('sign_in_again')
    token = fresh
    throwIfAborted(signal)
    try {
      return await deps.post(request, fresh, signal)
    } catch (error) {
      const mapped = toRunError(error, signal)
      throw mapped.reason === 'unauthorized' ? new ReviewRunError('sign_in_again') : mapped
    }
  }

  const { maxToolRounds, maxToolCalls } = status.limits
  let request: ReviewRequest = {
    kind: 'start',
    tier,
    game: prepared.input,
    client: { appVersion: deps.appVersion, consentVersion: CONSENT_VERSION },
  }
  let toolRounds = 0
  let relayedCalls = 0

  for (;;) {
    onProgress?.({ phase: 'waiting', round: Math.min(toolRounds + 1, maxToolRounds), maxRounds: maxToolRounds })
    const response = await send(request)
    if (response.status === 'completed') {
      throwIfAborted(signal)
      onProgress?.({ phase: 'saving' })
      const { review, meta } = response
      try {
        const saved = await saveReview({
          kind: 'game',
          gameId: args.gameId,
          seriesId: prepared.input.context.seriesId,
          inputHash: prepared.inputKey,
          contentHash: prepared.contentKey,
          parserVersion: prepared.input.parserVersion,
          promptVersion: meta.promptVersion,
          model: meta.model,
          tier,
          cardDataVersion: meta.cardDataVersion,
          output: clampReviewText(review),
          toolCalls: meta.toolCalls,
          usage: meta.usage,
          droppedFindings: meta.droppedFindings,
          clampedFindings: meta.clampedFindings,
        })
        return { review: saved, reused: false }
      } catch {
        return fail('save_failed')
      }
    }

    toolRounds += 1
    if (toolRounds > maxToolRounds + 2 || response.round > maxToolRounds) fail('too_many_rounds')
    relayedCalls += response.calls.length
    const ids = new Set(response.calls.map(call => call.callId))
    if (relayedCalls > maxToolCalls || ids.size !== response.calls.length) fail('protocol')

    onProgress?.({ phase: 'tools', round: response.round, names: response.calls.map(call => call.name) })
    const toolResults: Array<{ callId: string; result: ToolResult }> = []
    for (const call of response.calls) {
      throwIfAborted(signal)
      const result = await deps.executeTool({ name: call.name, arguments: call.arguments }, ctx)
      toolResults.push({ callId: call.callId, result: sendableResult(result, call.name) })
    }
    throwIfAborted(signal)
    request = { kind: 'continue', state: response.state, toolResults }
  }
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new ReviewRunError('cancelled'))
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new ReviewRunError('cancelled'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      value => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

/**
 * Runs one game review end to end and stores it only when it completed. Money rules: never starts without the
 * stored consent, checks every local precondition before the first request, answers from the store when a review
 * with the same input hash exists, joins a run already in flight for that hash, and never retries a paid request
 * on its own (a 401 is the one exception: the request was refused, so it is sent once more with a fresh token).
 * Any failure or a cancel stores nothing and rejects with a ReviewRunError.
 */
export async function runGameReview(
  args: { gameId: string; tier: ReviewTier; signal?: AbortSignal; onProgress?: (p: RunProgress) => void },
  deps: RunDeps,
): Promise<RunOutcome> {
  const signal = args.signal ?? new AbortController().signal
  const full = { gameId: args.gameId, tier: args.tier, signal, onProgress: args.onProgress }
  try {
    const prepared = await prepare(full, deps)
    const running = inFlight.get(prepared.inputKey)
    if (running !== undefined) return await raceAbort(running, signal)

    // No await between the lookup above and the registration below: two taps cannot both start a run.
    const run = execute(full, prepared, deps).catch((error: unknown) => {
      throw toRunError(error, signal)
    })
    const tracked = run.finally(() => {
      inFlight.delete(prepared.inputKey)
    })
    inFlight.set(prepared.inputKey, tracked)
    return await tracked
  } catch (error) {
    throw toRunError(error, signal)
  }
}
