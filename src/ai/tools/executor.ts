import { MAX_TOOL_CALLS_PER_REVIEW } from '../../../shared/ai/limits.ts'
import { byteLength } from '../../../shared/ai/anonymize.ts'
import { CLIENT_TOOLS, TOOL_CALL_CAPS, toolResultSchema, validateToolInput } from '../../../shared/ai/tools.ts'
import type { ClientToolName, ToolErrorCode, ToolName, ToolResult } from '../../../shared/ai/tools.ts'
import type { ToolContext } from './context'
import { TOOL_HANDLERS } from './registry'
import type { ToolHandler } from './registry'

/** Fixed text: nothing from a thrown error ever reaches the model. */
const UNAVAILABLE_MESSAGE = 'This data could not be read'

function failure(name: string, error: ToolErrorCode, message: string): ToolResult {
  return { ok: false, tool: name as ToolName, error, message }
}

function isClientTool(name: string): name is ClientToolName {
  return (CLIENT_TOOLS as readonly string[]).includes(name)
}

/** Counts the call and says whether it is still within its caps. */
function withinCaps(name: ClientToolName, ctx: ToolContext): boolean {
  const usage = ctx.usage
  const used = usage.perTool[name] ?? 0
  const allowed = usage.total < MAX_TOOL_CALLS_PER_REVIEW && used < TOOL_CALL_CAPS[name]
  if (allowed) {
    usage.total += 1
    usage.perTool[name] = used + 1
  }
  return allowed
}

function parseArguments(raw: unknown): { ok: true; value: unknown } | { ok: false } {
  if (typeof raw !== 'string') return { ok: false }
  try {
    return { ok: true, value: JSON.parse(raw) as unknown }
  } catch {
    return { ok: false }
  }
}

type Handlers = Partial<Record<ClientToolName, ToolHandler>>

async function execute(call: { name: string; arguments: string }, ctx: ToolContext, handlers: Handlers): Promise<ToolResult> {
  const name = call.name
  if (typeof name !== 'string' || !isClientTool(name)) {
    return failure(String(name).slice(0, 40), 'unknown_tool', 'This tool is not available')
  }
  if (!withinCaps(name, ctx)) return failure(name, 'cap_reached', 'The call limit for this tool was reached')

  const args = parseArguments(call.arguments)
  if (!args.ok) return failure(name, 'invalid_input', 'The arguments are not valid JSON')
  const input = validateToolInput(name, args.value)
  if (!input.ok) return failure(name, 'invalid_input', input.message)

  const handler = handlers[name]
  if (handler === undefined) return failure(name, 'unavailable', UNAVAILABLE_MESSAGE)

  let result: ToolResult
  try {
    result = await handler(input.value, ctx)
  } catch {
    return failure(name, 'unavailable', UNAVAILABLE_MESSAGE)
  }

  const checked = toolResultSchema(name).safeParse(result)
  if (!checked.success) return failure(name, 'invalid_result', 'The result did not match its contract')
  if (byteLength(checked.data) > ctx.maxBytes) return failure(name, 'cap_reached', 'The result is over the size limit')
  return checked.data
}

/**
 * Runs one model-requested call against local data: closed name list, shared
 * Zod input and result schemas, per-tool and total caps, a byte limit. Always
 * resolves with a typed result and never throws.
 */
export async function executeToolCall(
  call: { name: string; arguments: string },
  ctx: ToolContext,
  /** Test seam: the registry is frozen, so a test passes its own table. Production calls use the default. */
  handlers: Handlers = TOOL_HANDLERS,
): Promise<ToolResult> {
  try {
    return await execute(call, ctx, handlers)
  } catch {
    return failure(typeof call?.name === 'string' ? call.name.slice(0, 40) : 'unknown', 'unavailable', UNAVAILABLE_MESSAGE)
  }
}
