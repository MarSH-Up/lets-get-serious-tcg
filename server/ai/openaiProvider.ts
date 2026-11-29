import { AiError } from './errors.ts'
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

/** 429 error codes that mean the hard spend limit or the quota is exhausted (V3: matched on error.code). */
const SPEND_LIMIT_CODES = new Set([
  'project_spend_limit_exceeded',
  'organization_spend_limit_exceeded',
  'insufficient_quota',
  'credit_balance_exhausted',
])

const MAX_ATTEMPTS = 2

type RetryableCode = 'upstream_unavailable' | 'upstream_timeout'
type Attempt = { ok: true; body: unknown } | { ok: false; code: RetryableCode }

type Node = Record<string, unknown>

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requestBody(request: ModelTurnRequest): Node {
  const body: Node = {
    model: request.model,
    instructions: request.instructions,
    input: request.input,
    store: false,
    max_output_tokens: request.maxOutputTokens,
    tools: request.tools,
    tool_choice: request.allowTools ? 'auto' : 'none',
    parallel_tool_calls: true,
    include: ['reasoning.encrypted_content'],
  }
  if (request.structured !== null) {
    body.text = {
      format: { type: 'json_schema', name: request.structured.name, schema: request.structured.schema, strict: true },
    }
  }
  return body
}

async function errorCode(response: Response): Promise<string | null> {
  const parsed: unknown = await response.json().catch(() => null)
  if (!isNode(parsed) || !isNode(parsed.error)) return null
  return typeof parsed.error.code === 'string' ? parsed.error.code : null
}

async function attemptOnce(fetchImpl: typeof fetch, apiKey: string, payload: string, timeoutMs: number): Promise<Attempt> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const failed = (): Attempt => ({ ok: false, code: controller.signal.aborted ? 'upstream_timeout' : 'upstream_unavailable' })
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
      return failed()
    }
    if (response.ok) {
      try {
        return { ok: true, body: await response.json() }
      } catch {
        if (controller.signal.aborted) return failed()
        throw new AiError('upstream_unavailable', 'The model provider returned a body that is not JSON.')
      }
    }
    if (response.status >= 500) return { ok: false, code: 'upstream_unavailable' }
    if (response.status === 429) {
      const code = await errorCode(response)
      if (code !== null && SPEND_LIMIT_CODES.has(code)) {
        throw new AiError('spend_limit', 'The model provider reported the spend limit or quota as exhausted.')
      }
    }
    throw new AiError('upstream_unavailable', `The model provider answered HTTP ${response.status}.`)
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

function parseOutputItems(body: Node): ModelItem[] {
  if (!Array.isArray(body.output)) throw new AiError('upstream_unavailable', 'The model response has no output list.')
  return body.output.map(item => {
    if (!isNode(item) || typeof item.type !== 'string') {
      throw new AiError('upstream_unavailable', 'The model response has a malformed output item.')
    }
    return item as ModelItem
  })
}

function messageContent(items: ModelItem[]): Node[] {
  return items
    .filter(item => item.type === 'message' && Array.isArray(item.content))
    .flatMap(item => (item.content as unknown[]).filter(isNode))
}

function parseTurn(raw: unknown): ModelTurn {
  if (!isNode(raw)) throw new AiError('upstream_unavailable', 'The model response is not an object.')
  if (raw.status === 'incomplete') throw new AiError('incomplete', 'The model response is incomplete.')
  if (raw.status === 'failed' || raw.status === 'cancelled') {
    throw new AiError('upstream_unavailable', 'The model response failed.')
  }
  const outputItems = parseOutputItems(raw)
  const usage = parseUsage(raw)
  const content = messageContent(outputItems)
  if (content.some(part => part.type === 'refusal')) throw new AiError('refused', 'The model refused to answer.')

  const calls = outputItems
    .filter(item => item.type === 'function_call')
    .map(item => {
      if (typeof item.call_id !== 'string' || typeof item.name !== 'string' || typeof item.arguments !== 'string') {
        throw new AiError('upstream_unavailable', 'The model response has a malformed function call.')
      }
      return { callId: item.call_id, name: item.name, arguments: item.arguments }
    })
  if (calls.length > 0) return { kind: 'tool_calls', calls, outputItems, usage }

  const text = content
    .filter(part => part.type === 'output_text' && typeof part.text === 'string')
    .map(part => part.text as string)
    .join('')
  if (text === '') throw new AiError('incomplete', 'The model response has neither text nor tool calls.')
  return { kind: 'message', text, outputItems, usage }
}

/**
 * 429 spend or quota codes → spend_limit, never retried. Other 4xx →
 * upstream_unavailable, never retried. 5xx or a network error → one retry,
 * then upstream_unavailable. A timeout aborts the request → one retry, then
 * upstream_timeout.
 */
export function createOpenAiProvider(opts: { apiKey: string; fetch?: typeof fetch }): ReviewProvider {
  const { apiKey } = opts
  const fetchImpl: typeof fetch = opts.fetch ?? ((input, init) => fetch(input, init))
  return {
    id: 'openai',
    formatWithTools: FORMAT_WITH_TOOLS,
    async runTurn(request: ModelTurnRequest): Promise<ModelTurn> {
      const payload = JSON.stringify(requestBody(request))
      let lastCode: RetryableCode = 'upstream_unavailable'
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
        const result = await attemptOnce(fetchImpl, apiKey, payload, request.timeoutMs)
        if (result.ok) return parseTurn(result.body)
        lastCode = result.code
      }
      throw new AiError(
        lastCode,
        lastCode === 'upstream_timeout' ? 'The model provider timed out twice.' : 'The model provider failed twice.',
      )
    },
  }
}
