import type { DeckVersion, MatchLog, SeriesRow } from '../../types'
import { findActorLeaks, findEmailLeaks, startCheckLines } from '../../../shared/ai/anonymize.ts'
import { ReviewGameInputSchema, type ReviewGameInput } from '../../../shared/ai/gameInput.ts'
import { CONSENT_VERSION, MAX_TOOL_CALLS_PER_REVIEW, MAX_TOOL_ROUNDS } from '../../../shared/ai/limits.ts'
import {
  ReviewRequestSchema,
  ReviewResponseSchema,
  type AiStatus,
  type ReviewRequest,
  type ReviewResponse,
} from '../../../shared/ai/protocol.ts'
import { clampReviewText } from '../../../shared/ai/reviewOutput.ts'
import { toolResultSchema, type ToolResult } from '../../../shared/ai/tools.ts'
import { createScrubber, customIdHoldsName, normalizeText } from '../parser/anonymizeLog'
import { MAX_GAME_INPUT_BYTES, type buildReviewInput } from '../parser/buildReviewInput'
import { assertHashingAvailable, contentHash, inputHash } from '../reviews/hash'
import { findByInputHash, saveReview, type NewReview } from '../reviews/reviewRepo'
import type { ToolContext } from '../tools/context'
import type { AiReview, ReviewTier } from '../types'
import { AiClientError, type AiClientErrorCode } from './apiClient'

export type ReviewInputBuilder = typeof buildReviewInput

/** Reasons of the log parser's input builder. */
export type BuildFailure = Extract<ReturnType<ReviewInputBuilder>, { ok: false }>['reason']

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

/**
 * A completed, paid review that could not be written to this device. Held in memory only, on the error: never
 * stored, logged or sent. `saveUnsavedReview` writes it without a new request.
 */
export interface UnsavedReview {
  draft: NewReview
  statusMismatch: boolean
}

export class ReviewRunError extends Error {
  readonly reason: RunFailure
  /** True when the server or the network says a later attempt may work. The user decides: the runner never retries a paid request. */
  readonly retryable: boolean
  /** Only with `save_failed`: the review the server delivered, so the UI can offer "Save again" instead of a paid re-run. */
  readonly unsaved: UnsavedReview | null
  /** True when at least one server response had arrived before the failure: those model turns were paid for. */
  readonly earlierTurnsPaid: boolean

