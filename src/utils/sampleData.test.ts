import { describe, it, expect, beforeEach, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from '../db/database'
import { loadSampleData, removeSampleData, isSampleId } from './sampleData'
import { groupIntoSeries } from './series'
import { planProgress } from '../stats/planStats'
import { sampleReview } from '../ai/reviews/__fixtures__/review'
import type { MatchLog, TestingPlan } from '../types'

const NOW = new Date('2026-08-24T12:00:00.000Z')

async function clearAll() {
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.sessions.clear(), db.decks.clear(), db.deckVersions.clear(), db.testingPlans.clear(), db.aiReviews.clear()])
}

describe('loadSampleData', () => {
  beforeEach(clearAll)

  it('creates a deck with two versions and two sessions', async () => {
    const counts = await loadSampleData(NOW)
    expect(counts.decks).toBe(1)
    expect(counts.versions).toBe(2)
    expect(counts.sessions).toBe(2)
    expect(await db.decks.count()).toBe(1)
    expect(await db.deckVersions.count()).toBe(2)
  })

  it('creates matches that group into series, with best-of-threes intact', async () => {
    await loadSampleData(NOW)
    const rows = await db.matchLogs.toArray()
    const series = groupIntoSeries(rows)

    expect(series).toHaveLength(12)
    expect(rows.length).toBeGreaterThan(series.length) // some matches took several games
    const bo3 = series.filter(s => s.isBO3)
    expect(bo3.length).toBe(5)
    expect(bo3.every(s => s.games.length >= 2 && s.games.length <= 3)).toBe(true)
  })

  it('gives every game a globally unique id, which cloud sync requires', async () => {
    await loadSampleData(NOW)
    const rows = await db.matchLogs.toArray()
    const ids = rows.map(r => r.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every(isSampleId)).toBe(true)
    // The uuid tail is what makes them unique, not the prefix.
    expect(ids.every(id => id.length > 'sample-'.length + 30)).toBe(true)
  })

  it('leaves the loss diagnosis empty on matches that were won', async () => {
    await loadSampleData(NOW)
    const series = groupIntoSeries(await db.matchLogs.toArray())
    for (const s of series) {
      const causes = s.games.map(x => x.primaryCause)
      if (s.result === 'win') expect(causes.every(c => c === '')).toBe(true)
      else expect(causes.every(c => c !== '')).toBe(true)
    }
  })

  it('records a hypothesis and its verdict so the export can show the loop closing', async () => {
    await loadSampleData(NOW)
    const versions = await db.deckVersions.orderBy('createdAt').toArray()
    expect(versions[0].hypothesis).toContain('One Boss is enough')
    expect(versions[0].hypothesisVerdict).toBe('rejected')
    expect(versions[1].hypothesis).toContain('second Boss')
  })

  it('changes the decklist between versions so the diff has something to report', async () => {
    await loadSampleData(NOW)
    const versions = await db.deckVersions.orderBy('createdAt').toArray()
    const bossIn = (cards: MatchLog[] | undefined) => cards
    expect(bossIn).toBeDefined()
    const boss = (label: string) =>
      versions.find(v => v.versionLabel === label)!.deckCards!.find(c => c.name === "Boss's Orders")!.quantity
    expect(boss('v1.0.0')).toBe(1)
    expect(boss('v1.1.0')).toBe(2)
  })

  it('is idempotent enough to run twice without colliding ids', async () => {
    await loadSampleData(NOW)
    const first = await db.matchLogs.count()
    await loadSampleData(NOW)
    expect(await db.matchLogs.count()).toBe(first * 2)
  })
})

describe('sample series rows', () => {
  beforeEach(clearAll)

  it('loads series rows including a timed-out match', async () => {
    await loadSampleData(NOW)
    const rows = await db.series.toArray()
    expect(rows).toHaveLength(12)
    expect(rows.every(r => isSampleId(r.id) && r.verification === 'verified' && r.end !== undefined)).toBe(true)
    const timed = rows.filter(r => r.end === 'time')
    expect(timed).toHaveLength(1)

    const games = await db.matchLogs.toArray()
    expect(games.every(game => rows.some(r => r.id === game.seriesId))).toBe(true)
    const series = groupIntoSeries(games, rows)
    expect(series.every(s => s.status === 'verified' && s.suspicious.length === 0)).toBe(true)
    expect(series.find(s => s.seriesId === timed[0].id)?.end).toBe('time')
  })

  it('links each series row to its session and deck version', async () => {
    await loadSampleData(NOW)
    const sessionIds = new Set((await db.sessions.toArray()).map(s => s.id))
    const versionIds = new Set((await db.deckVersions.toArray()).map(v => v.id))
    for (const row of await db.series.toArray()) {
      expect(sessionIds.has(row.sessionId)).toBe(true)
      expect(versionIds.has(row.myDeckVersionId ?? '')).toBe(true)
    }
  })
})

