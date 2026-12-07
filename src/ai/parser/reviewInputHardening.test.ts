import { describe, it, expect } from 'vitest'
import type { DeckVersion, MatchLog } from '../../types'
import { buildReviewInput, type BuildResult } from './buildReviewInput'

/** Fail-closed behaviour of the builder, with the inputs of the Task 5 review. All names are invented. */

function makeGame(log: string, overrides: Partial<MatchLog> = {}): MatchLog {
  return {
    id: 'game-1',
    seriesId: 'series-1',
    sessionId: 'session-1',
    sessionDate: '2026-11-20',
    sessionType: 'league_cup',
    location: 'Nowhere',
    myDeck: 'Testmon ex',
    myDeckVersion: 'v3',
    opponentDeck: 'Othermon',
    opponentDeckConfidence: 'likely',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: 'none',
    gameLog: log,
    createdAt: '2026-11-20T10:00:00.000Z',
    ...overrides,
  }
}

function version(cards: string[] = []): DeckVersion {
  return {
    id: 'v-1',
    deckId: 'd-1',
    versionLabel: 'v3',
    createdAt: '2026-11-01T10:00:00.000Z',
    deckCards: cards.map((name, i) => ({
      pokewalletId: `pw-${i}`,
      name,
      setCode: 'TST',
      setName: 'Test',
      cardNumber: String(i + 1),
      quantity: 1,
    })),
  }
}

function build(
  log: string,
  username: string,
  extra: { game?: Partial<MatchLog>; cards?: string[]; known?: string[] } = {},
): BuildResult {
  return buildReviewInput({
    game: makeGame(log, extra.game),
    seriesRow: null,
    deckVersion: version(extra.cards),
    myArchetypeId: null,
    username,
    knownCardNames: extra.known,
  })
}

const reason = (result: BuildResult): string => (result.ok ? 'ok' : result.reason)

function ok(result: BuildResult) {
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}`)
  return result
}

/** A plain two-player log with the given lines in the first turn. */
function game(me: string, opponent: string, lines: string[]): string {
  return [
    `${me} drew 7 cards for the opening hand.`,
    `${opponent} drew 7 cards for the opening hand.`,
    `${me}'s Turn`,
    ...lines,
  ].join('\n')
}

describe('opponent not found fails closed', () => {
  it('a log with no opponent line does not send an unknown line naming the opponent', () => {
    const log = ['player-01 drew 7 cards for the opening hand.', "player-01's Turn", 'Rival1234 did something odd.'].join('\n')
    expect(build(log, 'player-01')).toEqual({ ok: false, reason: 'opponent_not_found' })
  })

  it('a partial paste of one turn does not send the opponent name', () => {
    const log = [
      "Hero's Turn",
      "Hero attached Probe Energy to Rivalcat's Othermon.",
      "Rivalcat's Punk Helmet was activated.",
      "Hero's Testmon used Probe Beam on Rivalcat's Othermon for 90 damage.",
      'GG Rivalcat',
    ].join('\n')
    expect(build(log, 'Hero')).toEqual({ ok: false, reason: 'opponent_not_found' })
  })

  it('a junk opening-hand line does not take the opponent slot', () => {
    const log = [
      'Hero drew 7 cards for the opening hand.',
      'Junkname drew 7 cards for the opening hand.',
      "Hero's Turn",
      "Rivalcat's Turn",
    ].join('\n')
    expect(build(log, 'Hero')).toEqual({ ok: false, reason: 'opponent_not_found' })
  })

  it('a turn header with a third name fails', () => {
    const log = game('Hero', 'Rivalcat', ["Thirdname's Turn", 'Hero drew a card.'])
    expect(build(log, 'Hero')).toEqual({ ok: false, reason: 'opponent_not_found' })
  })

  it('a third actor in a readable line fails', () => {
    const log = game('Hero', 'Rivalcat', ['Carolanne drew a card.', "Carolanne's Othermon used Slam."])
    expect(build(log, 'Hero')).toEqual({ ok: false, reason: 'opponent_not_found' })
  })

  it('a mangled copy of a player name is not a third actor', () => {
    const log = game('Hero', 'Rivalcat', ['ivalcat drew a card.', 'Hero played Testmon to the Bench.'])
    expect(reason(build(log, 'Hero'))).toBe('ok')
  })
})

