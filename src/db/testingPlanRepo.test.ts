import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from './database'
import {
  checkPlanCompatibility,
  createPlan,
  updatePlan,
  duplicatePlan,
  validatePlanInput,
  setPlanStatus,
  deletePlan,
  restorePlan,
  assignSeriesToPlan,
  findDanglingPlanRefs,
  PlanLockedError,
  PlanValidationError,
  type PlanInput,
  type PlanOriginDraft,
} from './testingPlanRepo'
import {
  createSeries,
  updateSeriesContext,
  undo,
  resetIdFactory,
  SeriesValidationError,
  UndoConflictError,
  type NewGame,
  type NewSeriesInput,
} from './seriesRepo'
import { groupIntoSeries } from '../utils/series'
import { sampleSnapshot } from '../meta/__fixtures__/snapshot'
import type { Deck, DeckVersion, MatchLog, MethodologyVersion, PlanTarget, Session, TestingPlan } from '../types'

const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
const OTHER_DECK: Deck = { id: 'd2', name: 'Gholdengo', archetype: 'Gholdengo', createdAt: '2026-08-01T00:00:00.000Z' }
const V1: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' }
const V2: DeckVersion = { id: 'v2', deckId: 'd1', versionLabel: 'v2.0.0', createdAt: '2026-08-02T00:00:00.000Z' }
const V9: DeckVersion = { id: 'v9', deckId: 'd2', versionLabel: 'g1', createdAt: '2026-08-01T00:00:00.000Z' }

const TARGET: PlanTarget = { archetypeId: 'a1', archetypeName: 'Gardevoir ex', targetMatches: 5 }

function planInput(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    name: 'Gardevoir test',
    deckId: 'd1',
    deckVersionId: 'v1',
    hypothesis: 'The extra Counter Catcher beats Gardevoir',
    format: 'mixed',
    targets: [TARGET],
    status: 'active',
    ...overrides,
  }
}

function plan(overrides: Partial<TestingPlan> = {}): TestingPlan {
  return {
    ...planInput(),
    id: 'p1',
    deckName: 'Dragapult Dusknoir',
    versionLabel: 'v1.0.0',
    skillObjectives: [],
    origin: { kind: 'manual' },
    revisions: [],
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  }
}

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: 's1',
    type: 'testing',
    location: 'online',
    sessionDate: '2026-08-18',
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    bestOf: 3,
    isActive: true,
    createdAt: '2026-08-18T09:00:00.000Z',
    ...overrides,
  }
}

function newGame(overrides: Partial<NewGame> = {}): NewGame {
  return {
    opponentDeck: 'Gardevoir ex',
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: '',
    ...overrides,
  }
}

function seriesInput(overrides: Partial<NewSeriesInput> = {}): NewSeriesInput {
  return {
    session: session(),
    deck: DECK,
    version: V1,
    context: { opponentDeck: 'Gardevoir ex', opponentArchetypeId: 'a1', opponentDeckConfidence: 'certain', primaryCause: '' },
    bestOf: 3,
    end: 'decided',
    games: [newGame({ result: 'win' }), newGame({ result: 'win' })],
    ...overrides,
  }
}

function bo1Input(overrides: Partial<NewSeriesInput> = {}): NewSeriesInput {
  return seriesInput({ bestOf: 1, games: [newGame({ result: 'win' })], ...overrides })
}

let n = 0
function legacyLog(overrides: Partial<MatchLog> = {}): MatchLog {
  n += 1
  return {
    id: `m${n}`,
    sessionId: 's1',
    sessionDate: '2026-08-18',
    sessionType: 'testing',
    location: 'online',
    myDeck: 'Dragapult Dusknoir',
    myDeckVersion: 'v1.0.0',
    myDeckId: 'd1',
    myDeckVersionId: 'v1',
    bestOf: 1,
    opponentDeck: 'Gardevoir ex',
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: '',
    createdAt: `2026-08-10T10:${String(n).padStart(2, '0')}:00.000Z`,
    ...overrides,
  }
}

