import { describe, expect, it } from 'vitest'
import pikachu from '../__fixtures__/tcgdex/card-sv08-057.json'
import jasmine from '../__fixtures__/tcgdex/card-sv08-178.json'
import enriching from '../__fixtures__/tcgdex/card-sv08-191.json'
import basicEnergy from '../__fixtures__/tcgdex/card-mee-013.json'
import heracross from '../__fixtures__/tcgdex/card-me06-001.json'
import setMe03 from '../__fixtures__/tcgdex/set-me03.json'
import type { CardSet } from '../types.ts'
import { detectGaps, mapTcgdexCard, mapTcgdexSet } from './mapTcgdex.ts'
import { TcgdexCard, TcgdexSet } from './tcgdexSchemas.ts'

const RETRIEVED_AT = '2026-11-29T10:00:00.000Z'

const ssp: CardSet = {
  code: 'SSP',
  sourceId: 'sv08',
  name: 'Surging Sparks',
  series: 'Scarlet & Violet',
  releaseDate: '2024-11-08',
  total: 252,
}

const mee: CardSet = { ...ssp, code: 'MEE', sourceId: 'mee', name: 'Mega Evolution Energy' }
const dlr: CardSet = { ...ssp, code: 'DLR', sourceId: 'me06', name: 'Fixture Set Six' }

describe('mapTcgdexCard', () => {
  it('maps a Pokémon ex with an ability', () => {
    const card = mapTcgdexCard(TcgdexCard.parse(pikachu), ssp, RETRIEVED_AT)
    expect(card.key).toBe('SSP|57')
    expect(card.setCode).toBe('SSP')
    expect(card.number).toBe('57')
    expect(card.supertype).toBe('Pokemon')
    expect(card.subtypes).toEqual(['ex'])
    expect(card.hp).toBe(200)
    expect(card.types).toEqual(['Lightning'])
    expect(card.abilities[0]).toMatchObject({ name: 'Resolute Heart', type: 'Ability' })
    expect(card.attacks[0]).toMatchObject({
      name: 'Topaz Bolt',
      cost: ['Grass', 'Lightning', 'Metal'],
      damage: '300',
    })
    expect(card.regulationMark).toBe('H')
    expect(card.legality).toEqual({ standard: 'legal', expanded: 'legal' })
    expect(card.retreatCost).toBe(1)
    expect(card.weaknesses).toEqual([{ type: 'Fighting', value: '×2' }])
    expect(card.gaps).toEqual([])
    expect(card.sourceId).toBe('sv08-057')
    expect(card.sourceSetId).toBe('sv08')
    expect(card.sourceUpdatedAt).toBe('2026-02-14T10:00:00+00:00')
    expect(card.retrievedAt).toBe(RETRIEVED_AT)
    expect(card.rulesId).toMatch(/^[0-9a-f]{16}$/)
  })

  it("maps a Supporter's effect to rulesText", () => {
    const card = mapTcgdexCard(TcgdexCard.parse(jasmine), ssp, RETRIEVED_AT)
    expect(card.subtypes).toEqual(['Supporter'])
    expect(card.rulesText?.startsWith("During your opponent's next turn")).toBe(true)
    expect(card.attacks).toEqual([])
    expect(card.hp).toBeNull()
    expect(card.gaps).toEqual([])
  })

  it('maps a special energy', () => {
    const card = mapTcgdexCard(TcgdexCard.parse(enriching), ssp, RETRIEVED_AT)
    expect(card.subtypes).toEqual(['Special'])
    expect(card.rarity).toBe('ACE SPEC Rare')
    expect(card.rulesText).toContain('draw 4 cards')
    expect(card.gaps).toEqual([])
  })

  it('basic energy has no regulation mark gap', () => {
    const card = mapTcgdexCard(TcgdexCard.parse(basicEnergy), mee, RETRIEVED_AT)
    expect(card.key).toBe('MEE|13')
    expect(card.regulationMark).toBeNull()
    expect(card.gaps).toEqual([])
  })

  it('missing regulation mark downgrades standard legality to unknown', () => {
    const card = mapTcgdexCard(TcgdexCard.parse(heracross), dlr, RETRIEVED_AT)
    expect(card.regulationMark).toBeNull()
    expect(card.legality.standard).toBe('unknown')
    expect(card.legality.expanded).toBe('legal')
    expect(card.gaps).toEqual(['regulationMark', 'legality'])
    expect(card.attacks[0]?.damage).toBe('30+')
  })

  it('basic Energy with no mark is legal even when the source says standard false', () => {
    const raw = TcgdexCard.parse({ ...basicEnergy, legal: { standard: false, expanded: false } })
    const card = mapTcgdexCard(raw, mee, RETRIEVED_AT)
    expect(card.regulationMark).toBeNull()
    expect(card.legality).toEqual({ standard: 'legal', expanded: 'legal' })
    expect(card.gaps).toEqual([])
  })

  it('basic Energy with no mark and standard true is legal', () => {
    const raw = TcgdexCard.parse({ ...basicEnergy, legal: { standard: true } })
    const card = mapTcgdexCard(raw, mee, RETRIEVED_AT)
    expect(card.legality).toEqual({ standard: 'legal', expanded: 'legal' })
    expect(card.gaps).toEqual([])
  })

  it('basic Energy without any source legality is still legal with no gaps', () => {
    const raw = TcgdexCard.parse({ ...basicEnergy, legal: undefined })
    const card = mapTcgdexCard(raw, mee, RETRIEVED_AT)
    expect(card.legality).toEqual({ standard: 'legal', expanded: 'legal' })
    expect(card.gaps).toEqual([])
  })

  it('a non-basic card with no mark and standard true is unknown, not legal', () => {
    const raw = TcgdexCard.parse({ ...heracross, legal: { standard: true, expanded: true } })
    const card = mapTcgdexCard(raw, dlr, RETRIEVED_AT)
    expect(card.legality.standard).toBe('unknown')
    expect(card.gaps).toEqual(['regulationMark', 'legality'])
  })

  it('a marked card with standard false is not_legal', () => {
    const raw = TcgdexCard.parse({ ...pikachu, legal: { standard: false, expanded: true } })
    const card = mapTcgdexCard(raw, ssp, RETRIEVED_AT)
    expect(card.legality).toEqual({ standard: 'not_legal', expanded: 'legal' })
    expect(card.gaps).toEqual([])
  })

  it('absent source legality maps to unknown with a legality gap', () => {
    const raw = TcgdexCard.parse({ ...pikachu, legal: undefined })
    const card = mapTcgdexCard(raw, ssp, RETRIEVED_AT)
    expect(card.legality).toEqual({ standard: 'unknown', expanded: 'unknown' })
    expect(card.gaps).toEqual(['legality'])
  })

  it('missing optional fields become null or empty', () => {
    const raw = TcgdexCard.parse({ category: 'Pokemon', id: 'x-001', localId: '001', name: 'Bare' })
    const card = mapTcgdexCard(raw, ssp, RETRIEVED_AT)
    expect(card).toMatchObject({
      subtypes: [],
      stage: null,
      evolvesFrom: null,
      hp: null,
      types: [],
      attacks: [],
      abilities: [],
      rulesText: null,
      weaknesses: [],
      resistances: [],
      retreatCost: null,
      rarity: null,
      sourceUpdatedAt: null,
    })
    expect(card.gaps).toEqual(['regulationMark', 'legality', 'text', 'hp', 'retreat'])
  })
})

