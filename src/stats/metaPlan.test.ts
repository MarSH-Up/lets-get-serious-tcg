import { describe, expect, it } from 'vitest'
import { sampleSnapshot } from '../meta/__fixtures__/snapshot'
import { metaTargets, originParams, STRATEGY_DEFAULTS, type MetaPlanStrategy } from './metaPlan'

const share = (overrides: Partial<Extract<MetaPlanStrategy, { kind: 'share' }>> = {}): MetaPlanStrategy => ({
  kind: 'share',
  budget: 10,
  topN: null,
  minShare: 0,
  minPerTarget: 1,
  ...overrides,
})

const risk = (overrides: Partial<Extract<MetaPlanStrategy, { kind: 'matchup_risk' }>> = {}): MetaPlanStrategy => ({
  kind: 'matchup_risk',
  budget: 30,
  topN: null,
  minShare: 0,
  minPerTarget: 1,
  deckArchetypeId: 'dragapult-ex',
  minCellMatches: 4,
  unknownCells: 'minimum',
  ...overrides,
})

describe('metaTargets', () => {
  it('share strategy follows entries', () => {
    const draft = metaTargets(sampleSnapshot(), share())
    expect(draft.result.ok).toBe(true)
    expect(draft.targets).toEqual([
      { archetypeId: 'dragapult-ex', archetypeName: 'Dragapult ex', targetMatches: 3 },
      { archetypeId: 'gardevoir-ex', archetypeName: 'Gardevoir ex', targetMatches: 3 },
      { archetypeId: 'charizard-ex', archetypeName: 'Charizard ex', targetMatches: 2 },
      { archetypeId: 'n-zoroark', archetypeName: "N's Zoroark ex", targetMatches: 2 },
    ])
    expect(draft.candidates.map(c => [c.archetypeId, c.entries, c.classifiedEntries, c.status, c.weight, c.allocated, c.cell])).toEqual([
      ['dragapult-ex', 40, 100, 'weighted', 40, 3, null],
      ['gardevoir-ex', 30, 100, 'weighted', 30, 3, null],
      ['charizard-ex', 20, 100, 'weighted', 20, 2, null],
      ['n-zoroark', 10, 100, 'weighted', 10, 2, null],
    ])
  })

  it('minShare and topN mark below_threshold', () => {
    const byShare = metaTargets(sampleSnapshot(), share({ minShare: 0.15 }))
    expect(byShare.candidates.map(c => [c.archetypeId, c.status, c.allocated])).toEqual([
      ['dragapult-ex', 'weighted', 4],
      ['gardevoir-ex', 'weighted', 3],
      ['charizard-ex', 'weighted', 3],
      ['n-zoroark', 'below_threshold', 0],
    ])
    const byTop = metaTargets(sampleSnapshot(), share({ topN: 2, budget: 10 }))
    expect(byTop.candidates.map(c => [c.archetypeId, c.status, c.weight, c.allocated])).toEqual([
      ['dragapult-ex', 'weighted', 40, 6],
      ['gardevoir-ex', 'weighted', 30, 4],
      ['charizard-ex', 'below_threshold', 0, 0],
      ['n-zoroark', 'below_threshold', 0, 0],
    ])
    expect(byTop.targets).toEqual([
      { archetypeId: 'dragapult-ex', archetypeName: 'Dragapult ex', targetMatches: 6 },
      { archetypeId: 'gardevoir-ex', archetypeName: 'Gardevoir ex', targetMatches: 4 },
    ])
  })

  it('unclassified note', () => {
    const draft = metaTargets(sampleSnapshot(), share())
    expect(draft.notes).toEqual(['Unclassified entries (10 of 110) are never allocated.'])
    const clean = sampleSnapshot({ coverage: { ...sampleSnapshot().coverage, totalEntries: 100 } })
    expect(metaTargets(clean, share()).notes).toEqual([])
  })

  it('matchup_risk weights by the non-win rate of the global cell', () => {
    const draft = metaTargets(sampleSnapshot(), risk())
    const byId = Object.fromEntries(draft.candidates.map(c => [c.archetypeId, c]))
    expect(byId['gardevoir-ex'].weight).toBe(12)
    expect(byId['charizard-ex'].weight).toBe(10)
    expect(byId['dragapult-ex'].weight).toBe(25)
    expect(byId['gardevoir-ex'].status).toBe('weighted')
    expect(byId['dragapult-ex'].cell?.mirror).toBe(true)
    expect(byId['gardevoir-ex'].cell?.sampleSize).toBe(20)
    expect(byId['n-zoroark'].status).toBe('unknown_matchup')
    expect(draft.result).toEqual({
      ok: true,
      allocations: [
        { archetypeId: 'dragapult-ex', matches: 15 },
        { archetypeId: 'gardevoir-ex', matches: 8 },
        { archetypeId: 'charizard-ex', matches: 6 },
        { archetypeId: 'n-zoroark', matches: 1 },
      ],
      dropped: [],
    })
  })

  it('unknown matchup gets the minimum, never 50%', () => {
    const draft = metaTargets(sampleSnapshot(), risk())
    const zoroark = draft.candidates.find(c => c.archetypeId === 'n-zoroark')
    expect(zoroark?.allocated).toBe(1)
    expect(zoroark?.status).toBe('unknown_matchup')
    expect(zoroark?.weight).toBe(0)
    expect(draft.notes).toEqual([
      'Unclassified entries (10 of 110) are never allocated.',
      '1 archetypes without enough matchup data got only the minimum.',
    ])
  })

  it('exclude policy leaves it out', () => {
    const draft = metaTargets(sampleSnapshot(), risk({ unknownCells: 'exclude' }))
    const zoroark = draft.candidates.find(c => c.archetypeId === 'n-zoroark')
    expect(zoroark?.status).toBe('unknown_matchup')
    expect(zoroark?.allocated).toBe(0)
    expect(draft.targets.map(t => t.archetypeId)).toEqual(['dragapult-ex', 'gardevoir-ex', 'charizard-ex'])
    expect(draft.targets.reduce((sum, t) => sum + t.targetMatches, 0)).toBe(30)
    expect(draft.notes).toEqual([
      'Unclassified entries (10 of 110) are never allocated.',
      '1 archetypes without enough matchup data were left out.',
    ])
  })

  it('all-unknown matchups with minimum policy explain the zero weight', () => {
    const draft = metaTargets(sampleSnapshot(), risk({ minCellMatches: 1000 }))
    expect(draft.result).toEqual({
      ok: false,
      reason: 'zero_weight',
      message: 'No archetype has a weight to share the remaining 26 matches.',
    })
    expect(draft.targets).toEqual([])
    expect(draft.candidates.every(c => c.status === 'unknown_matchup' && c.weight === 0 && c.allocated === 0)).toBe(true)
    expect(originParams(draft).allocation).toEqual([])
  })

  it('an infeasible result carries no note about the minimum it did not give', () => {
    const draft = metaTargets(sampleSnapshot(), risk({ minCellMatches: 1000 }))
    expect(draft.result.ok).toBe(false)
    expect(draft.notes).toEqual(['Unclassified entries (10 of 110) are never allocated.'])
    const left = metaTargets(sampleSnapshot(), risk({ minCellMatches: 1000, unknownCells: 'exclude' }))
    expect(left.result.ok).toBe(false)
    expect(left.notes).toEqual(['Unclassified entries (10 of 110) are never allocated.'])
  })

  it('explains a budget below the minimum', () => {
    const draft = metaTargets(sampleSnapshot(), share({ budget: 3 }))
    expect(draft.result).toEqual({
      ok: false,
      reason: 'budget_below_minimum',
      needed: 4,
      message: 'A budget of 3 matches cannot give 4 archetypes their minimum of 1 each (4 needed).',
    })
    expect(draft.targets).toEqual([])
  })

  it('originParams carries the allocation', () => {
    const shared = metaTargets(sampleSnapshot(), share())
    expect(originParams(shared)).toEqual({
      budget: 10,
      topN: null,
      minShare: 0,
      minPerTarget: 1,
      allocation: [
        { archetypeId: 'dragapult-ex', matches: 3 },
        { archetypeId: 'gardevoir-ex', matches: 3 },
        { archetypeId: 'charizard-ex', matches: 2 },
        { archetypeId: 'n-zoroark', matches: 2 },
      ],
    })
    const risky = metaTargets(sampleSnapshot(), risk({ unknownCells: 'exclude', topN: 3, minShare: 0.02 }))
    expect(originParams(risky)).toEqual({
      budget: 30,
      topN: 3,
      minShare: 0.02,
      minPerTarget: 1,
      deckArchetypeId: 'dragapult-ex',
      minCellMatches: 4,
      unknownCells: 'exclude',
      allocation: risky.targets.map(t => ({ archetypeId: t.archetypeId, matches: t.targetMatches })),
    })
  })

  it('exposes the documented defaults', () => {
    expect(STRATEGY_DEFAULTS).toEqual({ budget: 30, topN: 8, minShare: 0.02, minPerTarget: 1, minCellMatches: 10, unknownCells: 'minimum' })
  })
})
