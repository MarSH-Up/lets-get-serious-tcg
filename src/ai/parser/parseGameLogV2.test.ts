import { describe, it, expect } from 'vitest'
import { findActorLeaks, findEmailLeaks } from '../../../shared/ai/anonymize.ts'
import { GameFactsSchema, LogEventSchema } from '../../../shared/ai/gameInput.ts'
import { MAX_EVENT_TEXT_CHARS, MAX_LOG_EVENTS } from '../../../shared/ai/limits.ts'
import { parseGameLog } from '../../utils/ptcgLiveLog'
import { SAMPLE_GAME_LOG } from '../../utils/__fixtures__/sampleGameLog'
import {
  CLEAN_GAME,
  CLEAN_TEMPLATE_TEXT,
  CONCEDED_GAME,
  MANGLED_GAME,
  ME,
  OPPONENT,
  TRUNCATED_GAME,
  withNames,
} from './__fixtures__/logs'
import { parseGameLogV2, PARSER_VERSION, detectPlayerNames } from './parseGameLogV2'

const textLines = (events: { text: string }[]): string[] => events.flatMap(e => e.text.split('\n'))

/** The shared leak check the way the server runs it: card names the log printed are known cards. */
const leaksOf = (events: { text: string; cards: string[] }[]): number[] =>
  findActorLeaks(textLines(events), { cardNames: events.flatMap(e => e.cards) })

