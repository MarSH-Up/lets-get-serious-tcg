import { describe, it, expect } from 'vitest'
import { byteLength, findActorLeaks, findEmailLeaks } from './anonymize.ts'
import { fillSampleLog, MANGLED_NAME_LINES } from './__fixtures__/sampleLog.ts'

const REMOVED = '[line removed]'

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

  it('real aliased PTCG Live lines pass', () => {
    expect(
      findActorLeaks([
        'Opponent conceded. Player wins.',
        'Opponent conceded. Opponent wins.',
        "- 2 cards were discarded from Opponent's Yveltal.",
        "- Player put 4 damage counters on Opponent's N's Zoroark ex.",
        "- Player moved 3 damage counters from Player's N's Zekrom to Player's Mega Scrafty ex.",
        "- Player's N's Zoroark ex is now Poisoned.",
        "1 damage counter was placed on Player's N's Zoroark ex for the Special Condition Poisoned.",
        "- Player's N's Zoroark ex was switched with Player's N's Zekrom to become the Active Pokémon.",
        "Opponent's Pecharuntis now in the Active Spot.",
        "   • Black Belt's Training, N's Zekrom, N's PP Up, N's Zorua, Boss's Orders, N's PP Up, Lillie's Determination",
        'Player played Janine’s Secret Art.',
        'Player drew a card.',
        REMOVED,
      ]),
    ).toEqual([])
  })

  it('the whole aliased sample log passes once its two mangled name lines are removed', () => {
    const lines = fillSampleLog('Player', 'Opponent')
    const mangled = new Set(MANGLED_NAME_LINES.map(line => line.replaceAll('{ME}', 'Player')))
    const cleaned = lines.map(line => (mangled.has(line) ? REMOVED : line))
    expect(cleaned.filter(line => line === REMOVED)).toHaveLength(2)
    expect(findActorLeaks(cleaned)).toEqual([])
  })

  it('the aliased sample log flags exactly its two mangled name lines', () => {
    const lines = fillSampleLog('Player', 'Opponent')
    const flagged = findActorLeaks(lines).map(i => lines[i])
    expect(flagged).toEqual(['Player evolved N\'s Zorua to N\'s Zoroark ex on the BenchOne\'s N\'s Zoroark ex used Trade.', 'PlTwos Turn'])
  })

  it('every raw line of the sample log that names a player is flagged', () => {
    const lines = fillSampleLog('PlayerOne', 'PlayerTwo')
    const named = lines.flatMap((line, i) => (/PlayerOne|PlayerTwo/.test(line) ? [i] : []))
    expect(named.length).toBeGreaterThan(150)
    const flagged = new Set(findActorLeaks(lines))
    expect(named.filter(i => !flagged.has(i)).map(i => lines[i])).toEqual([])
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
        "Testmon was added to player-08's hand.",
        'player-08 wins.',
        'player-08 won the coin toss.',
      ]),
    ).toEqual([1, 3, 4, 5, 6, 7, 8])
  })

  it('catches the raw line shapes of a real log', () => {
    const lines = [
      "- PlayerOne put 4 damage counters on PlayerTwo's N's Zoroark ex.",
      "- PlayerOne moved 3 damage counters from PlayerOne's N's Zekrom to PlayerOne's Mega Scrafty ex.",
      "- PlayerOne's N's Zoroark ex is now Poisoned.",
      "1 damage counter was placed on PlayerOne's N's Zoroark ex for the Special Condition Poisoned.",
      "- PlayerOne's N's Zoroark ex was switched with PlayerOne's N's Zekrom to become the Active Pokémon.",
      "PlayerTwo's Pecharuntis now in the Active Spot.",
      'xXAshXx switched Testmon with Othermon.',
      'xXAshXx placed Testmon face down.',
      'xXAshXx flipped a coin.',
    ]
    expect(findActorLeaks(lines)).toEqual(lines.map((_, i) => i))
  })

  it('checks every sentence and every possessive owner', () => {
    const lines = [
      "Opponent's Testmon used Test Beam on xXAshXx's Othermon for 30 damage.",
      'Opponent drew a card. xXAshXx drew a card.',
      "Damage counters were placed on xXAshXx's Testmon.",
      "Player's Testmon used Test Beam on Opponent's Othermon and xXAshXx's Othermon.",
      'Opponent conceded. xXAshXx wins.',
    ]
    expect(findActorLeaks(lines)).toEqual([0, 1, 2, 3, 4])
  })

  it('normalizes curly apostrophes and unicode spaces', () => {
    const lines = ['xXAshXx\u2019s Turn', 'xXAshXx\u00a0drew a card.', 'xXAshXx\u2009drew a card.', 'xXAshXx\u02bcs Turn', 'xX\u200bAshXx drew a card.']
    expect(findActorLeaks(lines)).toEqual([0, 1, 2, 3, 4])
    expect(findActorLeaks(['Player\u2019s Turn', 'Opponent\u00a0drew a card.', 'Turn # 4 - Player\u2019s Turn'])).toEqual([])
  })

  it('is not fooled by alias prefixes, glued possessives or a second actor', () => {
    const lines = [
      "Player's Friend drew a card.",
      'Pl-01s Turn',
      'xXAshXxs Turn',
      "Player's Testmon used Test Beam on xXAshXx's Z.",
      'PlayerOne drew a card.',
      "Opponents's Turn",
      'Note: xXAshXx played Testmon.',
      'John Smith drew a card.',
      "O'Brien drew a card.",
      'Jürgen drew a card.',
    ]
    expect(findActorLeaks(lines)).toEqual(lines.map((_, i) => i))
  })

  it('possessive card names pass only through the built-in owners or the cardNames allowlist', () => {
    expect(findActorLeaks(["Player played Boss's Orders.", "Player played Professor's Research."])).toEqual([])
    expect(findActorLeaks(["Player played Tester's Plan."])).toEqual([0])
    expect(findActorLeaks(["Player played Tester's Plan.", "Tester's Plan was added to Player's hand."], { cardNames: ["Tester's Plan"] })).toEqual([])
    // An allowlisted card name does not cover a different possessive.
    expect(findActorLeaks(["Player's Testmon used Beam on xXAshXx's Testmon."], { cardNames: ["Tester's Plan"] })).toEqual([0])
    // A built-in owner never stands in for a player in the turn header.
    expect(findActorLeaks(["N's Turn", "Boss's Turn"])).toEqual([0, 1])
  })

  it('card possessives are not actors', () => {
    expect(findActorLeaks(["Player played Tester's Plan."], { cardNames: ["Tester's Plan"] })).toEqual([])
  })

  it('runs in linear time on pathological whitespace', () => {
    const lines = Array.from({ length: 1500 }, (_, i) => (i % 2 === 0 ? ' '.repeat(400) : `${' '.repeat(199)}'s${' '.repeat(199)}`))
    const started = performance.now()
    findActorLeaks(lines)
    expect(performance.now() - started).toBeLessThan(200)
  })

  it('runs in linear time on long lines of possessives and verbs', () => {
    const lines = Array.from({ length: 1500 }, () => "Player's ".repeat(44) + 'drew a card.')
    const started = performance.now()
    findActorLeaks(lines)
    expect(performance.now() - started).toBeLessThan(300)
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

  it('also scans object keys', () => {
    expect(findEmailLeaks({ coverage: { exclusions: { 'someone@example.com': 1, unclassified: 2 } } })).toEqual([
      'coverage.exclusions.someone@example.com',
    ])
  })
})

describe('byteLength', () => {
  it('counts UTF-8 bytes of the JSON text', () => {
    expect(byteLength({ a: 'é' })).toBe(new TextEncoder().encode('{"a":"é"}').length)
    expect(byteLength('Pokémon')).toBe(10)
  })
})
