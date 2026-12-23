import { describe, expect, it } from 'vitest'
import { sampleSnapshot } from '@/meta/__fixtures__/snapshot'
import { snapshotCellContext } from '@/meta/matrix'
import type { Deck, DeckVersion, MatchResult, SeriesRow } from '@/types'
import type { MatchSeries } from '@/utils/series'
import { benchmark, effectiveArchetypeId, playedCounts } from './benchmark'

const CREATED = '2026-08-01T00:00:00.000Z'

const DECKS: Deck[] = [
  { id: 'd-drag', name: 'Dragapult', archetype: 'Dragapult', archetypeId: 'dragapult-ex', createdAt: CREATED },
  { id: 'd-none', name: 'Pile', archetype: 'Pile', createdAt: CREATED },
]
const VERSIONS: DeckVersion[] = [
  { id: 'v1', deckId: 'd-drag', versionLabel: 'v1', createdAt: CREATED },
  { id: 'v2', deckId: 'd-drag', versionLabel: 'v2', archetypeId: 'gardevoir-ex', createdAt: CREATED },
  { id: 'v3', deckId: 'd-none', versionLabel: 'v1', createdAt: CREATED },
]

interface SeriesInput {
  id: string
  versionId?: string
  opponent?: string
  result?: MatchResult
  bestOf?: 1 | 3
  status?: MatchSeries['status']
}

function series(input: SeriesInput): MatchSeries {
  const { id, versionId, opponent, result = 'win', bestOf = 1, status = 'verified' } = input
  const finalized = status !== 'not_finalized'
  const context: MatchSeries['context'] = {
    sessionId: 's1',
    sessionDate: '2026-11-20',
    sessionType: 'league_cup',
    location: '',
    myDeck: 'Dragapult',
    myDeckVersion: 'v1',
    bestOf,
    opponentDeck: opponent ?? '',
    ...(opponent === undefined ? {} : { opponentArchetypeId: opponent }),
    opponentDeckConfidence: 'certain',
    primaryCause: '',
  }
  const row: SeriesRow = {
    id,
    sessionId: 's1',
    ...(versionId === undefined ? {} : { myDeckVersionId: versionId }),
    bestOf,
    verification: status === 'legacy_assumed_finalized' ? 'legacy_assumed' : 'verified',
    context,
    createdAt: CREATED,
    updatedAt: CREATED,
  }
  return {
    seriesId: id,
    games: [],
    context,
    isBO3: bestOf === 3,
    createdAt: CREATED,
    row,
    status,
    finalized,
    suspicious: [],
    wins: result === 'win' ? 1 : 0,
    losses: result === 'loss' ? 1 : 0,
    ties: result === 'tie' ? 1 : 0,
    result,
  }
}

const SNAPSHOT = sampleSnapshot()
const CTX = (({ coverage, provisional }) => ({ coverage, provisional }))(snapshotCellContext(SNAPSHOT))
const run = (all: MatchSeries[], f: Parameters<typeof benchmark>[5]) => benchmark(all, DECKS, VERSIONS, SNAPSHOT.matchupCells, CTX, f)

describe('effectiveArchetypeId', () => {
  it('is the version override, else the deck, else null', () => {
    expect(effectiveArchetypeId(VERSIONS[0], DECKS)).toBe('dragapult-ex')
    expect(effectiveArchetypeId(VERSIONS[1], DECKS)).toBe('gardevoir-ex')
    expect(effectiveArchetypeId(VERSIONS[2], DECKS)).toBeNull()
    expect(effectiveArchetypeId({ deckId: 'gone' }, DECKS)).toBeNull()
  })
})

