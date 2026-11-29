import { describe, it, expect } from 'vitest'
import { byteLength, findActorLeaks, findEmailLeaks } from './anonymize.ts'

describe('findActorLeaks', () => {
  it('aliased lines pass', () => {
    expect(
      findActorLeaks([
        "Player's Turn",
        '- Opponent drew Testmon.',
        "Testmon was added to Player's hand.",
        "Turn # 2 - Opponent's Turn",
        "Opponent's Testmon used Test Beam on Player's Othermon for 30 damage.",
        "Player's Othermon was Knocked Out!",
        'Opponent took a Prize card.',
        'Player wins.',
        '   • Testmon, Othermon',
      ]),
    ).toEqual([])
  })

  it('raw actor is reported', () => {
    expect(
      findActorLeaks([
        "Player's Turn",
        "player-07's Turn",
        'Player drew a card.',
        'player-07 drew 3 cards.',
        "Turn # 3 - player-08's Turn",
        "- player-08's Testmon is now in the Active Spot.",
        'Testmon was added to player-08\'s hand.',
        'player-08 wins.',
        'player-08 won the coin toss.',
      ]),
    ).toEqual([1, 3, 4, 5, 6, 7, 8])
  })

  it('card possessives are not actors', () => {
    expect(findActorLeaks(["Player played Tester's Plan."])).toEqual([])
  })

  it('a possessive actor before a verb is the actor', () => {
    expect(findActorLeaks(["Player's Testmon took 30 damage.", "player-09's Testmon took 30 damage."])).toEqual([1])
  })
})

describe('findEmailLeaks', () => {
  it('findEmailLeaks finds nested addresses', () => {
    const value = {
      context: { name: 'Testmon ex' },
      events: [
        { text: 'Player drew a card.' },
        { text: 'Player played Testmon.' },
        { text: 'Opponent drew a card.' },
        { text: 'Contact someone@example.com for the list.' },
      ],
    }
    expect(findEmailLeaks(value)).toEqual(['events[3].text'])
    expect(findEmailLeaks('a@b.co')).toEqual([''])
    expect(findEmailLeaks({ a: [1, null, true] })).toEqual([])
  })
})

describe('byteLength', () => {
  it('counts UTF-8 bytes of the JSON text', () => {
    expect(byteLength({ a: 'é' })).toBe(new TextEncoder().encode('{"a":"é"}').length)
    expect(byteLength('Pokémon')).toBe(10)
  })
})