  constructor(reason: RunFailure, retryable = false, unsaved: UnsavedReview | null = null, earlierTurnsPaid = false) {
    super(`AI review failed (${reason})`)
    this.name = 'ReviewRunError'
    this.reason = reason
    this.retryable = retryable
    this.unsaved = unsaved
    this.earlierTurnsPaid = earlierTurnsPaid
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
  /** Tests only: how long a save may outlast Cancel before the review is handed back as `unsaved`. */
  saveGraceMs?: number
}

export interface RunOutcome {
  review: AiReview
  /** True when a stored review answered the request and nothing was sent. */
  reused: boolean
  /** True when the user pressed cancel but the finished review had already arrived (it is paid for, so it was saved). */
  savedAfterCancel: boolean
  /** True when the server's model, tier, prompt or card data version differed from what the status reported; the row holds the server's values. */
  statusMismatch: boolean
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
  opponent_not_found: 'The opponent could not be identified in this log, so the game was not sent. Nothing was charged.',
  name_too_short: 'A player name in this log is too short to be removed safely, so the game was not sent. Nothing was charged.',
  name_conflicts_with_log_words:
    'A player name in this log is also a game word or a card name, so it cannot be removed safely. The game was not sent and nothing was charged.',
  invalid_game: "This game's data could not be prepared for review. Nothing was sent and nothing was charged.",
  cancelled: 'The review was cancelled. Nothing was saved.',
  save_failed: 'The review finished but could not be saved on this device.',
  auth_unavailable: 'Sign-in could not be checked right now. Try again later.',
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
  not_anonymized: 'The server could not confirm that this game was anonymous, so the review was refused.',
  state_invalid: 'The review lost its place on the server. Start it again.',
  state_expired: 'The review took too long and expired. Start it again.',
  state_too_large: 'This game is too long to review in one pass.',
  busy: 'The reviewer is busy right now. Try again in a moment.',
  upstream_unavailable: 'The AI service is not answering. Try again later.',
  upstream_timeout: 'The AI service took too long. Try again.',
  spend_limit: 'The AI budget limit has been reached. Try again later.',
  refused: 'The AI declined to review this game.',
  incomplete: 'The AI did not finish a complete review. Try again.',
  internal: 'Something went wrong on the server. Try again later.',
}

/** Reasons that can arrive before any turn is paid or after some were: the text says which. */
const COST_SENTENCE: Partial<Record<RunFailure, true>> = { not_anonymized: true, state_too_large: true }

/**
 * Fixed user text for a failure. For `not_anonymized` and `state_too_large` it adds whether anything was charged:
 * pass the error's `earlierTurnsPaid`.
 */
export function describeRunFailure(reason: RunFailure, earlierTurnsPaid = false): string {
  const text = FAILURE_TEXT[reason]
  if (COST_SENTENCE[reason] !== true) return text
  return earlierTurnsPaid ? `${text} Earlier steps of this review were already charged.` : `${text} Nothing was charged.`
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

/**
 * Like `toRunError`, for a failure raised before any request was sent: an unexpected local error becomes `not_ready`
 * (nothing was sent, so nothing can have been charged), never `unavailable`.
 */
function toLocalRunError(error: unknown, signal: AbortSignal): ReviewRunError {
  const mapped = toRunError(error, signal)
  return error instanceof ReviewRunError || error instanceof AiClientError || mapped.reason !== 'unavailable' ? mapped : new ReviewRunError('not_ready')
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) fail('cancelled')
}

const ALIAS_WORDS: readonly string[] = ['player', 'opponent']
/** The parser's scrubber ignores names shorter than this. */
const MIN_NAME_CHARS = 3

/**
 * A whole-token, case-insensitive finder for the real names of this review. Text holding a `custom-` archetype id
 * is also read with its separators as spaces, so a hyphen-joined name is found. The names live in memory for the
 * duration of the run only: they are never hashed, stored, logged, sent or put in an error.
 */
function nameFinder(names: readonly string[]): (text: string) => boolean {
  const risky = names.filter(
    name => !ALIAS_WORDS.includes(name.trim().toLowerCase()) && normalizeText(name).trim().length >= MIN_NAME_CHARS,
  )
  // No usable name: nothing to find (the scrubber would otherwise flag any text that merely needs normalizing).
  if (risky.length === 0) return () => false
  const scrub = createScrubber(risky)
  return text => scrub(text) !== normalizeText(text) || (text.includes('custom-') && customIdHoldsName(text, risky))
}

/** True when any string value or object key under `node` holds a name. */
function holdsName(node: unknown, found: (text: string) => boolean): boolean {
  if (typeof node === 'string') return found(node)
  if (Array.isArray(node)) return node.some(item => holdsName(item, found))
  if (typeof node === 'object' && node !== null) {
    return Object.entries(node).some(([key, child]) => found(key) || holdsName(child, found))
  }
  return false
}

/**
 * Card names the actor check may read as cards, not players: only the user's own deck list, and only while the server
 * has card data (without it the server vouches for none of them). Never names taken from the input under check (an
 * event's card group could vouch for its own possessive, for example "Carol's Othermon").
 */
function knownCardNames(input: ReviewGameInput, vouchDeckList: boolean): string[] {
  return vouchDeckList ? [...new Set(input.deckList.map(card => card.name))] : []
}

/** The server without card data ('none') vouches for no deck list name, so the device must not either. */
function deckListVouches(status: AiStatus): boolean {
  return status.cardDataVersion !== 'none'
}

/** The text of a start input a name could hide in: events, facts, the typed labels and the archetype ids (other ids and the public deck list are not scanned). */
function inputText(input: ReviewGameInput): unknown[] {
  const { myDeck, opponent } = input.context
  return [input.events, input.facts, myDeck.name, myDeck.versionLabel, opponent.name, myDeck.archetypeId, opponent.archetypeId]
}

/** The shared checks plus the device-only names, run locally before anything leaves the device; the server re-checks. */
function assertSendable(candidate: ReviewGameInput, found: (text: string) => boolean, vouchDeckList: boolean): ReviewGameInput {
  const parsed = ReviewGameInputSchema.safeParse(candidate)
  if (!parsed.success) return fail('leak')
  const input = parsed.data
  // The same lines the server's check reads; only the vouched card names differ (here: the deck list).
  if (findActorLeaks(startCheckLines(input), { cardNames: knownCardNames(input, vouchDeckList) }).length > 0) return fail('leak')
  if (findEmailLeaks(input).length > 0) return fail('leak')
  if (holdsName(inputText(input), found)) return fail('leak')
  return input
}

interface Prepared {
  input: ReviewGameInput
  model: string
  promptVersion: string
  cardDataVersion: string
  inputKey: string
  contentKey: string
  /** DEVICE ONLY: real names for scrubbing and checking tool results. Never leave this object. */
  isName: (text: string) => boolean
  scrubNames: string[]
}

/** Every local precondition, in order, before the first request: consent, then the shared preparation. */
async function prepare(args: { gameId: string; tier: ReviewTier; signal: AbortSignal; onProgress?: (p: RunProgress) => void }, deps: RunDeps): Promise<Prepared> {
  if (!deps.hasConsent()) fail('no_consent')
  throwIfAborted(args.signal)
  args.onProgress?.({ phase: 'preparing' })
  return prepareInput(args, deps)
}

/**
 * The one definition of the idempotency key and of what may be sent: status checks, hashing, game, build, the
 * local sendability checks (leak and names) and the hashes. Used by the run and by `previewReview`. Sends nothing,
 * reads no token, stores nothing.
 */
async function prepareInput(args: { gameId: string; tier: ReviewTier; signal: AbortSignal }, deps: RunDeps): Promise<Prepared> {
  const { status } = deps
  const model = status.tiers[args.tier]
  const { promptVersion, cardDataVersion } = status
  const pending = status.accessReason === 'verification_pending'
  // `unknown` (the server could not check access) is not ready either; only the dev mock runs without a checked sign-in.
  const accessUnchecked = status.access === 'unknown' && !(status.devMock && import.meta.env.DEV)
  if (!status.enabled || !status.configured || status.access === 'denied' || accessUnchecked || pending) fail('not_ready')
  if (model === null || promptVersion === null || cardDataVersion === null) fail('not_ready')

  try {
    assertHashingAvailable()
  } catch {
    return fail('not_ready')
  }

  const loaded = await deps.loadGame(args.gameId)
  throwIfAborted(args.signal)
  if (loaded === null) fail('game_not_found')

  const username = deps.username()
  const vouchDeckList = deckListVouches(status)
  const built = deps.build({
    game: loaded.game,
    seriesRow: loaded.seriesRow,
    deckVersion: loaded.deckVersion,
    myArchetypeId: loaded.myArchetypeId,
    username,
    vouchDeckList,
    // Two thirds of the server's input cap, as the default is of the default cap: the game leaves room for tool results.
    maxBytes: Math.min(MAX_GAME_INPUT_BYTES, Math.floor((status.limits.maxInputBytes * 2) / 3)),
  })
  if (!built.ok) fail(built.reason)
  const scrubNames = [username, ...built.deviceOnlyNames]
  const isName = nameFinder(scrubNames)
  const input = assertSendable(built.input, isName, vouchDeckList)

  const [inputKey, contentKey] = await Promise.all([
    inputHash({ promptVersion, model, tier: args.tier, cardDataVersion, input }),
    contentHash(input),
  ])
  return { input, model, promptVersion, cardDataVersion, inputKey, contentKey, isName, scrubNames }
}

/**
 * A tool result is checked with the e-mail scan and the known-names check (values and keys): a hit replaces it with
 * an `unavailable` error result, so the server never rejects the whole, partly paid review as not_anonymized. It is
 * also validated against the shared result schema. The shared actor check is NOT run here: it is a grammar for log
 * lines and flags ordinary prose such as a coverage note or a plan hypothesis.
 */
function sendableResult(result: ToolResult, toolName: Extract<ToolResult, { ok: false }>['tool'], prepared: Prepared): ToolResult {
  if (findEmailLeaks(result).length > 0 || holdsName(result, prepared.isName)) {
    return { ok: false, tool: toolName, error: 'unavailable', message: 'This data could not be read' }
  }
  if (!toolResultSchema(toolName).safeParse(result).success) {
    return { ok: false, tool: toolName, error: 'invalid_result', message: 'The result did not match its contract' }
  }
  return result
}

/** One in-flight run per input hash in this tab: a second call (a double tap) joins the first instead of paying again. */
const inFlight = new Map<string, Promise<RunOutcome>>()

/** Shared between the run and its caller: once the paid answer is in hand, Cancel no longer abandons the wait. */
interface RunGuard {
  committed: boolean
  /** True once the first request was handed to `deps.post`: from then on a step may have been charged. */
  sent: boolean
  /** Validated server responses so far: each one is a paid model turn. */
  responses: number
}

/** `cancelled`, saying whether a model turn had already been paid in this run. */
function cancelledError(guard: RunGuard): ReviewRunError {
  return new ReviewRunError('cancelled', false, null, guard.responses > 0)
}

/**
 * Across tabs: one review per input hash at a time where the Web Locks API exists. The waiter then finds the saved
 * review. The work is raced against Cancel inside the lock, so a hung dependency cannot hold the lock (and block
 * every later tap, in every tab) after the user cancelled.
 */
function withReviewLock<T>(key: string, signal: AbortSignal, guard: RunGuard, work: () => Promise<T>): Promise<T> {
  const bounded = (): Promise<T> => raceAbort(work(), signal, () => guard.committed, () => cancelledError(guard))
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as { locks?: LockManager }).locks
  if (locks === undefined) return bounded()
  return locks.request(`lgs-ai-review:${key}`, { signal }, bounded)
}