const byId = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id))

describe('testing plan repository', () => {
  beforeEach(async () => {
    n = 0
    resetIdFactory()
    await db.open()
    await Promise.all([
      db.matchLogs.clear(),
      db.sessions.clear(),
      db.decks.clear(),
      db.deckVersions.clear(),
      db.series.clear(),
      db.testingPlans.clear(),
    ])
    await db.decks.bulkAdd([DECK, OTHER_DECK])
    await db.deckVersions.bulkAdd([V1, V2, V9])
    await db.sessions.add(session())
  })

  afterEach(() => resetIdFactory())

  it('snapshots deck and version names at creation', async () => {
    const created = await createPlan(planInput({ baselineVersionId: 'v2' }))
    expect(created.deckName).toBe('Dragapult Dusknoir')
    expect(created.versionLabel).toBe('v1.0.0')
    expect(created.baselineVersionLabel).toBe('v2.0.0')
    expect(created.skillObjectives).toEqual([])
    expect(created.origin).toEqual({ kind: 'manual' })
    expect(created.revisions).toEqual([])

    await db.decks.update('d1', { name: 'Renamed deck' })
    await db.deckVersions.update('v1', { versionLabel: 'renamed' })
    const stored = await db.testingPlans.get(created.id)
    expect(stored?.deckName).toBe('Dragapult Dusknoir')
    expect(stored?.versionLabel).toBe('v1.0.0')
  })

  it('rejects zero targets and targetMatches < 1', async () => {
    await expect(createPlan(planInput({ targets: [] }))).rejects.toBeInstanceOf(PlanValidationError)
    await expect(createPlan(planInput({ targets: [{ ...TARGET, targetMatches: 0 }] })))
      .rejects.toBeInstanceOf(PlanValidationError)
    expect(await db.testingPlans.count()).toBe(0)
  })

  it('compatibility', () => {
    const ok = { myDeckVersionId: 'v1', bestOf: 1 as const, gameCount: 1 }
    expect(checkPlanCompatibility(plan(), { ...ok, myDeckVersionId: 'v2' })).toBe('version_mismatch')
    expect(checkPlanCompatibility(plan({ format: 'bo1' }), { ...ok, bestOf: 3, gameCount: 2 })).toBe('format_mismatch')
    expect(checkPlanCompatibility(plan({ status: 'archived' }), ok)).toBe('plan_not_active')
    expect(checkPlanCompatibility(plan({ status: 'completed' }), ok)).toBe('plan_not_active')
    expect(checkPlanCompatibility(plan(), { ...ok, myDeckVersionId: undefined })).toBe('unknown_version')

    expect(checkPlanCompatibility(plan(), ok)).toBeNull()
    expect(checkPlanCompatibility(plan(), { ...ok, bestOf: 3, gameCount: 3 })).toBeNull()
    expect(checkPlanCompatibility(plan({ format: 'bo1' }), { ...ok, bestOf: undefined })).toBeNull()
    expect(checkPlanCompatibility(plan({ format: 'bo3' }), { ...ok, bestOf: 3 })).toBeNull()
    expect(checkPlanCompatibility(plan({ format: 'bo3' }), ok)).toBe('format_mismatch')
    expect(checkPlanCompatibility(plan({ format: 'bo3' }), { ...ok, bestOf: undefined })).toBe('format_mismatch')
  })

  it('createSeries with a plan writes testingPlanId on the row', async () => {
    const p = await createPlan(planInput())
    const { row, games } = await createSeries(seriesInput({ testingPlanId: p.id }))
    expect(row.testingPlanId).toBe(p.id)
    expect((await db.series.get(row.id))?.testingPlanId).toBe(p.id)
    for (const g of games) expect(g).not.toHaveProperty('testingPlanId')
  })

  it('createSeries with an incompatible plan throws and writes nothing', async () => {
    const bo1Plan = await createPlan(planInput({ format: 'bo1' }))
    const otherVersion = await createPlan(planInput({ deckVersionId: 'v2' }))
    await expect(createSeries(seriesInput({ testingPlanId: bo1Plan.id }))).rejects.toBeInstanceOf(SeriesValidationError)
    await expect(createSeries(seriesInput({ testingPlanId: otherVersion.id }))).rejects.toBeInstanceOf(SeriesValidationError)
    await expect(createSeries(seriesInput({ testingPlanId: 'missing' }))).rejects.toBeInstanceOf(SeriesValidationError)
    await setPlanStatus(bo1Plan.id, 'archived')
    await expect(createSeries(bo1Input({ testingPlanId: bo1Plan.id }))).rejects.toBeInstanceOf(SeriesValidationError)
    expect(await db.series.count()).toBe(0)
    expect(await db.matchLogs.count()).toBe(0)
  })

  it('two active plans: series belongs only to the chosen one', async () => {
    const a = await createPlan(planInput({ name: 'A' }))
    const b = await createPlan(planInput({ name: 'B' }))
    const { row } = await createSeries(seriesInput({ testingPlanId: b.id }))
    expect(await db.series.where('testingPlanId').equals(a.id).count()).toBe(0)
    expect((await db.series.where('testingPlanId').equals(b.id).toArray()).map(r => r.id)).toEqual([row.id])
  })

  it('delete clears membership and undo restores it exactly', async () => {
    const p = await createPlan(planInput())
    const keep = await createPlan(planInput({ name: 'Other plan' }))
    await db.sessions.update('s1', { testingPlanId: p.id })
    await db.sessions.add(session({ id: 's2', testingPlanId: keep.id }))
    const { row } = await createSeries(seriesInput({ testingPlanId: p.id }))
    await db.matchLogs.bulkAdd([legacyLog({ id: 'legacy' })])
    await assignSeriesToPlan('legacy', p.id)
    const { row: other } = await createSeries(bo1Input({ testingPlanId: keep.id }))

    const snapshot = async () => ({
      plans: byId(await db.testingPlans.toArray()),
      series: byId(await db.series.toArray()),
      sessions: byId(await db.sessions.toArray()),
      games: byId(await db.matchLogs.toArray()),
    })
    const before = await snapshot()

    const deleted = await deletePlan(p.id)
    expect(deleted.plan).toEqual(before.plans.find(x => x.id === p.id))
    expect([...deleted.seriesIds].sort()).toEqual([row.id, 'legacy'].sort())
    expect(deleted.sessionIds).toEqual(['s1'])
    expect(await db.testingPlans.get(p.id)).toBeUndefined()
    expect((await db.series.get(row.id))?.testingPlanId).toBeUndefined()
    expect((await db.series.get('legacy'))?.testingPlanId).toBeUndefined()
    expect((await db.sessions.get('s1'))?.testingPlanId).toBeUndefined()
    expect((await db.series.get(other.id))?.testingPlanId).toBe(keep.id)
    expect((await db.sessions.get('s2'))?.testingPlanId).toBe(keep.id)
    expect(byId(await db.matchLogs.toArray())).toEqual(before.games)

    await restorePlan(deleted)
    expect(await snapshot()).toEqual(before)
  })

  it('restorePlan reports the matches and sessions that stayed in another plan', async () => {
    const p = await createPlan(planInput())
    const other = await createPlan(planInput({ name: 'Other plan' }))
    await db.sessions.put(session({ testingPlanId: p.id }))
    const { row: moved } = await createSeries(bo1Input({ testingPlanId: p.id }))
    const { row: stays } = await createSeries(bo1Input({ testingPlanId: p.id }))

    const deleted = await deletePlan(p.id)
    await assignSeriesToPlan(moved.id, other.id)
    await db.sessions.update('s1', { testingPlanId: other.id })

    const result = await restorePlan(deleted)
    expect(result).toEqual({ seriesKeptElsewhere: 1, sessionsKeptElsewhere: 1 })
    expect((await db.series.get(moved.id))?.testingPlanId).toBe(other.id)
    expect((await db.series.get(stays.id))?.testingPlanId).toBe(p.id)
  })

  it('restorePlan reports nothing kept elsewhere on a clean undo', async () => {
    const p = await createPlan(planInput())
    await createSeries(bo1Input({ testingPlanId: p.id }))
    const result = await restorePlan(await deletePlan(p.id))
    expect(result).toEqual({ seriesKeptElsewhere: 0, sessionsKeptElsewhere: 0 })
  })

  it('archive keeps all series', async () => {
    const p = await createPlan(planInput())
    await createSeries(seriesInput({ testingPlanId: p.id }))
    await createSeries(bo1Input({ testingPlanId: p.id }))
    const games = await db.matchLogs.count()

    await setPlanStatus(p.id, 'archived')
    expect((await db.testingPlans.get(p.id))?.status).toBe('archived')
    expect(await db.series.where('testingPlanId').equals(p.id).count()).toBe(2)
    expect(await db.matchLogs.count()).toBe(games)
  })

  it('setPlanStatus sets completedAt on completed', async () => {
    const p = await createPlan(planInput())
    await setPlanStatus(p.id, 'completed')
    const stored = await db.testingPlans.get(p.id)
    expect(stored?.status).toBe('completed')
    expect(stored?.completedAt).toEqual(expect.any(String))
  })

  it('assignSeriesToPlan sets addedToPlanAt and can remove membership with null', async () => {
    const p = await createPlan(planInput())
    const { row } = await createSeries(seriesInput())
    expect(row.testingPlanId).toBeUndefined()

    const added = await assignSeriesToPlan(row.id, p.id)
    const stored = await db.series.get(row.id)
    expect(stored?.testingPlanId).toBe(p.id)
    expect(stored?.addedToPlanAt).toEqual(expect.any(String))
    expect(added.before.row?.testingPlanId).toBeUndefined()
    expect(added.after.row?.testingPlanId).toBe(p.id)

    await assignSeriesToPlan(row.id, null)
    const removed = await db.series.get(row.id)
    expect(removed?.testingPlanId).toBeUndefined()
    expect(removed?.addedToPlanAt).toBeUndefined()
    expect(removed?.verification).toBe('verified')
  })

  it('assignSeriesToPlan refuses an incompatible plan and writes nothing', async () => {
    const bo1Plan = await createPlan(planInput({ format: 'bo1' }))
    const otherVersion = await createPlan(planInput({ deckVersionId: 'v2' }))
    const archived = await createPlan(planInput())
    await setPlanStatus(archived.id, 'archived')
    const { row } = await createSeries(seriesInput())
    const before = await db.series.get(row.id)

    await expect(assignSeriesToPlan(row.id, bo1Plan.id)).rejects.toBeInstanceOf(SeriesValidationError)
    await expect(assignSeriesToPlan(row.id, otherVersion.id)).rejects.toBeInstanceOf(SeriesValidationError)
    await expect(assignSeriesToPlan(row.id, archived.id)).rejects.toBeInstanceOf(SeriesValidationError)
    await expect(assignSeriesToPlan(row.id, 'missing')).rejects.toBeInstanceOf(SeriesValidationError)
    expect(await db.series.get(row.id)).toEqual(before)
  })

  it('validation', async () => {
    const versions = [V1, V2, V9]
    expect(validatePlanInput(planInput(), versions)).toEqual([])
    expect(validatePlanInput(planInput({ baselineVersionId: 'v2' }), versions)).toEqual([])

    const invalid: PlanInput[] = [
      planInput({ targets: [TARGET, { ...TARGET, archetypeName: 'Same id' }] }),
      planInput({ targets: [{ ...TARGET, targetMatches: 2.5 }] }),
      planInput({ targets: [{ ...TARGET, targetMatches: 0 }] }),
      planInput({ targets: [{ ...TARGET, targetMatches: -1 }] }),
      planInput({ targets: [{ ...TARGET, targetMatches: Number.NaN }] }),
      planInput({ targets: [{ ...TARGET, targetWinRate: 101 }] }),
      planInput({ targets: [{ ...TARGET, targetWinRate: 55.5 }] }),
      planInput({ baselineVersionId: 'v9' }),
      planInput({ baselineVersionId: 'v1' }),
      planInput({ deckVersionId: 'v9' }),
    ]
    for (const input of invalid) {
      const errors = validatePlanInput(input, versions)
      expect(errors.length).toBeGreaterThan(0)
      for (const e of errors) expect(e).toEqual(expect.any(String))
      await expect(createPlan(input)).rejects.toBeInstanceOf(PlanValidationError)
    }
    expect(await db.testingPlans.count()).toBe(0)
  })

  it('identity lock', async () => {
    const locked = await createPlan(planInput())
    await createSeries(seriesInput({ testingPlanId: locked.id }))
    await expect(updatePlan(locked.id, { deckVersionId: 'v2' })).rejects.toBeInstanceOf(PlanLockedError)
    await expect(updatePlan(locked.id, { deckId: 'd2', deckVersionId: 'v9' })).rejects.toBeInstanceOf(PlanLockedError)
    expect((await db.testingPlans.get(locked.id))?.deckVersionId).toBe('v1')
    // Same value is not a change.
    await expect(updatePlan(locked.id, { deckVersionId: 'v1', name: 'Renamed' })).resolves.toBeUndefined()

    const free = await createPlan(planInput())
    await updatePlan(free.id, { deckVersionId: 'v2' })
    const stored = await db.testingPlans.get(free.id)
    expect(stored?.deckVersionId).toBe('v2')
    expect(stored?.versionLabel).toBe('v2.0.0')
  })

  it('format change validation', async () => {
    const p = await createPlan(planInput({ format: 'mixed' }))
    await createSeries(seriesInput({ testingPlanId: p.id }))
    await expect(updatePlan(p.id, { format: 'bo1' })).rejects.toBeInstanceOf(PlanValidationError)
    expect((await db.testingPlans.get(p.id))?.format).toBe('mixed')
    await updatePlan(p.id, { format: 'bo3' })
    expect((await db.testingPlans.get(p.id))?.format).toBe('bo3')
  })

  it('revisions recorded', async () => {
    const p = await createPlan(planInput())
    const newTargets = [{ ...TARGET, targetMatches: 8 }]
    await updatePlan(p.id, { hypothesis: 'Revised hypothesis' })
    await updatePlan(p.id, { targets: newTargets })
    await updatePlan(p.id, { notes: 'not tracked' })

    const stored = await db.testingPlans.get(p.id)
    expect(stored?.hypothesis).toBe('Revised hypothesis')
    expect(stored?.targets).toEqual(newTargets)
    expect(stored?.revisions).toHaveLength(2)
    expect(stored?.revisions[0]).toMatchObject({ field: 'hypothesis', previous: p.hypothesis })
    expect(stored?.revisions[1]).toMatchObject({ field: 'targets', previous: [TARGET] })
    expect(stored?.revisions[0].at).toEqual(expect.any(String))
  })

  it('updatePlan rejects an invalid patch', async () => {
    const p = await createPlan(planInput())
    await expect(updatePlan(p.id, { targets: [] })).rejects.toBeInstanceOf(PlanValidationError)
    await expect(updatePlan(p.id, { baselineVersionId: 'v1' })).rejects.toBeInstanceOf(PlanValidationError)
    expect(await db.testingPlans.get(p.id)).toEqual(p)
  })

  it('duplicatePlan', async () => {
    const p = await createPlan(planInput({ format: 'bo3', notes: 'original notes' }))
    await createSeries(seriesInput({ testingPlanId: p.id }))
    await setPlanStatus(p.id, 'completed')

    const copy = await duplicatePlan(p.id, 'v2')
    expect(copy.id).not.toBe(p.id)
    expect(copy.name).toBe('Gardevoir test (copy)')
    expect(copy.deckId).toBe('d1')
    expect(copy.deckVersionId).toBe('v2')
    expect(copy.versionLabel).toBe('v2.0.0')
    expect(copy.hypothesis).toBe(p.hypothesis)
    expect(copy.format).toBe('bo3')
    expect(copy.targets).toEqual(p.targets)
    expect(copy.status).toBe('active')
    expect(copy.revisions).toEqual([])
    expect(await db.series.where('testingPlanId').equals(copy.id).count()).toBe(0)

    await expect(duplicatePlan(p.id, 'v9')).rejects.toBeInstanceOf(PlanValidationError)
    await expect(duplicatePlan(p.id, 'v1')).rejects.toBeInstanceOf(PlanValidationError)
    expect(await db.testingPlans.count()).toBe(2)
  })

  it('legacy assignment keeps legacy status', async () => {
    const p = await createPlan(planInput())
    await db.matchLogs.add(legacyLog({ id: 'old' }))
    const before = await db.matchLogs.toArray()

    const mutation = await assignSeriesToPlan('old', p.id)
    const row = await db.series.get('old')
    expect(row?.verification).toBe('legacy_assumed')
    expect(row).not.toHaveProperty('end')
    expect(row?.testingPlanId).toBe(p.id)
    expect(row?.addedToPlanAt).toEqual(expect.any(String))
    const [grouped] = groupIntoSeries(await db.matchLogs.toArray(), await db.series.toArray())
    expect(grouped.status).toBe('legacy_assumed_finalized')

    await undo(mutation)
    expect(await db.series.get('old')).toBeUndefined()
    expect(await db.matchLogs.toArray()).toEqual(before)
  })

  it('legacy assignment refuses a series whose games do not all carry the same version', async () => {
    const p = await createPlan(planInput())
    const noVersion = legacyLog({ id: 'g1', seriesId: 'bo3', bestOf: 3, gameNumber: 1 })
    delete noVersion.myDeckVersionId
    await db.matchLogs.bulkAdd([noVersion, legacyLog({ id: 'g2', seriesId: 'bo3', bestOf: 3, gameNumber: 2 })])
    await db.matchLogs.bulkAdd([
      legacyLog({ id: 'h1', seriesId: 'mixed', gameNumber: 1, bestOf: 3 }),
      legacyLog({ id: 'h2', seriesId: 'mixed', gameNumber: 2, bestOf: 3, myDeckVersionId: 'v2' }),
    ])
    const games = byId(await db.matchLogs.toArray())

    await expect(assignSeriesToPlan('bo3', p.id)).rejects.toBeInstanceOf(SeriesValidationError)
    await expect(assignSeriesToPlan('mixed', p.id)).rejects.toBeInstanceOf(SeriesValidationError)
    expect(await db.series.count()).toBe(0)
    expect(byId(await db.matchLogs.toArray())).toEqual(games)
  })

  it('undo after subsequent changes is refused', async () => {
    const p = await createPlan(planInput())
    const { row } = await createSeries(seriesInput())
    const mutation = await assignSeriesToPlan(row.id, p.id)
    await updateSeriesContext(row.id, { roundNumber: 4 })
    await expect(undo(mutation)).rejects.toBeInstanceOf(UndoConflictError)
    expect((await db.series.get(row.id))?.testingPlanId).toBe(p.id)
  })

  it('dangling plan id', async () => {
    const p = await createPlan(planInput())
    const { row: member } = await createSeries(seriesInput({ testingPlanId: p.id }))
    const { row: orphan } = await createSeries(bo1Input())
    // Another device deleted the plan; only the reference synced here.
    await db.series.update(orphan.id, { testingPlanId: 'ghost-plan' })

    expect(await findDanglingPlanRefs()).toEqual([orphan.id])
    expect((await db.series.where('testingPlanId').equals(p.id).toArray()).map(r => r.id)).toEqual([member.id])
  })
})