describe('possessives are vouched only by the deck list, the caller and built-in trainers', () => {
  it("cat's Othermon (a fragment of the opponent) is removed, not whitelisted by its own line", () => {
    const log = game('Hero', 'Rivalcat', [
      "Hero attached Probe Energy to cat's Othermon.",
      "Hero's Testmon used Probe Beam on cat's Othermon for 10 damage.",
    ])
    const { input } = ok(build(log, 'Hero'))
    expect(JSON.stringify(input)).not.toContain("cat's")
    expect(input.events.slice(-2).every(e => e.text === '[line removed]' && e.cards.length === 0)).toBe(true)
  })

  it('a third-party name in card positions never reaches the input', () => {
    const log = game('Hero', 'Rivalcat', [
      "Hero attached Probe Energy to Carol's Othermon.",
      "Carol's Punk Helmet was activated.",
      "Carol's Plan was added to Hero's hand.",
      "Hero played Carol's Plan.",
      "Hero drew Carol's Plan.",
      '   • Carol\'s Plan, Testmon',
    ])
    const { input } = ok(build(log, 'Hero'))
    expect(JSON.stringify(input)).not.toContain('Carol')
  })

  it('a card owned by a built-in trainer is kept', () => {
    const log = game('Hero', 'Rivalcat', ["Hero played Boss's Orders.", "Hero evolved Testmon to N's Zoroark ex on the Bench."])
    const { input } = ok(build(log, 'Hero'))
    expect(input.events.some(e => e.text === "Player played Boss's Orders.")).toBe(true)
    expect(input.events.some(e => e.cards.includes("N's Zoroark ex"))).toBe(true)
  })

  it('a card from the deck list or the caller known names is kept, anything else is removed', () => {
    const log = game('Hero', 'Rivalcat', ["Hero played Tester's Plan."])
    const kept = (r: BuildResult) => ok(r).input.events.some(e => e.text === "Player played Tester's Plan.")
    expect(kept(build(log, 'Hero', { cards: ["Tester's Plan"] }))).toBe(true)
    expect(kept(build(log, 'Hero', { known: ["Tester's Plan"] }))).toBe(true)
    expect(kept(build(log, 'Hero'))).toBe(false)
  })
})

describe('short names, words and cards as names', () => {
  it('a typed username under 4 characters is refused', () => {
    expect(build(game('Qxz', 'Rivalcat', []), 'Qxz')).toEqual({ ok: false, reason: 'name_too_short' })
    expect(build(game('Qx', 'Rivalcat', []), 'Qx')).toEqual({ ok: false, reason: 'name_too_short' })
  })

  it('a detected opponent under 4 characters is refused', () => {
    expect(build(game('Hero', 'Bob', ['Bobdrew a card.']), 'Hero')).toEqual({ ok: false, reason: 'name_too_short' })
    expect(build(game('Hero', 'Jo', []), 'Hero')).toEqual({ ok: false, reason: 'name_too_short' })
  })

  it('names of 4 or more characters build and glued forms are removed', () => {
    const log = game('Hero', 'Rivalcat', ['Rivalcatdrew a card.', 'BenchRivalcat gg', 'Hero played Testmon to the Bench.'])
    const { input } = ok(build(log, 'Hero'))
    expect(JSON.stringify(input)).not.toContain('Rivalcat')
    expect(input.events.filter(e => e.text === '[line removed]')).toHaveLength(2)
  })

  it('device-only names list every real name', () => {
    const { deviceOnlyNames } = ok(build(game('Hero', 'Rivalcat', ['Hero played Testmon to the Bench.']), 'hero'))
    expect(deviceOnlyNames).toEqual(expect.arrayContaining(['Hero', 'Rivalcat']))
  })

  it.each(['Turn', 'Other', 'Unknown', 'Second', 'Draw', 'Win', 'Player', 'Opponent', 'Wins', 'Prize'])(
    'a username equal to the log or output word %s is refused',
    word => {
      expect(build(game(word, 'Rivalcat', []), word)).toEqual({ ok: false, reason: 'name_conflicts_with_log_words' })
    },
  )

  it('an opponent named like a log word is refused too', () => {
    expect(build(game('Hero', 'Turn', []), 'Hero')).toEqual({ ok: false, reason: 'name_conflicts_with_log_words' })
  })

  it.each(['Boss', 'lillie', 'Professor', 'Team Rocket', 'Iono'])('a player named like the built-in trainer %s is refused', owner => {
    expect(build(game(owner, 'Rivalcat', []), owner)).toEqual({ ok: false, reason: 'name_conflicts_with_log_words' })
    expect(build(game('Hero', owner, []), 'Hero')).toEqual({ ok: false, reason: 'name_conflicts_with_log_words' })
  })

  it('a player name equal to a card printed in the log is refused', () => {
    const log = game('Pikachu', 'Rivalcat', ['Pikachu played Pikachu to the Active Spot.'])
    expect(build(log, 'Pikachu')).toEqual({ ok: false, reason: 'name_conflicts_with_log_words' })
  })

  it('a player name equal to a card of the deck is refused', () => {
    expect(build(game('Zekrom', 'Rivalcat', []), 'Zekrom', { cards: ['Zekrom'] })).toEqual({
      ok: false,
      reason: 'name_conflicts_with_log_words',
    })
  })
})

