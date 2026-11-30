import { afterEach, describe, it, expect, vi } from 'vitest'
import { AiError } from './errors.ts'
import {
  createOpenAiProvider,
  FORMAT_WITH_TOOLS,
  INCLUDE_ENCRYPTED_REASONING,
  OPENAI_RESPONSES_URL,
  UpstreamError,
} from './openaiProvider.ts'
import type { ModelTurnRequest } from './provider.ts'

const KEY = 'test-key'

/** Recorded-shape fixtures, hand-written from the Responses API docs (no real response). */
const reasoningItem = {
  type: 'reasoning',
  id: 'rs_1',
  summary: [],
  encrypted_content: 'gAAAAB-opaque-reasoning-blob',
}
const functionCallItem = {
  type: 'function_call',
  id: 'fc_1',
  call_id: 'call_1',
  name: 'get_card',
  arguments: '{"name":"Testmon","setCode":null,"number":null}',
  status: 'completed',
}
const secondCallItem = { ...functionCallItem, id: 'fc_2', call_id: 'call_2', name: 'get_meta_shares', arguments: '{}' }
const messageItem = {
  type: 'message',
  id: 'msg_1',
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'output_text', text: '{"summary":"ok"}', annotations: [] }],
}
const refusalItem = {
  type: 'message',
  id: 'msg_2',
  role: 'assistant',
  status: 'completed',
  content: [{ type: 'refusal', refusal: 'I cannot help with that.' }],
}

function responseBody(output: unknown[], extra: Record<string, unknown> = {}) {
  return {
    id: 'resp_1',
    object: 'response',
    status: 'completed',
    output,
    usage: { input_tokens: 1200, output_tokens: 340, total_tokens: 1540 },
    ...extra,
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function request(overrides: Partial<ModelTurnRequest> = {}): ModelTurnRequest {
  return {
    model: 'test-model',
    instructions: 'constant instructions',
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: '{}' }] }],
    tools: [{ type: 'function', name: 'get_card', description: 'd', parameters: { type: 'object' }, strict: true }],
    allowTools: true,
    structured: { name: 'lgs_game_review', schema: { type: 'object' } },
    maxOutputTokens: 4000,
    timeoutMs: 30_000,
    ...overrides,
  }
}

function fetchReturning(...responses: (Response | Error)[]) {
  const queue = [...responses]
  return vi.fn<typeof fetch>(async (): Promise<Response> => {
    const next = queue.shift()
    if (next === undefined) throw new Error('unexpected fetch')
    if (next instanceof Error) throw next
    return next
  })
}

async function caught(promise: Promise<unknown>): Promise<AiError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(AiError)
    return error as AiError
  }
  throw new Error('expected a rejection')
}

function sentBody(fetchMock: ReturnType<typeof fetchReturning>, call = 0): Record<string, unknown> {
  const init = fetchMock.mock.calls[call][1]
  return JSON.parse(String(init?.body)) as Record<string, unknown>
}

afterEach(() => {
  vi.useRealTimers()
})

