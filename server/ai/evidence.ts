import type { EvidenceRef, Finding, ReviewOutput } from '../../shared/ai/reviewOutput.ts'

/**
 * Evidence enforcement on the model's final review. A finding must cite
 * evidence that exists in this review: an event of the game, a tool call that
 * returned data, or a card the server provided. Anything else is removed, and
 * conclusions resting on inferred data cannot keep high confidence.
 */

export interface EvidenceContext {
  /** Event id to certainty: o observed, i inferred, u unknown. */
  events: Record<string, 'o' | 'i' | 'u'>
  /** Call ids of tool calls that returned ok. */
  okCallIds: ReadonlySet<string>
  /** Keys and names of the cards provided to the model. */
  cardRefs: ReadonlySet<string>
}

function normalizeCardRef(ref: string): string {
  return ref.trim().replace(/\s+/g, ' ').toLowerCase()
}

function exists(ref: EvidenceRef, ctx: EvidenceContext, cards: ReadonlySet<string>): boolean {
  switch (ref.kind) {
    case 'log_event':
      return Object.hasOwn(ctx.events, ref.ref)
    case 'tool_result':
      return ctx.okCallIds.has(ref.ref)
    case 'card':
      return cards.has(normalizeCardRef(ref.ref))
  }
}

function restsOnInference(finding: Finding, ctx: EvidenceContext): boolean {
  if (finding.basis === 'inferred') return true
  return finding.evidence.some((e) => e.kind === 'log_event' && ctx.events[e.ref] !== 'o')
}

/**
 * Removes evidence refs that do not exist; a finding left with none is dropped.
 * A finding with basis 'inferred', or citing a log event that is not observed,
 * has confidence 'high' lowered to 'medium'. Finding ids become f1..fn in order.
 */
export function enforceEvidence(
  output: ReviewOutput,
  ctx: EvidenceContext,
): { output: ReviewOutput; dropped: number; clamped: number } {
  const cards = new Set([...ctx.cardRefs].map(normalizeCardRef))
  let dropped = 0
  let clamped = 0
  const findings: Finding[] = []
  for (const original of output.findings) {
    const evidence = original.evidence.filter((e) => exists(e, ctx, cards)).map((e) => ({ ...e }))
    if (evidence.length === 0) {
      dropped += 1
      continue
    }
    const finding: Finding = { ...original, evidence, id: `f${findings.length + 1}` }
    if (finding.confidence === 'high' && restsOnInference(finding, ctx)) {
      finding.confidence = 'medium'
      clamped += 1
    }
    findings.push(finding)
  }
  return { output: { ...output, findings, limitations: [...output.limitations] }, dropped, clamped }
}
