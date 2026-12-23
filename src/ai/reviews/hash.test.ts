import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LogEvent, ReviewGameInput } from '../../../shared/ai/gameInput.ts'
import { assertHashingAvailable, canonicalJson, contentHash, inputHash, sha256Hex } from './hash'

function event(i: number, text = 'Player drew Testmon.'): LogEvent {
  return {
    id: `e${i}`,
    parentId: null,
    turn: 1,
    turnPlayer: 'me',
    actor: 'me',
    type: 'draw',
    cards: ['Testmon'],
    count: 1,
    text,
    certainty: 'observed',
    inferredFrom: null,
  }
}

const unknownFact = { value: null, certainty: 'unknown', rule: null } as const

function game(events: LogEvent[] = [event(1), event(2, 'Player played Other Mon.')]): ReviewGameInput {
  return {
    parserVersion: 2,
    context: {
      gameId: 'g1',
      seriesId: 's1',
      gameNumber: 1,
      bestOf: 3,
      sessionType: 'league',
      date: '2026-11-29',
      format: 'standard',
      myDeck: { deckId: 'd1', deckVersionId: 'dv1', archetypeId: 'testmon-ex', name: 'Testmon ex', versionLabel: 'v1.0.0' },
      opponent: { archetypeId: null, name: 'Other ex', confidence: 'likely' },
      testingPlanId: null,
      recorded: { result: 'win', firstOrSecond: 'first' },
    },
    deckList: [{ name: 'Testmon', setCode: 'TST', number: '1', quantity: 4 }],
    events,
    facts: {
      firstOrSecond: { value: 'first', certainty: 'observed', rule: 'decided_to_go' },
      result: { value: 'win', certainty: 'observed', rule: null },
      endReason: unknownFact,
      turnCount: { value: 7, certainty: 'observed', rule: null },
      prizesTakenMe: unknownFact,
      prizesTakenOpponent: unknownFact,
      openingHand: { value: ['Testmon'], certainty: 'observed', rule: null },
      mulligansMe: unknownFact,
      mulligansOpponent: unknownFact,
    },
    hiddenInformation: ['opponent_hand', 'deck_order'],
    stats: { lines: 10, observed: 9, inferred: 1, unknown: 0, removed: 0, truncated: false },
  }
}

const ARGS = { promptVersion: 'p1', model: 'model-a', tier: 'quick', cardDataVersion: 'cards-1' } as const

describe('canonicalJson', () => {
  it('canonicalJson ignores key order', () => {
    const a = { b: 1, a: { d: [1, { y: 2, x: 1 }], c: 'é' } }
    const b = { a: { c: 'é', d: [1, { x: 1, y: 2 }] }, b: 1 }
    expect(canonicalJson(a)).toBe(canonicalJson(b))
    expect(canonicalJson(a)).toBe('{"a":{"c":"é","d":[1,{"x":1,"y":2}]},"b":1}')
  })

  it('drops undefined object values and keeps null', () => {
    expect(canonicalJson({ a: undefined, b: null, c: [null, 1] })).toBe('{"b":null,"c":[null,1]}')
  })

  it('sorts keys by code unit, not by locale', () => {
    expect(canonicalJson({ b: 1, B: 2, a: 3, ä: 4 })).toBe('{"B":2,"a":3,"b":1,"ä":4}')
  })

  it('keeps an own __proto__ key as data', () => {
    const value = JSON.parse('{"__proto__":{"x":1},"a":2}') as unknown
    expect(canonicalJson(value)).toBe('{"__proto__":{"x":1},"a":2}')
  })
})

describe('canonicalJson normalization', () => {
  const composed = '\u00e9'
  const decomposed = 'e\u0301'

  it('normalizes string values to NFC', () => {
    expect(composed).not.toBe(decomposed)
    expect(canonicalJson({ a: decomposed })).toBe(canonicalJson({ a: composed }))
    expect(canonicalJson(decomposed)).toBe(`"${composed}"`)
  })

  it('normalizes object keys to NFC and sorts them after normalizing', () => {
    expect(canonicalJson({ [decomposed]: 1, z: 2 })).toBe(canonicalJson({ z: 2, [composed]: 1 }))
  })

  it('throws when two keys collide after normalization', () => {
    expect(() => canonicalJson({ [composed]: 1, [decomposed]: 2 })).toThrow(/same key/i)
  })

  it('composed and decomposed text hash identically', async () => {
    const a = game([event(1, `Player drew ${composed}.`)])
    const b = game([event(1, `Player drew ${decomposed}.`)])
    expect(await contentHash(a)).toBe(await contentHash(b))
    expect(await inputHash({ ...ARGS, input: a })).toBe(await inputHash({ ...ARGS, input: b }))
  })

  it('writes -0 as 0 and 1.0 as 1', () => {
    expect(canonicalJson({ a: -0, b: 1.0 })).toBe('{"a":0,"b":1}')
  })
})

