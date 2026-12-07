import { byteLength } from '../../../shared/ai/anonymize.ts'
import { MAX_TOOL_RESULT_BYTES } from '../../../shared/ai/limits.ts'
import { clampRate } from '../../../shared/ai/tools.ts'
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
  /** One tally per review, always present: the executor counts every call against the caps. */
  usage: ToolUsage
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

const REMOVED = '[removed]'
const L = String.raw`\p{L}\p{M}\p{N}`
const EMAIL_RE = new RegExp(String.raw`[${L}._%+-]+@[${L}-]+(?:\.[${L}-]+)*\.[\p{L}\p{M}]{2,}`, 'gu')
const URL_RE = /(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.)[^\s<>"')\]]+/gi

/** Every Unicode format character (zero-width, direction marks, soft hyphen...) removed, on an NFC copy. */
export function normalizeInvisible(text: string): string {
  return text.normalize('NFC').replace(/\p{Cf}/gu, '')
}

/**
 * Replaces each e-mail address and URL that is visible in `text`, e-mails before URLs
 * ("x@www.foo.com"). Known limit: a bare domain ("x.com/path") and spelled-out addresses
 * ("name at example dot com") are not detected.
 */
export function redactContacts(text: string): string {
  return text.replace(EMAIL_RE, REMOVED).replace(URL_RE, REMOVED)
}

/**
 * Free text from the user, then bounded. Two views of the same text, for two different jobs:
 * contacts are looked for with the format marks deleted, so a mark cannot hide an address; if that
 * reveals one that was not visible, the whole label is replaced (no splicing). Names are scrubbed on
 * the original text, which the scrubber reads with the marks turned into spaces, so deleting a mark
 * can never glue a name to its neighbor.
 */
export function label(ctx: ToolContext, text: string, max: number): string {
  const source = clipForScan(text, max)
  if (source.trim() === '' && text.trim() !== '') return REMOVED
  const visible = redactContacts(source.normalize('NFC'))
  // Same redaction with the marks deleted first: any difference means a contact was hidden behind a mark.
  if (normalizeInvisible(visible) !== redactContacts(normalizeInvisible(source))) return REMOVED
  return clip(ctx.scrub(visible), max)
}

/** How much of a label the contact scan reads, in multiples of `max`: the label is cut to `max` anyway. */
const SCAN_FACTOR = 4

/**
 * The first `max * SCAN_FACTOR` characters, so the contact scan never runs on a huge text (its regex is slow on
 * long runs). A token that crosses the cut is dropped whole: it could be an address the scan would no longer see.
 */
function clipForScan(text: string, max: number): string {
  const limit = max * SCAN_FACTOR
  if (text.length <= limit) return text
  return text.slice(0, limit).replace(/\S*$/u, '')
}

/** Wilson 95% on `wins` of `n` (the one implementation in utils/wilson); null when n = 0, never 0 or 0.5. */
export function rate(wins: number, n: number): { rate: number; low: number; high: number } | null {
  if (n <= 0) return null
  const estimate = winRate(wins, n)
  return { rate: clampRate(estimate.rate), low: clampRate(estimate.low), high: clampRate(estimate.high) }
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

const NOTE_MAX = 200

/** Says how many rows the size limit removed, keeping whatever the note already said. */
function withLeftOut(note: string | null, left: number): string {
  const suffix = `${left} rows left out to fit the size limit`
  if (note === null) return suffix
  return `${clip(note, NOTE_MAX - suffix.length - 2)}; ${suffix}`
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
        note: withLeftOut(trimmed.coverage.note, left),
      },
    }
    if (byteLength(fitted) <= maxBytes) return fitted
  }
  return fitted
}
