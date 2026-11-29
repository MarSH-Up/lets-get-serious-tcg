import { describe, expect, it } from 'vitest'
import { smallArtifact } from './__fixtures__/artifact.ts'
import { artifactSummary, createCardIndex, lookupByKey, lookupByName, reprintsOf } from './lookup.ts'

const index = createCardIndex(smallArtifact)

describe('lookupByKey', () => {
  it('resolves padded and lowercase input', () => {
    const result = lookupByKey(index, 'tst', '001')
    expect(result.status).toBe('found')
    if (result.status !== 'found') return
    expect(result.card.name).toBe('Testmon')
    expect(result.set.name).toBe('Test Set')
    expect(result.reprintKeys).toEqual(['TSU|7'])
  })

  it('returns collision with both candidates', () => {
    const result = lookupByKey(index, 'TCC', '1')
    expect(result.status).toBe('collision')
    if (result.status !== 'collision') return
    expect(result.candidates.map((c) => c.name)).toEqual(['Alphamon', 'Betamon'])
  })

  it('reports an unknown set', () => {
    expect(lookupByKey(index, 'ZZZ', '12')).toEqual({ status: 'unknown_set', key: 'ZZZ|12', setCode: 'ZZZ' })
  })

  it('reports a known set with an unknown number and whether the source failed', () => {
    const missing = lookupByKey(index, 'TST', '99')
    expect(missing.status).toBe('unknown_card')
    if (missing.status === 'unknown_card') expect(missing.sourceFailure).toBe(false)

    const failed = lookupByKey(index, 'TSU', '10')
    expect(failed.status).toBe('unknown_card')
    if (failed.status === 'unknown_card') {
      expect(failed.sourceFailure).toBe(true)
      expect(failed.sets.map((s) => s.code)).toEqual(['TSU'])
    }
  })
})

describe('lookupByName', () => {
  it('lists every rules variant of an ambiguous name', () => {
    const result = lookupByName(index, 'testmon')
    expect(result.status).toBe('ambiguous')
    expect(result.ambiguous).toBe(true)
    expect(result.variants).toHaveLength(2)
    expect(result.variants[0].rulesId).toBe('r-testmon-a')
    expect(result.variants[0].printKeys).toEqual(['TST|1', 'TSU|7'])
    expect(result.variants[0].representative.key).toBe('TST|1')
    expect(result.variants[1].rulesId).toBe('r-testmon-b')
    expect(result.variants[1].printKeys).toEqual(['TSU|8'])
  })

  it('treats a single rules variant as unique', () => {
    const result = lookupByName(index, 'Probe Ball')
    expect(result.status).toBe('unique')
    expect(result.ambiguous).toBe(false)
    expect(result.variants).toHaveLength(1)
  })

  it('finds the decklist energy from either spelling', () => {
    for (const name of ['Probe Energy', 'Basic Probe Energy']) {
      const result = lookupByName(index, name)
      expect(result.status).toBe('unique')
      expect(result.variants[0].printKeys).toEqual(['TST|3'])
    }
  })

  it('returns not_found for an unknown name and never matches fuzzily', () => {
    expect(lookupByName(index, 'Nomon')).toMatchObject({ status: 'not_found', ambiguous: false, variants: [] })
    expect(lookupByName(index, 'Testmo').status).toBe('not_found')
  })
})

describe('reprintsOf', () => {
  it('returns same name and same rules text only', () => {
    expect(reprintsOf(index, 'TST|1').map((c) => c.key)).toEqual(['TST|1', 'TSU|7'])
    expect(reprintsOf(index, 'TSU|8').map((c) => c.key)).toEqual(['TSU|8'])
  })

  it('returns an empty list for unknown or colliding keys', () => {
    expect(reprintsOf(index, 'ZZZ|1')).toEqual([])
    expect(reprintsOf(index, 'TCC|1')).toEqual([])
  })
})

describe('artifactSummary', () => {
  it('counts cards, sets, gaps and licence', () => {
    const summary = artifactSummary(index)
    expect(summary.cards).toBe(8)
    expect(summary.sets).toBe(4)
    expect(summary.newestSet?.code).toBe('TSU')
    expect(summary.recordsWithGaps).toBe(1)
    expect(summary.gapsBySet).toEqual([
      { setCode: 'TSU', setName: 'Test Set Two', records: 1, gaps: ['regulationMark', 'legality'] },
    ])
    expect(summary.license).toBe('MIT')
    expect(summary.sourceName).toBe('TCGdex')
    expect(summary.dataVersion).toBe(smallArtifact.dataVersion)
    expect(summary.limitations).toEqual(smallArtifact.limitations)
  })

  it('has no newest set for an empty artifact', () => {
    const empty = createCardIndex({ ...smallArtifact, sets: [], cards: [], limitations: [] })
    expect(artifactSummary(empty).newestSet).toBeNull()
  })
})