describe('plans made from a snapshot', () => {
  const ORIGIN: PlanOriginDraft = {
    kind: 'meta',
    snapshotId: 'snap-1',
    strategy: 'share',
    params: {
      budget: 10,
      topN: 4,
      minShare: 0.02,
      minPerTarget: 1,
      allocation: [{ archetypeId: 'a1', matches: 6 }, { archetypeId: 'a2', matches: 4 }],
    },
  }
  const TARGETS: PlanTarget[] = [
    { archetypeId: 'a1', archetypeName: 'Gardevoir ex', targetMatches: 6 },
    { archetypeId: 'a2', archetypeName: 'Charizard ex', targetMatches: 4 },
  ]

  beforeEach(async () => {
    await db.open()
    await Promise.all([db.series.clear(), db.testingPlans.clear(), db.decks.clear(), db.deckVersions.clear(), db.metaSnapshots.clear()])
    await db.decks.bulkAdd([DECK])
    await db.deckVersions.bulkAdd([V1, V2])
    await db.metaSnapshots.add(sampleSnapshot())
  })

  it('createPlan without origin stays manual', async () => {
    const created = await createPlan(planInput())
    expect(created.origin).toEqual({ kind: 'manual' })
    expect((await db.testingPlans.get(created.id))?.origin).toEqual({ kind: 'manual' })
  })

  it('meta origin copies the snapshot methodology, not the caller\'s', async () => {
    const forged: MethodologyVersion = { ...sampleSnapshot().methodology, statsDefinitions: 'forged/9', mappingSet: 'ms1-00000000' }
    const created = await createPlan(planInput({ targets: TARGETS }), { ...ORIGIN, methodology: forged } as PlanOriginDraft)
    const stored = await db.testingPlans.get(created.id)
    expect(stored?.origin).toEqual({
      kind: 'meta',
      snapshotId: 'snap-1',
      strategy: 'share',
      params: ORIGIN.params,
      methodology: sampleSnapshot().methodology,
    })
  })

  it('missing snapshot refused, nothing written', async () => {
    await expect(createPlan(planInput({ targets: TARGETS }), { ...ORIGIN, snapshotId: 'ghost' }))
      .rejects.toThrow('The snapshot behind these targets no longer exists')
    await expect(createPlan(planInput({ targets: TARGETS }), { ...ORIGIN, snapshotId: 'ghost' })).rejects.toBeInstanceOf(PlanValidationError)
    expect(await db.testingPlans.count()).toBe(0)
  })

  it('duplicatePlan keeps the meta origin', async () => {
    const source = await createPlan(planInput({ targets: TARGETS }), ORIGIN)
    const copy = await duplicatePlan(source.id, 'v2')
    expect(copy.origin).toEqual(source.origin)
    expect((await db.testingPlans.get(copy.id))?.origin).toEqual(source.origin)
  })

  it('updatePlan of targets keeps origin and records a revision', async () => {
    const source = await createPlan(planInput({ targets: TARGETS }), ORIGIN)
    await updatePlan(source.id, { targets: [{ archetypeId: 'a1', archetypeName: 'Gardevoir ex', targetMatches: 9 }] })
    const stored = await db.testingPlans.get(source.id)
    expect(stored?.origin).toEqual(source.origin)
    expect(stored?.revisions.map(r => r.field)).toEqual(['targets'])
    expect(stored?.targets[0].targetMatches).toBe(9)
  })

  it('deleting the snapshot later leaves the plan\'s targets and origin unchanged', async () => {
    const source = await createPlan(planInput({ targets: TARGETS }), ORIGIN)
    const before = await db.testingPlans.get(source.id)
    await db.metaSnapshots.delete('snap-1')
    expect(await db.testingPlans.get(source.id)).toEqual(before)
  })
})
