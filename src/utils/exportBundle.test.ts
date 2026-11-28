import { describe, it, expect, beforeEach } from 'vitest'
import { buildExportBundle, parseExportBundle, diffDeckCards, BUNDLE_FORMAT } from './exportBundle'
import type { Deck, DeckCard, DeckVersion, MatchLog, Session } from '../types'

function card(name: string, quantity: number): DeckCard {
  return { pokewalletId: name, name, setCode: 'SV', setName: 'Set', cardNumber: '1', quantity }
}

let n = 0
function game(overrides: Partial<MatchLog> = {}): MatchLog {
  n += 1
  return {
    id: `m${n}`,
    seriesId: `s${n}`,
    sessionId: 'sess1',
    sessionDate: '2026-08-18',
    sessionType: 'league',
    location: 'store',
    myDeck: 'Dragapult Dusknoir',
    myDeckVersion: 'v1.0.0',
    bestOf: 1,
    opponentDeck: 'Gardevoir ex',
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 4,
    brickLevel: 'none',
    primaryCause: '',
    createdAt: `2026-08-18T10:0${n}:00.000Z`,
    ...overrides,
  }
}

const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: '', createdAt: '2026-08-01T00:00:00.000Z' }
const V1: DeckVersion = {
  id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z',
  hypothesis: 'Two Boss is enough', deckCards: [card('Boss’s Orders', 2), card('Ultra Ball', 4)],
}
const V2: DeckVersion = {
  id: 'v2', deckId: 'd1', versionLabel: 'v1.1.0', createdAt: '2026-08-10T00:00:00.000Z',
  hypothesisVerdict: 'rejected', deckCards: [card('Boss’s Orders', 3), card('Ultra Ball', 4), card('Night Stretcher', 1)],
}
const SESSION: Session = {
  id: 'sess1', type: 'league', location: 'store', sessionDate: '2026-08-18',
  myDeckId: 'd1', myDeckVersionId: 'v1', isActive: false, createdAt: '2026-08-18T09:00:00.000Z',
}

function bundleOf(matches: MatchLog[], options: { includeGameLogs?: boolean } = {}) {
  return buildExportBundle({
    matches,
    sessions: [SESSION],
    decks: [DECK],
    versions: [V2, V1], // deliberately out of order
    archetypes: [],
    exportedAt: '2026-08-23T12:00:00.000Z',
    ...options,
  })
}

describe('diffDeckCards', () => {
  it('reports added, removed and changed counts', () => {
    const diff = diffDeckCards(V1.deckCards, V2.deckCards)
    expect(diff.added).toEqual([{ name: 'Night Stretcher', from: 0, to: 1 }])
    expect(diff.changed).toEqual([{ name: 'Boss’s Orders', from: 2, to: 3 }])
    expect(diff.removed).toEqual([])
  })

  it('reports a removal', () => {
    const diff = diffDeckCards([card('Budew', 1)], [])
    expect(diff.removed).toEqual([{ name: 'Budew', from: 1, to: 0 }])
  })

  it('treats an empty previous list as everything added', () => {
    expect(diffDeckCards(undefined, [card('Ultra Ball', 4)]).added).toHaveLength(1)
  })

  it('ignores case and spacing when matching card names', () => {
    const diff = diffDeckCards([card('Ultra Ball', 4)], [card('ultra ball', 4)])
    expect(diff.added).toEqual([])
    expect(diff.removed).toEqual([])
    expect(diff.changed).toEqual([])
  })
})

