import { describe, it, expect } from 'vitest'
import { groupIntoSeries } from '../utils/series'
import type { MatchSeries } from '../utils/series'
import type { MatchLog, MatchResult, SeriesEnd, SeriesRow, TestingPlan } from '../types'
import { matchesTarget, planAnalysis, planProgress } from './planStats'

const PLAN_ID = 'plan1'
const VERSION_ID = 'ver1'

let counter = 0

interface Spec {
  results?: MatchResult[]
  archetype?: string
  bestOf?: 1 | 3
  end?: SeriesEnd
  planId?: string | null
  versionId?: string
  addedToPlanAt?: string
  rowCreatedAt?: string
  sessionDate?: string
  primaryCause?: string
  scope?: 'game' | 'series'
  gameOverrides?: Partial<MatchLog>[]
  verification?: 'verified' | 'legacy_assumed'
  noVersion?: boolean
}

function build(spec: Spec = {}): MatchSeries {
  counter += 1
  const id = `s${counter}`
  const results = spec.results ?? ['win']
  const bestOf = spec.bestOf ?? (results.length > 1 ? 3 : 1)
  const sessionDate = spec.sessionDate ?? '2026-11-01'
  const versionId = spec.versionId ?? VERSION_ID
  const games: MatchLog[] = results.map((result, i) => ({
    id: `${id}-g${i + 1}`,
    seriesId: id,
    sessionId: 'sess',
    sessionDate,
    sessionType: 'testing',
    location: 'home',
    myDeck: 'Dragapult',
    myDeckVersion: 'v1',
    ...(spec.noVersion ? {} : { myDeckVersionId: versionId }),
    bestOf,
    opponentDeck: spec.archetype ?? 'dragapult',
    opponentArchetypeId: spec.archetype ?? 'dragapult',
    opponentDeckConfidence: 'certain',
    result,
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: spec.primaryCause ?? '',
    gameNumber: i + 1,
    createdAt: `${sessionDate}T10:${String(counter % 60).padStart(2, '0')}:0${i}.000Z`,
    ...(spec.gameOverrides?.[i] ?? {}),
  }))
  const end: SeriesEnd = spec.end ?? 'decided'
  const row: SeriesRow = {
    id,
    sessionId: 'sess',
    ...(spec.noVersion ? {} : { myDeckVersionId: versionId }),
    bestOf,
    verification: spec.verification ?? 'verified',
    ...(spec.verification === 'legacy_assumed' ? {} : { end }),
    ...(spec.planId === null ? {} : { testingPlanId: spec.planId ?? PLAN_ID }),
    ...(spec.addedToPlanAt ? { addedToPlanAt: spec.addedToPlanAt } : {}),
    ...(spec.scope ? { assessmentScope: spec.scope } : {}),
    context: {
      sessionId: 'sess',
      sessionDate,
      sessionType: 'testing',
      location: 'home',
      myDeck: 'Dragapult',
      myDeckVersion: 'v1',
      bestOf,
      opponentDeck: spec.archetype ?? 'dragapult',
      opponentArchetypeId: spec.archetype ?? 'dragapult',
      opponentDeckConfidence: 'certain',
      primaryCause: spec.primaryCause ?? '',
    },
    createdAt: spec.rowCreatedAt ?? `${sessionDate}T10:00:00.000Z`,
    updatedAt: `${sessionDate}T10:00:00.000Z`,
  }
  return groupIntoSeries(games, [row])[0]
}

function many(count: number, spec: Spec = {}): MatchSeries[] {
  return Array.from({ length: count }, () => build(spec))
}

