import { describe, expect, it } from 'vitest'
import { NOW, held, pairing, playTournament, standing } from './__fixtures__/metaRows'
import { shareTrend, tournamentsPerWeek, weekBuckets, winRateTrend } from './trends'
import type { ArchetypeResolver, MetaStanding } from './types'

const identity: ArchetypeResolver = (_provider, externalId) => externalId
const WINDOW = { from: '2026-10-31', to: '2026-11-29' }

/** `plan` lists the archetype of player 1..n. */
function standingsOf(t: Parameters<typeof standing>[0], plan: string[]): MetaStanding[] {
  return plan.map((ext, i) => standing(t, i + 1, ext))
}

describe('weekBuckets', () => {
  it('keys weeks by their UTC Monday and clips the first and last to the window', () => {
    const buckets = weekBuckets(WINDOW)
    expect(buckets).toHaveLength(5)
    expect(buckets[0]).toEqual({ key: '2026-10-26', from: '2026-10-31', to: '2026-11-01' })
    expect(buckets[1]).toEqual({ key: '2026-11-02', from: '2026-11-02', to: '2026-11-08' })
    expect(buckets[4]).toEqual({ key: '2026-11-23', from: '2026-11-23', to: '2026-11-29' })
  })

  it('is contiguous, with no gap or overlap', () => {
    const buckets = weekBuckets(WINDOW)
    for (let i = 1; i < buckets.length; i += 1) {
      const previousEnd = Date.parse(`${buckets[i - 1].to}T00:00:00Z`)
      expect(Date.parse(`${buckets[i].from}T00:00:00Z`) - previousEnd).toBe(86_400_000)
    }
  })

  it('crosses a year boundary by Monday keys', () => {
    const buckets = weekBuckets({ from: '2026-12-28', to: '2027-01-10' })
    expect(buckets.map(b => b.key)).toEqual(['2026-12-28', '2027-01-04'])
    expect(buckets[1]).toEqual({ key: '2027-01-04', from: '2027-01-04', to: '2027-01-10' })
  })

  it('a one day window is one bucket, and an inverted window has none', () => {
    expect(weekBuckets({ from: '2026-11-25', to: '2026-11-25' })).toEqual([{ key: '2026-11-23', from: '2026-11-25', to: '2026-11-25' }])
    expect(weekBuckets({ from: '2026-11-29', to: '2026-11-25' })).toEqual([])
  })
})

describe('shareTrend', () => {
  // Thursday 2026-11-26 and Wednesday 2026-11-25: both in the week of Nov 23.
  const A = held(playTournament(0, 3))
  const B = held(playTournament(1, 4))
  const standings = [...standingsOf(A, ['x', 'x', 'x', ...Array<string>(7).fill('y')]), ...standingsOf(B, ['x', ...Array<string>(9).fill('y')])]

  it('sums counts per bucket', () => {
    const points = shareTrend({ tournaments: [A, B], standings, aggregates: [], resolve: identity, now: NOW, window: WINDOW })
    const last = points[4]
    expect(last.bucket.key).toBe('2026-11-23')
    expect(last.tournaments).toBe(2)
    const x = last.share.rows.find(r => r.archetypeId === 'x')!
    expect(x.share.numerator).toBe(4)
    expect(x.share.denominator).toBe(20)
  })

  it('empty bucket has no rows and coverage null', () => {
    const points = shareTrend({ tournaments: [A, B], standings, aggregates: [], resolve: identity, now: NOW, window: WINDOW })
    expect(points).toHaveLength(5)
    expect(points[0].tournaments).toBe(0)
    expect(points[0].share.rows).toEqual([])
    expect(points[0].share.coverage).toBeNull()
  })

  it('assigns a tournament by the UTC day of its date', () => {
    const lateSunday = held(playTournament(2, 3, { date: '2026-11-22T23:30:00.000Z' }))
    const mondayStart = held(playTournament(3, 3, { date: '2026-11-23T00:00:00.000Z' }))
    const rows = [...standingsOf(lateSunday, ['x']), ...standingsOf(mondayStart, ['x'])]
    const points = shareTrend({ tournaments: [lateSunday, mondayStart], standings: rows, aggregates: [], resolve: identity, now: NOW, window: WINDOW })
    expect(points[3].bucket.key).toBe('2026-11-16')
    expect(points[3].tournaments).toBe(1)
    expect(points[4].tournaments).toBe(1)
  })

  it('a tournament outside the window is not counted', () => {
    const old = held(playTournament(2, 40))
    const points = shareTrend({ tournaments: [old], standings: standingsOf(old, ['x']), aggregates: [], resolve: identity, now: NOW, window: WINDOW })
    expect(points.every(p => p.tournaments === 0)).toBe(true)
  })

  it('a bucket with a tournament that has no data is provisional', () => {
    const noData = playTournament(2, 3)
    const points = shareTrend({ tournaments: [noData], standings: [], aggregates: [], resolve: identity, now: NOW, window: WINDOW })
    expect(points[4].tournaments).toBe(1)
    expect(points[4].share.provisional).toBe(true)
    expect(points[4].share.classifiedEntries).toBe(0)
  })
})

