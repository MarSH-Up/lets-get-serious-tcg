import { byteLength, findActorLeaks, findEmailLeaks } from '../../shared/ai/anonymize.ts'
import type { ReviewGameInput } from '../../shared/ai/gameInput.ts'
import {
  MAX_BODY_BYTES,
  MAX_MODEL_CALLS,
  MAX_TOOL_CALLS_PER_REVIEW,
  MAX_TOOL_RESULT_BYTES,
  MAX_TOOL_ROUNDS,
  STATE_TTL_MS,
} from '../../shared/ai/limits.ts'
import { ReviewRequestSchema, ReviewResponseSchema } from '../../shared/ai/protocol.ts'
import type { ReviewRequest, ReviewResponse, ToolCall } from '../../shared/ai/protocol.ts'
import { clampReviewText, ReviewOutputSchema } from '../../shared/ai/reviewOutput.ts'
import {
  CLIENT_TOOLS,
  TOOL_CALL_CAPS,
  TOOL_NAMES,
  toolResultSchema,
  validateToolInput,
} from '../../shared/ai/tools.ts'
import type { ClientToolName, ToolCallRecord, ToolErrorCode, ToolName, ToolResult } from '../../shared/ai/tools.ts'
import { authenticate } from './auth.ts'
import type { TokenValidator } from './auth.ts'
import { answerCard, cardToolResult, preloadCards } from './cardKnowledge.ts'
import type { CardAnswer, CardKnowledgeSource } from './cardKnowledge.ts'
import type { createLimiter } from './concurrency.ts'
import type { AiConfig, AiEnv } from './env.ts'
import { AiError, errorResponse, json } from './errors.ts'
import { enforceEvidence } from './evidence.ts'
import type { ReviewLog } from './log.ts'
import { buildFirstInput, PROMPT_VERSION, REVIEW_INSTRUCTIONS, reviewFormat, toolDefinitions } from './prompt.ts'
import type { ModelItem, ModelTurn, ReviewProvider, Usage } from './provider.ts'
import { openState, sealState } from './sealedState.ts'
import type { SealedState } from './sealedState.ts'

/**
 * POST /api/ai/review: one model turn per request, tool calls round-tripped
 * through the browser in a signed state. Purpose-specific, never a proxy: the
 * client picks only the tier; instructions, model, tools and limits are the
 * server's. Every failure is a fixed public code and message.
 */

export interface ReviewDeps {
  env: AiEnv
  validator: TokenValidator
  provider: ReviewProvider
  cards: () => Promise<CardKnowledgeSource>
  limiter: ReturnType<typeof createLimiter>
  now: () => number
  newId: () => string
  log: (entry: ReviewLog) => void
  /**
   * Whether the token check is known to refuse tokens of another database
   * (auth.ts DATABASE_CLAIM_VERIFIED in production). Missing or false: every
   * request is refused as not_configured. Only the dev mock, whose validator
   * is a fixed mock, passes true while the constant is false.
   */
  signInVerified?: boolean
}

/** Vercel maxDuration of the function (vercel.json); a model turn with its retry must fit inside it. */
export const FUNCTION_MAX_DURATION_MS = 300_000
/** Time kept for everything around the model call: auth, sealing, the response. */
export const DEADLINE_MARGIN_MS = 15_000
const MODEL_ATTEMPTS = 2
const MIN_ATTEMPT_MS = 5_000

/** Per-attempt model timeout so that both attempts end before maxDuration; null when there is no room left. */
export function attemptTimeoutMs(configuredMs: number, elapsedMs: number): number | null {
  const remaining = FUNCTION_MAX_DURATION_MS - DEADLINE_MARGIN_MS - Math.max(0, elapsedMs)
  const perAttempt = Math.min(configuredMs, Math.floor(remaining / MODEL_ATTEMPTS))
  return perAttempt >= MIN_ATTEMPT_MS ? perAttempt : null
}

const CERTAINTY_CODE = { observed: 'o', inferred: 'i', unknown: 'u' } as const
const MAX_CALL_ID_CHARS = 80
const MAX_RECORD_NAME_CHARS = 40

