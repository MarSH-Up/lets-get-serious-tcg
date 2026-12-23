import type { ClientToolName, ToolResult } from '../../../shared/ai/tools.ts'
import type { ToolContext } from './context'
import { getArchetypeResults, getMetaMatchup, getMetaShares } from './metaTools'
import { getDeckList, getMyMatches, getPlanProgress, listDeckVersions } from './personalTools'

/** `input` has already been validated with the shared Zod schema of the tool. */
export type ToolHandler = (input: unknown, ctx: ToolContext) => Promise<ToolResult>

/** The closed list of client tools: four personal and three meta. */
export const TOOL_HANDLERS: Readonly<Partial<Record<ClientToolName, ToolHandler>>> = Object.freeze({
  get_my_matches: getMyMatches,
  get_plan_progress: getPlanProgress,
  list_deck_versions: listDeckVersions,
  get_deck_list: getDeckList,
  get_meta_shares: getMetaShares,
  get_meta_matchup: getMetaMatchup,
  get_archetype_results: getArchetypeResults,
})