describe('removeSampleData', () => {
  beforeEach(clearAll)

  it('removes sample series rows only', async () => {
    await db.series.put({
      id: 'my-real-series', sessionId: 's', verification: 'legacy_assumed', createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      context: {
        sessionId: 's', sessionDate: '2026-08-24', sessionType: 'league', location: '', myDeck: 'My deck',
        myDeckVersion: 'v1', opponentDeck: 'Charizard ex', opponentDeckConfidence: 'certain', primaryCause: '',
      },
    })
    await loadSampleData(NOW)
    await removeSampleData()
    expect((await db.series.toArray()).map(r => r.id)).toEqual(['my-real-series'])
  })

  it('removes everything it created', async () => {
    await loadSampleData(NOW)
    const removed = await removeSampleData()

    expect(removed.games).toBeGreaterThan(0)
    expect(await db.matchLogs.count()).toBe(0)
    expect(await db.sessions.count()).toBe(0)
    expect(await db.decks.count()).toBe(0)
    expect(await db.deckVersions.count()).toBe(0)
  })

  it('leaves real data alone', async () => {
    await db.decks.put({ id: 'my-real-deck', name: 'My deck', archetype: '', createdAt: NOW.toISOString() })
    await db.matchLogs.put({
      id: 'my-real-game', seriesId: 'real', sessionId: 's', sessionDate: '2026-08-24', sessionType: 'league',
      location: '', myDeck: 'My deck', myDeckVersion: 'v1', opponentDeck: 'Charizard ex',
      opponentDeckConfidence: 'certain', result: 'win', firstOrSecond: 'first', setupQuality: 4,
      brickLevel: 'none', primaryCause: '', createdAt: NOW.toISOString(),
    })

    await loadSampleData(NOW)
    await removeSampleData()

    expect((await db.decks.toArray()).map(d => d.id)).toEqual(['my-real-deck'])
    expect((await db.matchLogs.toArray()).map(m => m.id)).toEqual(['my-real-game'])
  })
})

describe('removeSampleData and AI reviews', () => {
  beforeEach(clearAll)

  it('removes the reviews of the removed sample games and series, and keeps the others', async () => {
    await loadSampleData(NOW)
    const [sampleGame] = await db.matchLogs.toArray()
    await db.aiReviews.bulkPut([
      sampleReview({ id: 'of-sample-game', gameId: sampleGame.id, seriesId: sampleGame.seriesId as string, inputHash: 'a' }),
      sampleReview({ id: 'of-sample-series', kind: 'series', gameId: undefined, seriesId: sampleGame.seriesId as string, inputHash: 'b' }),
      sampleReview({ id: 'of-real-game', gameId: 'my-real-game', seriesId: 'real', inputHash: 'c' }),
    ])

    await removeSampleData()

    expect((await db.aiReviews.toArray()).map(r => r.id)).toEqual(['of-real-game'])
  })

  it('also removes sample reviews whose game or series is already gone', async () => {
    await db.aiReviews.bulkPut([
      sampleReview({ id: 'orphan-game', gameId: 'sample-game-gone', seriesId: 'real-series', inputHash: 'a' }),
      sampleReview({ id: 'orphan-series', kind: 'series', gameId: undefined, seriesId: 'sample-series-gone', inputHash: 'b' }),
      sampleReview({ id: 'of-real-game', gameId: 'my-real-game', seriesId: 'real', inputHash: 'c' }),
    ])

    await removeSampleData()

    expect((await db.aiReviews.toArray()).map(r => r.id)).toEqual(['of-real-game'])
  })

  it('is one transaction: a failure part way removes nothing', async () => {
    await loadSampleData(NOW)
    const [sampleGame] = await db.matchLogs.toArray()
    await db.aiReviews.put(sampleReview({ id: 'of-sample-game', gameId: sampleGame.id, seriesId: sampleGame.seriesId as string }))
    const before = { games: await db.matchLogs.count(), reviews: await db.aiReviews.count(), plans: await db.testingPlans.count() }
    const failing = vi.spyOn(db.decks, 'bulkDelete').mockRejectedValueOnce(new Error('disk full'))

    await expect(removeSampleData()).rejects.toThrow('disk full')
    failing.mockRestore()

    expect({ games: await db.matchLogs.count(), reviews: await db.aiReviews.count(), plans: await db.testingPlans.count() }).toEqual(before)
  })
})