const SERVER_MESSAGES: Record<Exclude<ToolErrorCode, 'invalid_input'>, string> = {
  unknown_tool: 'This tool does not exist.',
  cap_reached: 'The call limit for this review is reached. Answer with the data you have.',
  invalid_result: 'The result did not match the tool contract and was discarded.',
  not_found: 'Not found.',
  no_data: 'No data.',
  unavailable: 'Unavailable.',
}

interface Trace {
  reviewId: string
  round: number
  tier: string
  tools: string[]
  usage: Usage | null
}

class MethodNotAllowed extends Error {}

function isToolName(name: string): name is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(name)
}

function isClientTool(name: string): name is ClientToolName {
  return (CLIENT_TOOLS as readonly string[]).includes(name)
}

// ---------------------------------------------------------------- request gates

function checkOrigin(request: Request): void {
  const origin = request.headers.get('origin')
  if (origin === null) return
  try {
    if (new URL(origin).host === new URL(request.url).host) return
  } catch {
    // An unparsable Origin ('null' included) is cross-origin.
  }
  throw new AiError('forbidden', 'cross-origin request')
}

function requireConfig(deps: ReviewDeps): AiConfig {
  if (!deps.env.enabled) throw new AiError('disabled')
  if (!deps.env.configured || deps.env.config === null) throw new AiError('not_configured')
  if (deps.signInVerified !== true) throw new AiError('not_configured', 'sign-in verification pending')
  return deps.env.config
}

function checkHeaders(request: Request): void {
  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (type !== 'application/json') throw new AiError('bad_request', 'content type')
  const declared = request.headers.get('content-length')
  if (declared === null) return
  if (!/^\d+$/.test(declared.trim())) throw new AiError('bad_request', 'content length')
  if (Number(declared) > MAX_BODY_BYTES) throw new AiError('payload_too_large', 'declared length')
}

/** Reads at most `cap` bytes; a longer body is cancelled and rejected whatever its declared length. */
async function readBody(request: Request, cap: number): Promise<Uint8Array> {
  if (request.body === null) return new Uint8Array(0)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > cap) {
      await reader.cancel().catch(() => {})
      throw new AiError('payload_too_large', 'body length')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function parseRequest(bytes: Uint8Array): ReviewRequest {
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new AiError('bad_request', 'body is not JSON')
  }
  const parsed = ReviewRequestSchema.safeParse(value)
  if (!parsed.success) throw new AiError('bad_request', 'body schema')
  return parsed.data
}

// ---------------------------------------------------------------- anonymization

/**
 * Server-side re-check of the client's anonymization: actor lines and e-mail
 * addresses in every user text. Possessive card names ("Tester's Plan") pass
 * only when the server can vouch for them: event card groups, deck list names,
 * or a name the card source knows. Any other name the client lists (opening
 * hand) never whitelists a possessive.
 */
function checkGameAnonymized(game: ReviewGameInput, cards: CardKnowledgeSource): void {
  const vouched = [...game.deckList.map((entry) => entry.name), ...game.events.flatMap((event) => event.cards)]
  const openingHand = game.facts.openingHand.value ?? []
  const known = openingHand.filter((name) => vouched.includes(name) || cards.byName(name).status !== 'missing')
  const cardNames = [...vouched, ...known]
  const lines = [
    ...openingHand,
    ...game.events.map((event) => event.text),
    game.context.myDeck.name,
    game.context.myDeck.versionLabel,
    game.context.opponent.name,
    ...vouched,
  ]
  if (findActorLeaks(lines, { cardNames }).length > 0) throw new AiError('not_anonymized', 'actor')
  if (findEmailLeaks(game).length > 0) throw new AiError('not_anonymized', 'email')
}

/** Every string value and object key of a value, plus the values of `name` keys (card, deck, plan or tournament names). */
function collectStrings(value: unknown): { strings: string[]; names: string[] } {
  const strings: string[] = []
  const names: string[] = []
  const visit = (node: unknown, key: string | null): void => {
    if (typeof node === 'string') {
      strings.push(node)
      if (key === 'name') names.push(node)
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, null)
      return
    }
    if (typeof node === 'object' && node !== null) {
      for (const [childKey, child] of Object.entries(node)) {
        strings.push(childKey)
        visit(child, childKey)
      }
    }
  }
  visit(value, null)
  return { strings, names }
}