function plan(overrides: Partial<TestingPlan> = {}): TestingPlan {
  return {
    id: PLAN_ID,
    name: 'Plan',
    deckId: 'deck1',
    deckVersionId: VERSION_ID,
    deckName: 'Dragapult',
    versionLabel: 'v1',
    hypothesis: '',
    format: 'mixed',
    targets: [
      { archetypeId: 'dragapult', archetypeName: 'Dragapult', targetMatches: 10 },
      { archetypeId: 'zoroark', archetypeName: 'Zoroark', targetMatches: 10 },
    ],
    skillObjectives: [],
    origin: { kind: 'manual' },
    revisions: [],
    status: 'active',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('matchesTarget', () => {
  it('matches the exact archetype id only', () => {
    const t = plan().targets[0]
    expect(matchesTarget(build({ archetype: 'dragapult' }), t)).toBe(true)
    expect(matchesTarget(build({ archetype: 'gardevoir' }), t)).toBe(false)
  })
})

describe('planProgress', () => {
  it('does not compensate: extra matches of one target never cover another', () => {
    const p = planProgress(plan(), many(20, { archetype: 'dragapult' }))
    const dragapult = p.targets[0]
    expect(dragapult.completed).toBe(20)
    expect(dragapult.counted).toBe(10)
    expect(p.ratio).toBe(0.5)
    expect(p.countedTotal).toBe(10)
    expect(p.targetTotal).toBe(20)
    expect(p.pending).toBe(10)
  })

  it('counts ties toward progress', () => {
    const p = planProgress(plan(), [build({ results: ['tie'], end: 'time' })])
    expect(p.targets[0].counted).toBe(1)
    expect(p.targets[0].record.ties).toBe(1)
  })

  it('does not count an abandoned series', () => {
    const p = planProgress(plan(), [build({ results: ['win'], end: 'abandoned' })])
    expect(p.notFinalized).toBe(1)
    expect(p.countedTotal).toBe(0)
    expect(p.targets[0].counted).toBe(0)
  })

  it('counts a BO3 as one match', () => {
    const p = planProgress(plan(), [build({ results: ['win', 'loss', 'win'] })])
    expect(p.targets[0].completed).toBe(1)
  })

  it('ignores a series of another deck version even with the same plan id', () => {
    const p = planProgress(plan(), [build({ versionId: 'other' }), build()])
    expect(p.targets[0].completed).toBe(1)
    expect(p.overall.n).toBe(1)
  })

  it('excludes a series whose deck version is unknown', () => {
    const p = planProgress(plan(), [build({ noVersion: true }), build()])
    expect(p.targets[0].completed).toBe(1)
    expect(p.overall.n).toBe(1)
  })

  it('ignores a series of another plan', () => {
    const p = planProgress(plan(), [build({ planId: 'other' }), build({ planId: null })])
    expect(p.overall.n).toBe(0)
  })

  it('reports a non-target archetype as off-plan without touching targets', () => {
    const p = planProgress(plan(), [build({ archetype: 'gardevoir' })])
    expect(p.offPlan.n).toBe(1)
    expect(p.countedTotal).toBe(0)
    expect(p.targets.every(t => t.completed === 0)).toBe(true)
    expect(p.overall.n).toBe(1)
  })

  it('counts series added after the plan was created as retroactive', () => {
    const old = build({ addedToPlanAt: '2026-11-05T00:00:00.000Z', rowCreatedAt: '2026-10-20T10:00:00.000Z', sessionDate: '2026-10-20' })
    const fresh = build({ addedToPlanAt: '2026-11-05T00:00:00.000Z' })
    expect(planProgress(plan(), [old, fresh]).retroactive).toBe(1)
  })

  it('is empty and null-safe for a plan without series', () => {
    const p = planProgress(plan(), [])
    expect(p.ratio).toBe(0)
    expect(p.overall.n).toBe(0)
    expect(p.targets.every(t => t.winRate === null)).toBe(true)
  })

  it('computes win rates from match counts per target', () => {
    const p = planProgress(plan(), [
      build({ results: ['win'] }),
      build({ results: ['loss'] }),
      build({ results: ['win'], archetype: 'zoroark' }),
    ])
    expect(p.targets[0].winRate?.rate).toBe(0.5)
    expect(p.targets[1].winRate?.rate).toBe(1)
  })
})

describe('planAnalysis', () => {
  it('returns null rates for an empty plan', () => {
    const a = planAnalysis(plan(), [], null)
    expect(a.overall.winRate).toBeNull()
    expect(a.overall.tieRate).toBeNull()
    expect(a.matchups.every(m => m.winRate === null)).toBe(true)
    expect(a.baseline).toBeNull()
  })

  it('computes overall match win rate and tie rate from matches', () => {
    const a = planAnalysis(plan(), [
      build({ results: ['win'] }),
      build({ results: ['loss'] }),
      build({ results: ['tie'], end: 'time' }),
      build({ results: ['win'] }),
    ], null)
    expect(a.overall.record.n).toBe(4)
    expect(a.overall.winRate?.rate).toBe(0.5)
    expect(a.overall.tieRate).toBe(0.25)
  })

  it('counts first and second per game, not per match', () => {
    const bo3 = build({
      results: ['win', 'loss', 'win'],
      gameOverrides: [{ firstOrSecond: 'first' }, { firstOrSecond: 'second' }, { firstOrSecond: 'second' }],
    })
    const bo1 = build({ results: ['loss'], gameOverrides: [{ firstOrSecond: 'first' }] })
    const a = planAnalysis(plan(), [bo3, bo1], null)
    expect(a.firstSecond.first).toEqual({ wins: 1, games: 2 })
    expect(a.firstSecond.second).toEqual({ wins: 1, games: 2 })
  })

  it('respects the assessment unit', () => {
    const perGame = build({
      results: ['win', 'loss'],
      gameOverrides: [{ setupQuality: 5 }, { setupQuality: 1, brickLevel: 'heavy' }],
      bestOf: 3,
      end: 'time',
    })
    const perSeries = build({
      results: ['win', 'win'],
      scope: 'series',
      gameOverrides: [{ setupQuality: 4, brickLevel: 'mild' }, { setupQuality: 4, brickLevel: 'mild' }],
    })
    const a = planAnalysis(plan(), [perGame, perSeries], null)
    const game = a.assessments.find(x => x.unit === 'game')
    const series = a.assessments.find(x => x.unit === 'series')
    expect(game).toEqual({ unit: 'game', avgSetup: 3, brickRate: 0.5, n: 2 })
    expect(series).toEqual({ unit: 'series', avgSetup: 4, brickRate: 1, n: 1 })
  })

  it('uses the match-level primary cause and leaves wins out', () => {
    const a = planAnalysis(plan(), [
      build({ results: ['loss'], primaryCause: 'Prized key card' }),
      build({ results: ['loss'], primaryCause: 'Prized key card' }),
      build({ results: ['tie'], end: 'time', primaryCause: 'Time' }),
      build({ results: ['win'], primaryCause: 'Misplay' }),
      build({ results: ['loss'], end: 'abandoned', primaryCause: 'Ignored' }),
    ], null)
    expect(a.lossCauses).toEqual([
      { cause: 'Prized key card', count: 2 },
      { cause: 'Time', count: 1 },
    ])
  })

  it('computes from series alone when the plan version row is gone', () => {
    const orphan = plan({ deckVersionId: VERSION_ID, versionLabel: 'v1 (deleted)' })
    const a = planAnalysis(orphan, [build()], null)
    expect(a.overall.record.n).toBe(1)
  })

  it('analysis excludes a series whose deck version is unknown', () => {
    const a = planAnalysis(plan(), [build({ noVersion: true }), build()], null)
    expect(a.overall.record.n).toBe(1)
    expect(a.firstSecond.first.games).toBe(1)
  })

  it('defensively drops series of another version', () => {
    const a = planAnalysis(plan(), [build(), build({ versionId: 'other' })], null)
    expect(a.overall.record.n).toBe(1)
  })
})

describe('baseline', () => {
  const baseline = [
    build({ planId: null, archetype: 'dragapult', results: ['win'] }),
    build({ planId: null, archetype: 'dragapult', results: ['loss'] }),
    build({ planId: null, archetype: 'gardevoir', results: ['win'] }),
  ]

  it('is null without a baseline version', () => {
    expect(planAnalysis(plan(), [], null).baseline).toBeNull()
  })

  it('restricts the overall row to targets and keeps the unrestricted line', () => {
    const b = planAnalysis(plan(), [], baseline).baseline
    expect(b?.overallOnTargets.record.n).toBe(2)
    expect(b?.overallAll.record.n).toBe(3)
    expect(b?.overallOnTargets.winRate?.rate).toBe(0.5)
  })

  it('compares like with like: the plan side on targets leaves off-plan matches out', () => {
    const own = [
      build({ archetype: 'dragapult', results: ['win'] }),
      build({ archetype: 'zoroark', results: ['loss'] }),
      build({ archetype: 'gardevoir', results: ['win'] }),
    ]
    const a = planAnalysis(plan(), own, baseline)
    expect(a.overall.record.n).toBe(3)
    expect(a.onTargets.record.n).toBe(2)
    expect(a.onTargets.winRate?.rate).toBe(0.5)
  })

  it('reports the plan side on targets as null, not zero, without target matches', () => {
    const a = planAnalysis(plan(), [build({ archetype: 'gardevoir' })], null)
    expect(a.onTargets.record.n).toBe(0)
    expect(a.onTargets.winRate).toBeNull()
  })

  it('lists matchups without baseline data as null, not zero', () => {
    const b = planAnalysis(plan(), [], baseline).baseline
    const zoroark = b?.perTarget.find(t => t.archetypeId === 'zoroark')
    expect(zoroark?.record.n).toBe(0)
    expect(zoroark?.winRate).toBeNull()
    const dragapult = b?.perTarget.find(t => t.archetypeId === 'dragapult')
    expect(dragapult?.winRate?.rate).toBe(0.5)
  })

  it('filters by format and by dates on the session date', () => {
    const mixed = [
      build({ planId: null, results: ['win'], bestOf: 1, sessionDate: '2026-09-10' }),
      build({ planId: null, results: ['win', 'win'], bestOf: 3, sessionDate: '2026-09-20' }),
      build({ planId: null, results: ['loss'], bestOf: 1, sessionDate: '2026-10-05' }),
      build({ planId: null, results: ['loss', 'loss'], bestOf: 3, sessionDate: '2026-10-15' }),
    ]
    const all = planAnalysis(plan(), [], mixed).baseline
    const bo3 = planAnalysis(plan(), [], mixed, { format: 'bo3' }).baseline
    const bo1 = planAnalysis(plan(), [], mixed, { format: 'bo1' }).baseline
    const september = planAnalysis(plan(), [], mixed, { from: '2026-09-01', to: '2026-09-30' }).baseline
    const edge = planAnalysis(plan(), [], mixed, { from: '2026-09-20', to: '2026-10-05' }).baseline
    expect(all?.overallAll.record.n).toBe(4)
    expect(bo3?.overallAll.record.n).toBe(2)
    expect(bo1?.overallAll.record.n).toBe(2)
    expect(september?.overallAll.record.n).toBe(2)
    expect(edge?.overallAll.record.n).toBe(2)
    expect(all?.filter).toEqual({})
    expect(bo3?.filter).toEqual({ format: 'bo3' })
  })
})

describe('adjusted comparison', () => {
  const weighted = plan({
    targets: [
      { archetypeId: 'a', archetypeName: 'A', targetMatches: 6 },
      { archetypeId: 'b', archetypeName: 'B', targetMatches: 4 },
    ],
  })

  function outcomes(archetype: string, wins: number, total: number, planId: string | null): MatchSeries[] {
    return Array.from({ length: total }, (_, i) =>
      build({ archetype, planId, results: [i < wins ? 'win' : 'loss'] }))
  }

  it('uses common target weights on both sides', () => {
    const planSeries = [...outcomes('a', 3, 4, PLAN_ID), ...outcomes('b', 1, 4, PLAN_ID)]
    const baselineSeries = [...outcomes('a', 1, 4, null), ...outcomes('b', 3, 4, null)]
    const adjusted = planAnalysis(weighted, planSeries, baselineSeries).baseline?.adjusted
    expect(adjusted?.weights).toEqual([
      { archetypeId: 'a', weight: 0.6 },
      { archetypeId: 'b', weight: 0.4 },
    ])
    expect(adjusted?.coveredWeight).toBe(1)
    expect(adjusted?.plan).toBeCloseTo(0.55, 10)
    expect(adjusted?.baseline).toBeCloseTo(0.45, 10)
    expect(adjusted?.missing).toEqual([])
    expect(adjusted?.covered).toHaveLength(2)
  })

  it('is withheld under 50% covered weight and lists what is missing', () => {
    const planSeries = [...outcomes('a', 1, 2, PLAN_ID), ...outcomes('b', 3, 4, PLAN_ID)]
    const baselineSeries = [...outcomes('a', 1, 4, null), ...outcomes('b', 3, 4, null)]
    const adjusted = planAnalysis(weighted, planSeries, baselineSeries).baseline?.adjusted
    expect(adjusted?.coveredWeight).toBeCloseTo(0.4, 10)
    expect(adjusted?.plan).toBeNull()
    expect(adjusted?.baseline).toBeNull()
    expect(adjusted?.covered.map(c => c.archetypeId)).toEqual(['b'])
    expect(adjusted?.missing).toEqual([{ archetypeId: 'a', planN: 2, baselineN: 4 }])
  })

  it('needs at least 3 matches on both sides to cover a matchup', () => {
    const planSeries = [...outcomes('a', 2, 3, PLAN_ID), ...outcomes('b', 2, 3, PLAN_ID)]
    const baselineSeries = [...outcomes('a', 2, 3, null), ...outcomes('b', 1, 2, null)]
    const adjusted = planAnalysis(weighted, planSeries, baselineSeries).baseline?.adjusted
    expect(adjusted?.covered.map(c => c.archetypeId)).toEqual(['a'])
    expect(adjusted?.missing).toEqual([{ archetypeId: 'b', planN: 3, baselineN: 2 }])
    expect(adjusted?.coveredWeight).toBeCloseTo(0.6, 10)
    expect(adjusted?.plan).toBeCloseTo(2 / 3, 10)
  })
})