describe('parseGameLogV2', () => {
  it('exposes the parser version', () => {
    expect(PARSER_VERSION).toBe(2)
    expect(parseGameLogV2(CLEAN_GAME, ME).parserVersion).toBe(2)
  })

  it('no username appears anywhere in the output', () => {
    const cases: [string, string, string[]][] = [
      [CLEAN_GAME, ME, [ME, OPPONENT]],
      [CONCEDED_GAME, ME, [ME, OPPONENT]],
      [TRUNCATED_GAME, ME, [ME, OPPONENT]],
      [MANGLED_GAME, ME, [ME, OPPONENT]],
      [SAMPLE_GAME_LOG, 'PlayerOne', ['PlayerOne', 'PlayerTwo']],
    ]
    for (const [log, username, names] of cases) {
      const json = JSON.stringify(parseGameLogV2(log, username)).toLowerCase()
      for (const name of names) expect(json).not.toContain(name.toLowerCase())
    }
  })

  it('output lines pass the shared leak checks for every fixture', () => {
    for (const [log, username] of [
      [CLEAN_GAME, ME],
      [CONCEDED_GAME, ME],
      [TRUNCATED_GAME, ME],
      [MANGLED_GAME, ME],
      [SAMPLE_GAME_LOG, 'PlayerOne'],
    ]) {
      const parsed = parseGameLogV2(log, username)
      expect(leaksOf(parsed.events)).toEqual([])
      expect(findEmailLeaks(parsed)).toEqual([])
    }
  })

  it('every event matches the shared schema and the facts too', () => {
    for (const log of [CLEAN_GAME, CONCEDED_GAME, TRUNCATED_GAME, MANGLED_GAME]) {
      const parsed = parseGameLogV2(log, ME)
      for (const event of parsed.events) expect(LogEventSchema.safeParse(event).success).toBe(true)
      expect(GameFactsSchema.safeParse(parsed.facts).success).toBe(true)
    }
  })

  it('clean game: every recognized line is observed', () => {
    const parsed = parseGameLogV2(CLEAN_GAME, ME)
    expect(parsed.players).toEqual({ meFound: true, opponentFound: true })
    expect(parsed.stats.unknown).toBe(0)
    expect(parsed.stats.removed).toBe(0)
    const inferred = parsed.events.filter(e => e.certainty === 'inferred')
    expect(inferred.length).toBeGreaterThan(0)
    for (const event of inferred) {
      expect(event.inferredFrom).toBe('previous_line')
      expect(event.parentId).not.toBeNull()
    }
    expect(parsed.stats.observed + parsed.stats.inferred).toBe(parsed.events.length)
  })

  it('facts are observed in the clean game', () => {
    const { facts, stats, hiddenInformation } = parseGameLogV2(CLEAN_GAME, ME)
    expect(facts.firstOrSecond).toEqual({ value: 'second', certainty: 'observed', rule: null })
    expect(facts.result).toEqual({ value: 'win', certainty: 'observed', rule: null })
    expect(facts.turnCount).toEqual({ value: 6, certainty: 'observed', rule: null })
    expect(facts.prizesTakenMe).toEqual({ value: 6, certainty: 'observed', rule: null })
    expect(facts.prizesTakenOpponent).toEqual({ value: 1, certainty: 'observed', rule: null })
    expect(facts.endReason).toEqual({ value: 'prizes', certainty: 'inferred', rule: 'six_prizes' })
    expect(facts.openingHand).toEqual({
      value: ['Testmon', 'Testmon', 'Probe Energy', 'Probe Energy', "Tester's Plan", 'Othermon', 'Probe Energy'],
      certainty: 'observed',
      rule: null,
    })
    expect(facts.mulligansMe.value).toBe(0)
    expect(stats.truncated).toBe(false)
    expect(hiddenInformation).not.toContain('my_unrevealed_prizes')
  })

  it('conceded game: endReason concession observed, result observed', () => {
    const { facts, events, stats } = parseGameLogV2(CONCEDED_GAME, ME)
    expect(facts.endReason).toEqual({ value: 'concession', certainty: 'observed', rule: null })
    expect(facts.result).toEqual({ value: 'win', certainty: 'observed', rule: null })
    expect(facts.firstOrSecond).toEqual({ value: 'first', certainty: 'observed', rule: null })
    expect(stats.truncated).toBe(false)
    const tail = events.slice(-2)
    expect(tail.map(e => e.text)).toEqual(['Opponent conceded.', 'Player wins.'])
    expect(tail.map(e => e.certainty)).toEqual(['observed', 'observed'])
    expect(tail.map(e => e.actor)).toEqual(['opponent', 'me'])
  })

  it('truncated game: result unknown, stats.truncated true, never inferred as a loss', () => {
    const { facts, stats, events, hiddenInformation } = parseGameLogV2(TRUNCATED_GAME, ME)
    expect(facts.result).toEqual({ value: null, certainty: 'unknown', rule: null })
    expect(facts.endReason.value).toBeNull()
    expect(stats.truncated).toBe(true)
    expect(facts.prizesTakenOpponent.rule).toBe('lower_bound')
    expect(events.at(-1)?.certainty).toBe('unknown')
    expect(hiddenInformation).toContain('my_unrevealed_prizes')
  })

  it('six prizes without a result line: result inferred with rule six_prizes', () => {
    const noResult = CLEAN_GAME.replace(/\n.* wins\.$/, '')
    expect(noResult).not.toContain('wins.')
    const { facts, stats } = parseGameLogV2(noResult, ME)
    expect(facts.result).toEqual({ value: 'win', certainty: 'inferred', rule: 'six_prizes' })
    expect(stats.truncated).toBe(true)
    const lost = withNames(CLEAN_TEMPLATE_TEXT, OPPONENT, ME).replace(/\n.* wins\.$/, '')
    expect(parseGameLogV2(lost, ME).facts.result).toEqual({ value: 'loss', certainty: 'inferred', rule: 'six_prizes' })
  })

  it('both sides at six prizes without a result stays unknown', () => {
    const log = [
      'player-01 drew 7 cards for the opening hand.',
      'player-02 drew 7 cards for the opening hand.',
      "player-01's Turn",
      'player-01 took 6 Prize cards.',
      'player-02 took 6 Prize cards.',
    ].join('\n')
    expect(parseGameLogV2(log, ME).facts.result.value).toBeNull()
  })

  it('first or second is inferred from the owner of turn 1 when the choice line is missing', () => {
    const noChoice = CLEAN_GAME.replace(/^.*decided to go second\.\n/m, '')
    const { facts } = parseGameLogV2(noChoice, ME)
    expect(facts.firstOrSecond).toEqual({ value: 'second', certainty: 'inferred', rule: 'first_turn_owner' })
    const noTurns = ['player-01 drew 7 cards for the opening hand.', 'player-02 drew 7 cards for the opening hand.'].join('\n')
    expect(parseGameLogV2(noTurns, ME).facts.firstOrSecond.certainty).toBe('unknown')
  })

  it('the opponent choosing flips the first or second fact', () => {
    const log = withNames(CLEAN_TEMPLATE_TEXT, ME, OPPONENT).replace(
      /player-01 won the coin toss\.\nplayer-01 decided to go second\./,
      'player-02 won the coin toss.\nplayer-02 decided to go second.',
    )
    expect(parseGameLogV2(log, ME).facts.firstOrSecond).toEqual({ value: 'first', certainty: 'observed', rule: null })
  })

  it('mangled turn header: events after it are attributed by turn owner as inferred, not observed', () => {
    const { events } = parseGameLogV2(MANGLED_GAME, ME)
    const header = events.find(e => e.type === 'turn_start' && e.certainty === 'inferred')
    expect(header).toBeDefined()
    expect(header?.inferredFrom).toBe('repair')
    expect(header?.actor).toBe('me')
    expect(header?.text).toBe("Player's Turn")
    const attach = events.find(e => e.type === 'attach' && e.turn === header?.turn)
    expect(attach).toMatchObject({ actor: 'me', certainty: 'inferred', inferredFrom: 'turn_owner', turnPlayer: 'me' })
    expect(attach?.text).toBe('Player attached Probe Energy to Testmon in the Active Spot.')
    expect(attach?.cards).toEqual(['Probe Energy', 'Testmon'])
    const draw = events.find(e => e.type === 'draw' && e.turn === header?.turn)
    expect(draw?.certainty).toBe('observed')
  })

  it('a repaired header counts as a turn but makes the count inferred', () => {
    const { facts } = parseGameLogV2(MANGLED_GAME, ME)
    expect(facts.turnCount.certainty).toBe('inferred')
    expect(facts.turnCount.rule).toContain('includes_repaired_header')
    expect(facts.turnCount.value).toBe(3)
  })

  it('garbage line is unknown and kept only when leak-free', () => {
    const { events, stats } = parseGameLogV2(MANGLED_GAME, ME)
    const garbage = events.find(e => e.text.includes('garbled linezzz'))
    expect(garbage).toMatchObject({ type: 'other', actor: 'unknown', certainty: 'unknown', cards: [], inferredFrom: null })
    const eaten = events.find(e => e.text.includes('Mttached'))
    expect(eaten).toMatchObject({ type: 'other', certainty: 'unknown' })
    const glued = events.filter(e => e.text === '[line removed]')
    expect(glued.length).toBeGreaterThanOrEqual(2)
    for (const event of glued) expect(event.certainty).toBe('unknown')
    expect(stats.removed).toBe(glued.length)
    expect(stats.unknown).toBeGreaterThanOrEqual(4)
  })

  it('a recognized line whose text keeps a name fragment is classified but its text removed', () => {
    const log = [
      'player-01 drew 7 cards for the opening hand.',
      'player-02 drew 7 cards for the opening hand.',
      "player-01's Turn",
      'player-01 played Testlayer-02mon to the Bench.',
    ].join('\n')
    const play = parseGameLogV2(log, ME).events.at(-1)
    expect(play).toMatchObject({ type: 'play_pokemon', actor: 'me', certainty: 'observed', text: '[line removed]', cards: [] })
  })

  it('glued lines are repaired: the known prefix is kept and the rest is its own event', () => {
    const { events } = parseGameLogV2(SAMPLE_GAME_LOG, 'PlayerOne')
    const evolve = events.find(e => e.certainty === 'inferred' && e.inferredFrom === 'repair' && e.type === 'evolve')
    expect(evolve?.text).toBe("Player evolved N's Zorua to N's Zoroark ex on the Bench.")
    expect(evolve?.cards).toEqual(["N's Zorua", "N's Zoroark ex"])
    const rest = events[events.indexOf(evolve!) + 1]
    expect(rest).toMatchObject({ type: 'use', certainty: 'inferred', inferredFrom: 'repair' })
    expect(rest.text).toBe("Player's N's Zoroark ex used Trade.")
  })

  it('a passive discard line keeps its literal text and passes the leak check', () => {
    const { events } = parseGameLogV2(CLEAN_GAME, ME)
    const discard = events.find(e => e.type === 'discard' && e.actor === 'opponent' && e.parentId !== null)
    expect(discard?.text).toBe("2 cards were discarded from Opponent's Othermon.\n• Probe Energy, Probe Energy")
    expect(discard).toMatchObject({ certainty: 'observed', count: 2, cards: ['Othermon', 'Probe Energy', 'Probe Energy'] })
  })

  it('card possessives need the printed card names to pass the shared check', () => {
    const { events } = parseGameLogV2(CLEAN_GAME, ME)
    const plan = events.find(e => e.cards.includes("Tester's Plan") && e.type === 'play_trainer')
    expect(plan).toBeDefined()
    expect(findActorLeaks([plan?.text ?? ''], { cardNames: plan?.cards })).toEqual([])
    expect(findActorLeaks([plan?.text ?? ''])).toEqual([0])
  })

  it('bullet cards join the previous event', () => {
    const { events } = parseGameLogV2(CLEAN_GAME, ME)
    const drawn = events.find(e => e.text.startsWith('7 drawn cards.') && e.cards.length > 0)
    expect(drawn?.cards).toHaveLength(7)
    expect(drawn?.text).toBe("7 drawn cards.\n• Testmon, Testmon, Probe Energy, Probe Energy, Tester's Plan, Othermon, Probe Energy")
    expect(events.some(e => e.text.startsWith('•'))).toBe(false)
  })

  it('sub-lines carry parentId', () => {
    const { events } = parseGameLogV2(CLEAN_GAME, ME)
    const playPlan = events.find(e => e.type === 'play_trainer' && e.actor === 'opponent')
    expect(playPlan?.parentId).toBeNull()
    const sub = events.filter(e => e.parentId === playPlan?.id)
    expect(sub.map(e => e.type)).toEqual(['draw', 'shuffle'])
    expect(sub[0]).toMatchObject({ actor: 'opponent', certainty: 'observed', count: 2 })
    const first = events[0]
    expect(first.parentId).toBeNull()
    for (const event of events) {
      if (event.parentId !== null) {
        const parent = events.find(e => e.id === event.parentId)
        expect(parent?.parentId).toBeNull()
      }
    }
  })

  it('event ids are e1, e2, ... and turns follow the headers', () => {
    const { events } = parseGameLogV2(CLEAN_GAME, ME)
    events.forEach((event, i) => expect(event.id).toBe(`e${i + 1}`))
    expect(events[0]).toMatchObject({ turn: 0, turnPlayer: 'unknown' })
    const headers = events.filter(e => e.type === 'turn_start')
    expect(headers.map(e => e.turn)).toEqual([1, 2, 3, 4, 5, 6])
    expect(headers.map(e => e.turnPlayer)).toEqual(['opponent', 'me', 'opponent', 'me', 'opponent', 'me'])
    expect(headers.every(e => e.certainty === 'observed' && e.actor === e.turnPlayer)).toBe(true)
  })

  it('opponent draws carry no card names', () => {
    const { events } = parseGameLogV2(CLEAN_GAME, ME)
    const draws = events.filter(e => e.type === 'draw' && e.actor === 'opponent')
    expect(draws.length).toBeGreaterThan(0)
    for (const draw of draws) expect(draw.cards).toHaveLength(0)
    const mine = events.find(e => e.type === 'draw' && e.actor === 'me' && e.text.includes('Testmon ex'))
    expect(mine?.cards).toEqual(['Testmon ex'])
  })

  it('classifies the main event kinds', () => {
    const { events } = parseGameLogV2(CLEAN_GAME, ME)
    const types = new Set(events.map(e => e.type))
    for (const type of [
      'coin',
      'opening_hand',
      'turn_start',
      'draw',
      'play_pokemon',
      'play_trainer',
      'attach',
      'evolve',
      'use',
      'retreat',
      'switch',
      'damage',
      'knockout',
      'prize',
      'discard',
      'shuffle',
      'to_hand',
      'turn_end',
      'result',
      'other',
    ] as const) {
      expect(types.has(type)).toBe(true)
    }
    const attack = events.find(e => e.type === 'use' && e.text.includes('240 damage'))
    expect(attack).toMatchObject({ actor: 'me', count: 240, cards: ['Testmon ex', 'Othermon ex'] })
    const prize = events.find(e => e.type === 'prize' && e.count === 3)
    expect(prize?.actor).toBe('me')
  })

  it('hiddenInformation always includes opponent_hand', () => {
    for (const log of [CLEAN_GAME, CONCEDED_GAME, TRUNCATED_GAME, MANGLED_GAME, '']) {
      const { hiddenInformation } = parseGameLogV2(log, ME)
      for (const required of ['opponent_hand', 'opponent_prizes', 'opponent_deck_list', 'deck_order'] as const) {
        expect(hiddenInformation).toContain(required)
      }
    }
    expect(parseGameLogV2(TRUNCATED_GAME, ME).hiddenInformation).toContain('my_unrevealed_prizes')
  })

  it('more than MAX_LOG_EVENTS lines are cut and flagged', () => {
    const filler = Array.from({ length: MAX_LOG_EVENTS + 200 }, () => 'player-01 drew a card.')
    const log = [
      'player-01 drew 7 cards for the opening hand.',
      'player-02 drew 7 cards for the opening hand.',
      "player-01's Turn",
      ...filler,
      'player-01 wins.',
    ].join('\n')
    const parsed = parseGameLogV2(log, ME)
    expect(parsed.events).toHaveLength(MAX_LOG_EVENTS)
    expect(parsed.stats.truncated).toBe(true)
    expect(parsed.warnings.some(w => w.includes(String(MAX_LOG_EVENTS)))).toBe(true)
    expect(parsed.facts.result.value).toBeNull()
    expect(parsed.stats.lines).toBe(filler.length + 4)
  })

  it('event text is cut at MAX_EVENT_TEXT_CHARS', () => {
    const long = 'x'.repeat(500)
    const log = [
      'player-01 drew 7 cards for the opening hand.',
      'player-02 drew 7 cards for the opening hand.',
      `Totally unrecognized ${long}`,
    ].join('\n')
    const last = parseGameLogV2(log, ME).events.at(-1)
    expect(last?.text.length).toBe(MAX_EVENT_TEXT_CHARS)
    expect(last?.text.endsWith('…')).toBe(true)
  })

  it('empty input returns zero events without throwing', () => {
    for (const input of ['', '   \n\n  ']) {
      const parsed = parseGameLogV2(input, ME)
      expect(parsed.events).toEqual([])
      expect(parsed.players.meFound).toBe(false)
      expect(parsed.stats).toMatchObject({ lines: 0, observed: 0, inferred: 0, unknown: 0, removed: 0, truncated: true })
      expect(parsed.facts.result.certainty).toBe('unknown')
      expect(parsed.warnings.length).toBeGreaterThan(0)
    }
  })

  it('a username that is not in the log yields no events and no names', () => {
    const parsed = parseGameLogV2(CLEAN_GAME, 'someone-else')
    expect(parsed.players.meFound).toBe(false)
    expect(parsed.events).toEqual([])
    expect(JSON.stringify(parsed)).not.toContain(ME)
    expect(parseGameLogV2(CLEAN_GAME, '   ').players.meFound).toBe(false)
  })

  it('matches the username case-insensitively', () => {
    expect(parseGameLogV2(CLEAN_GAME, 'PLAYER-01').players.meFound).toBe(true)
    expect(detectPlayerNames(CLEAN_GAME, ' Player-01 ')).toEqual({ me: ME, opponent: OPPONENT })
  })

  it('warnings never carry a name', () => {
    for (const log of [CLEAN_GAME, TRUNCATED_GAME, MANGLED_GAME]) {
      expect(JSON.stringify(parseGameLogV2(log, ME).warnings).toLowerCase()).not.toContain('player-0')
    }
    expect(JSON.stringify(parseGameLogV2(CLEAN_GAME, 'nobody').warnings)).not.toContain('player-0')
  })

  it('agrees with parser v1 on the sample log', () => {
    const v1 = parseGameLog(SAMPLE_GAME_LOG, 'PlayerOne')
    const v2 = parseGameLogV2(SAMPLE_GAME_LOG, 'PlayerOne')
    expect(v2.facts.result.value).toBe(v1.result)
    expect(v2.facts.firstOrSecond.value).toBe(v1.firstOrSecond)
    expect(v2.facts.prizesTakenMe.value).toBe(v1.prizesTaken.me)
    expect(v2.facts.prizesTakenOpponent.value).toBe(v1.prizesTaken.opponent)
    expect(v2.facts.openingHand.value).toEqual(v1.openingHand)
    expect(v2.facts.endReason).toEqual({ value: 'concession', certainty: 'observed', rule: null })
    // v1 counts only readable headers: the same ones are observed in v2, and the mangled one is inferred.
    const observedHeaders = v2.events.filter(e => e.type === 'turn_start' && e.certainty === 'observed')
    expect(observedHeaders).toHaveLength(v1.turnCount)
    expect(v2.facts.turnCount).toMatchObject({ value: v1.turnCount + 1, certainty: 'inferred' })
  })

  it('sample log: mangled lines are explicit, never silently dropped', () => {
    const { events, stats } = parseGameLogV2(SAMPLE_GAME_LOG, 'PlayerOne')
    expect(stats.removed).toBe(0)
    expect(stats.unknown).toBe(4)
    expect(events.some(e => e.text.includes('Mttached') && e.certainty === 'unknown')).toBe(true)
    expect(events.some(e => e.text.includes('Pecharuntis') && e.certainty === 'unknown')).toBe(true)
    const nonEmpty = SAMPLE_GAME_LOG.split('\n').filter(l => l.trim() !== '').length
    expect(stats.lines).toBe(nonEmpty)
    expect(stats.observed + stats.inferred + stats.unknown).toBeGreaterThan(0)
  })

  it('does not reconstruct board state: no HP or attachment facts exist', () => {
    const { facts } = parseGameLogV2(CLEAN_GAME, ME)
    expect(Object.keys(facts).sort()).toEqual(
      [
        'endReason',
        'firstOrSecond',
        'mulligansMe',
        'mulligansOpponent',
        'openingHand',
        'prizesTakenMe',
        'prizesTakenOpponent',
        'result',
        'turnCount',
      ].sort(),
    )
  })

  it('counts mulligans per player', () => {
    const log = [
      'player-01 drew 7 cards for the opening hand.',
      'player-02 drew 7 cards for the opening hand.',
      'player-02 took a mulligan.',
      'player-02 took 2 mulligans.',
      "player-01's Turn",
    ].join('\n')
    const { facts, events } = parseGameLogV2(log, ME)
    expect(facts.mulligansOpponent).toMatchObject({ value: 2, certainty: 'observed' })
    expect(facts.mulligansMe.value).toBe(0)
    expect(events.filter(e => e.type === 'mulligan')).toHaveLength(2)
  })

  it('an unreadable actor with no turn owner yet is unknown, never guessed', () => {
    const log = [
      'player-01 drew 7 cards for the opening hand.',
      'player-02 drew 7 cards for the opening hand.',
      'zzz drew a card.',
    ].join('\n')
    const last = parseGameLogV2(log, ME).events.at(-1)
    expect(last).toMatchObject({ type: 'other', actor: 'unknown', certainty: 'unknown' })
  })

  it('a log without an opponent name keeps unknown lines out of the output', () => {
    const log = ['player-01 drew 7 cards for the opening hand.', "player-01's Turn", 'Rival1234 did something odd.'].join('\n')
    const parsed = parseGameLogV2(log, ME)
    expect(parsed.players).toEqual({ meFound: true, opponentFound: false })
    expect(parsed.warnings).toContain('Could not find the opponent in this log')
  })

  it('names with spaces, apostrophes, unicode and card names never leak and facts are unchanged', () => {
    const baseline = parseGameLogV2(CLEAN_GAME, ME)
    const pairs: [string, string][] = [
      ["Zed O'Neil", 'Ünal Çelik-Ørsted'],
      ['Testmon', 'Probe Energy'],
      ['山田 太郎', "Dr. Ash K's Dad"],
      ['a.b*c(d)', 'x+y?[z]'],
      ['Player', 'Opponent'],
      ['Opponent', 'Player'],
      ['🔥Flame🔥', 'Ashley'],
      ['Ash', 'Ashley'],
      ['12345', 'Chris'],
      ['x'.repeat(70), 'Ünal-Çelik'],
      ['مرحبا بك', "O'Brien-Smith Jr."],
    ]
    for (const [me, opponent] of pairs) {
      const log = withNames(CLEAN_TEMPLATE_TEXT, me, opponent)
      const parsed = parseGameLogV2(log, me)
      expect(parsed.players.meFound).toBe(true)
      for (const name of [me, opponent]) {
        if (['player', 'opponent'].includes(name.toLowerCase())) continue
        const json = JSON.stringify(parsed)
        if (name.length >= 6) expect(json.toLowerCase()).not.toContain(name.toLowerCase())
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        expect(new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu').test(json)).toBe(false)
      }
      expect(leaksOf(parsed.events)).toEqual([])
      expect(parsed.facts.result).toEqual(baseline.facts.result)
      expect(parsed.facts.firstOrSecond).toEqual(baseline.facts.firstOrSecond)
      expect(parsed.facts.prizesTakenMe.value).toBe(6)
      expect(parsed.facts.prizesTakenOpponent.value).toBe(1)
    }
  })

  it('a possessive of a hostile name still resolves the actor', () => {
    const log = withNames(CLEAN_TEMPLATE_TEXT, "Ash K's Dad", 'Rival Two')
    const { events } = parseGameLogV2(log, "ash k's dad")
    const attack = events.find(e => e.type === 'use' && e.actor === 'opponent')
    expect(attack).toMatchObject({ actor: 'opponent', certainty: 'observed' })
    expect(attack?.text.startsWith("Opponent's Othermon ex used")).toBe(true)
  })

  it('names that equal a card name never leave through card lists or text', () => {
    const log = withNames(CLEAN_TEMPLATE_TEXT, 'Othermon', 'Rival Two')
    const parsed = parseGameLogV2(log, 'Othermon')
    expect(JSON.stringify(parsed)).not.toContain('Othermon')
    expect(parsed.stats.unknown).toBe(0)
  })

  it('a name inside free-form text is aliased or the line removed', () => {
    const log = [
      'player-01 drew 7 cards for the opening hand.',
      'player-02 drew 7 cards for the opening hand.',
      "player-01's Turn",
      'Chat: gg player-02 nice game, from player-01',
      'Chat: see you at Player-02Cup',
      'Contact player-01@example.com please',
    ].join('\n')
    const json = JSON.stringify(parseGameLogV2(log, ME)).toLowerCase()
    expect(json).not.toContain('player-01')
    expect(json).not.toContain('player-02')
    expect(json).not.toContain('@example')
  })

  it('handles CRLF line endings and indentation', () => {
    const crlf = CLEAN_GAME.split('\n').join('\r\n')
    const a = parseGameLogV2(crlf, ME)
    const b = parseGameLogV2(CLEAN_GAME, ME)
    expect(a.events).toEqual(b.events)
    expect(a.facts).toEqual(b.facts)
  })

  it('a Turn # N prefix is accepted on headers and lines', () => {
    const log = [
      'player-01 drew 7 cards for the opening hand.',
      'player-02 drew 7 cards for the opening hand.',
      "Turn # 1 - player-01's Turn",
      'Turn # 1 - player-01 drew a card.',
    ].join('\n')
    const { events } = parseGameLogV2(log, ME)
    expect(events.map(e => e.text)).toEqual(['Player drew 7 cards for the opening hand.', 'Opponent drew 7 cards for the opening hand.', "Player's Turn", 'Player drew a card.'])
    expect(events[2]).toMatchObject({ type: 'turn_start', certainty: 'observed', turn: 1 })
  })

  it('a hostile single huge line is bounded and cheap', () => {
    const huge = `player-01 ${'attached '.repeat(50_000)}`
    const log = ['player-01 drew 7 cards for the opening hand.', 'player-02 drew 7 cards for the opening hand.', huge].join('\n')
    const started = Date.now()
    const parsed = parseGameLogV2(log, ME)
    expect(Date.now() - started).toBeLessThan(2000)
    expect(parsed.events.every(e => e.text.length <= MAX_EVENT_TEXT_CHARS)).toBe(true)
  })
})