describe('detectGaps', () => {
  it('reports each of text, hp and retreat on its own', () => {
    const pokemon = mapTcgdexCard(TcgdexCard.parse(pikachu), ssp, RETRIEVED_AT)
    expect(detectGaps({ ...pokemon, attacks: [], abilities: [] })).toEqual(['text'])
    expect(detectGaps({ ...pokemon, hp: null })).toEqual(['hp'])
    expect(detectGaps({ ...pokemon, retreatCost: null })).toEqual(['retreat'])
    const special = mapTcgdexCard(TcgdexCard.parse(enriching), ssp, RETRIEVED_AT)
    expect(detectGaps({ ...special, rulesText: null })).toEqual(['text'])
  })

  it('reports each gap in stable order', () => {
    const card = mapTcgdexCard(TcgdexCard.parse(jasmine), ssp, RETRIEVED_AT)
    expect(detectGaps(card)).toEqual([])
    expect(detectGaps({ ...card, rulesText: null })).toEqual(['text'])
    expect(detectGaps({ ...card, regulationMark: null })).toEqual(['regulationMark', 'legality'])
  })
})

describe('mapTcgdexSet', () => {
  it('maps a set with an official abbreviation', () => {
    expect(mapTcgdexSet(TcgdexSet.parse(setMe03))).toMatchObject({
      code: 'POR',
      sourceId: 'me03',
      name: 'Perfect Order',
      series: 'Mega Evolution',
      releaseDate: '2026-03-27',
    })
  })

  it('set without abbreviation maps to null', () => {
    const noCode = Object.fromEntries(Object.entries(setMe03).filter(([name]) => name !== 'abbreviation'))
    expect(mapTcgdexSet(TcgdexSet.parse(noCode))).toBeNull()
    expect(mapTcgdexSet(TcgdexSet.parse({ ...setMe03, abbreviation: {} }))).toBeNull()
  })
})

describe('TcgdexSet and TcgdexCard reject records the artifact would reject', () => {
  const setCases: [string, Record<string, unknown>][] = [
    ['releaseDate 2026-03', { releaseDate: '2026-03' }],
    ['cardCount.total 12.5', { cardCount: { total: 12.5, official: 10 } }],
    ['cardCount.official -1', { cardCount: { total: 12, official: -1 } }],
    ['empty name', { name: '' }],
  ]
  it.each(setCases)('set with %s is invalid', (_label, patch) => {
    expect(TcgdexSet.safeParse({ ...setMe03, ...patch }).success).toBe(false)
  })

  const cardCases: [string, Record<string, unknown>][] = [
    ['empty localId', { localId: '' }],
    ['empty name', { name: '' }],
    ['hp 60.5', { hp: 60.5 }],
    ['retreat -1', { retreat: -1 }],
  ]
  it.each(cardCases)('card with %s is invalid', (_label, patch) => {
    expect(TcgdexCard.safeParse({ ...pikachu, ...patch }).success).toBe(false)
  })
})

describe('TcgdexCard', () => {
  it('invalid card fails TcgdexCard.safeParse', () => {
    expect(TcgdexCard.safeParse({ ...pikachu, category: 'Other' }).success).toBe(false)
  })

  it('keeps unknown fields out of the way', () => {
    expect(TcgdexCard.safeParse({ ...pikachu, somethingNew: { a: 1 } }).success).toBe(true)
  })
})