describe('honest counts and normalized names', () => {
  it('mulligans are unknown when no line matches the guessed wording', () => {
    const { input } = ok(build(game('Hero', 'Rivalcat', ['Hero played Testmon to the Bench.']), 'Hero'))
    expect(input.facts.mulligansMe).toMatchObject({ value: null, certainty: 'unknown' })
    expect(input.facts.mulligansOpponent).toMatchObject({ value: null, certainty: 'unknown' })
  })

  it('counts stop being observed when a line could not be read', () => {
    const { input } = ok(build(game('Hero', 'Rivalcat', ['%%unreadable%%', 'Hero took a Prize card.']), 'Hero'))
    expect(input.facts.prizesTakenMe).toMatchObject({ value: 1, certainty: 'inferred' })
    expect(input.facts.turnCount.certainty).toBe('inferred')
  })

  it('an NFD log matches an NFC username and a curly apostrophe matches a straight one', () => {
    const nfd = game('Zoë Müller', 'Rivalcat', ['Zoë Müller played Testmon to the Bench.'])
    const a = ok(build(nfd, 'Zoë Müller'))
    expect(JSON.stringify(a.input).toLowerCase()).not.toContain('müller')
    const log = game("D'Arcy", 'Rivalcat', ["D'Arcy played Testmon to the Bench."])
    expect(reason(build(log, 'D’Arcy'))).toBe('ok')
  })

  it('a typo or glued name in a label is removed, not sent', () => {
    const log = game('Hero', 'Rivalcat', ['Hero played Testmon to the Bench.'])
    const { input } = ok(build(log, 'Hero', { game: { opponentDeck: 'Rivalcatt Charizard', myDeck: 'Herodeck' } }))
    expect(input.context.opponent.name).toBe('[label removed]')
    expect(input.context.myDeck.name).toBe('[label removed]')
  })

  it('a label with a whole-token name is scrubbed and keeps the rest', () => {
    const log = game('Hero', 'Rivalcat', ['Hero played Testmon to the Bench.'])
    const { input } = ok(build(log, 'Hero', { game: { opponentDeck: "Rivalcat's Charizard" } }))
    expect(input.context.opponent.name).toBe('[name] Charizard')
  })

  it('every failure reason is a closed string the runner can map', () => {
    const reasons = new Set<string>()
    const cases: BuildResult[] = [
      build('', 'Hero'),
      build('x', ' '),
      build(game('Hero', 'Rivalcat', []), 'Nobody'),
      build(game('Hero', 'Bob', []), 'Hero'),
      build("Hero's Turn", 'Hero'),
      build(game('Hero', 'Turn', []), 'Hero'),
      build(game('Hero', 'Rivalcat', []), 'Hero', { game: { sessionDate: 'x' } }),
    ]
    for (const result of cases) if (!result.ok) reasons.add(result.reason)
    expect([...reasons].sort()).toEqual(
      ['invalid_game', 'name_conflicts_with_log_words', 'name_too_short', 'no_log', 'opponent_not_found', 'username_missing', 'username_not_in_log'].sort(),
    )
  })
})