describe('buildExportBundle', () => {
  beforeEach(() => { n = 0 })

  it('groups games into matches so a best-of-three counts once', () => {
    n = 0
    const bundle = bundleOf([
      game({ id: 'g1', seriesId: 'bo3', gameNumber: 1, bestOf: 3, result: 'win' }),
      game({ id: 'g2', seriesId: 'bo3', gameNumber: 2, bestOf: 3, result: 'loss' }),
      game({ id: 'g3', seriesId: 'bo3', gameNumber: 3, bestOf: 3, result: 'win' }),
    ])
    expect(bundle.matches).toHaveLength(1)
    expect(bundle.matches[0].result).toBe('win')
    expect(bundle.matches[0].gamesWon).toBe(2)
    expect(bundle.summary.matches).toBe(1)
    expect(bundle.summary.games).toBe(3)
  })

  it('carries the win rate with its confidence interval', () => {
    n = 0
    const bundle = bundleOf([game({ result: 'win' }), game({ result: 'loss' })])
    const wr = bundle.summary.overallWinRate as Record<string, number>
    expect(wr.rate).toBe(0.5)
    expect(wr.low95).toBeGreaterThan(0)
    expect(wr.high95).toBeLessThan(1)
  })

  it('ships the codebook so the enums are self-describing', () => {
    n = 0
    const bundle = bundleOf([game()])
    expect(bundle.codebook.fields.primaryCause).toContain('Empty on won matches')
    expect(bundle.codebook.cautions.join(' ')).toContain('NOT the prize pile')
  })

  it('orders versions oldest first and diffs each against the previous', () => {
    n = 0
    const bundle = bundleOf([game()])
    const versions = bundle.decks[0].versions
    expect(versions.map(v => v.versionLabel)).toEqual(['v1.0.0', 'v1.1.0'])
    expect(versions[0].diffFromPrevious).toBeUndefined()
    expect(versions[1].diffFromPrevious?.fromVersion).toBe('v1.0.0')
    expect(versions[1].diffFromPrevious?.added).toEqual([{ name: 'Night Stretcher', from: 0, to: 1 }])
  })

  it('counts the cards in each version', () => {
    n = 0
    const bundle = bundleOf([game()])
    expect(bundle.decks[0].versions[0].cardCount).toBe(6)
  })

  it('keeps the hypothesis and its verdict', () => {
    n = 0
    const bundle = bundleOf([game()])
    expect(bundle.decks[0].versions[0].hypothesis).toBe('Two Boss is enough')
    expect(bundle.decks[0].versions[1].hypothesisVerdict).toBe('rejected')
  })

  it('can leave the raw logs out to keep the file small', () => {
    n = 0
    const withLogs = bundleOf([game({ gameLog: 'long text' })])
    expect(withLogs.matches[0].games[0].gameLog).toBe('long text')

    n = 0
    const without = bundleOf([game({ gameLog: 'long text' })], { includeGameLogs: false })
    expect(without.matches[0].games[0].gameLog).toBeUndefined()
  })
})

describe('parseExportBundle', () => {
  beforeEach(() => { n = 0 })

  it('round-trips a bundle back into flat tables', () => {
    n = 0
    const bundle = bundleOf([
      game({ id: 'g1', seriesId: 'bo3', gameNumber: 1, bestOf: 3, result: 'win' }),
      game({ id: 'g2', seriesId: 'bo3', gameNumber: 2, bestOf: 3, result: 'loss' }),
    ])
    const restored = parseExportBundle(JSON.stringify(bundle))

    expect(restored.matches.map(m => m.id).sort()).toEqual(['g1', 'g2'])
    expect(restored.decks).toHaveLength(1)
    expect(restored.versions.map(v => v.versionLabel)).toEqual(['v1.0.0', 'v1.1.0'])
    expect(restored.sessions).toHaveLength(1)
  })

  it('strips the derived fields so they are not written back to the database', () => {
    n = 0
    const restored = parseExportBundle(JSON.stringify(bundleOf([game()])))
    expect(restored.versions[1]).not.toHaveProperty('diffFromPrevious')
    expect(restored.versions[0]).not.toHaveProperty('cardCount')
  })

  it('refuses a file that is not JSON', () => {
    expect(() => parseExportBundle('not json')).toThrow(/valid JSON/)
  })

  it('refuses a JSON file that is not one of our exports', () => {
    expect(() => parseExportBundle('{"hello":"world"}')).toThrow(/not a Let/)
  })

  it('refuses an export from a newer app version', () => {
    const future = JSON.stringify({ format: BUNDLE_FORMAT, version: 99, matches: [], decks: [] })
    expect(() => parseExportBundle(future)).toThrow(/newer version/)
  })

  it('refuses a bundle missing its tables', () => {
    const broken = JSON.stringify({ format: BUNDLE_FORMAT, version: 1 })
    expect(() => parseExportBundle(broken)).toThrow(/missing/)
  })
})
