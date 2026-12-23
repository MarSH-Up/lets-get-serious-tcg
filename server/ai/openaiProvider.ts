import { AiError } from './errors.ts'
import type { AiErrorCode } from '../../shared/ai/protocol.ts'
import type { ModelItem, ModelTurn, ModelTurnRequest, ReviewProvider, Usage } from './provider.ts'

/**
 * OpenAI Responses API adapter, stateless: store is always false and the
 * handler replays every output item on the next turn. The API key lives only
 * in this closure and the Authorization header; it is never placed in an
 * error, a log line or a returned value. Upstream bodies are never copied into
 * error messages either (they can echo the key).
 */

export const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses'

/** V1 (plan "verify first"): set to false if the API rejects text.format together with function tools. */
export const FORMAT_WITH_TOOLS = true

/**
 * Verify first: set to false if the configured model rejects
 * include: ['reasoning.encrypted_content']. Without it no include is sent and
 * reasoning items are not returned for replay (they cannot be replayed with
 * store: false and no encrypted content).
 */
export const INCLUDE_ENCRYPTED_REASONING = true

/** 429 values of error.code or error.type that mean the hard spend limit or the quota is exhausted (V3). */
const SPEND_LIMIT_CODES = new Set([
  'project_spend_limit_exceeded',
  'organization_spend_limit_exceeded',
  'insufficient_quota',
  'credit_balance_exhausted',
])

const MAX_ATTEMPTS = 2

/**
 * An AiError from the provider with the upstream HTTP status number (null when
 * no response arrived). The status is for the server log only; it is never
 * part of the public error body, and the upstream body is never kept.
 */
export class UpstreamError extends AiError {
  readonly status: number | null

  constructor(code: AiErrorCode, message: string, status: number | null) {
    super(code, message)
    this.name = 'UpstreamError'
    this.status = status
  }
}

type RetryableCode = 'upstream_unavailable' | 'upstream_timeout'
type Attempt = { ok: true; body: unknown; status: number } | { ok: false; code: RetryableCode; status: number | null }

type Node = Record<string, unknown>

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requestBody(request: ModelTurnRequest, includeEncryptedReasoning: boolean): Node {
  const body: Node = {
    model: request.model,
    instructions: request.instructions,
    input: request.input,
    store: false,
    max_output_tokens: request.maxOutputTokens,
    tools: request.tools,
    tool_choice: request.allowTools ? 'auto' : 'none',
    parallel_tool_calls: true,
  }
  if (includeEncryptedReasoning) body.include = ['reasoning.encrypted_content']
  if (request.structured !== null) {
    body.text = {
      format: { type: 'json_schema', name: request.structured.name, schema: request.structured.schema, strict: true },
    }
  }
  return body
}

async function isSpendLimit(response: Response): Promise<boolean> {
  const parsed: unknown = await response.json().catch(() => null)
  if (!isNode(parsed) || !isNode(parsed.error)) return false
  const { code, type } = parsed.error
  return (typeof code === 'string' && SPEND_LIMIT_CODES.has(code)) || (typeof type === 'string' && SPEND_LIMIT_CODES.has(type))
}

async function attemptOnce(fetchImpl: typeof fetch, apiKey: string, payload: string, timeoutMs: number): Promise<Attempt> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const failed = (status: number | null): Attempt => ({
    ok: false,
    code: controller.signal.aborted ? 'upstream_timeout' : 'upstream_unavailable',
    status,
  })
  try {
    let response: Response
    try {
      response = await fetchImpl(OPENAI_RESPONSES_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: payload,
        signal: controller.signal,
      })
    } catch {
      return failed(null)
    }
    const { status } = response
    if (response.ok) {
      try {
        return { ok: true, body: await response.json(), status }
      } catch {
        // A 2xx whose body read is aborted by the timer is retried once like any timeout.
        // That turn was probably billed already, so it may be billed twice; the hard spend limit bounds the cost.
        if (controller.signal.aborted) return failed(status)
        throw new UpstreamError('upstream_unavailable', 'The model provider returned a body that is not JSON.', status)
      }
    }
    if (status >= 500) return failed(status)
    if (status === 401 || status === 403) {
      throw new UpstreamError('not_configured', `The model provider rejected the credentials (HTTP ${status}).`, status)
    }
    if (status === 429 && (await isSpendLimit(response))) {
      throw new UpstreamError('spend_limit', 'The model provider reported the spend limit or quota as exhausted.', status)
    }
    throw new UpstreamError('upstream_unavailable', `The model provider answered HTTP ${status}.`, status)
  } finally {
    clearTimeout(timer)
  }
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

