import type { AiErrorCode } from '../../shared/ai/protocol.ts'

/** The only fields a review log line may carry: no token, key, body, log text, tool result or user id. */
export interface ReviewLog {
  reviewId: string
  round: number
  tier: string
  outcome: 'tool_calls' | 'completed' | 'error'
  code?: AiErrorCode
  /** The model provider's HTTP status on an upstream failure; never its body. */
  upstreamStatus?: number
  ms: number
  inputTokens?: number
  outputTokens?: number
  tools: string[]
}

const MAX_TOOL_NAME_CHARS = 40
const MAX_TOOLS_LOGGED = 20

function defaultSink(line: string): void {
  console.info(line)
}

/** Writes one JSON line built from the ReviewLog keys only. Logging never throws. */
export function logReview(entry: ReviewLog, sink: (line: string) => void = defaultSink): void {
  const line: Record<string, unknown> = {
    reviewId: entry.reviewId,
    round: entry.round,
    tier: entry.tier,
    outcome: entry.outcome,
  }
  if (entry.code !== undefined) line.code = entry.code
  if (entry.upstreamStatus !== undefined && Number.isInteger(entry.upstreamStatus)) line.upstreamStatus = entry.upstreamStatus
  line.ms = entry.ms
  if (entry.inputTokens !== undefined) line.inputTokens = entry.inputTokens
  if (entry.outputTokens !== undefined) line.outputTokens = entry.outputTokens
  line.tools = entry.tools.slice(0, MAX_TOOLS_LOGGED).map((name) => String(name).slice(0, MAX_TOOL_NAME_CHARS))
  try {
    sink(JSON.stringify(line))
  } catch {
    // A failing log sink must not fail the review.
  }
}
