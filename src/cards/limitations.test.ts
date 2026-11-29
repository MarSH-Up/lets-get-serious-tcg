import { describe, expect, it } from 'vitest'
import type { ArtifactLimitation, CardLimitation } from './types.ts'
import { describeLimitation } from './limitations.ts'

const cardLimitations: CardLimitation[] = [
  { kind: 'unknown_set', setCode: 'ZZZ', lines: 2 },
  { kind: 'unknown_set', setCode: 'ZZZ', lines: 1 },
  { kind: 'unknown_card', key: 'TST|99', sourceFailure: false },
  { kind: 'unknown_card', key: 'TSU|10', sourceFailure: true },
  { kind: 'key_collision', key: 'TCC|1', sourceIds: ['tcc-001', 'tcc-c-001'] },
  { kind: 'name_mismatch', key: 'TST|1', referenced: 'Othermon', found: 'Testmon' },
  { kind: 'incomplete_record', key: 'TSU|9', gaps: ['regulationMark', 'legality'] },
  { kind: 'ambiguous_name', name: 'Testmon', variants: 2 },
  { kind: 'name_not_found', name: 'Nomon' },
]

const artifactLimitations: ArtifactLimitation[] = [
  { kind: 'key_collision', key: 'TCC|1', sourceIds: ['tcc-001', 'tcc-c-001'] },
  { kind: 'source_failure', sourceId: 'tsu-010', key: 'TSU|10', reason: 'not_found' },
  { kind: 'source_failure', sourceId: 'tsu-011', key: null, reason: 'no_set_code' },
  { kind: 'field_not_in_source', field: 'ruleBoxText', note: 'Rule-box text is not provided by the source.' },
]

describe('describeLimitation', () => {
  it('writes the pinned sentences', () => {
    expect(describeLimitation({ kind: 'unknown_set', setCode: 'ZZZ', lines: 2 })).toBe(
      'Set ZZZ is not in the card data (2 lines). It may be newer than the data.',
    )
    expect(describeLimitation({ kind: 'unknown_set', setCode: 'ZZZ', lines: 1 })).toBe(
      'Set ZZZ is not in the card data (1 line). It may be newer than the data.',
    )
    expect(describeLimitation({ kind: 'ambiguous_name', name: 'Testmon', variants: 2 })).toBe(
      '"Testmon" matches 2 different card texts; the exact print is unknown.',
    )
  })

  it('gives one non-empty sentence per kind without em dashes', () => {
    for (const limitation of [...cardLimitations, ...artifactLimitations]) {
      const sentence = describeLimitation(limitation)
      expect(sentence.length).toBeGreaterThan(10)
      expect(sentence).not.toMatch(/—/)
      expect(sentence).not.toMatch(/https?:/)
      expect(sentence).not.toContain('\n')
    }
  })

  it('names the key, gaps and names it refers to', () => {
    expect(describeLimitation(cardLimitations[5])).toContain('Othermon')
    expect(describeLimitation(cardLimitations[5])).toContain('Testmon')
    expect(describeLimitation(cardLimitations[6])).toContain('regulationMark, legality')
    expect(describeLimitation(cardLimitations[4])).toContain('TCC|1')
  })
})
