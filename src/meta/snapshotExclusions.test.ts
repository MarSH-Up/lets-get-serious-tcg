import { describe, expect, it } from 'vitest'
import { sampleSnapshot } from './__fixtures__/snapshot'
import {
  SNAPSHOT_EXCLUSION_LABELS,
  exclusionLabel,
  matrixExclusionsFromSnapshot,
  shareExclusionsFromSnapshot,
} from './snapshotExclusions'

const KEYS = [
  'pairing.multideck',
  'pairing.phaseFiltered',
  'pairing.bye',
  'pairing.doubleLoss',
  'pairing.unknownOutcome',
  'pairing.unclassified',
  'aggregate.mirror',
  'aggregate.unmapped',
  'aggregate.duplicate',
  'aggregate.phaseUnknown',
  'share.unclassified',
  'share.multideck',
]

describe('snapshot exclusion keys', () => {
  it('the fixture uses exactly the prefixed key set, and every key has a label', () => {
    const { exclusions } = sampleSnapshot().coverage
    expect(Object.keys(exclusions).sort()).toEqual([...KEYS].sort())
    expect(Object.keys(SNAPSHOT_EXCLUSION_LABELS).sort()).toEqual([...KEYS].sort())
    for (const key of KEYS) expect(exclusionLabel(key)).not.toBe(key)
    expect(exclusionLabel('pairing.bye')).toBe('Byes')
    expect(exclusionLabel('aggregate.phaseUnknown')).toBe('Aggregate rows without phase')
    expect(exclusionLabel('share.unclassified')).toBe('Unclassified entries')
  })

  it('round trips the fixture into the live matrix shape and the share counts', () => {
    const { exclusions } = sampleSnapshot().coverage
    expect(matrixExclusionsFromSnapshot(exclusions)).toEqual({
      multideck: 0,
      phaseFiltered: 0,
      bye: 2,
      doubleLoss: 1,
      unknownOutcome: 0,
      unclassified: 3,
      aggregateMirror: 0,
      aggregateUnmapped: 0,
      aggregateDuplicate: 0,
      aggregatePhaseUnknown: 0,
    })
    expect(shareExclusionsFromSnapshot(exclusions)).toEqual({ unclassified: 10, multideck: 0 })
  })

  it('an unknown key keeps its raw text', () => {
    expect(exclusionLabel('pairing.somethingNew')).toBe('pairing.somethingNew')
    expect(exclusionLabel('')).toBe('')
  })

  it('missing keys read 0 and share keys never reach the matrix', () => {
    const matrix = matrixExclusionsFromSnapshot({ 'share.unclassified': 4, 'aggregate.duplicate': 7 })
    expect(Object.values(matrix).reduce((sum, v) => sum + v, 0)).toBe(7)
    expect(matrix.aggregateDuplicate).toBe(7)
    expect(matrix.aggregatePhaseUnknown).toBe(0)
    expect(matrix.bye).toBe(0)
    expect(shareExclusionsFromSnapshot({ 'pairing.bye': 1 })).toEqual({})
  })
})
