import { describe, expect, it } from 'vitest'
import type { Finding, ReviewOutput } from '../../shared/ai/reviewOutput.ts'
import { enforceEvidence } from './evidence.ts'

function finding(overrides: Partial<Finding>): Finding {
  return {
    id: 'x',
    turn: 1,
    kind: 'mistake',
    category: 'sequencing',
    severity: 'minor',
    claim: 'Claim.',
    reasoning: 'Reasoning.',
    suggestion: null,
    basis: 'observed',
    confidence: 'high',
    evidence: [{ kind: 'log_event', ref: 'e1', quote: null }],
    ...overrides,
  }
}

function output(findings: Finding[]): ReviewOutput {
  return { summary: 'Summary.', outcomeAssessment: 'mixed', findings, limitations: [] }
}

const ctx = {
  events: { e1: 'o', e2: 'i', e3: 'u' } as Record<string, 'o' | 'i' | 'u'>,
  okCallIds: new Set(['call_ok']),
  cardRefs: new Set(['TST|1', 'Testmon']),
}

describe('enforceEvidence', () => {
  it('removes refs that do not exist and drops a finding left without evidence', () => {
    const result = enforceEvidence(
      output([
        finding({ id: 'a', evidence: [{ kind: 'log_event', ref: 'e99', quote: null }] }),
        finding({
          id: 'b',
          evidence: [
            { kind: 'log_event', ref: 'e1', quote: null },
            { kind: 'tool_result', ref: 'call_missing', quote: null },
          ],
        }),
      ]),
      ctx,
    )
    expect(result.dropped).toBe(1)
    expect(result.output.findings).toHaveLength(1)
    expect(result.output.findings[0].evidence).toEqual([{ kind: 'log_event', ref: 'e1', quote: null }])
  })

  it('lowers high confidence for an inferred basis or a non-observed event', () => {
    const result = enforceEvidence(
      output([
        finding({ basis: 'inferred' }),
        finding({ evidence: [{ kind: 'log_event', ref: 'e2', quote: null }] }),
        finding({ evidence: [{ kind: 'log_event', ref: 'e3', quote: null }], confidence: 'medium' }),
        finding({}),
      ]),
      ctx,
    )
    expect(result.output.findings.map((f) => f.confidence)).toEqual(['medium', 'medium', 'medium', 'high'])
    expect(result.clamped).toBe(2)
  })

  it('accepts tool results that succeeded and cards by key or name, case-insensitively', () => {
    const result = enforceEvidence(
      output([
        finding({ evidence: [{ kind: 'tool_result', ref: 'call_ok', quote: null }] }),
        finding({ evidence: [{ kind: 'card', ref: 'tst|1', quote: null }] }),
        finding({ evidence: [{ kind: 'card', ref: ' testmon ', quote: null }] }),
        finding({ evidence: [{ kind: 'card', ref: 'Othermon', quote: null }] }),
      ]),
      ctx,
    )
    expect(result.output.findings).toHaveLength(3)
    expect(result.dropped).toBe(1)
  })

  it('rewrites finding ids f1..fn in order and does not modify the input', () => {
    const input = output([finding({ id: 'zz' }), finding({ id: 'zz', evidence: [] }), finding({ id: 'yy' })])
    const copy = structuredClone(input)
    const result = enforceEvidence(input, ctx)
    expect(result.output.findings.map((f) => f.id)).toEqual(['f1', 'f2'])
    expect(input).toEqual(copy)
  })
})
