import { describe, it, expect } from 'vitest'
import { byteLength, findActorLeaks, findEmailLeaks } from '../../../shared/ai/anonymize.ts'
import { PLAYER_DIAGNOSIS_FIELDS, ReviewGameInputSchema } from '../../../shared/ai/gameInput.ts'
import { MAX_LOG_EVENTS } from '../../../shared/ai/limits.ts'
import type { DeckVersion, MatchLog, SeriesRow } from '../../types'
import { CLEAN_GAME, CLEAN_TEMPLATE_TEXT, ME, MANGLED_GAME, OPPONENT, withNames } from './__fixtures__/logs'
import { buildReviewInput, MAX_GAME_INPUT_BYTES } from './buildReviewInput'

function makeGame(overrides: Partial<MatchLog> = {}): MatchLog {
  return {
    id: 'game-1',
    seriesId: 'series-1',
    sessionId: 'session-secret-id',
    sessionDate: '2026-11-20',
    sessionType: 'league_cup',
    location: 'Fictional Game Store',
    myDeck: 'Testmon ex',
    myDeckVersion: 'v3',
    myDeckId: 'deck-1',
    myDeckVersionId: 'version-3',
    bestOf: 3,
    opponentDeck: 'Othermon',
    opponentArchetypeId: 'othermon',
    opponentDeckConfidence: 'likely',
    result: 'win',
    firstOrSecond: 'second',
    setupQuality: 4,
    brickLevel: 'none',
    primaryCause: 'none',
    format: 'standard',
    gameNumber: 2,
    gameLog: CLEAN_GAME,
    createdAt: '2026-11-20T10:00:00.000Z',
    ...overrides,
  }
}

function makeSeries(overrides: Partial<SeriesRow> = {}): SeriesRow {
  return {
    id: 'series-1',
    sessionId: 'session-secret-id',
    myDeckId: 'deck-1',
    myDeckVersionId: 'version-3',
    bestOf: 3,
    verification: 'verified',
    end: 'decided',
    testingPlanId: 'plan-1',
    context: {
      sessionId: 'session-secret-id',
      sessionDate: '2026-11-20',
      sessionType: 'league_cup',
      location: 'Fictional Game Store',
      myDeck: 'Testmon ex',
      myDeckVersion: 'v3',
      opponentDeck: 'Othermon',
      opponentDeckConfidence: 'likely',
      primaryCause: 'none',
    },
    note: 'series note',
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-11-20T10:00:00.000Z',
    ...overrides,
  }
}

function makeVersion(): DeckVersion {
  return {
    id: 'version-3',
    deckId: 'deck-1',
    versionLabel: 'v3',
    createdAt: '2026-11-01T10:00:00.000Z',
    deckCards: [
      { pokewalletId: 'pw-1', name: 'Testmon', setCode: 'TST', setName: 'Test Set', cardNumber: '12', quantity: 3 },
      { pokewalletId: 'pw-2', name: 'Probe Energy', setCode: 'TST', setName: 'Test Set', cardNumber: '90', quantity: 12 },
    ],
  }
}

const base = (overrides: Partial<Parameters<typeof buildReviewInput>[0]> = {}) => ({
  game: makeGame(),
  seriesRow: makeSeries(),
  deckVersion: makeVersion(),
  myArchetypeId: 'testmon-ex',
  username: ME,
  knownCardNames: ["Tester's Plan"],
  ...overrides,
})

