import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { findActorLeaks, findEmailLeaks } from '../shared/ai/anonymize.ts'
import { ReviewGameInputSchema } from '../shared/ai/gameInput.ts'
import { buildReviewInput } from '../src/ai/parser/buildReviewInput.ts'
import type { DeckCard, DeckVersion, MatchLog } from '../src/types/index.ts'
import { AnnotationSchema } from './annotationSchema.ts'

/**
 * Every eval fixture must go through the real client pipeline (parser v2 and buildReviewInput) with the
 * annotation's own `myUsername`, and come out as a valid game input with no name left in it. Nothing here
 * calls a model or any network.
 *
 * "Leak free" here means leak free with the client's vouching: the deck list vouches for "Tester's Plan". This is
 * not a server-acceptance test: a server without card data vouches for none of these cards and would refuse such a
 * start as not_anonymized, unless the client builds without deck list vouching (it does when the status reports
 * cardDataVersion 'none').
 */

const FIXTURES_DIR = path.join(import.meta.dirname, 'fixtures')

/** The fictional cards of the fixtures, as the player's own deck list would vouch for them. */
const DECK_CARD_NAMES = ['Testmon', 'Testmon ex', 'Probe Energy', "Tester's Plan"]

function fixtureFolders(): string[] {
  return readdirSync(FIXTURES_DIR)
    .filter(name => statSync(path.join(FIXTURES_DIR, name)).isDirectory())
    .sort()
}

function deckCard(name: string, index: number): DeckCard {
  return { pokewalletId: `eval-${index}`, name, setCode: 'TST', setName: 'Test set', cardNumber: String(index + 1), quantity: 4 }
}

const DECK_VERSION: DeckVersion = {
  id: 'eval-version',
  deckId: 'eval-deck',
  versionLabel: 'v1',
  deckCards: DECK_CARD_NAMES.map(deckCard),
  createdAt: '2026-11-29T00:00:00.000Z',
}

function evalGame(folder: string, log: string): MatchLog {
  return {
    id: `eval-${folder}`,
    seriesId: `eval-series-${folder}`,
    sessionId: 'eval-session',
    sessionDate: '2026-11-29',
    sessionType: 'testing',
    location: '',
    myDeck: 'Testmon',
    myDeckVersion: 'v1',
    myDeckId: DECK_VERSION.deckId,
    myDeckVersionId: DECK_VERSION.id,
    opponentDeck: 'Testmon',
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: '',
    gameLog: log,
    createdAt: '2026-11-29T00:00:00.000Z',
  }
}

describe('eval fixtures through parser v2', () => {
  it.each(fixtureFolders())('every eval fixture builds a valid, leak-free ReviewGameInput: %s', folder => {
    const annotation = AnnotationSchema.parse(JSON.parse(readFileSync(path.join(FIXTURES_DIR, folder, 'annotation.json'), 'utf8')))
    const log = readFileSync(path.join(FIXTURES_DIR, folder, 'log.txt'), 'utf8')

    const built = buildReviewInput({
      game: evalGame(folder, log),
      seriesRow: null,
      deckVersion: DECK_VERSION,
      myArchetypeId: null,
      username: annotation.myUsername,
    })

    if (!built.ok) throw new Error(`${folder}: build refused with ${built.reason}`)
    const { input } = built
    expect(ReviewGameInputSchema.safeParse(input).success).toBe(true)
    expect(input.events.length).toBeGreaterThan(0)
    expect(findActorLeaks(input.events.map(event => event.text), { cardNames: DECK_CARD_NAMES })).toEqual([])
    expect(findEmailLeaks(input)).toEqual([])
    expect(JSON.stringify(input)).not.toMatch(/player-\d{2}/)
    expect(input.facts.result.certainty).not.toBe('unknown')
  })
})
