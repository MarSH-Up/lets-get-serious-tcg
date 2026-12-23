import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Plugin } from 'vite'
import { MAX_BODY_BYTES } from '../../shared/ai/limits.ts'
import type { ReviewOutput } from '../../shared/ai/reviewOutput.ts'
import { loadCardSource } from '../ai/cardKnowledge.ts'
import type { CardKnowledgeSource } from '../ai/cardKnowledge.ts'
import { createLimiter, MAX_CONCURRENT_REVIEWS } from '../ai/concurrency.ts'
import { readAiEnv } from '../ai/env.ts'
import { logReview } from '../ai/log.ts'
import type { ModelItem, ModelTurn, ModelTurnRequest, ReviewProvider } from '../ai/provider.ts'
import { createReviewHandler } from '../ai/reviewHandler.ts'
import { createStatusHandler } from '../ai/statusHandler.ts'
import { mockProvider } from '../ai/testing/mockProvider.ts'
import { mockTokenValidator } from '../ai/testing/mockTokenValidator.ts'

/**
 * Local AI review endpoint for `yarn dev`: both handlers with a scripted
 * provider and a fixed mock token, so the review UI can be exercised without
 * OpenAI or Dexie Cloud. Development server only:
 * - the plugin has `apply: 'serve'`, so `vite build` never runs it;
 * - configureServer mounts nothing unless devMockAllowed holds (serve command,
 *   development mode, not a production config, AI_DEV_MOCK=true, no VERCEL or
 *   VERCEL_ENV variable, NODE_ENV not production);
 * - nothing under api/ and neither compose.ts imports this file or
 *   server/ai/testing (boundary.test.ts), so the Vercel functions never bundle it.
 */

export const DEV_MOCK_TOKEN = 'dev-mock-token'
const DEV_MOCK_USER = 'dev@example.test'
const DEV_ENV = {
  AI_REVIEW_ENABLED: 'true',
  OPENAI_API_KEY: 'dev-mock-placeholder',
  OPENAI_MODEL_QUICK: 'dev-mock-quick',
  OPENAI_MODEL_DEEP: 'dev-mock-deep',
  DEXIE_CLOUD_URL: 'https://dev-mock.invalid',
  LGS_AI_ALLOWED_USERS: DEV_MOCK_USER,
}
const MATCHES_CALL = 'call_dev_matches'
const CARD_CALL = 'call_dev_card'

export function devMockAllowed(ctx: {
  command: string
  mode: string
  isProduction: boolean
  env: Record<string, string | undefined>
}): boolean {
  return (
    ctx.command === 'serve' &&
    ctx.mode === 'development' &&
    !ctx.isProduction &&
    ctx.env.AI_DEV_MOCK === 'true' &&
    ctx.env.VERCEL === undefined &&
    ctx.env.VERCEL_ENV === undefined &&
    ctx.env.NODE_ENV !== 'production'
  )
}

type Json = Record<string, unknown>

