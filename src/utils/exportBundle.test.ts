import { describe, it, expect, beforeEach } from 'vitest'
import { buildExportBundle, parseExportBundle, diffDeckCards, BUNDLE_FORMAT, BUNDLE_VERSION, CODEBOOK } from './exportBundle'
import { buildCsv } from './exportCsv'
import type { Deck, DeckCard, DeckVersion, MatchLog, SeriesRow, Session, TestingPlan } from '../types'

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

function seriesRowOf(overrides: Partial<SeriesRow> = {}): SeriesRow {
  return {
    id: 'zero',
    sessionId: 'sess1',
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    bestOf: 1,
    verification: 'verified',
    end: 'intentional_draw',
    resultOverride: 'tie',
    context: {
      sessionId: 'sess1', sessionDate: '2026-08-18', sessionType: 'league', location: 'store',
      myDeck: 'Dragapult Dusknoir', myDeckVersion: 'v1.0.0', bestOf: 1,
      opponentDeck: 'Gardevoir ex', opponentDeckConfidence: 'certain', primaryCause: '',
    },
    createdAt: '2026-08-18T09:30:00.000Z',
    updatedAt: '2026-08-18T09:30:00.000Z',
    ...overrides,
  }
}

function bundleOf(matches: MatchLog[], options: { includeGameLogs?: boolean; seriesRows?: SeriesRow[]; testingPlans?: TestingPlan[] } = {}) {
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

describe('bundle v2', () => {
  beforeEach(() => { n = 0 })

  it('writes the series rows at the top level', () => {
    const row = seriesRowOf()
    const bundle = bundleOf([game()], { seriesRows: [row] })
    expect(bundle.seriesRows).toEqual([row])
  })

  it('carries end, status and resultOverride on every exported match', () => {
    const bundle = bundleOf(
      [
        game({ id: 'g1', seriesId: 'timed' }),
        game({ id: 'g2', seriesId: 'legacy' }),
      ],
      {
        seriesRows: [
          seriesRowOf({ id: 'timed', end: 'time', resultOverride: undefined }),
          seriesRowOf({ id: 'conceded', end: 'concession', resultOverride: 'win' }),
        ],
      },
    )
    const byId = Object.fromEntries(bundle.matches.map(m => [m.seriesId, m]))
    expect(byId.timed).toMatchObject({ end: 'time', status: 'verified' })
    expect(byId.conceded).toMatchObject({ end: 'concession', status: 'verified', resultOverride: 'win', result: 'win' })
    expect(byId.legacy.status).toBe('legacy_assumed_finalized')
    expect(byId.legacy.end).toBeUndefined()
  })

  it('documents end, status, myDeckVersionId and legacy_assumed_finalized in the codebook', () => {
    const fields = bundleOf([game()]).codebook.fields
    expect(fields.end).toContain('intentional_draw')
    expect(fields.status).toContain('legacy_assumed_finalized')
    expect(fields.myDeckVersionId).toBeDefined()
    expect(fields.legacy_assumed_finalized).toBeDefined()
  })

  it('leaves a decided match without its games out of the win rate and counts it as inconsistent', () => {
    const bundle = bundleOf(
      [game({ id: 'g1', seriesId: 'real', result: 'win' })],
      { seriesRows: [seriesRowOf({ id: 'orphan', end: 'decided', resultOverride: undefined })] },
    )
    expect(bundle.summary.inconsistentMatches).toBe(1)
    expect((bundle.summary.overallWinRate as Record<string, number>).matches).toBe(1)
    expect(bundle.codebook.fields.status).toContain('row_games_mismatch')
    expect(bundle.matches.find(m => m.seriesId === 'orphan')?.inconsistent).toBe(true)
    expect(bundle.matches.find(m => m.seriesId === 'real')?.inconsistent).toBeUndefined()
  })

  it('reports a null win rate when there are no finalized matches', () => {
    expect(bundleOf([]).summary.overallWinRate).toBeNull()
    const abandoned = bundleOf([], { seriesRows: [seriesRowOf({ end: 'abandoned', resultOverride: undefined })] })
    expect(abandoned.summary.overallWinRate).toBeNull()
  })

  it('uses match-level win rate, applying result overrides', () => {
    const bundle = bundleOf(
      [game({ id: 'g1', seriesId: 'a', result: 'loss' }), game({ id: 'g2', seriesId: 'b', result: 'loss' })],
      { seriesRows: [seriesRowOf({ id: 'a', end: 'concession', resultOverride: 'win' })] },
    )
    const wr = bundle.summary.overallWinRate as Record<string, number>
    expect(wr.wins).toBe(1)
    expect(wr.matches).toBe(2)
    expect(wr.rate).toBe(0.5)
  })

  it('lists a zero-game series once in matches with no games', () => {
    const bundle = bundleOf([game({ id: 'g1', seriesId: 'real' })], { seriesRows: [seriesRowOf()] })
    const zero = bundle.matches.filter(m => m.seriesId === 'zero')
    expect(zero).toHaveLength(1)
    expect(zero[0].games).toEqual([])
    expect(zero[0].result).toBe('tie')
    expect(zero[0].end).toBe('intentional_draw')
    expect(bundle.summary.games).toBe(1)
  })

  it('zero-game series adds no CSV game rows', () => {
    const games = [game({ id: 'g1', seriesId: 'real' })]
    const csv = buildCsv(games, [seriesRowOf()])
    expect(csv.split('\n')).toHaveLength(2)
  })

  it('adds series_end and my_deck_version_id to the CSV', () => {
    const games = [game({ id: 'g1', seriesId: 'real', myDeckVersionId: 'v7' })]
    const [header, row] = buildCsv(games, [seriesRowOf({ id: 'real', end: 'time', resultOverride: undefined })]).split('\n')
    const columns = header.split(',')
    const cells = row.split(',')
    expect(cells[columns.indexOf('series_end')]).toBe('time')
    expect(cells[columns.indexOf('my_deck_version_id')]).toBe('v7')
  })

  it('adds series_result_override to the CSV and explains overrides in the codebook', () => {
    const games = [game({ id: 'g1', seriesId: 'real', result: 'loss' }), game({ id: 'g2', seriesId: 'plain' })]
    const csv = buildCsv(games, [seriesRowOf({ id: 'real', end: 'concession', resultOverride: 'win' })])
    const [header, conceded, plain] = csv.split('\n')
    const column = header.split(',').indexOf('series_result_override')
    expect(column).toBeGreaterThan(-1)
    expect(conceded.split(',')[column]).toBe('win')
    expect(plain.split(',')[column]).toBe('')
    expect(bundleOf([game()]).codebook.fields.result).toContain('resultOverride')
  })

  it('leaves series_end empty for a legacy series', () => {
    const [header, row] = buildCsv([game({ id: 'g1' })], []).split('\n')
    expect(row.split(',')[header.split(',').indexOf('series_end')]).toBe('')
  })

  it('refuses a version 4 bundle', () => {
    const future = JSON.stringify({ format: BUNDLE_FORMAT, version: 4, matches: [], decks: [] })
    expect(() => parseExportBundle(future)).toThrow(/newer version/)
  })

  it('reads series rows back out of a v2 bundle', () => {
    const row = seriesRowOf()
    const restored = parseExportBundle(JSON.stringify(bundleOf([game()], { seriesRows: [row] })))
    expect(restored.series).toEqual([row])
    expect(restored.matches).toHaveLength(1)
  })

  it('treats a v1 bundle as having no series rows', () => {
    const v1 = JSON.stringify({ format: BUNDLE_FORMAT, version: 1, matches: [], decks: [] })
    expect(parseExportBundle(v1).series).toEqual([])
  })

  describe('series row validation', () => {
    const parseWith = (seriesRows: unknown) =>
      parseExportBundle(JSON.stringify({ ...bundleOf([game()]), seriesRows }))

    it('accepts well-formed rows', () => {
      expect(parseWith([seriesRowOf()]).series).toHaveLength(1)
    })

    it('refuses seriesRows that is not an array', () => {
      expect(() => parseWith({ id: 'x' })).toThrow(/malformed match data/)
      expect(() => parseWith(null)).toThrow(/malformed match data/)
    })

    it('refuses a null element', () => {
      expect(() => parseWith([seriesRowOf(), null])).toThrow(/malformed match data/)
    })

    it('refuses a row without an id', () => {
      expect(() => parseWith([{ ...seriesRowOf(), id: undefined }])).toThrow(/malformed match data/)
    })

    it('refuses a row without context', () => {
      expect(() => parseWith([{ ...seriesRowOf(), context: undefined }])).toThrow(/malformed match data/)
    })

    it('refuses an unknown verification', () => {
      expect(() => parseWith([{ ...seriesRowOf(), verification: 'maybe' }])).toThrow(/malformed match data/)
    })
  })
})

const PLAN: TestingPlan = {
  id: 'plan1',
  name: 'Gardevoir test',
  deckId: 'd1',
  deckVersionId: 'v1',
  deckName: 'Dragapult Dusknoir',
  versionLabel: 'v1.0.0',
  hypothesis: 'The new tech beats Gardevoir ex',
  format: 'mixed',
  targets: [{ archetypeId: 'gardevoir-ex', archetypeName: 'Gardevoir ex', targetMatches: 5, targetWinRate: 60 }],
  skillObjectives: [],
  origin: { kind: 'manual' },
  revisions: [],
  status: 'active',
  createdAt: '2026-08-18T09:00:00.000Z',
  updatedAt: '2026-08-18T09:00:00.000Z',
}

describe('bundle v3', () => {
  beforeEach(() => { n = 0 })

  it('bundle v3 round trip includes plans', () => {
    const row = seriesRowOf({ id: 'in-plan', testingPlanId: 'plan1', addedToPlanAt: '2026-08-19T10:00:00.000Z' })
    const bundle = bundleOf([game({ seriesId: 'in-plan' })], { seriesRows: [row], testingPlans: [PLAN] })

    expect(BUNDLE_VERSION).toBe(3)
    expect(bundle.version).toBe(3)
    expect(bundle.testingPlans).toEqual([PLAN])
    expect(bundle.summary.testingPlans).toBe(1)
    expect(bundle.matches[0].testingPlanId).toBe('plan1')

    const restored = parseExportBundle(JSON.stringify(bundle))
    expect(restored.testingPlans).toEqual([PLAN])
    expect(restored.series).toEqual([row])
  })

  it('leaves testingPlanId off matches that are not in a plan and defaults plans to none', () => {
    const bundle = bundleOf([game()])
    expect(bundle.testingPlans).toEqual([])
    expect(bundle.matches[0].testingPlanId).toBeUndefined()
  })

  it('documents plans and testingPlanId in the codebook', () => {
    expect(CODEBOOK.fields).toHaveProperty('testingPlanId')
    expect(CODEBOOK.fields).toHaveProperty('testingPlans')
  })

  it('treats a v2 bundle as having no plans', () => {
    const v2 = JSON.stringify({ format: BUNDLE_FORMAT, version: 2, matches: [], decks: [] })
    expect(parseExportBundle(v2).testingPlans).toEqual([])
  })

  describe('testing plan validation', () => {
    const parseWith = (testingPlans: unknown) =>
      parseExportBundle(JSON.stringify({ ...bundleOf([game()]), testingPlans }))

    it('accepts well-formed plans', () => {
      expect(parseWith([PLAN]).testingPlans).toHaveLength(1)
    })

    it('keeps fields the reader does not know about', () => {
      expect(parseWith([{ ...PLAN, futureField: 1 }]).testingPlans[0]).toHaveProperty('futureField', 1)
    })

    it('defaults revisions, skill objectives and origin on a plan that lacks them', () => {
      const bare: Partial<TestingPlan> = { ...PLAN }
      delete bare.revisions
      delete bare.skillObjectives
      delete bare.origin
      const [plan] = parseWith([bare]).testingPlans
      expect(plan.revisions).toEqual([])
      expect(plan.skillObjectives).toEqual([])
      expect(plan.origin).toEqual({ kind: 'manual' })
      expect(plan).toMatchObject({ id: 'plan1', name: 'Gardevoir test' })
    })

    it('keeps the revisions a plan carries', () => {
      const revisions = [{ at: '2026-08-20T10:00:00.000Z', field: 'hypothesis', previous: 'Old idea' }]
      expect(parseWith([{ ...PLAN, revisions }]).testingPlans[0].revisions).toEqual(revisions)
    })

    it.each([
      ['not an array', { id: 'x' }],
      ['null', null],
      ['a null element', [PLAN, null]],
      ['a plan without an id', [{ ...PLAN, id: undefined }]],
      ['an unknown format', [{ ...PLAN, format: 'bo5' }]],
      ['an unknown status', [{ ...PLAN, status: 'paused' }]],
      ['targets that are not an array', [{ ...PLAN, targets: 'x' }]],
      ['skill objectives that are not an array', [{ ...PLAN, skillObjectives: 'x' }]],
      ['an origin that is not an object', [{ ...PLAN, origin: 'manual' }]],
      ['a fractional target', [{ ...PLAN, targets: [{ ...PLAN.targets[0], targetMatches: 2.5 }] }]],
      ['a target without an archetype id', [{ ...PLAN, targets: [{ archetypeName: 'x', targetMatches: 1 }] }]],
    ])('refuses %s with a friendly error', (_label, value) => {
      expect(() => parseWith(value)).toThrow('This backup has malformed testing plans and was not restored')
    })
  })
})