function ok(result: ReturnType<typeof buildReviewInput>) {
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}`)
  return result.input
}

describe('buildReviewInput', () => {
  it('valid input passes ReviewGameInputSchema', () => {
    const input = ok(buildReviewInput(base()))
    expect(ReviewGameInputSchema.safeParse(input).success).toBe(true)
    expect(input.parserVersion).toBe(2)
    expect(input.context).toMatchObject({
      gameId: 'game-1',
      seriesId: 'series-1',
      gameNumber: 2,
      bestOf: 3,
      sessionType: 'league_cup',
      date: '2026-11-20',
      format: 'standard',
      myDeck: { deckId: 'deck-1', deckVersionId: 'version-3', archetypeId: 'testmon-ex', name: 'Testmon ex', versionLabel: 'v3' },
      opponent: { archetypeId: 'othermon', name: 'Othermon', confidence: 'likely' },
      testingPlanId: 'plan-1',
    })
    expect(input.events.length).toBeGreaterThan(0)
    expect(findActorLeaks(input.events.flatMap(e => e.text.split('\n')), { cardNames: input.events.flatMap(e => e.cards) })).toEqual([])
    expect(findEmailLeaks(input)).toEqual([])
  })

  it('never includes player diagnosis fields, location or notes', () => {
    const marked = Object.fromEntries(PLAYER_DIAGNOSIS_FIELDS.map(field => [field, 'ZZ-DIAG']))
    const game = { ...makeGame(), ...marked, location: 'ZZ-LOC' } as unknown as MatchLog
    const series = makeSeries({
      note: 'ZZ-NOTE',
      context: { ...makeSeries().context, location: 'ZZ-LOC', primaryCause: 'ZZ-DIAG' },
    })
    const json = JSON.stringify(ok(buildReviewInput(base({ game, seriesRow: series }))))
    for (const marker of ['ZZ-DIAG', 'ZZ-LOC', 'ZZ-NOTE', 'session-secret-id', 'Fictional Game Store']) {
      expect(json).not.toContain(marker)
    }
    for (const field of PLAYER_DIAGNOSIS_FIELDS) expect(json).not.toContain(`"${field}"`)
  })

  it('no log → no_log', () => {
    expect(buildReviewInput(base({ game: makeGame({ gameLog: undefined }) }))).toEqual({ ok: false, reason: 'no_log' })
    expect(buildReviewInput(base({ game: makeGame({ gameLog: '  \n ' }) }))).toEqual({ ok: false, reason: 'no_log' })
  })

  it('blank username → username_missing', () => {
    expect(buildReviewInput(base({ username: '   ' }))).toEqual({ ok: false, reason: 'username_missing' })
    expect(buildReviewInput(base({ username: '' }))).toEqual({ ok: false, reason: 'username_missing' })
  })

  it('username not in the log → username_not_in_log', () => {
    expect(buildReviewInput(base({ username: 'someone-else' }))).toEqual({ ok: false, reason: 'username_not_in_log' })
  })

  it('a log with only the two opening hands is refused: the opponent owns no turn header', () => {
    const lines = ['player-01 drew 7 cards for the opening hand.', 'player-02 drew 7 cards for the opening hand.']
    const result = buildReviewInput(base({ game: makeGame({ gameLog: lines.join('\n') }) }))
    expect(result).toEqual({ ok: false, reason: 'opponent_not_found' })
  })

  it('opponent label containing the opponent\'s name is scrubbed', () => {
    const game = makeGame({ opponentDeck: "player-02's Othermon", myDeck: 'player-01 Testmon', myDeckVersion: 'player-01 v3' })
    const input = ok(buildReviewInput(base({ game })))
    expect(input.context.opponent.name).toBe('[name] Othermon')
    expect(input.context.myDeck.name).toBe('[name] Testmon')
    expect(input.context.myDeck.versionLabel).toBe('[name] v3')
    const json = JSON.stringify(input).toLowerCase()
    expect(json).not.toContain('player-01')
    expect(json).not.toContain('player-02')
  })

  it('the typed username is scrubbed even when the log spells it differently', () => {
    const game = makeGame({ opponentDeck: 'PLAYER-01 special' })
    const input = ok(buildReviewInput(base({ game, username: 'Player-01' })))
    expect(input.context.opponent.name).toBe('[name] special')
  })

  it('deck list comes from the version\'s cards; absent list gives []', () => {
    const input = ok(buildReviewInput(base()))
    expect(input.deckList).toEqual([
      { name: 'Testmon', setCode: 'TST', number: '12', quantity: 3 },
      { name: 'Probe Energy', setCode: 'TST', number: '90', quantity: 12 },
    ])
    expect(ok(buildReviewInput(base({ deckVersion: null }))).deckList).toEqual([])
    const noCards: DeckVersion = { ...makeVersion(), deckCards: undefined }
    expect(ok(buildReviewInput(base({ deckVersion: noCards }))).deckList).toEqual([])
  })

  it('deck list entries are bounded to the schema', () => {
    const many: DeckVersion = {
      ...makeVersion(),
      deckCards: Array.from({ length: 80 }, (_, i) => ({
        pokewalletId: `pw-${i}`,
        name: `Card ${i}`,
        setCode: 'LONG-SET-CODE',
        setName: 'Set',
        cardNumber: '123456789012',
        quantity: 99,
      })),
    }
    const input = ok(buildReviewInput(base({ deckVersion: many })))
    expect(input.deckList).toHaveLength(60)
    expect(input.deckList[0]).toEqual({ name: 'Card 0', setCode: 'LONG-SET-C', number: '1234567890', quantity: 60 })
  })

  it('recorded result may differ from the parsed fact and both are kept', () => {
    const input = ok(buildReviewInput(base({ game: makeGame({ result: 'loss', firstOrSecond: 'first' }) })))
    expect(input.context.recorded).toEqual({ result: 'loss', firstOrSecond: 'first' })
    expect(input.facts.result.value).toBe('win')
    expect(input.facts.firstOrSecond.value).toBe('second')
  })

  it('works without a series row or deck version, falling back to the game', () => {
    const input = ok(buildReviewInput(base({ seriesRow: null, deckVersion: null })))
    expect(input.context.seriesId).toBe('series-1')
    expect(input.context.testingPlanId).toBeNull()
    const legacy = makeGame({ seriesId: undefined, bestOf: undefined, gameNumber: undefined, format: undefined })
    const fallback = ok(buildReviewInput(base({ game: legacy, seriesRow: null, deckVersion: null })))
    expect(fallback.context).toMatchObject({ seriesId: 'game-1', bestOf: null, gameNumber: null, format: null })
  })

  it('a null archetype stays null', () => {
    expect(ok(buildReviewInput(base({ myArchetypeId: null }))).context.myDeck.archetypeId).toBeNull()
  })

  it('a custom archetype id built from a player name becomes null', () => {
    const game = makeGame({ opponentArchetypeId: 'custom-player-02-lugia' })
    const input = ok(buildReviewInput(base({ game, myArchetypeId: 'custom-player-01-testmon' })))
    expect(input.context.opponent.archetypeId).toBeNull()
    expect(input.context.myDeck.archetypeId).toBeNull()
    const json = JSON.stringify(input).toLowerCase()
    expect(json).not.toContain('player-02')
    expect(json).not.toContain('player-01')
  })

  it('a custom archetype id holding a two-word name joined by hyphens becomes null', () => {
    const log = withNames(CLEAN_TEMPLATE_TEXT, ME, 'Rival Seven')
    const game = makeGame({ gameLog: log, opponentArchetypeId: 'custom-rival-seven-lugia' })
    const input = ok(buildReviewInput(base({ game })))
    expect(input.context.opponent.archetypeId).toBeNull()
    expect(JSON.stringify(input).toLowerCase()).not.toContain('rival')
  })

  it('a custom archetype id without a name and a catalog id are kept', () => {
    const game = makeGame({ opponentArchetypeId: 'custom-lugia-box' })
    const input = ok(buildReviewInput(base({ game })))
    expect(input.context.opponent.archetypeId).toBe('custom-lugia-box')
    expect(input.context.myDeck.archetypeId).toBe('testmon-ex')
  })

  it('a log in the hostile-name format still builds and leaks nothing', () => {
    const log = withNames(CLEAN_TEMPLATE_TEXT, "Zedd O'Neil", 'Ünal Çelik')
    const game = makeGame({ gameLog: log, opponentDeck: "Ünal Çelik's Othermon" })
    const input = ok(buildReviewInput(base({ game, username: "zedd o'neil" })))
    const json = JSON.stringify(input).toLowerCase()
    expect(json).not.toContain("zedd o'neil")
    expect(json).not.toContain('ünal')
    expect(input.context.opponent.name).toBe('[name] Othermon')
  })

  it('a username equal to a card name fails closed', () => {
    const log = withNames(CLEAN_TEMPLATE_TEXT, 'Testmon', 'Rival Two')
    const result = buildReviewInput(base({ game: makeGame({ gameLog: log }), username: 'testmon' }))
    expect(result).toEqual({ ok: false, reason: 'name_conflicts_with_log_words' })
  })

  it('exposes the real names it replaced as device-only data, never inside the input', () => {
    const result = buildReviewInput(base({ username: 'PLAYER-01' }))
    if (!result.ok) throw new Error('expected ok')
    expect(result.deviceOnlyNames).toEqual(expect.arrayContaining([ME, OPPONENT, 'PLAYER-01']))
    const json = JSON.stringify(result.input).toLowerCase()
    for (const name of result.deviceOnlyNames) expect(json).not.toContain(name.toLowerCase())
  })

  it('device-only names also include other actor tokens found in a mangled log', () => {
    const result = buildReviewInput(base({ game: makeGame({ gameLog: MANGLED_GAME }) }))
    if (!result.ok) throw new Error('expected ok')
    expect(result.deviceOnlyNames).toEqual(expect.arrayContaining([ME, OPPONENT, 'player-0']))
  })

  it('a mangled log builds with explicit unknowns and no raw name', () => {
    const input = ok(buildReviewInput(base({ game: makeGame({ gameLog: MANGLED_GAME }) })))
    const json = JSON.stringify(input).toLowerCase()
    expect(json).not.toContain('player-01')
    expect(json).not.toContain('player-02')
    expect(input.stats.unknown).toBeGreaterThan(0)
  })

  it('a log over the event bound is cut, flagged and kept under the byte budget', () => {
    const filler = Array.from({ length: MAX_LOG_EVENTS + 50 }, () => 'player-01 drew a card.')
    const log = [
      'player-01 drew 7 cards for the opening hand.',
      'player-02 drew 7 cards for the opening hand.',
      "player-01's Turn",
      "player-02's Turn",
      ...filler,
    ].join('\n')
    const input = ok(buildReviewInput(base({ game: makeGame({ gameLog: log }) })))
    expect(input.events.length).toBeLessThanOrEqual(MAX_LOG_EVENTS)
    expect(input.stats.truncated).toBe(true)
    expect(byteLength(input)).toBeLessThanOrEqual(MAX_GAME_INPUT_BYTES)
  })

  it('over the byte budget, unreadable-line events are dropped first and counted', () => {
    const noise = Array.from({ length: 1400 }, (_, i) => `%%unreadable line ${i} ${'x'.repeat(300)}`)
    const lines = [
      'player-01 drew 7 cards for the opening hand.',
      'player-02 drew 7 cards for the opening hand.',
      "player-01's Turn",
      "player-02's Turn",
      ...noise,
      'player-01 drew a card.',
      'player-01 wins.',
    ]
    const built = buildReviewInput(base({ game: makeGame({ gameLog: lines.join('\n') }) }))
    if (!built.ok) throw new Error(`expected ok, got ${built.reason}`)
    const input = built.input
    expect(byteLength(input)).toBeLessThanOrEqual(MAX_GAME_INPUT_BYTES)
    expect(built.droppedForSize ?? 0).toBeGreaterThan(0)
    expect(input.stats.removed).toBe(0)
    expect(input.stats.truncated).toBe(true)
    expect(input.facts.turnCount.certainty).toBe('inferred')
    expect(input.facts.prizesTakenMe.rule).toContain('events_dropped')
    expect(input.events.some(e => e.type === 'result')).toBe(true)
    expect(input.events.some(e => e.type === 'draw')).toBe(true)
    const ids = new Set(input.events.map(e => e.id))
    for (const event of input.events) if (event.parentId !== null) expect(ids.has(event.parentId)).toBe(true)
  })

  it('an unusable date is an invalid game, not a leak', () => {
    const result = buildReviewInput(base({ game: makeGame({ sessionDate: 'yesterday' }) }))
    expect(result).toEqual({ ok: false, reason: 'invalid_game' })
  })

  it('an e-mail address in an event is caught by the final guard', () => {
    const log = withNames(CLEAN_TEMPLATE_TEXT, ME, OPPONENT) + '\nreach me at someone@example.com'
    const result = buildReviewInput(base({ game: makeGame({ gameLog: log }) }))
    expect(result.ok).toBe(true)
    if (result.ok) expect(JSON.stringify(result.input)).not.toContain('@example.com')
  })

  it('does not mutate its arguments', () => {
    const args = base()
    const before = JSON.stringify(args)
    buildReviewInput(args)
    expect(JSON.stringify(args)).toBe(before)
  })
})