/** Runs only on schema-valid results, whose strings are bounded, so the scans stay cheap. */
function checkResultAnonymized(result: ToolResult): void {
  const { strings, names } = collectStrings(result)
  if (findActorLeaks(strings, { cardNames: names }).length > 0) throw new AiError('not_anonymized', 'actor in tool result')
  if (findEmailLeaks(result).length > 0) throw new AiError('not_anonymized', 'email in tool result')
}

// ---------------------------------------------------------------- state

/** A server-written error output. `tool` is the closed-list name, or the model's own (cut) name for unknown_tool. */
function errorResult(tool: string, error: ToolErrorCode, message?: string): Extract<ToolResult, { ok: false }> {
  const text = message ?? (error === 'invalid_input' ? 'Invalid arguments.' : SERVER_MESSAGES[error])
  return { ok: false, tool: tool as ToolName, error, message: text }
}

function appendOutput(state: SealedState, callId: string, result: unknown): void {
  state.input.push({ type: 'function_call_output', call_id: callId, output: JSON.stringify(result) })
}

function cardRefsOf(answers: CardAnswer[]): string[] {
  const refs: string[] = []
  for (const answer of answers) {
    if (answer.status === 'missing') continue
    for (const card of answer.cards) {
      refs.push(card.key)
      if (answer.status === 'found') refs.push(card.name)
    }
  }
  return refs
}

function addCardRefs(state: SealedState, refs: string[]): void {
  const known = new Set(state.cardRefs)
  for (const ref of refs) {
    if (known.has(ref)) continue
    known.add(ref)
    state.cardRefs.push(ref)
  }
}

async function startState(
  body: Extract<ReviewRequest, { kind: 'start' }>,
  sub: string,
  config: AiConfig,
  deps: ReviewDeps,
): Promise<SealedState> {
  const cards = await deps.cards()
  const game = body.game
  const preloaded = preloadCards(cards, game)
  const deck = cards.deckCoverage(
    game.deckList.flatMap((entry) =>
      entry.setCode !== null && entry.number !== null
        ? [{ count: entry.quantity, set: entry.setCode, number: entry.number, name: entry.name }]
        : [],
    ),
  )
  const cardPayload = { dataVersion: cards.dataVersion, notes: cards.artifactNotes, deck, preloaded }
  let input: ModelItem[]
  try {
    input = buildFirstInput(game, cardPayload)
  } catch {
    // buildFirstInput re-parses the game strictly; an extra key is a client error.
    throw new AiError('bad_request', 'game input')
  }
  const model = body.tier === 'deep' ? config.modelDeep : config.modelQuick
  if (model === null) throw new AiError('bad_request', 'deep tier is not available')
  const issuedAt = deps.now()
  return {
    v: 1,
    sub,
    reviewId: deps.newId(),
    tier: body.tier,
    model,
    promptVersion: PROMPT_VERSION,
    cardDataVersion: cards.dataVersion,
    issuedAt,
    // The whole review lives at most STATE_TTL_MS: both values are kept unchanged on every round.
    expiresAt: issuedAt + STATE_TTL_MS,
    round: 0,
    finalize: false,
    bytesUsed: byteLength(game) + byteLength(cardPayload),
    usage: { inputTokens: 0, outputTokens: 0 },
    input,
    pending: [],
    toolCalls: [],
    events: Object.fromEntries(game.events.map((event) => [event.id, CERTAINTY_CODE[event.certainty]])),
    cardRefs: [...new Set(cardRefsOf(preloaded))],
  }
}

