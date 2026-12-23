import { describe, expect, it } from 'vitest'
import { cardKey, normalizeCardName } from './keys.ts'

describe('cardKey', () => {
  it('normalizes case and leading zeros', () => {
    expect(cardKey('ssp', '076')).toBe('SSP|76')
    expect(cardKey(' SVP ', '085')).toBe('SVP|85')
    expect(cardKey('MEE', '013')).toBe('MEE|13')
    expect(cardKey('30C', 'B')).toBe('30C|B')
    expect(cardKey('MEP', 'museum')).toBe('MEP|MUSEUM')
    expect(cardKey('TST', '0')).toBe('TST|0')
  })
})

describe('normalizeCardName', () => {
  it('folds case, accents, apostrophes and spacing', () => {
    expect(normalizeCardName('Boss’s Orders')).toBe(normalizeCardName("boss's  orders "))
    expect(normalizeCardName('Pokémon Catcher')).toBe(normalizeCardName('Pokemon Catcher'))
    expect(normalizeCardName('Iono')).toBe('iono')
  })

  it('basic energy names match decklist names', () => {
    expect(normalizeCardName('Basic Psychic Energy')).toBe(normalizeCardName('Psychic Energy'))
    expect(normalizeCardName('Basic Probe Energy')).toBe('probe energy')
    expect(normalizeCardName('Basic Ball')).toBe('basic ball')
  })
})