function newReviewRow(
  prepared: Prepared,
  gameId: string,
  response: Extract<ReviewResponse, { status: 'completed' }>,
): NewReview {
  const { review, meta } = response
  return {
    kind: 'game',
    gameId,
    seriesId: prepared.input.context.seriesId,
    // The idempotency key is what the client asked for (hashed from the status before the first request), so the next
    // lookup with the same status always hits, even when the server's `meta` reports other versions.
    inputHash: prepared.inputKey,
    contentHash: prepared.contentKey,
    parserVersion: prepared.input.parserVersion,
    promptVersion: meta.promptVersion,
    model: meta.model,
    tier: meta.tier,
    cardDataVersion: meta.cardDataVersion,
    output: clampReviewText(review),
    toolCalls: meta.toolCalls,
    usage: meta.usage,
    droppedFindings: meta.droppedFindings,
    clampedFindings: meta.clampedFindings,
  }
}

async function persist(unsaved: UnsavedReview): Promise<AiReview> {
  try {
    return await saveReview(unsaved.draft)
  } catch {
    throw new ReviewRunError('save_failed', false, unsaved)
  }
}

/** How long a save may keep running after Cancel before the paid review is handed back as `unsaved`. */
const SAVE_GRACE_MS = 2000

/**
 * Saves like `persist`, but Cancel cannot hang on a blocked IndexedDB: once the signal is aborted (or already was),
 * the save gets a short grace period, then the run ends with `save_failed` carrying the review, which the UI can
 * save again. A save that finishes late still wrote one row; saving again returns it.
 */