function continueState(
  body: Extract<ReviewRequest, { kind: 'continue' }>,
  sub: string,
  config: AiConfig,
  deps: ReviewDeps,
  trace: Trace,
): SealedState {
  const state = openState(body.state, config.openaiApiKey, { sub, now: deps.now() })
  trace.reviewId = state.reviewId
  trace.tier = state.tier
  trace.round = state.round
  if (state.promptVersion !== PROMPT_VERSION) throw new AiError('state_invalid', 'prompt version changed')

  const given = body.toolResults.map((r) => r.callId)
  const pendingIds = new Set(state.pending.map((p) => p.callId))
  if (new Set(given).size !== given.length || given.length !== pendingIds.size || given.some((id) => !pendingIds.has(id))) {
    throw new AiError('bad_request', 'tool results do not match the pending calls')
  }

  // Each result is validated against the tool the server recorded for that call id.
  const checked = state.pending.map((pending) => {
    if (!isClientTool(pending.name)) throw new AiError('state_invalid', 'pending tool')
    const raw = body.toolResults.find((r) => r.callId === pending.callId)?.result
    const parsed = toolResultSchema(pending.name).safeParse(raw)
    return { callId: pending.callId, name: pending.name, result: parsed.success ? parsed.data : null }
  })
  for (const item of checked) if (item.result !== null) checkResultAnonymized(item.result)

  for (const item of checked) {
    let output: ToolResult = item.result ?? errorResult(item.name, 'invalid_result')
    if (item.result !== null) {
      const bytes = byteLength(item.result)
      if (bytes > MAX_TOOL_RESULT_BYTES || state.bytesUsed + bytes > config.maxInputBytes) {
        output = errorResult(item.name, 'cap_reached')
      } else {
        state.bytesUsed += bytes
      }
    }
    appendOutput(state, item.callId, output)
    const record = state.toolCalls.find((r) => r.callId === item.callId && r.executedBy === 'client')
    if (record === undefined) throw new AiError('state_invalid', 'missing call record')
    const ok = output.ok ? output : null
    record.status = output.ok ? 'ok' : 'error'
    record.error = output.ok ? null : output.error
    record.bytes = byteLength(output)
    record.provenance = ok?.provenance ?? null
    record.coverage = ok?.coverage ?? null
    record.truncated = ok?.truncated ?? false
  }
  state.pending = []
  return state
}

// ---------------------------------------------------------------- model turn

function admittedCalls(records: ToolCallRecord[], name?: string): number {
  return records.filter(
    (r) => (name === undefined || r.name === name) && r.error !== 'unknown_tool' && r.error !== 'cap_reached',
  ).length
}

function serverRecord(callId: string, name: string, error: ToolErrorCode | null, args: unknown, output: unknown): ToolCallRecord {
  const ok = error === null ? (output as Extract<ToolResult, { ok: true }>) : null
  return {
    callId,
    name: name.slice(0, MAX_RECORD_NAME_CHARS),
    executedBy: 'server',
    status: ok !== null ? 'ok' : 'error',
    error,
    arguments: args,
    bytes: byteLength(output),
    provenance: ok?.provenance ?? null,
    coverage: ok?.coverage ?? null,
    truncated: ok?.truncated ?? false,
  }
}