describe('sample testing plan', () => {
  beforeEach(clearAll)

  const REAL_PLAN: TestingPlan = {
    id: 'my-real-plan', name: 'Real plan', deckId: 'my-real-deck', deckVersionId: 'my-real-version',
    deckName: 'My deck', versionLabel: 'v1', hypothesis: 'Mine', format: 'mixed',
    targets: [{ archetypeId: 'charizard-ex', archetypeName: 'Charizard ex', targetMatches: 3 }],
    skillObjectives: [], origin: { kind: 'manual' }, revisions: [], status: 'active',
    createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  }

  it('loads one plan with two targets for the sample version', async () => {
    const counts = await loadSampleData(NOW)
    const plans = await db.testingPlans.toArray()

    expect(counts.plans).toBe(1)
    expect(plans).toHaveLength(1)
    const [plan] = plans
    expect(isSampleId(plan.id)).toBe(true)
    expect(plan.targets).toHaveLength(2)
    expect(plan.status).toBe('active')
    const version = await db.deckVersions.get(plan.deckVersionId)
    expect(version?.versionLabel).toBe(plan.versionLabel)
    expect((await db.decks.get(plan.deckId))?.name).toBe(plan.deckName)
  })

  it('puts some sample series in the plan, one of them off-plan, and leaves the rest out', async () => {
    await loadSampleData(NOW)
    const [plan] = await db.testingPlans.toArray()
    const rows = await db.series.toArray()
    const members = rows.filter(r => r.testingPlanId === plan.id)

    expect(members.length).toBeGreaterThan(0)
    expect(members.length).toBeLessThan(rows.length)
    expect(members.every(r => r.myDeckVersionId === plan.deckVersionId)).toBe(true)

    const targetIds = new Set(plan.targets.map(t => t.archetypeId))
    const offPlan = members.filter(r => !targetIds.has(r.context.opponentArchetypeId ?? ''))
    expect(offPlan).toHaveLength(1)

    const series = groupIntoSeries(await db.matchLogs.toArray(), rows).filter(s => s.row?.testingPlanId === plan.id)
    const progress = planProgress(plan, series)
    expect(progress.countedTotal).toBeGreaterThan(0)
    expect(progress.targets.every(t => t.completed > 0)).toBe(true)
    expect(progress.offPlan.n).toBe(1)
  })

  it('sample plan loads and removes without touching real plans', async () => {
    await db.testingPlans.put(REAL_PLAN)
    await db.series.put({
      id: 'my-real-series', sessionId: 's', verification: 'legacy_assumed', testingPlanId: 'my-real-plan',
      createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
      context: {
        sessionId: 's', sessionDate: '2026-08-24', sessionType: 'league', location: '', myDeck: 'My deck',
        myDeckVersion: 'v1', opponentDeck: 'Charizard ex', opponentDeckConfidence: 'certain', primaryCause: '',
      },
    })
    await loadSampleData(NOW)
    const removed = await removeSampleData()

    expect(removed.plans).toBe(1)
    expect((await db.testingPlans.toArray()).map(p => p.id)).toEqual(['my-real-plan'])
    expect(await db.testingPlans.get('my-real-plan')).toEqual(REAL_PLAN)
    expect((await db.series.get('my-real-series'))?.testingPlanId).toBe('my-real-plan')
  })

  it('removing the sample plan clears it from a real series that joined it', async () => {
    await loadSampleData(NOW)
    const [plan] = await db.testingPlans.toArray()
    await db.series.put({
      id: 'my-real-series', sessionId: 's', verification: 'legacy_assumed', testingPlanId: plan.id,
      createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
      context: {
        sessionId: 's', sessionDate: '2026-08-24', sessionType: 'league', location: '', myDeck: 'My deck',
        myDeckVersion: 'v1', opponentDeck: 'Charizard ex', opponentDeckConfidence: 'certain', primaryCause: '',
      },
    })
    await removeSampleData()

    const kept = await db.series.get('my-real-series')
    expect(kept).toBeDefined()
    expect(kept?.testingPlanId).toBeUndefined()
    expect(await db.testingPlans.count()).toBe(0)
  })
})