async function persistBounded(unsaved: UnsavedReview, signal: AbortSignal, graceMs: number): Promise<AiReview> {
  const saving = persist(unsaved)
  saving.catch(() => undefined)
  let timer: ReturnType<typeof setTimeout> | undefined
  let begin: () => void = () => undefined
  const expired = new Promise<never>((_resolve, reject) => {
    begin = (): void => {
      timer = setTimeout(() => reject(new ReviewRunError('save_failed', false, unsaved)), graceMs)
    }
    if (signal.aborted) begin()
    else signal.addEventListener('abort', begin, { once: true })
  })
  expired.catch(() => undefined)
  try {
    return await Promise.race([saving, expired])
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', begin)
  }
}

/** How long the final look at the store may take when it may be blocked. */
const STORED_LOOKUP_MS = 500

/** The stored review for `key`, or undefined when there is none or the store does not answer in time. */
async function lookupWithin(key: string, ms: number): Promise<AiReview | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<undefined>(resolve => {
    timer = setTimeout(() => resolve(undefined), ms)
  })
  try {
    return await Promise.race([findByInputHash(key).catch(() => undefined), timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Writes a paid review that `runGameReview` could not save (the `unsaved` on its `save_failed` error). Sends no
 * request. A second call after a success stores nothing more: the repository answers with the existing row.
 */
export async function saveUnsavedReview(unsaved: UnsavedReview): Promise<RunOutcome> {
  const review = await persist(unsaved)
  return { review, reused: false, savedAfterCancel: false, statusMismatch: unsaved.statusMismatch }
}

/** True when a stored row (or a response's meta) names other model, tier, prompt or card data versions than the status. */
function rowDiffersFromStatus(
  row: { model: string; tier: ReviewTier; promptVersion: string; cardDataVersion: string },
  prepared: Prepared,
  tier: ReviewTier,
): boolean {
  return (
    row.model !== prepared.model ||
    row.tier !== tier ||
    row.promptVersion !== prepared.promptVersion ||
    row.cardDataVersion !== prepared.cardDataVersion
  )
}

async function executeLocked(
  args: { gameId: string; tier: ReviewTier; signal: AbortSignal; onProgress?: (p: RunProgress) => void },
  prepared: Prepared,
  deps: RunDeps,
  guard: RunGuard,
): Promise<RunOutcome> {
  const { signal, onProgress, tier } = args
  const { status } = deps
  throwIfAborted(signal)

  const existing = await findByInputHash(prepared.inputKey)
  if (existing !== undefined) {
    return { review: existing, reused: true, savedAfterCancel: false, statusMismatch: rowDiffersFromStatus(existing, prepared, tier) }
  }

  throwIfAborted(signal)
  const firstToken = await deps.getToken(false)
  if (firstToken === null) fail('sign_in_again')
  throwIfAborted(signal)
  let token: string = firstToken

  const ctx = deps.createContext({ now: deps.now(), scrub: deps.scrubber(prepared.scrubNames) })

  const post = async (request: ReviewRequest, withToken: string): Promise<ReviewResponse> => {
    let response: ReviewResponse
    guard.sent = true
    try {
      response = await deps.post(request, withToken, signal)
    } catch (error) {
      // A 2xx body that could not be used still means the model was called.
      if (error instanceof AiClientError && error.modelCalled) guard.responses += 1
      throw error
    }
    guard.responses += 1
    const checked = ReviewResponseSchema.safeParse(response)
    return checked.success ? checked.data : fail('protocol')
  }

  const send = async (request: ReviewRequest): Promise<ReviewResponse> => {
    if (!ReviewRequestSchema.safeParse(request).success) fail('protocol')
    throwIfAborted(signal)
    try {
      return await post(request, token)
    } catch (error) {
      const mapped = toRunError(error, signal)
      if (mapped.reason !== 'unauthorized') throw mapped
    }
    // The token was refused: refresh first, and resend only with a token that actually changed. One resend at most.
    const fresh = await deps.getToken(true)
    if (fresh === null || fresh === token) fail('sign_in_again')
    token = fresh
    throwIfAborted(signal)
    try {
      return await post(request, fresh)
    } catch (error) {
      const mapped = toRunError(error, signal)
      throw mapped.reason === 'unauthorized' ? new ReviewRunError('sign_in_again') : mapped
    }
  }

  const maxToolRounds = Math.min(status.limits.maxToolRounds, MAX_TOOL_ROUNDS)
  const maxToolCalls = Math.min(status.limits.maxToolCalls, MAX_TOOL_CALLS_PER_REVIEW)
  let request: ReviewRequest = {
    kind: 'start',
    tier,
    game: prepared.input,
    client: { appVersion: deps.appVersion, consentVersion: CONSENT_VERSION },
  }
  let toolRounds = 0
  let lastRound = 0
  let relayedCalls = 0

  for (;;) {
    onProgress?.({ phase: 'waiting', round: Math.min(toolRounds + 1, maxToolRounds), maxRounds: maxToolRounds })
    const response = await send(request)
    if (response.status === 'completed') {
      // The answer is in hand and paid for: it is saved even when Cancel was pressed just before it arrived.
      guard.committed = true
      onProgress?.({ phase: 'saving' })
      const { meta } = response
      const statusMismatch = rowDiffersFromStatus(meta, prepared, tier)
      const unsaved: UnsavedReview = { draft: newReviewRow(prepared, args.gameId, response), statusMismatch }
      const graceMs = deps.saveGraceMs ?? SAVE_GRACE_MS
      try {
        const saved = await persistBounded(unsaved, signal, graceMs)
        return { review: saved, reused: false, savedAfterCancel: signal.aborted, statusMismatch }
      } catch (error) {
        // A save that finished after the grace period is a saved review, not a failure: look before reporting.
        const stored = await lookupWithin(prepared.inputKey, Math.min(graceMs, STORED_LOOKUP_MS))
        if (stored !== undefined) return { review: stored, reused: false, savedAfterCancel: signal.aborted, statusMismatch }
        throw error
      }
    }

    toolRounds += 1
    if (toolRounds > maxToolRounds + 2 || response.round > maxToolRounds) fail('too_many_rounds')
    if (response.round <= lastRound) fail('protocol')
    lastRound = response.round
    relayedCalls += response.calls.length
    const ids = new Set(response.calls.map(call => call.callId))
    if (relayedCalls > maxToolCalls || ids.size !== response.calls.length) fail('protocol')

    onProgress?.({ phase: 'tools', round: response.round, names: response.calls.map(call => call.name) })
    const toolResults: Array<{ callId: string; result: ToolResult }> = []
    for (const call of response.calls) {
      throwIfAborted(signal)
      const result = await deps.executeTool({ name: call.name, arguments: call.arguments }, ctx)
      toolResults.push({ callId: call.callId, result: sendableResult(result, call.name, prepared) })
    }
    throwIfAborted(signal)
    // Consent withdrawn in Settings during the run: the next step is not sent.
    if (!deps.hasConsent()) fail('no_consent')
    request = { kind: 'continue', state: response.state, toolResults }
  }
}

/**
 * Rejects with `cancelled` shortly after the signal aborts, unless `keepWaiting()` says a paid answer is already
 * being saved (the check runs one macrotask later, so an answer that arrived at the same moment still counts).
 */
/**
 * What the screen shows before any tap: the same preparation a run uses, so `inputKey` is exactly the `inputHash`
 * the run will store, and the events are the anonymized input's (what would be sent). Sends nothing, reads no
 * token, stores nothing, never throws, and never carries the device-only names.
 */
export type ReviewPreview =
  | {
      ok: true
      stats: ReviewGameInput['stats']
      events: ReviewGameInput['events']
      contentKey: string
      inputKey: string
      existing: AiReview | null
    }
  | { ok: false; reason: RunFailure }

export async function previewReview(args: { gameId: string; tier: ReviewTier }, deps: RunDeps): Promise<ReviewPreview> {
  try {
    const prepared = await prepareInput({ ...args, signal: new AbortController().signal }, deps)
    const existing = await findByInputHash(prepared.inputKey)
    return {
      ok: true,
      stats: prepared.input.stats,
      events: prepared.input.events,
      contentKey: prepared.contentKey,
      inputKey: prepared.inputKey,
      existing: existing ?? null,
    }
  } catch (error) {
    return { ok: false, reason: error instanceof ReviewRunError ? error.reason : 'unavailable' }
  }
}

function raceAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  keepWaiting: () => boolean = () => false,
  makeCancel: () => ReviewRunError = () => new ReviewRunError('cancelled'),
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancelSoon = (): void => {
      setTimeout(() => {
        if (!keepWaiting()) reject(makeCancel())
      }, 0)
    }
    const onAbort = (): void => cancelSoon()
    if (signal.aborted) cancelSoon()
    else signal.addEventListener('abort', onAbort, { once: true })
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
 * with the same input hash exists, joins a run already in flight for that hash (and, with Web Locks, waits for
 * another tab's), and never retries a paid request on its own (a 401 is the one exception: the request was
 * refused, so it is sent once more, and only with a token that changed). A failure or a cancel before the
 * finished review arrives stores nothing; a finished review is always saved, or handed back on the error
 * (`save_failed`, `unsaved`) so the UI can save it again without a new request. Cancel always returns control.
 */
export async function runGameReview(
  args: { gameId: string; tier: ReviewTier; signal?: AbortSignal; onProgress?: (p: RunProgress) => void },
  deps: RunDeps,
): Promise<RunOutcome> {
  const signal = args.signal ?? new AbortController().signal
  const full = { gameId: args.gameId, tier: args.tier, signal, onProgress: args.onProgress }
  try {
    const prepared = await prepare(full, deps)
    throwIfAborted(signal)
    const running = inFlight.get(prepared.inputKey)
    if (running !== undefined) return await raceAbort(running, signal)

    // No await between the lookup above and the registration below: two taps cannot both start a run.
    const guard: RunGuard = { committed: false, sent: false, responses: 0 }
    const run = withReviewLock(prepared.inputKey, signal, guard, () => executeLocked(full, prepared, deps, guard)).catch((error: unknown) => {
      const mapped = guard.sent ? toRunError(error, signal) : toLocalRunError(error, signal)
      if (guard.responses === 0 || mapped.earlierTurnsPaid) throw mapped
      throw new ReviewRunError(mapped.reason, mapped.retryable, mapped.unsaved, true)
    })
    const release = (): void => {
      if (inFlight.get(prepared.inputKey) === tracked) inFlight.delete(prepared.inputKey)
    }
    const tracked: Promise<RunOutcome> = run.finally(release)
    inFlight.set(prepared.inputKey, tracked)
    // A cancelled run leaves the map at once, so the next tap starts fresh instead of joining a hung one.
    signal.addEventListener('abort', release, { once: true })
    try {
      return await raceAbort(tracked, signal, () => guard.committed, () => cancelledError(guard))
    } finally {
      signal.removeEventListener('abort', release)
    }
  } catch (error) {
    // Errors of the run itself arrive here already mapped; anything else was raised by the local preparation.
    throw toLocalRunError(error, signal)
  }
}
