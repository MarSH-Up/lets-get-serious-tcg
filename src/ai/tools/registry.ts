import type { ClientToolName, ToolResult } from '../../../shared/ai/tools.ts'
import type { ToolContext } from './context'
import { getDeckList, getMyMatches, getPlanProgress, listDeckVersions } from './personalTools'

/** `input` has already been validated with the shared Zod schema of the tool. */
export type ToolHandler = (input: unknown, ctx: ToolContext) => Promise<ToolResult>

/** The closed list. Task 7 registers the three meta tools next to the four personal ones. */
export const TOOL_HANDLERS: Partial<Record<ClientToolName, ToolHandler>> = {
  get_my_matches: getMyMatches,
  get_plan_progress: getPlanProgress,
  list_deck_versions: listDeckVersions,
  get_deck_list: getDeckList,
}
