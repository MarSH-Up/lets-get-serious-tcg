import { describe, it, expect } from 'vitest'
import { MAX_PRELOADED_CARDS } from '../../shared/ai/limits.ts'
import { toolResultSchema } from '../../shared/ai/tools.ts'
import type { LogEvent, ReviewGameInput } from '../../shared/ai/gameInput.ts'
import { answerCard, cardToolResult, EMPTY_CARD_SOURCE, preloadCards } from './cardKnowledge.ts'
import { fixtureCardSource } from './testing/cardFixture.ts'

const NOW = '2026-11-29T10:00:00.000Z'
const unknownFact = { value: null, certainty: 'unknown', rule: null } as const

function event(i: number, cards: string[]): LogEvent {
  return {
    id: `e${i}`,
    parentId: null,
    turn: 1,
    turnPlayer: 'me',
    actor: 'me',
    type: 'play_pokemon',
    cards,
    count: null,
    text: `Player played ${cards.join(', ')}.`,
    certainty: 'observed',
    inferredFrom: null,
  }
}

function game(deckList: ReviewGameInput['deckList'], events: LogEvent[]): ReviewGameInput {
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
      myDeck: { deckId: 'd1', deckVersionId: 'dv1', archetypeId: null, name: 'Testmon', versionLabel: 'v1' },
      opponent: { archetypeId: null, name: 'Other', confidence: 'likely' },
      testingPlanId: null,
      recorded: { result: 'loss', firstOrSecond: 'second' },
    },
    deckList,
    events,
    facts: {
      firstOrSecond: unknownFact,
      result: unknownFact,
      endReason: unknownFact,
      turnCount: unknownFact,
      prizesTakenMe: unknownFact,
      prizesTakenOpponent: unknownFact,
      openingHand: unknownFact,
      mulligansMe: unknownFact,
      mulligansOpponent: unknownFact,
    },
    hiddenInformation: ['opponent_hand'],
    stats: { lines: 1, observed: 1, inferred: 0, unknown: 0, removed: 0, truncated: false },
  }
}

