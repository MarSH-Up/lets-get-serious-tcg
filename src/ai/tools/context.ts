import { byteLength } from '../../../shared/ai/anonymize.ts'
import { MAX_TOOL_RESULT_BYTES } from '../../../shared/ai/limits.ts'
import type { ToolName, ToolResult } from '../../../shared/ai/tools.ts'
import { winRate } from '../../utils/wilson'

/** Calls made so far in one review; the executor enforces the caps against it. */
export interface ToolUsage {
  total: number
  perTool: Partial<Record<ToolName, number>>
}

export interface ToolContext {
  now: Date
  /** Stable `player-NN` for a tournament player within one review, starting at `player-01`. */
  alias: (player: string) => string
  /** Anonymizes free text (usernames); applied to every label that came from the user. */
  scrub: (text: string) => string
  maxBytes: number
  /** One tally per review. Absent: the executor does not count calls. */
  usage?: ToolUsage
}

export function createToolContext(opts: {
  now: Date
  scrub: (text: string) => string
  maxBytes?: number
}): ToolContext {
  const aliases = new Map<string, string>()
  return {
    now: opts.now,
    scrub: opts.scrub,
    maxBytes: opts.maxBytes ?? MAX_TOOL_RESULT_BYTES,
    usage: { total: 0, perTool: {} },
    alias: (player: string): string => {
      const known = aliases.get(player)
      if (known !== undefined) return known
      const next = `player-${String(aliases.size + 1).padStart(2, '0')}`
      aliases.set(player, next)
      return next
    },
  }
}

/** Cuts text to `max` UTF-16 units, ending in an ellipsis, never splitting a surrogate pair. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text
  let cut = text.slice(0, max - 1)
  const last = cut.charCodeAt(cut.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1)
  return `${cut}…`
}

/** Free text from the user: anonymized first, then bounded. */
export function label(ctx: ToolContext, text: string, max: number): string {
  return clip(ctx.scrub(text), max)
}

/** Wilson 95% on `wins` of `n` (the one implementation in utils/wilson); null when n = 0, never 0 or 0.5. */
export function rate(wins: number, n: number): { rate: number; low: number; high: number } | null {
  if (n <= 0) return null
  const estimate = winRate(wins, n)
  return { rate: estimate.rate, low: estimate.low, high: estimate.high }
}

function getPath(root: unknown, path: string): { parent: Record<string, unknown>; key: string } | null {
  const keys = path.split('.')
  let parent = root
  for (const key of keys.slice(0, -1)) {
    if (typeof parent !== 'object' || parent === null) return null
    parent = (parent as Record<string, unknown>)[key]
  }
  if (typeof parent !== 'object' || parent === null) return null
  return { parent: parent as Record<string, unknown>, key: keys[keys.length - 1] }
}

function withRows<T extends ToolResult>(result: T, rowsPath: string, rows: unknown[]): T {
  if (!result.ok) return result
  const data = structuredClone(result.data)
  const target = getPath(data, rowsPath)
  if (target === null) return result
  target.parent[target.key] = rows
  return { ...result, data }
}

/**
 * While the result is over `maxBytes`, drops the last row of `data[rowsPath]`
 * (a dotted path), then flags `truncated` and sets `coverage.numerator` to the
 * rows left; the denominator keeps stating how many there were. Whole rows only,
 * never a cut object. A result that cannot be reduced is returned as is, and the
 * executor turns it into `cap_reached`.
 */
export function fitToBytes<T extends ToolResult>(result: T, rowsPath: string, maxBytes: number): T {
  if (!result.ok || byteLength(result) <= maxBytes) return result
  const located = getPath(result.data, rowsPath)
  const original = located?.parent[located.key]
  if (!Array.isArray(original)) return result

  let rows = original.slice()
  let fitted: T = result
  while (rows.length > 0) {
    rows = rows.slice(0, -1)
    const trimmed = withRows(result, rowsPath, rows)
    if (!trimmed.ok) return result
    const left = original.length - rows.length
    fitted = {
      ...trimmed,
      truncated: true,
      coverage: {
        ...trimmed.coverage,
        numerator: rows.length,
        note: trimmed.coverage.note ?? `${left} rows left out to fit the size limit`,
      },
    }
    if (byteLength(fitted) <= maxBytes) return fitted
  }
  return fitted
}