describe('benchmark', () => {
  it('benchmark compares with the global cell and counts exclusions', () => {
    const all = [
      series({ id: 'a', versionId: 'v1', opponent: 'gardevoir-ex', result: 'win' }),
      series({ id: 'b', versionId: 'v1', opponent: 'gardevoir-ex', result: 'loss' }),
      series({ id: 'c', versionId: 'v2', opponent: 'gardevoir-ex', result: 'win' }),
      series({ id: 'd', opponent: 'gardevoir-ex' }),
      series({ id: 'e', versionId: 'v3', opponent: 'gardevoir-ex' }),
      series({ id: 'f', versionId: 'v1' }),
    ]
    const b = run(all, { archetypeId: 'dragapult-ex' })

    expect(b.mine).toMatchObject({ wins: 1, losses: 1, n: 2 })
    expect(b.excluded).toEqual({ unknownVersion: 1, otherArchetype: 1, unmappedVersion: 1, opponentUnclassified: 1 })

    const row = b.rows.find(r => r.opponentId === 'gardevoir-ex')
    expect(row?.mine).toMatchObject({ wins: 1, losses: 1, n: 2 })
    expect(row?.mineRate?.rate).toBe(0.5)
    // The cell (dragapult-ex, gardevoir-ex) is 12-6-2: never gardevoir-ex's overall record.
    expect(row?.global.aggregate).toMatchObject({ numerator: 12, denominator: 20 })
    expect(row?.cell).toMatchObject({ a: 'dragapult-ex', b: 'gardevoir-ex', n: 20 })
  })

  it('rows are the opponents with my matches or a cell, sorted by my n, then field n, then id', () => {
    const all = [
      series({ id: 'a', versionId: 'v1', opponent: 'n-zoroark' }),
      series({ id: 'b', versionId: 'v1', opponent: 'charizard-ex' }),
      series({ id: 'c', versionId: 'v1', opponent: 'charizard-ex' }),
    ]
    const b = run(all, { archetypeId: 'dragapult-ex' })
    expect(b.rows.map(r => r.opponentId)).toEqual(['charizard-ex', 'n-zoroark', 'gardevoir-ex', 'dragapult-ex'])
    const zoroark = b.rows[1]
    expect(zoroark.global.rate).toBeNull()
    expect(zoroark.cell.n).toBe(0)
    const mirror = b.rows[3]
    expect(mirror.global.mirror).toBe(true)
    expect(mirror.mine.n).toBe(0)
    expect(mirror.mineRate).toBeNull()
  })

  it('abandoned series excluded, legacy-assumed counted', () => {
    const all = [
      series({ id: 'a', versionId: 'v1', opponent: 'gardevoir-ex', result: 'win' }),
      series({ id: 'b', versionId: 'v1', opponent: 'gardevoir-ex', result: 'loss', status: 'not_finalized' }),
      series({ id: 'c', versionId: 'v1', opponent: 'gardevoir-ex', result: 'win', status: 'legacy_assumed_finalized' }),
    ]
    const b = run(all, { archetypeId: 'dragapult-ex' })
    expect(b.mine).toMatchObject({ wins: 2, losses: 0, n: 2, notFinalized: 1, legacyAssumed: 1 })
    expect(b.rows[0].mine.n).toBe(2)
  })

  it('n = 0 on either side shows No data and no difference', () => {
    const b = run([series({ id: 'a', versionId: 'v1', opponent: 'n-zoroark' })], { archetypeId: 'dragapult-ex' })
    const zoroark = b.rows.find(r => r.opponentId === 'n-zoroark')
    expect(zoroark?.mineRate?.rate).toBe(1)
    expect(zoroark?.global.rate).toBeNull()
    const gardevoir = b.rows.find(r => r.opponentId === 'gardevoir-ex')
    expect(gardevoir?.mineRate).toBeNull()
    expect(gardevoir?.global.rate).toBe(0.6)
  })

  it('format filter bo3 keeps bestOf 3 only', () => {
    const all = [
      series({ id: 'a', versionId: 'v1', opponent: 'gardevoir-ex', bestOf: 1 }),
      series({ id: 'b', versionId: 'v1', opponent: 'gardevoir-ex', bestOf: 3, result: 'loss' }),
    ]
    const bo3 = run(all, { archetypeId: 'dragapult-ex', format: 'bo3' })
    expect(bo3.mine).toMatchObject({ wins: 0, losses: 1, n: 1 })
    const bo1 = run(all, { archetypeId: 'dragapult-ex', format: 'bo1' })
    expect(bo1.mine).toMatchObject({ wins: 1, losses: 0, n: 1 })
    expect(bo3.excluded).toEqual({ unknownVersion: 0, otherArchetype: 0, unmappedVersion: 0, opponentUnclassified: 0 })
  })

  it('version filter keeps one version and does not count the rest as exclusions', () => {
    const all = [
      series({ id: 'a', versionId: 'v1', opponent: 'gardevoir-ex' }),
      series({ id: 'b', versionId: 'v1', opponent: 'gardevoir-ex' }),
    ]
    const other: DeckVersion = { id: 'v1b', deckId: 'd-drag', versionLabel: 'v1b', createdAt: CREATED }
    const b = benchmark(
      [...all, series({ id: 'c', versionId: 'v1b', opponent: 'gardevoir-ex' })],
      DECKS,
      [...VERSIONS, other],
      SNAPSHOT.matchupCells,
      CTX,
      { archetypeId: 'dragapult-ex', versionId: 'v1b' },
    )
    expect(b.mine.n).toBe(1)
    expect(b.excluded.otherArchetype).toBe(0)
  })

  it('a version id that no longer exists counts as unmapped', () => {
    const b = run([series({ id: 'a', versionId: 'gone', opponent: 'gardevoir-ex' })], { archetypeId: 'dragapult-ex' })
    expect(b.excluded.unmappedVersion).toBe(1)
    expect(b.mine.n).toBe(0)
  })

  it('abandoned series are not counted as exclusions', () => {
    const all = [
      series({ id: 'a', opponent: 'gardevoir-ex', status: 'not_finalized' }),
      series({ id: 'b', versionId: 'v3', opponent: 'gardevoir-ex', status: 'not_finalized' }),
      series({ id: 'c', versionId: 'v2', opponent: 'gardevoir-ex', status: 'not_finalized' }),
      series({ id: 'd', versionId: 'v1', status: 'not_finalized' }),
      series({ id: 'e', versionId: 'v1', opponent: 'gardevoir-ex', status: 'not_finalized' }),
    ]
    const b = run(all, { archetypeId: 'dragapult-ex' })
    expect(b.excluded).toEqual({ unknownVersion: 0, otherArchetype: 0, unmappedVersion: 0, opponentUnclassified: 0 })
    // A kept abandoned series is still reported by the record, as before.
    expect(b.mine.notFinalized).toBe(1)
  })

  it('exclusion counts follow the format filter', () => {
    const all = [
      series({ id: 'a', versionId: 'v3', opponent: 'gardevoir-ex', bestOf: 1 }),
      series({ id: 'b', opponent: 'gardevoir-ex', bestOf: 1 }),
      series({ id: 'c', versionId: 'v2', opponent: 'gardevoir-ex', bestOf: 1 }),
      series({ id: 'd', versionId: 'v1', bestOf: 1 }),
      series({ id: 'e', versionId: 'v3', opponent: 'gardevoir-ex', bestOf: 3 }),
    ]
    expect(run(all, { archetypeId: 'dragapult-ex' }).excluded).toEqual({
      unknownVersion: 1, otherArchetype: 1, unmappedVersion: 2, opponentUnclassified: 1,
    })
    expect(run(all, { archetypeId: 'dragapult-ex', format: 'bo3' }).excluded).toEqual({
      unknownVersion: 0, otherArchetype: 0, unmappedVersion: 1, opponentUnclassified: 0,
    })
  })

  it('a version that no longer exists is counted apart inside unmappedVersion', () => {
    const all = [
      series({ id: 'a', versionId: 'gone', opponent: 'gardevoir-ex' }),
      series({ id: 'b', versionId: 'v3', opponent: 'gardevoir-ex' }),
    ]
    const b = run(all, { archetypeId: 'dragapult-ex' })
    expect(b.excluded.unmappedVersion).toBe(2)
    expect(b.missingVersion).toBe(1)
  })
})

describe('playedCounts', () => {
  it('counts finalized series per effective archetype, ignoring the opponent', () => {
    const all = [
      series({ id: 'a', versionId: 'v1', opponent: 'gardevoir-ex' }),
      series({ id: 'b', versionId: 'v1' }),
      series({ id: 'c', versionId: 'v1', opponent: 'gardevoir-ex', status: 'not_finalized' }),
      series({ id: 'd', versionId: 'v2', opponent: 'gardevoir-ex' }),
      series({ id: 'e', versionId: 'v3' }),
      series({ id: 'f' }),
    ]
    expect([...playedCounts(all, DECKS, VERSIONS)]).toEqual([['dragapult-ex', 2], ['gardevoir-ex', 1]])
  })
})