describe('card knowledge adapter', () => {
  const source = fixtureCardSource()

  it('key lookup returns the exact print', () => {
    const answer = answerCard(source, { name: 'Testmon', setCode: 'TSU', number: '004' })
    expect(answer.status).toBe('found')
    expect(answer.cards.map(c => c.key)).toEqual(['TSU|4'])
    expect(answer.query).toEqual({ name: 'Testmon', setCode: 'TSU', number: '004' })
    expect(answer.limitation).toBeNull()
  })

  it('name with two different texts is ambiguous with both variants', () => {
    const answer = answerCard(source, { name: 'testmon', setCode: null, number: null })
    expect(answer.status).toBe('ambiguous')
    expect(answer.cards.map(c => c.key).sort()).toEqual(['TST|1', 'TSU|4'])
    expect(answer.limitation).toMatch(/2 cards/)
  })

  it('a key miss falls back to the name and keeps both limitations', () => {
    const answer = answerCard(source, { name: 'Probe Energy', setCode: 'TST', number: '99' })
    // The exact print is not in the data: the name match is shown, but never as a clean found (coverage 0 of 1).
    expect(answer.status).toBe('ambiguous')
    expect(answer.cards.map(c => c.key)).toEqual(['TST|9'])
    expect(answer.limitation).toContain('TST|99')
    expect(answer.limitation).toContain('may be a different print')
    expect(cardToolResult(answer, source, NOW)).toMatchObject({ coverage: { numerator: 0, denominator: 1 } })

    const both = answerCard(source, { name: 'Testmon', setCode: 'XXX', number: '1' })
    expect(both.status).toBe('ambiguous')
    expect(both.limitation).toContain('XXX|1')
    expect(both.limitation).toContain('2 cards')
  })

  it('a key whose card has another name is ambiguous, not found', () => {
    const answer = answerCard(source, { name: 'Testmon', setCode: 'TST', number: '9' })
    expect(answer.status).toBe('ambiguous')
    expect(answer.cards.map(c => c.key)).toEqual(['TST|9'])
    expect(answer.limitation).toContain('Probe Energy')
  })

  it('preloadCards keeps every distinct print of the deck list and resolves event names through the name lookup', () => {
    const twoPrints = [
      { name: 'Testmon', setCode: 'TST', number: '1', quantity: 2 },
      { name: 'Testmon', setCode: 'TSU', number: '4', quantity: 2 },
      { name: 'Testmon', setCode: 'tst', number: '01', quantity: 1 },
    ]
    const answers = preloadCards(source, game(twoPrints, [event(1, ['Testmon'])]))
    expect(answers.map(a => a.cards.map(c => c.key))).toEqual([['TST|1'], ['TSU|4'], ['TST|1', 'TSU|4']])
    expect(answers[2].status).toBe('ambiguous')
    expect(answers[2].limitation).toContain('2 cards')

    const onePrint = preloadCards(source, game([twoPrints[0]], [event(1, ['Testmon'])]))
    expect(onePrint.map(a => a.status)).toEqual(['found'])
  })

  it('unknown name is missing with a limitation sentence', () => {
    const answer = answerCard(source, { name: 'Nonexistmon', setCode: null, number: null })
    expect(answer.status).toBe('missing')
    expect(answer.cards).toEqual([])
    expect(answer.limitation).toMatch(/^[A-Z].*\.$/)
  })

  it('empty source marks everything missing', () => {
    expect(EMPTY_CARD_SOURCE.dataVersion).toBe('none')
    expect(EMPTY_CARD_SOURCE.artifactNotes).toEqual([])
    for (const query of [
      { name: 'Testmon', setCode: 'TST', number: '1' },
      { name: 'Testmon', setCode: null, number: null },
    ]) {
      const answer = answerCard(EMPTY_CARD_SOURCE, query)
      expect(answer.status).toBe('missing')
      expect(answer.cards).toEqual([])
      expect(answer.limitation).toBe('Card data is not available on the server')
    }
    const coverage = EMPTY_CARD_SOURCE.deckCoverage([{ count: 4, set: 'TST', number: '1', name: 'Testmon' }])
    expect(coverage.lines).toEqual({ total: 1, resolved: 0 })
    expect(coverage.cards).toEqual({ total: 4, resolved: 0 })
    expect(coverage.limitations).toEqual(['Card data is not available on the server'])
  })

  it('preloadCards takes the deck list first, dedupes names and stops at MAX_PRELOADED_CARDS', () => {
    const deckList = [
      { name: 'Probe Energy', setCode: 'TST', number: '9', quantity: 4 },
      { name: 'Testmon', setCode: 'TSU', number: '4', quantity: 3 },
    ]
    const small = preloadCards(source, game(deckList, [event(1, ['Testmon', 'Other Card']), event(2, ['probe energy', 'Third Card'])]))
    expect(small.map(a => a.query.name)).toEqual(['Probe Energy', 'Testmon', 'Other Card', 'Third Card'])
    expect(small[1].status).toBe('found')
    expect(small[1].cards.map(c => c.key)).toEqual(['TSU|4'])
    expect(small[2].status).toBe('missing')
    expect(small[2].query).toEqual({ name: 'Other Card', setCode: null, number: null })

    const many = Array.from({ length: MAX_PRELOADED_CARDS + 10 }, (_, i) => event(i + 1, [`Card ${i}`]))
    const capped = preloadCards(source, game(deckList, many))
    expect(capped).toHaveLength(MAX_PRELOADED_CARDS)
    expect(capped[0].query.name).toBe('Probe Energy')
    expect(capped[MAX_PRELOADED_CARDS - 1].query.name).toBe(`Card ${MAX_PRELOADED_CARDS - 3}`)
  })

  it('cardToolResult validates against toolResultSchema(get_card)', () => {
    const schema = toolResultSchema('get_card')
    const answers = [
      answerCard(source, { name: 'Testmon', setCode: 'TST', number: '1' }),
      answerCard(source, { name: 'Testmon', setCode: null, number: null }),
      answerCard(source, { name: 'x'.repeat(80), setCode: 'y'.repeat(20), number: 'z'.repeat(20) }),
      answerCard(EMPTY_CARD_SOURCE, { name: 'Testmon', setCode: null, number: null }),
    ]
    for (const answer of answers) {
      const result = cardToolResult(answer, source, NOW)
      expect(schema.safeParse(result).success).toBe(true)
    }
    const found = cardToolResult(answers[0], source, NOW)
    expect(found).toMatchObject({
      ok: true,
      tool: 'get_card',
      provenance: { source: 'card_knowledge', asOf: NOW, description: 'TCGdex card data fixture-1', methodology: 'lgs-card-knowledge/1' },
      coverage: { numerator: 1, denominator: 1 },
      truncated: false,
    })
    const missing = cardToolResult(answers[2], source, NOW)
    expect(missing).toMatchObject({ coverage: { numerator: 0, denominator: 1 } })
  })
})
