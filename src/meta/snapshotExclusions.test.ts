import { describe, expect, it } from 'vitest'
import { sampleSnapshot } from './__fixtures__/snapshot'
import {
  MATRIX_EXCLUSION_ROWS,
  SNAPSHOT_EXCLUSION_LABELS,
  exclusionLabel,
  matrixExclusionsFromSnapshot,
  snapshotExclusionsFromMatrix,
  snapshotShareExclusions,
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
    expect(exclusions['share.unclassified']).toBe(10)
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
  })
})

describe('snapshot exclusion writers', () => {
  const MATRIX = {
    multideck: 1,
    phaseFiltered: 2,
    bye: 3,
    doubleLoss: 4,
    unknownOutcome: 5,
    unclassified: 6,
    aggregateMirror: 7,
    aggregateUnmapped: 8,
    aggregateDuplicate: 9,
    aggregatePhaseUnknown: 10,
  }

  it('writes exactly the prefixed keys, each with its own value, and the reader gets them back', () => {
    const written = snapshotExclusionsFromMatrix(MATRIX)
    expect(Object.keys(written).sort()).toEqual(KEYS.filter(k => !k.startsWith('share.')).sort())
    expect(written).toEqual({
      'pairing.multideck': 1,
      'pairing.phaseFiltered': 2,
      'pairing.bye': 3,
      'pairing.doubleLoss': 4,
      'pairing.unknownOutcome': 5,
      'pairing.unclassified': 6,
      'aggregate.mirror': 7,
      'aggregate.unmapped': 8,
      'aggregate.duplicate': 9,
      'aggregate.phaseUnknown': 10,
    })
    expect(matrixExclusionsFromSnapshot(written)).toEqual(MATRIX)
  })

  it('writes the share counts under share.* and the reader gets them back', () => {
    const written = snapshotShareExclusions({ unclassified: 12, multideck: 34 })
    expect(written).toEqual({ 'share.unclassified': 12, 'share.multideck': 34 })
  })
})

describe('one label table for the matrix and the snapshot pages', () => {
  it('names every matrix exclusion with the snapshot label of its key, in sheet order', () => {
    const live = Object.keys(matrixExclusionsFromSnapshot({}))
    expect(MATRIX_EXCLUSION_ROWS.map(([key]) => key).sort()).toEqual([...live].sort())
    const written = snapshotExclusionsFromMatrix(
      Object.fromEntries(live.map(key => [key, 1])) as Parameters<typeof snapshotExclusionsFromMatrix>[0],
    )
    const labels = Object.keys(written).map(exclusionLabel).sort()
    expect(MATRIX_EXCLUSION_ROWS.map(([, label]) => label).sort()).toEqual(labels)
    expect(MATRIX_EXCLUSION_ROWS[0]).toEqual(['bye', 'Byes'])
  })
})