describe('tournamentsPerWeek', () => {
  it('counts tournaments by bucket key, with the same UTC day rule', () => {
    const lateSunday = playTournament(2, 3, { date: '2026-11-22T23:30:00.000Z' })
    const monday = playTournament(3, 3, { date: '2026-11-23T00:00:00.000Z' })
    const outside = playTournament(0, 40)
    const counts = tournamentsPerWeek([lateSunday, monday, playTournament(1, 3), outside], WINDOW)
    expect(counts.get('2026-11-16')).toBe(1)
    expect(counts.get('2026-11-23')).toBe(2)
    expect(counts.get('2026-10-26')).toBe(0)
  })
})

describe('winRateTrend', () => {
  // player-01 and player-02 pilot x, player-03 pilots y.
  const T = held(playTournament(0, 3))
  const rows = standingsOf(T, ['x', 'x', 'y'])
  const pairings = [
    pairing(T, 1, 1, 3, 'player1Win'),
    pairing(T, 2, 2, 3, 'player2Win'),
    pairing(T, 3, 1, 2, 'player1Win'),
  ]
  const input = {
    tournaments: [T],
    pairings,
    standings: rows,
    aggregateMatchups: [],
    resolve: identity,
    phase: 'all' as const,
    now: NOW,
    window: WINDOW,
    archetypeId: 'x',
  }

  it('uses non-mirror pairings unless mirrors are included', () => {
    const without = winRateTrend({ ...input, includeMirrors: false })[4]
    expect(without.overall.nonMirror).toEqual({ W: 1, L: 1, T: 0, n: 2 })
    expect(without.overall.rate).toBe(0.5)
    expect(without.overall.mirror).not.toBeNull()

    const withMirrors = winRateTrend({ ...input, includeMirrors: true })[4]
    expect(withMirrors.overall.includeMirrors).toBe(true)
    expect(withMirrors.overall.rate).toBeCloseTo(2 / 4)
    expect(withMirrors.overall.mirror?.n).toBe(1)
  })

  it('a week without pairings has no rate', () => {
    const points = winRateTrend({ ...input, includeMirrors: false })
    expect(points).toHaveLength(5)
    expect(points[0].overall.rate).toBeNull()
    expect(points[0].overall.nonMirror.n).toBe(0)
    expect(points[0].provisional).toBe(false)
  })

  it('only counts pairings of the bucket tournaments', () => {
    const other = held(playTournament(1, 12))
    const points = winRateTrend({
      ...input,
      tournaments: [T, other],
      standings: [...rows, ...standingsOf(other, ['x', 'y'])],
      pairings: [...pairings, pairing(other, 1, 1, 2, 'player1Win')],
      includeMirrors: false,
    })
    expect(points[3].overall.nonMirror).toEqual({ W: 1, L: 0, T: 0, n: 1 })
    expect(points[4].overall.nonMirror.n).toBe(2)
  })

  it('flags a bucket with a tournament lacking pairing data as provisional', () => {
    const noPairings = playTournament(2, 3, { granularity: ['tournamentMetadata', 'standings'] })
    const points = winRateTrend({ ...input, tournaments: [T, noPairings], standings: [...rows, ...standingsOf(noPairings, ['x'])], includeMirrors: false })
    expect(points[4].provisional).toBe(true)
  })
})
