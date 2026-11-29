import { describe, expect, it } from 'vitest'
import type { LogEvent, ReviewGameInput } from '../../../shared/ai/gameInput.ts'
import { canonicalJson, contentHash, inputHash, sha256Hex } from './hash'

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

const ARGS = { promptVersion: 'p1', model: 'model-a', cardDataVersion: 'cards-1' }

describe('canonicalJson', () => {
  it('canonicalJson ignores key order', () => {
    const a = { b: 1, a: { d: [1, { y: 2, x: 1 }], c: 'é' } }
    const b = { a: { c: 'é', d: [1, { x: 1, y: 2 }] }, b: 1 }
    expect(canonicalJson(a)).toBe(canonicalJson(b))
    expect(canonicalJson(a)).toBe('{"a":{"c":"é","d":[1,{"x":1,"y":2}]},"b":1}')
  })

  it('drops undefined object values, keeps null, maps undefined array items to null', () => {
    expect(canonicalJson({ a: undefined, b: null, c: [undefined, 1] })).toBe('{"b":null,"c":[null,1]}')
  })

  it('sorts keys by code unit, not by locale', () => {
    expect(canonicalJson({ b: 1, B: 2, a: 3, ä: 4 })).toBe('{"B":2,"a":3,"b":1,"ä":4}')
  })

  it('keeps an own __proto__ key as data', () => {
    const value = JSON.parse('{"__proto__":{"x":1},"a":2}') as unknown
    expect(canonicalJson(value)).toBe('{"__proto__":{"x":1},"a":2}')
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
  it('inputHash changes with model, promptVersion, cardDataVersion and any event text', async () => {
    const base = await inputHash({ ...ARGS, input: game() })
    const changed = [
      await inputHash({ ...ARGS, model: 'model-b', input: game() }),
      await inputHash({ ...ARGS, promptVersion: 'p2', input: game() }),
      await inputHash({ ...ARGS, cardDataVersion: 'cards-2', input: game() }),
      await inputHash({ ...ARGS, input: game([event(1), event(2, 'Player played Other Mon!')]) }),
    ]
    for (const hash of changed) expect(hash).not.toBe(base)
    expect(new Set([base, ...changed]).size).toBe(5)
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
    expect(await inputHash({ ...ARGS, input })).toBe('dca75096e5ebe51035704ddbec27632708a0ea5446aa407492bfef834027f849')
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
