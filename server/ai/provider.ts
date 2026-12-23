/**
 * The model provider interface used by the review handler. One call = one
 * model turn; the handler replays the full item list on every turn (stateless,
 * store: false). Implementations throw AiError with one of the codes
 * upstream_unavailable, upstream_timeout, spend_limit, refused or incomplete.
 */

/** One Responses API input or output item, replayed verbatim between turns. */
export type ModelItem = Record<string, unknown> & { type: string }

export interface ToolDefinition {
  type: 'function'
  name: string
  description: string
  parameters: Record<string, unknown>
  strict: true
}

export interface Usage {
  inputTokens: number
  outputTokens: number
}

export interface ModelTurnRequest {
  model: string
  instructions: string
  input: ModelItem[]
  tools: ToolDefinition[]
  allowTools: boolean
  structured: { name: string; schema: Record<string, unknown> } | null
  maxOutputTokens: number
  timeoutMs: number
}

export type ModelTurn =
  | { kind: 'tool_calls'; calls: { callId: string; name: string; arguments: string }[]; outputItems: ModelItem[]; usage: Usage }
  | { kind: 'message'; text: string; outputItems: ModelItem[]; usage: Usage }

export interface ReviewProvider {
  readonly id: string
  /** False when the provider cannot combine the structured format with tools in one request (plan V1). */
  readonly formatWithTools: boolean
  runTurn(request: ModelTurnRequest): Promise<ModelTurn>
}