async function handleToolCalls(
  turn: Extract<ModelTurn, { kind: 'tool_calls' }>,
  state: SealedState,
  allowTools: boolean,
  config: AiConfig,
  deps: ReviewDeps,
  trace: Trace,
): Promise<ReviewResponse> {
  const seen = new Set(state.toolCalls.map((r) => r.callId))
  const calls: ToolCall[] = []
  const serverCalls: { name: string; status: 'ok' | 'error' }[] = []
  let cards: CardKnowledgeSource | null = null

  const answer = (callId: string, name: string, error: ToolErrorCode, args: unknown, message?: string): void => {
    const output = errorResult(name.slice(0, MAX_RECORD_NAME_CHARS), error, message)
    appendOutput(state, callId, output)
    state.toolCalls.push(serverRecord(callId, name, error, args, output))
    serverCalls.push({ name: name.slice(0, MAX_RECORD_NAME_CHARS), status: 'error' })
  }

  for (const call of turn.calls) {
    if (call.callId === '' || call.callId.length > MAX_CALL_ID_CHARS || seen.has(call.callId)) {
      throw new AiError('upstream_unavailable', 'malformed call id')
    }
    seen.add(call.callId)
    // Tool names in logs: only names from the closed list, never a model-invented one.
    trace.tools.push(isToolName(call.name) ? call.name : 'unknown_tool')

    if (!isToolName(call.name)) {
      answer(call.callId, call.name, 'unknown_tool', null)
      continue
    }
    const name = call.name
    if (
      !allowTools ||
      admittedCalls(state.toolCalls, name) >= TOOL_CALL_CAPS[name] ||
      admittedCalls(state.toolCalls) >= MAX_TOOL_CALLS_PER_REVIEW
    ) {
      answer(call.callId, name, 'cap_reached', null)
      continue
    }
    let args: unknown
    try {
      args = JSON.parse(call.arguments)
    } catch {
      answer(call.callId, name, 'invalid_input', null, `Invalid arguments for ${name}: not JSON.`)
      continue
    }
    const valid = validateToolInput(name, args)
    if (!valid.ok) {
      answer(call.callId, name, 'invalid_input', null, valid.message)
      continue
    }

    if (name === 'get_card') {
      cards ??= await deps.cards()
      const query = valid.value as CardAnswer['query']
      const found = answerCard(cards, query)
      const result = cardToolResult(found, cards, new Date(deps.now()).toISOString())
      const bytes = byteLength(result)
      if (bytes > MAX_TOOL_RESULT_BYTES || state.bytesUsed + bytes > config.maxInputBytes) {
        answer(call.callId, name, 'cap_reached', valid.value)
        continue
      }
      state.bytesUsed += bytes
      addCardRefs(state, cardRefsOf([found]))
      appendOutput(state, call.callId, result)
      state.toolCalls.push(serverRecord(call.callId, name, null, valid.value, result))
      serverCalls.push({ name, status: 'ok' })
      continue
    }

    state.pending.push({ callId: call.callId, name })
    state.toolCalls.push({
      callId: call.callId,
      name,
      executedBy: 'client',
      // Placeholder until the client's result arrives with the next request.
      status: 'error',
      error: 'pending',
      arguments: valid.value,
      bytes: 0,
      provenance: null,
      coverage: null,
      truncated: false,
    })
    calls.push({ callId: call.callId, name, arguments: JSON.stringify(valid.value) })
  }
  return toolCallsResponse(state, config, calls, serverCalls)
}

function toolCallsResponse(
  state: SealedState,
  config: AiConfig,
  calls: ToolCall[],
  serverCalls: { name: string; status: 'ok' | 'error' }[],
): ReviewResponse {
  return {
    status: 'tool_calls',
    state: sealState(state, config.openaiApiKey),
    round: state.round,
    maxRounds: MAX_MODEL_CALLS,
    calls,
    serverCalls,
  }
}

function completedResponse(text: string, state: SealedState): ReviewResponse {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new AiError('incomplete', 'final answer is not JSON')
  }
  const parsed = ReviewOutputSchema.safeParse(value)
  if (!parsed.success) throw new AiError('incomplete', 'final answer schema')
  const enforced = enforceEvidence(clampReviewText(parsed.data), {
    events: state.events,
    okCallIds: new Set(state.toolCalls.filter((r) => r.status === 'ok').map((r) => r.callId)),
    cardRefs: new Set(state.cardRefs),
  })
  return {
    status: 'completed',
    review: enforced.output,
    meta: {
      reviewId: state.reviewId,
      tier: state.tier,
      model: state.model,
      promptVersion: state.promptVersion,
      cardDataVersion: state.cardDataVersion,
      usage: { ...state.usage, rounds: state.round },
      toolCalls: state.toolCalls,
      droppedFindings: enforced.dropped,
      clampedFindings: enforced.clamped,
    },
  }
}

async function runModelTurn(
  state: SealedState,
  config: AiConfig,
  deps: ReviewDeps,
  trace: Trace,
  startedAt: number,
): Promise<ReviewResponse> {
  if (state.round >= MAX_MODEL_CALLS) throw new AiError('bad_request', 'no model calls left')
  const allowTools = state.round < MAX_TOOL_ROUNDS && !state.finalize
  const structured = deps.provider.formatWithTools || !allowTools ? reviewFormat() : null
  const timeoutMs = attemptTimeoutMs(config.requestTimeoutMs, deps.now() - startedAt)
  if (timeoutMs === null) throw new AiError('upstream_timeout', 'no time left for a model turn')

  const turn = await deps.provider.runTurn({
    model: state.model,
    instructions: REVIEW_INSTRUCTIONS,
    input: state.input as ModelItem[],
    tools: toolDefinitions(),
    allowTools,
    structured,
    maxOutputTokens: config.maxOutputTokens[state.tier],
    timeoutMs,
  })
  state.input.push(...turn.outputItems)
  state.round += 1
  state.usage = {
    inputTokens: state.usage.inputTokens + turn.usage.inputTokens,
    outputTokens: state.usage.outputTokens + turn.usage.outputTokens,
  }
  trace.round = state.round
  trace.usage = state.usage

  if (turn.kind === 'tool_calls') return handleToolCalls(turn, state, allowTools, config, deps, trace)
  if (structured === null) {
    // V1 fallback: the model answered without the format; the next request asks for the structured review.
    state.finalize = true
    return toolCallsResponse(state, config, [], [])
  }
  return completedResponse(turn.text, state)
}

