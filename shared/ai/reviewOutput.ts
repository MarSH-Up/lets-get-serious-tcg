import { z } from 'zod'
import { MAX_FINDINGS } from './limits.ts'

/**
 * The structured review the model must return. Model-facing: every key is
 * required and "optional" is nullable, so toStrictJsonSchema can turn it into
 * a strict JSON Schema. Plain z.object on purpose; the strict conversion adds
 * additionalProperties. Text lengths are not in the schema (strict mode drops
 * them); clampReviewText applies them after parsing.
 */

/** ref: an event id (log_event), a callId (tool_result), or a card key or name (card). */
export const EvidenceRefSchema = z.object({
  kind: z.enum(['log_event', 'tool_result', 'card']),
  ref: z.string(),
  quote: z.string().nullable(),
})

export const FindingSchema = z.object({
  id: z.string(),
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

export const ReviewOutputSchema = z.object({
  summary: z.string(),
  outcomeAssessment: z.enum(['decided_by_play', 'decided_by_variance', 'mixed', 'insufficient_evidence']),
  findings: z.array(FindingSchema).max(MAX_FINDINGS),
  limitations: z.array(z.string()).max(8),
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
