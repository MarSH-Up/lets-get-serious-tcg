import { describe, expect, it } from 'vitest'
import { ANNEX_A, ANNEX_B } from './annex'

describe('real Live log fixtures', () => {
  it('keeps annex A and annex B line counts', () => {
    expect(ANNEX_A.trimEnd().split('\n')).toHaveLength(422)
    expect(ANNEX_B.trimEnd().split('\n')).toHaveLength(350)
  })

  it('keeps the original markup and endings of annex A', () => {
    expect(ANNEX_A.startsWith('**Log 1&#x20;**\\')).toBe(true)
    expect(ANNEX_A).toContain('&#xA0;\u00A0 • Black Belt')
    expect(ANNEX_A.trimEnd().endsWith('**Opponent conceded. PlayerAlpha wins.**')).toBe(true)
  })

  it('keeps the word joiner and curly apostrophe of annex B', () => {
    expect(ANNEX_B).toContain('\u2060')
    expect(ANNEX_B.trimEnd().endsWith('Opponent conceded. PlayerBeta wins')).toBe(true)
    expect(ANNEX_B).toContain('OpponentBeta’s Fezandipiti ex')
  })
})
