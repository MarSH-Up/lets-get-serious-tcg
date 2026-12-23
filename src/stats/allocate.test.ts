import { describe, expect, it } from 'vitest'
import { allocate, type AllocationInput } from './allocate'

const item = (archetypeId: string, weight: number, min = 1): AllocationInput => ({ archetypeId, weight, min })

describe('allocate', () => {
  it('sum equals the budget', () => {
    const result = allocate(30, [item('a-deck', 40), item('b-deck', 30), item('c-deck', 20), item('d-deck', 10)])
    expect(result).toEqual({
      ok: true,
      allocations: [
        { archetypeId: 'a-deck', matches: 11 },
        { archetypeId: 'b-deck', matches: 9 },
        { archetypeId: 'c-deck', matches: 6 },
        { archetypeId: 'd-deck', matches: 4 },
      ],
      dropped: [],
    })
  })

  it('ties go to the smaller archetype id', () => {
    const forward = allocate(3, [item('a-deck', 1), item('b-deck', 1)])
    const backward = allocate(3, [item('b-deck', 1), item('a-deck', 1)])
    const expected = {
      ok: true,
      allocations: [
        { archetypeId: 'a-deck', matches: 2 },
        { archetypeId: 'b-deck', matches: 1 },
      ],
      dropped: [],
    }
    expect(forward).toEqual(expected)
    expect(backward).toEqual(expected)
  })

  it('shares a remainder of one among equal thirds by id', () => {
    const result = allocate(10, [item('c-deck', 1, 0), item('a-deck', 1, 0), item('b-deck', 1, 0)])
    expect(result).toEqual({
      ok: true,
      allocations: [
        { archetypeId: 'a-deck', matches: 4 },
        { archetypeId: 'b-deck', matches: 3 },
        { archetypeId: 'c-deck', matches: 3 },
      ],
      dropped: [],
    })
  })

  it('treats fractional parts within 1e-9 as equal and never loses a match to float noise', () => {
    const result = allocate(10, [item('a-deck', 0.3, 0), item('b-deck', 0.6, 0), item('c-deck', 0.1, 0)])
    expect(result).toEqual({
      ok: true,
      allocations: [
        { archetypeId: 'b-deck', matches: 6 },
        { archetypeId: 'a-deck', matches: 3 },
        { archetypeId: 'c-deck', matches: 1 },
      ],
      dropped: [],
    })
  })

  it('deterministic under input shuffles', () => {
    const items = [
      item('deck-a', 17.5, 1),
      item('deck-b', 9, 2),
      item('deck-c', 3.25, 0),
      item('deck-d', 0, 1),
      item('deck-e', 41, 0),
      item('deck-f', 5.5, 1),
      item('deck-g', 12, 0),
      item('deck-h', 0.5, 0),
    ]
    const reference = allocate(37, items)
    expect(reference.ok).toBe(true)
    let seed = 12345
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed
    }
    for (let run = 0; run < 10; run += 1) {
      const shuffled = [...items]
      for (let i = shuffled.length - 1; i > 0; i -= 1) {
        const j = next() % (i + 1)
        ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
      }
      expect(allocate(37, shuffled)).toEqual(reference)
    }
    if (reference.ok) {
      expect(reference.allocations.reduce((sum, a) => sum + a.matches, 0)).toBe(37)
    }
  })

  it('budget below the minimum is infeasible with the needed total', () => {
    const items = Array.from({ length: 8 }, (_, i) => item(`deck-${i}`, 1, 1))
    expect(allocate(5, items)).toEqual({
      ok: false,
      reason: 'budget_below_minimum',
      needed: 8,
      message: 'A budget of 5 matches cannot give 8 archetypes their minimum of 1 each (8 needed).',
    })
  })

  it('names the minimums when they differ', () => {
    const result = allocate(4, [item('a-deck', 1, 2), item('b-deck', 1, 3), item('c-deck', 1, 0)])
    expect(result).toEqual({
      ok: false,
      reason: 'budget_below_minimum',
      needed: 5,
      message: 'A budget of 4 matches cannot give 2 archetypes their minimums (5 needed).',
    })
  })

  it('invalid budget', () => {
    const message = 'The budget must be a whole number of matches, at least 1.'
    for (const budget of [0, 2.5, Number.NaN, -3, Number.POSITIVE_INFINITY]) {
      expect(allocate(budget, [item('a-deck', 1)])).toEqual({ ok: false, reason: 'invalid_budget', message })
    }
  })

  it('no candidates', () => {
    expect(allocate(10, [])).toEqual({
      ok: false,
      reason: 'no_candidates',
      message: 'No archetype qualifies with these settings.',
    })
  })

  it('zero weight with remainder', () => {
    expect(allocate(30, [item('a-deck', 0), item('b-deck', 0)])).toEqual({
      ok: false,
      reason: 'zero_weight',
      message: 'No archetype has a weight to share the remaining 28 matches.',
    })
  })

  it('zero weight without remainder is fine', () => {
    expect(allocate(2, [item('a-deck', 0), item('b-deck', 0)])).toEqual({
      ok: true,
      allocations: [
        { archetypeId: 'a-deck', matches: 1 },
        { archetypeId: 'b-deck', matches: 1 },
      ],
      dropped: [],
    })
  })

  it('zero allocations are dropped', () => {
    const result = allocate(5, [item('a-deck', 10, 0), item('b-deck', 1, 0), item('c-deck', 0, 0)])
    expect(result).toEqual({
      ok: true,
      allocations: [
        { archetypeId: 'a-deck', matches: 5 },
      ],
      dropped: ['b-deck', 'c-deck'],
    })
  })

  it('handles a single huge finite weight', () => {
    expect(allocate(30, [item('a-deck', 1e308)])).toEqual({
      ok: true,
      allocations: [{ archetypeId: 'a-deck', matches: 30 }],
      dropped: [],
    })
  })

  it('splits two huge finite weights evenly and gives an odd unit to the smaller id', () => {
    expect(allocate(30, [item('b-deck', 1e308), item('a-deck', 1e308)])).toEqual({
      ok: true,
      allocations: [
        { archetypeId: 'a-deck', matches: 15 },
        { archetypeId: 'b-deck', matches: 15 },
      ],
      dropped: [],
    })
    expect(allocate(31, [item('b-deck', 1e308), item('a-deck', 1e308)])).toEqual({
      ok: true,
      allocations: [
        { archetypeId: 'a-deck', matches: 16 },
        { archetypeId: 'b-deck', matches: 15 },
      ],
      dropped: [],
    })
  })

  it('handles denormal weights', () => {
    expect(allocate(30, [item('b-deck', 5e-324), item('a-deck', 5e-324)])).toEqual({
      ok: true,
      allocations: [
        { archetypeId: 'a-deck', matches: 15 },
        { archetypeId: 'b-deck', matches: 15 },
      ],
      dropped: [],
    })
    expect(allocate(10, [item('a-deck', 5e-324, 0), item('b-deck', 0, 0)])).toEqual({
      ok: true,
      allocations: [{ archetypeId: 'a-deck', matches: 10 }],
      dropped: ['b-deck'],
    })
  })

  it('a leftover of one goes to the smaller id even when float noise favors the larger id', () => {
    const noisy = 0.1 + 0.2
    expect(noisy).not.toBe(0.3)
    const expected = {
      ok: true,
      allocations: [
        { archetypeId: 'a-deck', matches: 3 },
        { archetypeId: 'b-deck', matches: 2 },
      ],
      dropped: [],
    }
    expect(allocate(5, [item('a-deck', 0.3, 0), item('b-deck', noisy, 0)])).toEqual(expected)
    expect(allocate(5, [item('b-deck', noisy, 0), item('a-deck', 0.3, 0)])).toEqual(expected)
  })

  it('bad weight throws RangeError', () => {
    expect(() => allocate(10, [item('a-deck', -1)])).toThrow(RangeError)
    expect(() => allocate(10, [item('a-deck', Number.NaN)])).toThrow(RangeError)
    expect(() => allocate(10, [item('a-deck', Number.POSITIVE_INFINITY)])).toThrow(RangeError)
    expect(() => allocate(10, [item('a-deck', 1, 1.5)])).toThrow(RangeError)
    expect(() => allocate(10, [item('a-deck', 1, -1)])).toThrow(RangeError)
    expect(() => allocate(10, [item('a-deck', 1), item('a-deck', 2)])).toThrow(RangeError)
  })
})