/** V2: usage field names assumed (input_tokens, output_tokens); anything missing counts as 0. */
function parseUsage(body: Node): Usage {
  const usage = isNode(body.usage) ? body.usage : {}
  return { inputTokens: count(usage.input_tokens), outputTokens: count(usage.output_tokens) }
}

function parseOutputItems(body: Node, status: number): ModelItem[] {
  if (!Array.isArray(body.output)) {
    throw new UpstreamError('upstream_unavailable', 'The model response has no output list.', status)
  }
  return body.output.map(item => {
    if (!isNode(item) || typeof item.type !== 'string') {
      throw new UpstreamError('upstream_unavailable', 'The model response has a malformed output item.', status)
    }
    return item as ModelItem
  })
}

function messageContent(items: ModelItem[]): Node[] {
  return items
    .filter(item => item.type === 'message' && Array.isArray(item.content))
    .flatMap(item => (item.content as unknown[]).filter(isNode))
}

function parseTurn(raw: unknown, status: number, includeEncryptedReasoning: boolean): ModelTurn {
  if (!isNode(raw)) throw new UpstreamError('upstream_unavailable', 'The model response is not an object.', status)
  if (raw.status === 'incomplete') throw new UpstreamError('incomplete', 'The model response is incomplete.', status)
  if (raw.status === 'failed' || raw.status === 'cancelled') {
    throw new UpstreamError('upstream_unavailable', 'The model response failed.', status)
  }
  const allItems = parseOutputItems(raw, status)
  const outputItems = includeEncryptedReasoning ? allItems : allItems.filter(item => item.type !== 'reasoning')
  const usage = parseUsage(raw)
  const content = messageContent(outputItems)
  if (content.some(part => part.type === 'refusal')) {
    throw new UpstreamError('refused', 'The model refused to answer.', status)
  }

  const calls = outputItems
    .filter(item => item.type === 'function_call')
    .map(item => {
      if (typeof item.call_id !== 'string' || typeof item.name !== 'string' || typeof item.arguments !== 'string') {
        throw new UpstreamError('upstream_unavailable', 'The model response has a malformed function call.', status)
      }
      return { callId: item.call_id, name: item.name, arguments: item.arguments }
    })
  if (calls.length > 0) return { kind: 'tool_calls', calls, outputItems, usage }

  const text = content
    .filter(part => part.type === 'output_text' && typeof part.text === 'string')
    .map(part => part.text as string)
    .join('')
  if (text === '') throw new UpstreamError('incomplete', 'The model response has neither text nor tool calls.', status)
  return { kind: 'message', text, outputItems, usage }
}

/**
 * 401 or 403 → not_configured, never retried. 429 with a spend or quota
 * code or type → spend_limit, never retried. Other 4xx → upstream_unavailable,
 * never retried. 5xx or a network error → one retry, then
 * upstream_unavailable. A timeout aborts the request → one retry, then
 * upstream_timeout. Every thrown error is an UpstreamError with the HTTP status.
 */
export function createOpenAiProvider(opts: {
  apiKey: string
  fetch?: typeof fetch
  includeEncryptedReasoning?: boolean
}): ReviewProvider {
  const { apiKey } = opts
  const includeEncryptedReasoning = opts.includeEncryptedReasoning ?? INCLUDE_ENCRYPTED_REASONING
  const fetchImpl: typeof fetch = opts.fetch ?? ((input, init) => fetch(input, init))
  return {
    id: 'openai',
    formatWithTools: FORMAT_WITH_TOOLS,
    async runTurn(request: ModelTurnRequest): Promise<ModelTurn> {
      const payload = JSON.stringify(requestBody(request, includeEncryptedReasoning))
      let last: { code: RetryableCode; status: number | null } = { code: 'upstream_unavailable', status: null }
      // One retry for 5xx, network errors and timeouts (including a 2xx whose body read timed out, see attemptOnce).
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
        const result = await attemptOnce(fetchImpl, apiKey, payload, request.timeoutMs)
        if (result.ok) return parseTurn(result.body, result.status, includeEncryptedReasoning)
        last = { code: result.code, status: result.status }
      }
      throw new UpstreamError(
        last.code,
        last.code === 'upstream_timeout' ? 'The model provider timed out twice.' : 'The model provider failed twice.',
        last.status,
      )
    },
  }
}