describe('canonicalJson rejects non-JSON input', () => {
  const sparse: unknown[] = [1, , 3] // eslint-disable-line no-sparse-arrays

  it.each([
    ['NaN', { a: Number.NaN }],
    ['Infinity', { a: Number.POSITIVE_INFINITY }],
    ['-Infinity', [Number.NEGATIVE_INFINITY]],
    ['a Date', { a: new Date(0) }],
    ['a Map', { a: new Map([[1, 2]]) }],
    ['a Set', { a: new Set([1]) }],
    ['a function', { a: () => 1 }],
    ['a symbol', { a: Symbol('x') }],
    ['a BigInt', { a: 1n }],
    ['a sparse array', sparse],
    ['undefined inside an array', [1, undefined]],
    ['a top level undefined', undefined],
    ['a class instance', { a: new (class Foo { x = 1 })() }],
  ])('throws on %s', (_name, value) => {
    expect(() => canonicalJson(value)).toThrow(/canonicalJson/)
  })
})

describe('hashing availability', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('assertHashingAvailable passes where crypto.subtle exists', () => {
    expect(() => assertHashingAvailable()).not.toThrow()
  })

  it('throws a clear error without crypto.subtle', async () => {
    vi.stubGlobal('crypto', {})
    expect(() => assertHashingAvailable()).toThrow('Hashing needs a secure context (https or localhost)')
    await expect(sha256Hex('abc')).rejects.toThrow('Hashing needs a secure context (https or localhost)')
    await expect(contentHash(game())).rejects.toThrow('secure context')
  })

  it('throws a clear error without any crypto', () => {
    vi.stubGlobal('crypto', undefined)
    expect(() => assertHashingAvailable()).toThrow('secure context')
  })
})

describe('sha256Hex', () => {
  it('sha256Hex of "abc"', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('hashes UTF-8 bytes', async () => {
    expect(await sha256Hex('é')).toBe('4a99557e4033c3539de2eb65472017cad5f9557f7a0625a09f1c3f6e2ba69c4c')
  })

  it('uses the SubtleCrypto it is given', async () => {
    const subtle = { digest: async () => new Uint8Array([0, 255, 16]).buffer } as unknown as SubtleCrypto
    expect(await sha256Hex('anything', subtle)).toBe('00ff10')
  })
})

describe('input and content hashes', () => {
  it('inputHash changes with model, promptVersion, cardDataVersion, tier and any event text', async () => {
    const base = await inputHash({ ...ARGS, input: game() })
    const changed = [
      await inputHash({ ...ARGS, model: 'model-b', input: game() }),
      await inputHash({ ...ARGS, promptVersion: 'p2', input: game() }),
      await inputHash({ ...ARGS, cardDataVersion: 'cards-2', input: game() }),
      await inputHash({ ...ARGS, tier: 'deep', input: game() }),
      await inputHash({ ...ARGS, input: game([event(1), event(2, 'Player played Other Mon!')]) }),
    ]
    for (const hash of changed) expect(hash).not.toBe(base)
    expect(new Set([base, ...changed]).size).toBe(6)
  })

  it('inputHash is the same for the same inputs', async () => {
    expect(await inputHash({ ...ARGS, input: game() })).toBe(await inputHash({ ...ARGS, input: game() }))
  })

  it('contentHash ignores model, promptVersion and cardDataVersion', async () => {
    const content = await contentHash(game())
    expect(content).toBe(await contentHash(game()))
    expect(content).not.toBe(await contentHash(game([event(1), event(2, 'Player played Other Mon!')])))
    expect(content).not.toBe(await inputHash({ ...ARGS, input: game() }))
  })

  it('pins the literal hashes of a fixed input', async () => {
    const input = game()
    expect(await contentHash(input)).toBe('1162c45fb121780f91cabe9e8920142b7c3453afb18e89a410f597ae048a5ebf')
    expect(await inputHash({ ...ARGS, input })).toBe('5369ec74f2c480fd3ace42a75ffab608f03d681baf4d3fdf79bd590f385078bf')
  })

  it('does not depend on the key order of the input', async () => {
    const input = game()
    const shuffled: ReviewGameInput = {
      stats: input.stats,
      hiddenInformation: input.hiddenInformation,
      facts: input.facts,
      events: input.events,
      deckList: input.deckList,
      context: input.context,
      parserVersion: input.parserVersion,
    }
    expect(await contentHash(shuffled)).toBe(await contentHash(input))
    expect(await inputHash({ ...ARGS, input: shuffled })).toBe(await inputHash({ ...ARGS, input }))
  })
})