// ---------------------------------------------------------------- handler

async function handle(request: Request, deps: ReviewDeps, trace: Trace, startedAt: number): Promise<ReviewResponse> {
  if (request.method !== 'POST') throw new MethodNotAllowed()
  checkOrigin(request)
  const config = requireConfig(deps)
  checkHeaders(request)

  const auth = await authenticate(request, { validator: deps.validator, allowedUsers: config.allowedUsers, now: deps.now })
  if (!auth.ok) throw new AiError(auth.code, auth.reason)

  const raw = await readBody(request, MAX_BODY_BYTES)
  const body = parseRequest(raw)
  if (body.kind === 'start') {
    trace.tier = body.tier
    if (raw.byteLength > config.maxInputBytes) throw new AiError('payload_too_large', 'start body above maxInputBytes')
    if (body.tier === 'deep' && config.modelDeep === null) throw new AiError('bad_request', 'deep tier is not available')
    checkGameAnonymized(body.game, await deps.cards())
  }

  const release = deps.limiter.tryAcquire()
  if (release === null) throw new AiError('busy')
  try {
    const state =
      body.kind === 'start'
        ? await startState(body, auth.userId, config, deps)
        : continueState(body, auth.userId, config, deps, trace)
    trace.reviewId = state.reviewId
    trace.tier = state.tier
    trace.round = state.round
    const response = await runModelTurn(state, config, deps, trace, startedAt)
    // Only the strict response shape ever leaves the server.
    if (!ReviewResponseSchema.safeParse(response).success) throw new AiError('internal', 'response schema')
    return response
  } finally {
    release()
  }
}

/** The provider's UpstreamError carries the upstream HTTP status (never the body); only that number is logged. */
function upstreamStatusOf(error: unknown): number | null {
  if (!(error instanceof AiError) || !('status' in error)) return null
  const status: unknown = error.status
  return typeof status === 'number' && Number.isInteger(status) ? status : null
}

function methodNotAllowed(): Response {
  const base = errorResponse(new AiError('bad_request'))
  const headers = new Headers(base.headers)
  headers.set('Allow', 'POST')
  return new Response(base.body, { status: 405, headers })
}

export function createReviewHandler(deps: ReviewDeps): (request: Request) => Promise<Response> {
  return async (request) => {
    const startedAt = deps.now()
    const trace: Trace = { reviewId: '', round: 0, tier: '', tools: [], usage: null }
    let response: Response
    let entry: Pick<ReviewLog, 'outcome' | 'code' | 'upstreamStatus'>
    try {
      const result = await handle(request, deps, trace, startedAt)
      response = json(result)
      entry = { outcome: result.status }
    } catch (error) {
      response = error instanceof MethodNotAllowed ? methodNotAllowed() : errorResponse(error)
      entry = { outcome: 'error', code: error instanceof AiError ? error.code : error instanceof MethodNotAllowed ? 'bad_request' : 'internal' }
      const status = upstreamStatusOf(error)
      if (status !== null) entry.upstreamStatus = status
    }
    deps.log({
      reviewId: trace.reviewId,
      round: trace.round,
      tier: trace.tier,
      ...entry,
      ms: Math.max(0, deps.now() - startedAt),
      ...(trace.usage === null ? {} : { inputTokens: trace.usage.inputTokens, outputTokens: trace.usage.outputTokens }),
      tools: trace.tools,
    })
    return response
  }
}
