import { describe, expect, it } from 'vitest'
import spinarak from '../__fixtures__/tcgdex/card-me03-001.json'
import type { CardSet } from '../types.ts'
import { mapTcgdexCard } from './mapTcgdex.ts'
import { fnv1a64Hex, rulesIdOf, rulesSignature } from './rules.ts'
import { TcgdexCard } from './tcgdexSchemas.ts'

const set: CardSet = {
  code: 'POR',
  sourceId: 'me03',
  name: 'Perfect Order',
  series: 'Mega Evolution',
  releaseDate: '2026-03-27',
  total: 124,
}

function print(overrides: Record<string, unknown> = {}, target: CardSet = set) {
  const raw = TcgdexCard.parse({ ...spinarak, ...overrides })
  return mapTcgdexCard(raw, target, '2026-11-29T10:00:00.000Z')
}

describe('rulesId', () => {
  it('reprints with identical text share a rulesId', () => {
    const original = print()
    const reprint = print(
      { id: 'other-099', localId: '099', rarity: 'Rare', regulationMark: 'K' },
      { ...set, code: 'OTH', sourceId: 'other', name: 'Other Set' },
    )
    expect(reprint.key).not.toBe(original.key)
    expect(rulesIdOf(reprint)).toBe(rulesIdOf(original))
  })

  it('different damage or HP gives a different rulesId', () => {
    const base = rulesIdOf(print())
    const moreDamage = print({
      attacks: [{ ...spinarak.attacks[0], damage: 20 }],
    })
    expect(rulesIdOf(moreDamage)).not.toBe(base)
    expect(rulesIdOf(print({ hp: 70 }))).not.toBe(base)
  })

  it('weakness, resistance and retreat cost each change the rulesId', () => {
    const base = rulesIdOf(print())
    expect(rulesIdOf(print({ weaknesses: [{ type: 'Water', value: '×2' }] }))).not.toBe(base)
    expect(rulesIdOf(print({ resistances: [{ type: 'Fighting', value: '-30' }] }))).not.toBe(base)
    expect(rulesIdOf(print({ retreat: 2 }))).not.toBe(base)
  })

  it('different attack cost or ability text gives a different rulesId', () => {
    const base = rulesIdOf(print())
    expect(
      rulesIdOf(print({ attacks: [{ ...spinarak.attacks[0], cost: ['Grass', 'Colorless'] }] })),
    ).not.toBe(base)
    expect(
      rulesIdOf(
        print({ abilities: [{ type: 'Ability', name: 'Web', effect: 'Do something.' }] }),
      ),
    ).not.toBe(base)
  })

  it('typography differences do not split variants', () => {
    const plain = print({
      attacks: [{ ...spinarak.attacks[0], effect: "Flip a coin. If heads, your opponent's Active Pokémon is now Paralyzed." }],
    })
    const typographic = print({
      attacks: [
        {
          ...spinarak.attacks[0],
          effect: "Flip  a coin. If heads,   your opponent’s Active Pokémon is now Paralyzed. ",
        },
      ],
    })
    expect(rulesIdOf(typographic)).toBe(rulesIdOf(plain))
  })

  it('subtype order does not matter and excluded fields are ignored', () => {
    const a = print({ suffix: 'ex' })
    expect(rulesIdOf({ ...a, subtypes: ['ex', 'Tera'] })).toBe(rulesIdOf({ ...a, subtypes: ['Tera', 'ex'] }))
    expect(rulesIdOf({ ...a, illustrator: 'x' } as typeof a)).toBe(rulesIdOf(a))
  })

  it('the signature carries the normalized name', () => {
    expect(rulesSignature(print())).toContain('spinarak')
  })
})

describe('fnv1a64Hex', () => {
  it('is stable', () => {
    expect(fnv1a64Hex('')).toBe('cbf29ce484222325')
    expect(fnv1a64Hex('a')).toBe('af63dc4c8601ec8c')
  })

  it('hashes UTF-8 and always returns 16 lowercase hex chars', () => {
    expect(fnv1a64Hex('Pokémon')).toMatch(/^[0-9a-f]{16}$/)
    expect(fnv1a64Hex('Pokémon')).not.toBe(fnv1a64Hex('Pokemon'))
  })
})
