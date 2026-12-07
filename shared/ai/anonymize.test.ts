import { describe, it, expect } from 'vitest'
import { BUILT_IN_CARD_OWNERS, byteLength, findActorLeaks, findEmailLeaks, startCheckLines } from './anonymize.ts'
import type { ReviewGameInput } from './gameInput.ts'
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

describe('findActorLeaks, fix round 4', () => {
  it('runs in linear time with 30,000 card names', () => {
    const cardNames = Array.from({ length: 30_000 }, (_, i) => `N's Zoroark ex ${i}`)
    const sentence = "Player's N's Zoroark ex 17 used Trade on Opponent's N's Zoroark ex 29999. "
    const line = sentence.repeat(Math.ceil(400 / sentence.length)).slice(0, 400)
    const lines = Array.from({ length: 1500 }, () => line)
    // Best of three runs, so a busy machine running the whole suite does not decide the result.
    const runs = Array.from({ length: 3 }, () => {
      const started = performance.now()
      findActorLeaks(lines, { cardNames })
      return performance.now() - started
    })
    expect(Math.min(...runs)).toBeLessThan(300)
  })

  it('cardNames launders whatever the caller passes: pass only names vouched for by another source', () => {
    const line = "Opponent's Yveltal used Clutch on xXAshXx's Zekrom for 20 damage."
    // Hazard: names extracted from the text under check whitelist a username.
    expect(findActorLeaks([line], { cardNames: ["xXAshXx's Zekrom"] })).toEqual([])
    // Correct call: only names from the server's card data or the user's own deck list.
    expect(findActorLeaks([line], { cardNames: ["N's Zekrom", "Boss's Orders"] })).toEqual([0])
    expect(findActorLeaks([line])).toEqual([0])
  })

  it('mulligan and unable-to-play shapes name their player', () => {
    const shapes = (name: string) => [
      `${name} will take a mulligan.`,
      `${name} had to take 2 mulligans.`,
      `${name} was unable to play a Basic Pokemon.`,
      `${name} is unable to play any Basic Pokemon.`,
      `Opponent drew 1 more card because ${name} took at least 1 mulligan.`,
      `Player played Testmon and ${name} drew a card.`,
    ]
    expect(findActorLeaks(shapes('xXAshXx'))).toEqual([0, 1, 2, 3, 4, 5])
    expect(findActorLeaks(shapes('Player'))).toEqual([])
    expect(findActorLeaks(shapes('Opponent'))).toEqual([])
  })

  it('a Pokemon that is unable to retreat or attack is not a player; only the full phrase unable to play names one', () => {
    expect(
      findActorLeaks([
        "Player's Testmon is unable to retreat.",
        "Opponent's Othermon was unable to attack.",
        'Testmon is unable to use that Ability.',
      ]),
    ).toEqual([])
    expect(findActorLeaks(['xXAshXx was unable to play a Basic Pokemon.', 'xXAshXx is unable to play any Basic Pokemon.'])).toEqual([0, 1])
  })

  it('the mulligan reveal line names no player, and a name revealing cards still leaks', () => {
    expect(findActorLeaks(['Cards revealed from Mulligan 1', '- Cards revealed from Mulligan 2', '   • Cards revealed from Mulligan 3'])).toEqual([])
    expect(findActorLeaks(['xXAshXx revealed from Mulligan 1', 'Cards revealed from Mulligan 1 by xXAshXx drew'])).toEqual([0, 1])
  })

  it('passive counts before a verb are not subjects', () => {
    expect(
      findActorLeaks([
        "- 2 cards were discarded from Opponent's Yveltal.",
        "1 damage counter was placed on Player's Testmon for the Special Condition Poisoned.",
        "- Player's Testmon was switched with Player's Othermon to become the Active Pokemon.",
      ]),
    ).toEqual([])
  })

  it('the cleaned aliased sample log still passes', () => {
    const lines = fillSampleLog('Player', 'Opponent')
    const mangled = new Set(MANGLED_NAME_LINES.map(line => line.replaceAll('{ME}', 'Player')))
    expect(findActorLeaks(lines.map(line => (mangled.has(line) ? REMOVED : line)))).toEqual([])
  })

  it('invisible characters become a space instead of gluing tokens', () => {
    expect(findActorLeaks(['xXAshXx\u200bdrew a card.', 'Opponent drew a card.\u200bxXAshXx drew a card.'])).toEqual([0, 1])
    expect(findActorLeaks(['xXAshXx\u200edrew a card.', 'xXAshXx\u200fdrew a card.', 'xXAshXx\u00addrew a card.'])).toEqual([0, 1, 2])
    expect(findActorLeaks(['Player\u200b drew a card.'])).toEqual([])
  })

  it('folds more apostrophe variants and the plural possessive', () => {
    const lines = [
      'Player used Beam on xXAshXx\u02b9s Zekrom.',
      'Player used Beam on xXAshXx\u275cs Zekrom.',
      'Player used Beam on xXAshXx\u201bs Zekrom.',
      "Player used Beam on Charles' Zekrom.",
      'Player used Beam on Charles’ Zekrom.',
    ]
    expect(findActorLeaks(lines)).toEqual([0, 1, 2, 3, 4])
  })

  it('built-in owners pass only before a capitalized word that is not a log keyword', () => {
    expect(BUILT_IN_CARD_OWNERS).toContain('N')
    expect(BUILT_IN_CARD_OWNERS).toContain('Boss')
    expect(findActorLeaks(["Player played Boss's Orders.", "- Player put 4 damage counters on Opponent's N's Zoroark ex."])).toEqual([])
    const lines = [
      "Player used Beam on Boss's xXAshXx.",
      'Testmon was added to N\'s hand.',
      "Boss's Turn",
      "Player moved Testmon to Misty's Bench.",
      "Player used Beam on Lillie's 2nd Testmon.",
    ]
    expect(findActorLeaks(lines)).toEqual([0, 1, 2, 3, 4])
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

describe('startCheckLines', () => {
  const fact = (rule: string | null) => ({ value: null, certainty: 'unknown' as const, rule })
  const game = {
    parserVersion: 2,
    context: {
      gameId: 'g1',
      seriesId: 's1',
      gameNumber: 1,
      bestOf: 3,
      sessionType: 'league',
      date: '2026-11-29',
      format: 'standard',
      myDeck: { deckId: 'd1', deckVersionId: 'v1', archetypeId: 'arch-mine', name: 'My Label', versionLabel: 'Version Label' },
      opponent: { archetypeId: 'arch-theirs', name: 'Their Label', confidence: 'unsure' },
      testingPlanId: 'plan-1',
      recorded: { result: 'win', firstOrSecond: 'first' },
    },
    deckList: [{ name: 'Deck Card', setCode: null, number: null, quantity: 1 }],
    events: [
      {
        id: 'e1',
        parentId: null,
        turn: 1,
        turnPlayer: 'me',
        actor: 'me',
        type: 'other',
        cards: ['Event Card'],
        count: null,
        text: 'Player drew a card.\nOpponent drew a card.',
        certainty: 'observed',
        inferredFrom: null,
      },
    ],
    facts: {
      firstOrSecond: fact('rule-one'),
      result: fact(null),
      endReason: fact(null),
      turnCount: fact(null),
      prizesTakenMe: fact(null),
      prizesTakenOpponent: fact(null),
      openingHand: { value: ['Hand Card'], certainty: 'observed' as const, rule: null },
      mulligansMe: fact(null),
      mulligansOpponent: fact(null),
    },
    hiddenInformation: [],
    stats: { lines: 2, observed: 1, inferred: 0, unknown: 0, removed: 0, truncated: false },
  } as ReviewGameInput

  it('reads every event text (whole and per line), card name, id, typed label and fact rule', () => {
    const lines = startCheckLines(game)
    for (const value of [
      'Player drew a card.\nOpponent drew a card.',
      'Player drew a card.',
      'Opponent drew a card.',
      'Deck Card',
      'Event Card',
      'Hand Card',
      'g1',
      's1',
      'd1',
      'v1',
      'arch-mine',
      'arch-theirs',
      'My Label',
      'Version Label',
      'Their Label',
      'plan-1',
      'rule-one',
    ]) {
      expect(lines).toContain(value)
    }
    expect(lines.every(line => typeof line === 'string')).toBe(true)
  })

  it('a label with a possessive name is caught by the actor check over these lines', () => {
    const labelled = { ...game, context: { ...game.context, opponent: { ...game.context.opponent, name: "Zorbo's Zekrom" } } }
    expect(findActorLeaks(startCheckLines(game))).toEqual([])
    expect(findActorLeaks(startCheckLines(labelled)).length).toBeGreaterThan(0)
  })
})