function isJson(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The game from the first input item, read defensively (it is the server's own JSON payload). */
function gameOf(input: ModelItem[]): Json {
  try {
    const content = input[0]?.content
    const first: unknown = Array.isArray(content) ? content[0] : null
    const text = isJson(first) && typeof first.text === 'string' ? first.text : '{}'
    const payload: unknown = JSON.parse(text)
    return isJson(payload) && isJson(payload.game) ? payload.game : {}
  } catch {
    return {}
  }
}

function at(value: unknown, ...path: (string | number)[]): unknown {
  let node = value
  for (const step of path) {
    if (typeof step === 'number') node = Array.isArray(node) ? node[step] : undefined
    else node = isJson(node) ? node[step] : undefined
  }
  return node
}

const text = (value: unknown, fallback: string | null): string | null => (typeof value === 'string' && value !== '' ? value : fallback)

function devReview(game: Json): ReviewOutput {
  const eventId = text(at(game, 'events', 0, 'id'), 'e1') ?? 'e1'
  return {
    summary: 'Development mock review. No model was called; this text is fixed.',
    outcomeAssessment: 'insufficient_evidence',
    findings: [
      {
        id: 'dev1',
        turn: null,
        kind: 'observation',
        category: 'other',
        severity: 'minor',
        claim: 'The first event of the log was received by the server.',
        reasoning: 'The development mock cites the first event so the evidence links can be checked.',
        suggestion: null,
        basis: 'observed',
        confidence: 'low',
        evidence: [{ kind: 'log_event', ref: eventId, quote: null }],
      },
      {
        id: 'dev2',
        turn: null,
        kind: 'observation',
        category: 'matchup_plan',
        severity: 'minor',
        claim: 'Your match history was requested through a tool call.',
        reasoning: 'The development mock cites the get_my_matches result; it is dropped if that call failed.',
        suggestion: null,
        basis: 'observed',
        confidence: 'low',
        evidence: [{ kind: 'tool_result', ref: MATCHES_CALL, quote: null }],
      },
    ],
    limitations: ['This review was written by the development mock, not by a model.'],
  }
}

/** One get_my_matches plus get_card round, then the fixed review. Stateless, so any number of reviews can run. */
function devStep(request: ModelTurnRequest): ModelTurn {
  const game = gameOf(request.input)
  const usage = { inputTokens: 0, outputTokens: 0 }
  const answered = request.input.some((item) => item.type === 'function_call_output')
  if (request.allowTools && !answered) {
    const matchesArgs = JSON.stringify({
      deckVersionId: text(at(game, 'context', 'myDeck', 'deckVersionId'), null),
      planId: text(at(game, 'context', 'testingPlanId'), null),
      opponentArchetypeId: text(at(game, 'context', 'opponent', 'archetypeId'), null),
      includeGames: false,
      limit: 5,
    })
    const cardName = text(at(game, 'deckList', 0, 'name'), null) ?? text(at(game, 'events', 0, 'cards', 0), 'Pikachu') ?? 'Pikachu'
    const cardArgs = JSON.stringify({ name: cardName, setCode: null, number: null })
    const calls = [
      { callId: MATCHES_CALL, name: 'get_my_matches', arguments: matchesArgs },
      { callId: CARD_CALL, name: 'get_card', arguments: cardArgs },
    ]
    return {
      kind: 'tool_calls',
      calls,
      outputItems: calls.map((c) => ({ type: 'function_call', id: `fc_${c.callId}`, call_id: c.callId, name: c.name, arguments: c.arguments })),
      usage,
    }
  }
  const reply = JSON.stringify(devReview(game))
  return { kind: 'message', text: reply, outputItems: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: reply }] }], usage }
}

function devProvider(): ReviewProvider {
  return {
    id: 'dev-mock',
    formatWithTools: true,
    // A fresh one-step mockProvider per turn keeps the dev endpoint stateless.
    runTurn: (request) => mockProvider([devStep]).runTurn(request),
  }
}

/** The two handlers as the dev server mounts them. */
export function createDevMockHandlers(opts?: { cards?: () => Promise<CardKnowledgeSource> }): {
  review: (r: Request) => Promise<Response>
  status: (r: Request) => Promise<Response>
} {
  const deps = {
    env: readAiEnv(DEV_ENV),
    validator: mockTokenValidator({ [DEV_MOCK_TOKEN]: { sub: DEV_MOCK_USER } }),
    provider: devProvider(),
    cards: opts?.cards ?? (() => loadCardSource()),
    limiter: createLimiter(MAX_CONCURRENT_REVIEWS),
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    log: (entry: Parameters<typeof logReview>[0]) => logReview(entry),
    // The validator is a fixed mock: there is no database binding to verify.
    signInVerified: true,
  }
  return { review: createReviewHandler(deps), status: createStatusHandler({ ...deps, devMock: true }) }
}

async function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    total += buffer.length
    chunks.push(buffer)
    // One byte past the cap is enough for the handler to answer 413.
    if (total > MAX_BODY_BYTES) break
  }
  return Buffer.concat(chunks)
}

async function toRequest(req: IncomingMessage): Promise<Request> {
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item)
  }
  const method = req.method ?? 'GET'
  const url = `http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`
  if (method === 'GET' || method === 'HEAD') return new Request(url, { method, headers })
  headers.delete('content-length')
  return new Request(url, { method, headers, body: new Uint8Array(await readRequestBody(req)) })
}

async function send(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status
  response.headers.forEach((value, name) => res.setHeader(name, value))
  res.end(Buffer.from(await response.arrayBuffer()))
}

export function aiDevMock(): Plugin {
  return {
    name: 'lgs-ai-dev-mock',
    apply: 'serve',
    configureServer(server) {
      const allowed = devMockAllowed({
        command: server.config.command,
        mode: server.config.mode,
        isProduction: server.config.isProduction,
        env: process.env,
      })
      if (!allowed) return
      const handlers = createDevMockHandlers()
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0]
        const handler = path === '/api/ai/review' ? handlers.review : path === '/api/ai/status' ? handlers.status : null
        if (handler === null) {
          next()
          return
        }
        toRequest(req)
          .then(handler)
          .then((response) => send(res, response))
          .catch(() => {
            res.statusCode = 500
            res.end()
          })
      })
      server.config.logger.info('AI review dev mock: /api/ai/review and /api/ai/status use a scripted provider (AI_DEV_MOCK=true).')
    },
  }
}
