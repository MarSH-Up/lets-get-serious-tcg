import { z } from 'zod'
import { MAX_FINDINGS } from './limits.ts'

/**
 * The structured review the model must return. Model-facing: every key is
 * required and "optional" is nullable, so toStrictJsonSchema can turn it into
 * a strict JSON Schema. Plain z.object on purpose; the strict conversion adds
 * additionalProperties. Text lengths are not in the schema (strict mode drops
 * them); clampReviewText applies them after parsing. Exceptions, enforced by
 * validation rather than clamping: finding ids (FINDING_ID_RE, unique per
 * review) and evidence refs (at most 80 characters).
 */

/**
 * A model-written finding id: 1 to 40 characters, letters, digits, '_' and
 * '-', starting with a letter or digit (so never "__proto__"). It keys the
 * stored per-finding feedback.
 */
export const FINDING_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/

/** ref: an event id (log_event), a callId (tool_result), or a card key or name (card). */
export const EvidenceRefSchema = z.object({
  kind: z.enum(['log_event', 'tool_result', 'card']),
  ref: z.string().max(80),
  quote: z.string().nullable(),
})

export const FindingSchema = z.object({
  id: z.string().regex(FINDING_ID_RE),
  turn: z.number().int().nullable(),
  kind: z.enum(['mistake', 'good_play', 'alternative_line', 'observation']),
  category: z.enum([
    'sequencing',
    'resource_management',
    'prize_mapping',
    'targeting',
    'setup',
    'deck_choice',
    'matchup_plan',
    'risk',
    'other',
  ]),
  severity: z.enum(['minor', 'moderate', 'major']),
  claim: z.string(),
  reasoning: z.string(),
  suggestion: z.string().nullable(),
  basis: z.enum(['observed', 'inferred']),
  confidence: z.enum(['low', 'medium', 'high']),
  evidence: z.array(EvidenceRefSchema).min(1).max(6),
})

export const ReviewOutputSchema = z
  .object({
    summary: z.string(),
    outcomeAssessment: z.enum(['decided_by_play', 'decided_by_variance', 'mixed', 'insufficient_evidence']),
    findings: z.array(FindingSchema).max(MAX_FINDINGS),
    limitations: z.array(z.string()).max(8),
  })
  .refine(output => new Set(output.findings.map(f => f.id)).size === output.findings.length, {
    message: 'Finding ids must be unique within one review.',
    path: ['findings'],
  })

export type EvidenceRef = z.infer<typeof EvidenceRefSchema>
export type Finding = z.infer<typeof FindingSchema>
export type ReviewOutput = z.infer<typeof ReviewOutputSchema>

/** Maximum characters per text field, applied after parsing by clampReviewText. */
export const OUTPUT_TEXT_LIMITS = {
  summary: 800,
  claim: 300,
  reasoning: 800,
  suggestion: 400,
  quote: 200,
  limitation: 200,
} as const

const ELLIPSIS = '…'

/** Cuts text to at most `limit` UTF-16 units, the last one being '…', without splitting a surrogate pair. */
function clip(text: string, limit: number): string {
  if (text.length <= limit) return text
  let end = limit - ELLIPSIS.length
  const last = text.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return text.slice(0, end) + ELLIPSIS
}

function clipNullable(text: string | null, limit: number): string | null {
  return text === null ? null : clip(text, limit)
}

/** Returns a copy with every text field truncated to OUTPUT_TEXT_LIMITS; the input is not modified. */
export function clampReviewText(output: ReviewOutput): ReviewOutput {
  return {
    ...output,
    summary: clip(output.summary, OUTPUT_TEXT_LIMITS.summary),
    findings: output.findings.map(f => ({
      ...f,
      claim: clip(f.claim, OUTPUT_TEXT_LIMITS.claim),
      reasoning: clip(f.reasoning, OUTPUT_TEXT_LIMITS.reasoning),
      suggestion: clipNullable(f.suggestion, OUTPUT_TEXT_LIMITS.suggestion),
      evidence: f.evidence.map(e => ({ ...e, quote: clipNullable(e.quote, OUTPUT_TEXT_LIMITS.quote) })),
    })),
    limitations: output.limitations.map(l => clip(l, OUTPUT_TEXT_LIMITS.limitation)),
  }
}
