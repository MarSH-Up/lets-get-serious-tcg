import { describe, expect, it } from 'vitest'
import type { FrozenMapping } from '../types'
import { METHODOLOGY_VERSIONS, mappingSetId, methodologyFor } from './methodology'

const MAPPINGS: FrozenMapping[] = [
  { provider: 'limitless-play', externalId: 'ext-zeta', archetypeId: 'zeta-box' },
  { provider: 'limitless-play', externalId: 'ext-gamma', archetypeId: 'gamma-toolbox' },
  { provider: 'manual-import', externalId: 'ext-zeta', archetypeId: 'zeta-box' },
]

describe('mappingSetId', () => {
  it('mappingSetId is order-independent and changes when one mapping changes', () => {
    const id = mappingSetId(MAPPINGS)
    expect(id).toMatch(/^ms1-[0-9a-f]{8}$/)
    expect(mappingSetId([...MAPPINGS].reverse())).toBe(id)
    expect(mappingSetId([MAPPINGS[1], MAPPINGS[2], MAPPINGS[0]])).toBe(id)

    const remapped = MAPPINGS.map((m, i) => (i === 1 ? { ...m, archetypeId: 'custom-gamma' } : m))
    expect(mappingSetId(remapped)).not.toBe(id)
    expect(mappingSetId(MAPPINGS.slice(0, 2))).not.toBe(id)
  })

  it('hashes the empty set to the FNV-1a offset basis', () => {
    expect(mappingSetId([])).toBe('ms1-811c9dc5')
  })
})

describe('methodologyFor', () => {
  it('methodologyFor copies the period id and version', () => {
    const m = methodologyFor({ id: 'svi-pfl', version: 3 }, MAPPINGS)
    expect(m).toEqual({
      ...METHODOLOGY_VERSIONS,
      period: { id: 'svi-pfl', version: 3 },
      mappingSet: mappingSetId(MAPPINGS),
    })
  })

  it('keeps only the id and version of a full period, and null without one', () => {
    const period = {
      id: 'p1', name: 'Period', format: 'standard', platform: 'any' as const, effectiveFrom: '2026-01-01',
      legalExpansions: [], regulationMarks: [], source: 'user' as const, verification: 'unverified' as const, version: 2,
    }
    expect(methodologyFor(period, []).period).toEqual({ id: 'p1', version: 2 })
    expect(methodologyFor(null, []).period).toBeNull()
    expect(METHODOLOGY_VERSIONS).toEqual({
      statsDefinitions: 'lgs-stats-6.3/1',
      aggregationRules: 'sum-then-divide/1',
      exclusionRules: 'valid-pairing/2',
      allocationAlgorithm: 'largest-remainder/1',
    })
  })
})