describe('OpenAI Responses provider', () => {
  it('exposes its id and the V1 switch', () => {
    const provider = createOpenAiProvider({ apiKey: KEY, fetch: fetchReturning() })
    expect(provider.id).toBe('openai')
    expect(provider.formatWithTools).toBe(FORMAT_WITH_TOOLS)
    expect(FORMAT_WITH_TOOLS).toBe(true)
  })

  it('request has store false, strict tools and no extra keys', async () => {
    const fetchMock = fetchReturning(jsonResponse(responseBody([messageItem])))
    const provider = createOpenAiProvider({ apiKey: KEY, fetch: fetchMock })
    const req = request()
    await provider.runTurn(req)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(OPENAI_RESPONSES_URL)
    expect(OPENAI_RESPONSES_URL).toBe('https://api.openai.com/v1/responses')
    expect(init?.method).toBe('POST')
    const headers = new Headers(init?.headers)
    expect(headers.get('Authorization')).toBe(`Bearer ${KEY}`)
    expect(headers.get('Content-Type')).toBe('application/json')

    const body = sentBody(fetchMock)
    expect(Object.keys(body).sort()).toEqual(
      [
        'include',
        'input',
        'instructions',
        'max_output_tokens',
        'model',
        'parallel_tool_calls',
        'store',
        'text',
        'tool_choice',
        'tools',
      ].sort(),
    )
    expect(body).toEqual({
      model: 'test-model',
      instructions: 'constant instructions',
      input: req.input,
      store: false,
      max_output_tokens: 4000,
      tools: req.tools,
      tool_choice: 'auto',
      parallel_tool_calls: true,
      include: ['reasoning.encrypted_content'],
      text: { format: { type: 'json_schema', name: 'lgs_game_review', schema: { type: 'object' }, strict: true } },
    })
    expect((body.tools as { strict: boolean }[]).every(t => t.strict)).toBe(true)
  })

  it('sends no text key when structured is null', async () => {
    const fetchMock = fetchReturning(jsonResponse(responseBody([messageItem])))
    await createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request({ structured: null }))
    expect(sentBody(fetchMock)).not.toHaveProperty('text')
    expect(sentBody(fetchMock).store).toBe(false)
  })

  it('allowTools false sends tool_choice none', async () => {
    const fetchMock = fetchReturning(jsonResponse(responseBody([messageItem])))
    await createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request({ allowTools: false }))
    expect(sentBody(fetchMock).tool_choice).toBe('none')
  })

  it('function_call items become calls and all output items are returned verbatim', async () => {
    const output = [reasoningItem, functionCallItem, secondCallItem]
    const fetchMock = fetchReturning(jsonResponse(responseBody(output)))
    const turn = await createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request())
    expect(turn.kind).toBe('tool_calls')
    if (turn.kind !== 'tool_calls') return
    expect(turn.calls).toEqual([
      { callId: 'call_1', name: 'get_card', arguments: functionCallItem.arguments },
      { callId: 'call_2', name: 'get_meta_shares', arguments: '{}' },
    ])
    expect(turn.outputItems).toEqual(output)
    expect(turn.outputItems[0]).toHaveProperty('encrypted_content', 'gAAAAB-opaque-reasoning-blob')
    expect(turn.usage).toEqual({ inputTokens: 1200, outputTokens: 340 })
  })

  it('message output returns its text', async () => {
    const fetchMock = fetchReturning(jsonResponse(responseBody([reasoningItem, messageItem])))
    const turn = await createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request())
    expect(turn).toEqual({
      kind: 'message',
      text: '{"summary":"ok"}',
      outputItems: [reasoningItem, messageItem],
      usage: { inputTokens: 1200, outputTokens: 340 },
    })
  })

  it('usage is parsed leniently: missing fields count as 0', async () => {
    const fetchMock = fetchReturning(jsonResponse({ ...responseBody([messageItem]), usage: undefined }))
    const turn = await createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request())
    expect(turn.usage).toEqual({ inputTokens: 0, outputTokens: 0 })
  })

  it('refusal → refused', async () => {
    const fetchMock = fetchReturning(jsonResponse(responseBody([refusalItem])))
    const error = await caught(createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request()))
    expect(error.code).toBe('refused')
  })

  it('incomplete → incomplete, not retried', async () => {
    const body = responseBody([reasoningItem], { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } })
    const fetchMock = fetchReturning(jsonResponse(body), jsonResponse(responseBody([messageItem])))
    const error = await caught(createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request()))
    expect(error.code).toBe('incomplete')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a completed response without text or calls is incomplete', async () => {
    const fetchMock = fetchReturning(jsonResponse(responseBody([reasoningItem])))
    const error = await caught(createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request()))
    expect(error.code).toBe('incomplete')
  })

  it('project_spend_limit_exceeded → spend_limit, one fetch call only', async () => {
    for (const code of [
      'project_spend_limit_exceeded',
      'organization_spend_limit_exceeded',
      'insufficient_quota',
      'credit_balance_exhausted',
    ]) {
      const fetchMock = fetchReturning(
        jsonResponse({ error: { message: 'limit', type: 'insufficient_quota', code } }, 429),
        jsonResponse(responseBody([messageItem])),
      )
      const error = await caught(createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request()))
      expect(error.code, code).toBe('spend_limit')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it('a 429 rate limit without a spend code is upstream_unavailable, not retried', async () => {
    const fetchMock = fetchReturning(
      jsonResponse({ error: { message: 'slow down', code: 'rate_limit_exceeded' } }, 429),
      jsonResponse(responseBody([messageItem])),
    )
    const error = await caught(createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request()))
    expect(error.code).toBe('upstream_unavailable')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('INCLUDE_ENCRYPTED_REASONING is the default; false sends no include and drops reasoning items', async () => {
    expect(INCLUDE_ENCRYPTED_REASONING).toBe(true)
    const output = [reasoningItem, functionCallItem]
    const withInclude = fetchReturning(jsonResponse(responseBody(output)))
    const kept = await createOpenAiProvider({ apiKey: KEY, fetch: withInclude }).runTurn(request())
    expect(sentBody(withInclude).include).toEqual(['reasoning.encrypted_content'])
    expect(kept.outputItems).toEqual(output)

    const without = fetchReturning(jsonResponse(responseBody(output)))
    const provider = createOpenAiProvider({ apiKey: KEY, fetch: without, includeEncryptedReasoning: false })
    const turn = await provider.runTurn(request())
    expect(sentBody(without)).not.toHaveProperty('include')
    expect(Object.keys(sentBody(without))).toHaveLength(9)
    expect(sentBody(without).store).toBe(false)
    expect(turn.kind).toBe('tool_calls')
    expect(turn.outputItems).toEqual([functionCallItem])
  })

  it('401 and 403 are not_configured, not retried, with the status and no body', async () => {
    for (const status of [401, 403]) {
      const fetchMock = fetchReturning(
        jsonResponse({ error: { message: `Incorrect API key provided: ${KEY}.`, code: 'invalid_api_key' } }, status),
        jsonResponse(responseBody([messageItem])),
      )
      const error = await caught(createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request()))
      expect(error.code, String(status)).toBe('not_configured')
      expect(error).toBeInstanceOf(UpstreamError)
      expect((error as UpstreamError).status).toBe(status)
      expect(error.message).not.toContain('Incorrect')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it('spend limit is detected in error.type when error.code is null', async () => {
    for (const type of ['insufficient_quota', 'project_spend_limit_exceeded']) {
      const fetchMock = fetchReturning(jsonResponse({ error: { message: 'limit', type, code: null } }, 429))
      const error = await caught(createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request()))
      expect(error.code, type).toBe('spend_limit')
      expect((error as UpstreamError).status).toBe(429)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it('thrown errors carry the upstream HTTP status number, null without a response', async () => {
    const cases: { responses: (Response | Error)[]; status: number | null }[] = [
      { responses: [jsonResponse({ error: { message: 'bad', code: 'invalid_request_error' } }, 400)], status: 400 },
      { responses: [new Response('a', { status: 500 }), new Response('b', { status: 503 })], status: 503 },
      { responses: [new TypeError('fetch failed'), new TypeError('fetch failed')], status: null },
      { responses: [jsonResponse(responseBody([refusalItem]))], status: 200 },
    ]
    for (const { responses, status } of cases) {
      const error = await caught(createOpenAiProvider({ apiKey: KEY, fetch: fetchReturning(...responses) }).runTurn(request()))
      expect(error).toBeInstanceOf(UpstreamError)
      expect((error as UpstreamError).status).toBe(status)
    }
  })

  it('400 is not retried', async () => {
    const fetchMock = fetchReturning(
      new Response('not json', { status: 400 }),
      jsonResponse(responseBody([messageItem])),
    )
    const error = await caught(createOpenAiProvider({ apiKey: KEY, fetch: fetchMock }).runTurn(request()))
    expect(error.code).toBe('upstream_unavailable')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('500 then 200 succeeds with two calls; 500 twice → upstream_unavailable with exactly two calls', async () => {
    const recovering = fetchReturning(new Response('oops', { status: 500 }), jsonResponse(responseBody([messageItem])))
    const turn = await createOpenAiProvider({ apiKey: KEY, fetch: recovering }).runTurn(request())
    expect(turn.kind).toBe('message')
    expect(recovering).toHaveBeenCalledTimes(2)

    const failing = fetchReturning(
      new Response('oops', { status: 500 }),
      new Response('oops', { status: 503 }),
      jsonResponse(responseBody([messageItem])),
    )
    const error = await caught(createOpenAiProvider({ apiKey: KEY, fetch: failing }).runTurn(request()))
    expect(error.code).toBe('upstream_unavailable')
    expect(failing).toHaveBeenCalledTimes(2)
  })

  it('a network error is retried once, then upstream_unavailable', async () => {
    const failing = fetchReturning(new TypeError('fetch failed'), new TypeError('fetch failed'))
    const error = await caught(createOpenAiProvider({ apiKey: KEY, fetch: failing }).runTurn(request()))
    expect(error.code).toBe('upstream_unavailable')
    expect(failing).toHaveBeenCalledTimes(2)
  })

  it('timeout aborts and retries once', async () => {
    vi.useFakeTimers()
    const signals: AbortSignal[] = []
    const hanging = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal
          if (!signal) return
          signals.push(signal)
          signal.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')))
        }),
    )
    const provider = createOpenAiProvider({ apiKey: KEY, fetch: hanging })
    const pending = caught(provider.runTurn(request({ timeoutMs: 1000 })))
    await vi.advanceTimersByTimeAsync(999)
    expect(hanging).toHaveBeenCalledTimes(1)
    expect(signals[0].aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signals[0].aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    const error = await pending
    expect(error.code).toBe('upstream_timeout')
    expect(hanging).toHaveBeenCalledTimes(2)
    expect(signals[1].aborted).toBe(true)
  })

  it('a timeout followed by success returns the turn', async () => {
    vi.useFakeTimers()
    let calls = 0
    const flaky = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
      calls += 1
      if (calls > 1) return Promise.resolve(jsonResponse(responseBody([messageItem])))
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    })
    const pending = createOpenAiProvider({ apiKey: KEY, fetch: flaky }).runTurn(request({ timeoutMs: 500 }))
    await vi.advanceTimersByTimeAsync(500)
    const turn = await pending
    expect(turn.kind).toBe('message')
    expect(flaky).toHaveBeenCalledTimes(2)
  })

  it('the API key never appears in a thrown error message', async () => {
    const echo = { error: { message: `Incorrect API key provided: ${KEY}.`, type: 'invalid_request_error', code: 'invalid_api_key' } }
    const cases: (Response | Error)[][] = [
      [jsonResponse(echo, 401)],
      [jsonResponse({ error: { message: `quota for ${KEY}`, code: 'insufficient_quota' } }, 429)],
      [new Response(`server error ${KEY}`, { status: 500 }), new Response(`server error ${KEY}`, { status: 500 })],
      [new TypeError(`connect failed ${KEY}`), new TypeError(`connect failed ${KEY}`)],
      [jsonResponse(responseBody([{ ...refusalItem, content: [{ type: 'refusal', refusal: KEY }] }]))],
    ]
    for (const responses of cases) {
      const error = await caught(createOpenAiProvider({ apiKey: KEY, fetch: fetchReturning(...responses) }).runTurn(request()))
      expect(error.message).not.toContain(KEY)
      expect(String(error.stack)).not.toContain(KEY)
      expect(JSON.stringify(error)).not.toContain(KEY)
      expect(error.cause).toBeUndefined()
    }
  })
})
