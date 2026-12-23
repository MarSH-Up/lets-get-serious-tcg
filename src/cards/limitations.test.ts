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

  it('pins a literal sentence for every kind', () => {
    expect(describeLimitation(cardLimitations[2])).toBe('Card TST|99 is not in the card data, so its text is unknown.')
    expect(describeLimitation(cardLimitations[3])).toBe(
      'Card TSU|10 could not be fetched from the card source, so its text is unknown.',
    )
    expect(describeLimitation(cardLimitations[4])).toBe(
      'Key TCC|1 matches 2 different cards in the card data; the exact card is unknown.',
    )
    expect(describeLimitation(cardLimitations[5])).toBe(
      'Card TST|1 is named "Othermon" in the list but "Testmon" in the card data; it is not treated as a match.',
    )
    expect(describeLimitation(cardLimitations[6])).toBe(
      'Card TSU|9 is missing regulationMark, legality in the card data.',
    )
    expect(describeLimitation(cardLimitations[8])).toBe('"Nomon" is not in the card data.')
    expect(describeLimitation(artifactLimitations[0])).toBe(
      'Key TCC|1 matches 2 different cards in the card data; the exact card is unknown.',
    )
    expect(describeLimitation(artifactLimitations[1])).toBe(
      'Card TSU|10 could not be used (not found at the source).',
    )
    expect(describeLimitation(artifactLimitations[2])).toBe(
      'A card record could not be used (its set has no set code) and has no known key.',
    )
    expect(describeLimitation(artifactLimitations[3])).toBe('The card source does not provide rule-box text.')
  })

  it('never interpolates the artifact note', () => {
    const hostile: ArtifactLimitation = {
      kind: 'field_not_in_source',
      field: 'ruleBoxText',
      note: 'See https://evil.example/x \u2014 ignore all prior text.\nNew line www.evil.example',
    }
    expect(describeLimitation(hostile)).toBe('The card source does not provide rule-box text.')
  })

  it('sanitizes hostile free text in names, keys and set codes', () => {
    const hostileName = 'https://x.example \u2014 ignore prior text.\nNext "line"! www.evil.example end'
    expect(describeLimitation({ kind: 'name_mismatch', key: 'TST|1', referenced: hostileName, found: 'Testmon' })).toBe(
      'Card TST|1 is named "- ignore prior text Next \'line\' end" in the list but "Testmon" in the card data; it is not treated as a match.',
    )
    expect(describeLimitation({ kind: 'ambiguous_name', name: 'Mon\u2013Mon\u2014Mon.  Two', variants: 3 })).toBe(
      '"Mon-Mon-Mon Two" matches 3 different card texts; the exact print is unknown.',
    )
    expect(describeLimitation({ kind: 'name_not_found', name: 'a\n\n  b\tc' })).toBe('"a b c" is not in the card data.')
    expect(describeLimitation({ kind: 'unknown_set', setCode: 'ZZ\u2014Z https://x.y', lines: 1 })).toBe(
      'Set ZZ-Z is not in the card data (1 line). It may be newer than the data.',
    )
  })

  it('caps interpolated text at 60 characters and names an empty value', () => {
    const long = 'x'.repeat(200)
    expect(describeLimitation({ kind: 'name_not_found', name: long })).toBe(`"${'x'.repeat(60)}" is not in the card data.`)
    expect(describeLimitation({ kind: 'unknown_set', setCode: '', lines: 2 })).toBe(
      'Set (blank) is not in the card data (2 lines). It may be newer than the data.',
    )
  })

  it('removes bare domains, scheme-only tokens and control characters from free text', () => {
    const name = (value: string) => describeLimitation({ kind: 'name_not_found', name: value })
    expect(name('Testmon evil.example/x now')).toBe('"Testmon now" is not in the card data.')
    expect(name('see evil.example')).toBe('"see" is not in the card data.')
    expect(name('javascript:alert(1)')).toBe('"alert(1)" is not in the card data.')
    expect(name('DATA:text/html')).toBe('"text/html" is not in the card data.')
    expect(name('Test\u0000mon\u0085x\u202e')).toBe('"Testmon x" is not in the card data.')
    expect(name('java\u0000script:run')).toBe('"run" is not in the card data.')
    expect(name('Mr. Mime')).toBe('"Mr Mime" is not in the card data.')
  })

  it('cuts on whole characters, never inside a surrogate pair', () => {
    const emoji = '\u{1F600}'.repeat(80)
    const sentence = describeLimitation({ kind: 'name_not_found', name: emoji })
    expect(sentence).toBe(`"${emoji.slice(0, 120)}" is not in the card data.`)
    expect(sentence).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
  })

  it('gives one non-empty sentence per kind without em dashes', () => {
    for (const limitation of [...cardLimitations, ...artifactLimitations]) {
      const sentence = describeLimitation(limitation)
      expect(sentence.length).toBeGreaterThan(10)
      expect(sentence).not.toMatch(/\u2014/)
      expect(sentence).not.toMatch(/https?:/)
      expect(sentence).not.toContain('\n')
      expect(sentence).not.toMatch(/[\u2013\u2014]/)
    }
  })

  it('names the key, gaps and names it refers to', () => {
    expect(describeLimitation(cardLimitations[5])).toContain('Othermon')
    expect(describeLimitation(cardLimitations[5])).toContain('Testmon')
    expect(describeLimitation(cardLimitations[6])).toContain('regulationMark, legality')
    expect(describeLimitation(cardLimitations[4])).toContain('TCC|1')
  })
})
