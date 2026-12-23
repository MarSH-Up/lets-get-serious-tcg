import { beforeEach, describe, expect, it } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from '../../db/database'
import { createSeries, resetIdFactory } from '../../db/seriesRepo'
import type { NewGame, NewSeriesInput } from '../../db/seriesRepo'
import { createPlan } from '../../db/testingPlanRepo'
import type { PlanInput } from '../../db/testingPlanRepo'
import { groupIntoSeries } from '../../utils/series'
import { planAnalysis, planProgress } from '../../stats/planStats'
import { PLAYER_DIAGNOSIS_FIELDS } from '../../../shared/ai/gameInput.ts'
import { clampRate, toolResultSchema, validateToolInput } from '../../../shared/ai/tools.ts'
import type { ClientToolName, ToolResult } from '../../../shared/ai/tools.ts'
import { byteLength } from '../../../shared/ai/anonymize.ts'
import type { Deck, DeckCard, DeckVersion, MatchLog, MatchResult, Session, TestingPlan } from '../../types'
import { createScrubber } from '../parser/anonymizeLog'
import { createToolContext, label } from './context'
import type { ToolContext } from './context'
import { executeToolCall } from './executor'
import { getDeckList, getMyMatches, getPlanProgress, listDeckVersions } from './personalTools'

const NOW = new Date('2026-11-29T12:00:00.000Z')
const DECK: Deck = { id: 'd1', name: 'Fictional Deck', archetype: 'Fiction', createdAt: '2026-08-01T00:00:00.000Z' }
const V1: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0', createdAt: '2026-08-01T00:00:00.000Z' }
const V2: DeckVersion = { id: 'v2', deckId: 'd1', versionLabel: 'v2.0', createdAt: '2026-08-02T00:00:00.000Z' }

const card = (name: string, quantity: number, extra: Partial<DeckCard> = {}): DeckCard => ({
  pokewalletId: `pw-${name}`,
  name,
  setCode: 'TST',
  setName: 'Test Set',
  cardNumber: '1',
  quantity,
  ...extra,
})

function ctx(overrides: Partial<Parameters<typeof createToolContext>[0]> = {}): ToolContext {
  return createToolContext({ now: NOW, scrub: t => t, ...overrides })
}

function session(versionId: string, id = `s-${versionId}`): Session {
  return {
    id,
    type: 'testing',
    location: 'ZZ-PLACE',
    sessionDate: '2026-08-18',
    myDeckId: 'd1',
    myDeckVersionId: versionId,
    bestOf: 1,
    isActive: true,
    createdAt: '2026-08-18T09:00:00.000Z',
  }
}

const MARK = 'ZZ-DIAG'

/** The real scrubber of the parser (Task 5), as Task 10 builds it from the names of the game. */
const standIn = (names: string[]): ((text: string) => string) => createScrubber(names)

function game(result: MatchResult, extra: Partial<NewGame> = {}): NewGame {
  return {
    opponentDeck: 'Gardevoir ex',
    opponentArchetypeId: 'a1',
    opponentDeckConfidence: 'certain',
    result,
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: '',
    ...extra,
  }
}

function input(version: DeckVersion, results: MatchResult[], extra: Partial<NewSeriesInput> = {}): NewSeriesInput {
  return {
    session: session(version.id),
    deck: DECK,
    version,
    context: { opponentDeck: 'Gardevoir ex', opponentArchetypeId: 'a1', opponentDeckConfidence: 'certain', primaryCause: '' },
    bestOf: results.length > 1 ? 3 : 1,
    end: 'decided',
    games: results.map(r => game(r)),
    ...extra,
  }
}

let clock = 0
/** Creates a series and pins its createdAt so ordering is deterministic. */
async function seed(version: DeckVersion, results: MatchResult[], extra: Partial<NewSeriesInput> = {}): Promise<string> {
  clock += 1
  const { row, games } = await createSeries(input(version, results, extra))
  const createdAt = `2026-09-${String(clock).padStart(2, '0')}T10:00:00.000Z`
  await db.series.update(row.id, { createdAt })
  for (const g of games) await db.matchLogs.update(g.id, { createdAt })
  return row.id
}

function planInput(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    name: 'Fiction plan',
    deckId: 'd1',
    deckVersionId: 'v1',
    hypothesis: 'More draw support helps',
    format: 'bo1',
    targets: [
      { archetypeId: 'a1', archetypeName: 'Gardevoir ex', targetMatches: 3 },
      { archetypeId: 'a2', archetypeName: 'Gholdengo ex', targetMatches: 2 },
    ],
    status: 'active',
    ...overrides,
  }
}

async function run(name: ClientToolName, args: unknown, c: ToolContext = ctx()): Promise<ToolResult> {
  const validated = validateToolInput(name, args)
  if (!validated.ok) throw new Error(validated.message)
  const handler = { get_my_matches: getMyMatches, get_plan_progress: getPlanProgress, list_deck_versions: listDeckVersions, get_deck_list: getDeckList }[
    name as 'get_my_matches' | 'get_plan_progress' | 'list_deck_versions' | 'get_deck_list'
  ]
  const result = await handler(validated.value, c)
  expect(toolResultSchema(name).safeParse(result).success).toBe(true)
  return result
}

function okData<T>(result: ToolResult): { data: T; coverage: Extract<ToolResult, { ok: true }>['coverage']; truncated: boolean; result: Extract<ToolResult, { ok: true }> } {
  if (!result.ok) throw new Error(`expected ok, got ${result.error}`)
  return { data: result.data as T, coverage: result.coverage, truncated: result.truncated, result }
}

interface MatchesData {
  record: { wins: number; losses: number; ties: number; n: number; notFinalized: number; inconsistent: number; legacyAssumed: number }
  winRate: { rate: number; low: number; high: number } | null
  tieRate: number | null
  series: { seriesId: string; games: unknown[] | null }[]
}

const matchArgs = (over: Record<string, unknown> = {}) => ({
  deckVersionId: 'v1', planId: null, opponentArchetypeId: null, includeGames: true, limit: 20, ...over,
})

const TABLES = ['sessions', 'decks', 'deckVersions', 'matchLogs', 'archetypes', 'series', 'testingPlans', 'archetypeMappings', 'metaSnapshots', 'aiReviews'] as const
async function snapshotAll(): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {}
  for (const t of TABLES) out[t] = await db.table(t).toArray()
  return out
}

describe('personal data tools', () => {
  beforeEach(async () => {
    clock = 0
    resetIdFactory()
    await db.open()
    await Promise.all(TABLES.map(t => db.table(t).clear()))
    await db.decks.add(DECK)
    await db.deckVersions.bulkAdd([V1, V2])
    await db.sessions.bulkAdd([session('v1'), session('v2')])
  })

  describe('get_my_matches', () => {
    it('by deck version returns the record and newest series first', async () => {
      const ids = [
        await seed(V1, ['win']),
        await seed(V1, ['loss']),
        await seed(V1, ['win']),
        await seed(V1, ['tie']),
        await seed(V1, ['win']),
      ]
      const { data, coverage, result } = okData<MatchesData>(await run('get_my_matches', matchArgs()))
      expect(data.record).toMatchObject({ wins: 3, losses: 1, ties: 1, n: 5 })
      expect(data.winRate?.rate).toBe(0.6)
      expect(data.tieRate).toBe(0.2)
      expect(data.series.map(s => s.seriesId)).toEqual([...ids].reverse())
      expect(coverage).toMatchObject({ numerator: 5, denominator: 5, unit: 'matches' })
      expect(result.provenance).toMatchObject({ source: 'personal_db', asOf: NOW.toISOString(), methodology: 'lgs-stats-6.3' })
      expect(result.provenance.description).toContain('v1.0')
    })

    it('n = 0 yields null rates and ok true with coverage 0 of 0', async () => {
      const { data, coverage, truncated } = okData<MatchesData>(await run('get_my_matches', matchArgs({ deckVersionId: 'v2' })))
      expect(data.record.n).toBe(0)
      expect(data.winRate).toBeNull()
      expect(data.tieRate).toBeNull()
      expect(data.series).toEqual([])
      expect(coverage).toMatchObject({ numerator: 0, denominator: 0 })
      expect(truncated).toBe(false)
    })

    it('includeGames false returns games null', async () => {
      await seed(V1, ['win', 'loss', 'win'])
      const off = okData<MatchesData>(await run('get_my_matches', matchArgs({ includeGames: false }))).data
      expect(off.series[0].games).toBeNull()
      const on = okData<MatchesData>(await run('get_my_matches', matchArgs({ includeGames: true }))).data
      expect(on.series[0].games).toHaveLength(3)
    })

    it('limit 2 of 5 gives coverage 2 of 5', async () => {
      for (let i = 0; i < 5; i += 1) await seed(V1, ['win'])
      const { data, coverage } = okData<MatchesData>(await run('get_my_matches', matchArgs({ limit: 2 })))
      expect(data.series).toHaveLength(2)
      expect(data.record.n).toBe(5)
      expect(coverage).toMatchObject({ numerator: 2, denominator: 5 })
    })

    it('abandoned and inconsistent series are excluded and counted', async () => {
      await seed(V1, ['win'])
      await seed(V1, ['win'], { end: 'abandoned' })
      const bad = await seed(V1, ['win', 'win'], { bestOf: 3 })
      await db.matchLogs.where('seriesId').equals(bad).delete()
      const { data, coverage } = okData<MatchesData>(await run('get_my_matches', matchArgs()))
      expect(data.record).toMatchObject({ n: 1, notFinalized: 1, inconsistent: 1 })
      expect(data.series).toHaveLength(1)
      expect(coverage.exclusions).toMatchObject({ notFinalized: 1, inconsistent: 1, unknownVersion: 0 })
      expect(coverage).toMatchObject({ numerator: 1, denominator: 1 })
    })

    it('series without a version id are counted in exclusions.unknownVersion', async () => {
      await seed(V1, ['win'])
      const legacy: MatchLog = {
        id: 'legacy-1', sessionId: 'gone', sessionDate: '2026-07-01', sessionType: 'testing', location: 'ZZ-PLACE',
        myDeck: DECK.name, myDeckVersion: 'old', myDeckId: 'd1', bestOf: 1, opponentDeck: 'Gardevoir ex', opponentArchetypeId: 'a1',
        opponentDeckConfidence: 'certain', result: 'loss', firstOrSecond: 'first', setupQuality: 3, brickLevel: 'none',
        primaryCause: '', createdAt: '2026-07-01T10:00:00.000Z',
      }
      await db.matchLogs.add(legacy)
      const { data, coverage } = okData<MatchesData>(await run('get_my_matches', matchArgs()))
      expect(coverage.exclusions.unknownVersion).toBe(1)
      expect(data.record.n).toBe(1)
      expect(data.series).toHaveLength(1)
    })

    it('opponentArchetypeId narrows the matches', async () => {
      await seed(V1, ['win'])
      await seed(V1, ['loss'], { context: { opponentDeck: 'Gholdengo', opponentArchetypeId: 'a2', opponentDeckConfidence: 'certain', primaryCause: '' }, games: [game('loss', { opponentArchetypeId: 'a2', opponentDeck: 'Gholdengo' })] })
      const { data } = okData<MatchesData>(await run('get_my_matches', matchArgs({ opponentArchetypeId: 'a2' })))
      expect(data.record).toMatchObject({ n: 1, losses: 1 })
    })

    it('an unknown plan or version with no data is not_found', async () => {
      expect(await run('get_my_matches', matchArgs({ deckVersionId: null, planId: 'nope' }))).toMatchObject({ ok: false, error: 'not_found' })
      expect(await run('get_my_matches', matchArgs({ deckVersionId: 'nope' }))).toMatchObject({ ok: false, error: 'not_found' })
    })

    it('no diagnosis field or location is present', async () => {
      const text = Object.fromEntries(PLAYER_DIAGNOSIS_FIELDS.map(f => [f, `${MARK}-${f}`]))
      const overrides: Partial<NewGame> = {
        ...text,
        setupQuality: 5,
        brickLevel: 'heavy',
        pilotScore: 4242,
        avoidableLoss: true,
        prizeImpactLevel: 'decisive',
        prizeIssueType: `${MARK}-issue`,
        prizePlayaroundQuality: 'well_played',
        gameLog: 'ZZ-RAWLOG Player drew a card',
        openingHand: 'ZZ-HAND',
        unseenCards: 'ZZ-UNSEEN',
        prizedCardsRevealed: 'ZZ-PRIZED',
      }
      await seed(V1, ['loss'], {
        context: { opponentDeck: 'Gardevoir ex', opponentArchetypeId: 'a1', opponentDeckConfidence: 'certain', primaryCause: `${MARK}-cause`, secondaryCause: `${MARK}-second` },
        games: [game('loss', overrides as Partial<NewGame>)],
      })
      await db.series.toCollection().modify(r => { r.note = 'ZZ-NOTE' })
      await db.sessions.toCollection().modify(s => { s.notes = 'ZZ-SESSIONNOTE'; s.goal = 'ZZ-GOAL' })
      const result = await run('get_my_matches', matchArgs())
      const json = JSON.stringify(result)
      expect(json).toContain('"result":"loss"')
      for (const marker of [MARK, 'ZZ-PLACE', 'ZZ-RAWLOG', 'ZZ-HAND', 'ZZ-UNSEEN', 'ZZ-PRIZED', 'ZZ-NOTE', 'ZZ-SESSIONNOTE', 'ZZ-GOAL', '4242']) {
        expect(json).not.toContain(marker)
      }
      for (const key of ['setupQuality', 'brickLevel', 'primaryCause', 'location', 'notes', 'pilotScore', 'avoidableLoss', 'gameLog']) {
        expect(json).not.toContain(`"${key}"`)
      }
    })

    it('opponent labels are scrubbed and cut at 80', async () => {
      await seed(V1, ['win'], { context: { opponentDeck: `ZZ-REALNAME ${'y'.repeat(200)}`, opponentArchetypeId: 'a1', opponentDeckConfidence: 'certain', primaryCause: '' } })
      const c = ctx({ scrub: t => t.replaceAll('ZZ-REALNAME', 'Player') })
      const result = await run('get_my_matches', matchArgs(), c)
      const json = JSON.stringify(result)
      expect(json).not.toContain('ZZ-REALNAME')
      expect(json).toContain('Player')
      const row = okData<{ series: { opponentName: string }[] }>(result).data.series[0]
      expect(row.opponentName.length).toBeLessThanOrEqual(80)
    })

    it('an oversized result is trimmed and flagged', async () => {
      for (let i = 0; i < 20; i += 1) await seed(V1, ['win', 'loss', 'win'])
      const c = ctx({ maxBytes: 2_000 })
      const result = await run('get_my_matches', matchArgs(), c)
      const { data, coverage, truncated } = okData<MatchesData>(result)
      expect(truncated).toBe(true)
      expect(byteLength(result)).toBeLessThanOrEqual(2_000)
      expect(coverage.numerator).toBe(data.series.length)
      expect(coverage.denominator).toBe(20)
      expect(data.series.length).toBeGreaterThan(0)
      expect(data.series.length).toBeLessThan(20)
      expect(data.record.n).toBe(20)
    })

    it('goes through the executor with a JSON string', async () => {
      await seed(V1, ['win'])
      const result = await executeToolCall({ name: 'get_my_matches', arguments: JSON.stringify(matchArgs()) }, ctx())
      expect(result).toMatchObject({ ok: true, tool: 'get_my_matches' })
    })
  })

  describe('get_plan_progress', () => {
    async function seedPlan() {
      const plan = await createPlan(planInput({ baselineVersionId: 'v2' }))
      for (const results of [['win'], ['loss'], ['win']] as MatchResult[][]) {
        await seed(V1, results, { testingPlanId: plan.id })
      }
      await seed(V1, ['loss'], {
        testingPlanId: plan.id,
        context: { opponentDeck: 'Gholdengo', opponentArchetypeId: 'a2', opponentDeckConfidence: 'certain', primaryCause: 'ZZ-CAUSE' },
        games: [game('loss', { opponentArchetypeId: 'a2', opponentDeck: 'Gholdengo', primaryCause: 'ZZ-CAUSE', notes: 'ZZ-NOTES' })],
      })
      await seed(V1, ['win'], {
        testingPlanId: plan.id,
        context: { opponentDeck: 'Other', opponentArchetypeId: 'a9', opponentDeckConfidence: 'certain', primaryCause: '' },
        games: [game('win', { opponentArchetypeId: 'a9', opponentDeck: 'Other' })],
      })
      for (const results of [['win'], ['win'], ['loss']] as MatchResult[][]) await seed(V2, results)
      return plan
    }

    async function expectedFor(plan: TestingPlan) {
      const rows = await db.series.where('testingPlanId').equals(plan.id).toArray()
      const games = await db.matchLogs.where('seriesId').anyOf(rows.map(r => r.id)).toArray()
      const planSeries = groupIntoSeries(games, rows)
      const baseRows = await db.series.where('myDeckVersionId').equals('v2').toArray()
      const baseGames = await db.matchLogs.where('seriesId').anyOf(baseRows.map(r => r.id)).toArray()
      const baselineSeries = groupIntoSeries(baseGames, baseRows)
      return { progress: planProgress(plan, planSeries), analysis: planAnalysis(plan, planSeries, baselineSeries) }
    }

    interface PlanData {
      plan: { hypothesis: string; baselineVersionLabel: string | null; originKind: string }
      progress: {
        ratio: number; countedTotal: number; targetTotal: number; offPlan: { n: number }
        targets: { archetypeId: string; completed: number; counted: number; record: { wins: number; losses: number; ties: number; n: number }; winRate: { rate: number } | null }[]
      }
      analysis: {
        overall: { record: { n: number; wins: number }; tieRate: number | null }
        onTargets: { record: { n: number } }
        firstSecond: { first: { games: number; wins: number } }
        baseline: { overallOnTargets: { record: { n: number } }; adjusted: { missing: number } } | null
      }
    }

    it('matches planProgress and planAnalysis and omits assessments and lossCauses', async () => {
      const plan = await seedPlan()
      const stored = (await db.testingPlans.get(plan.id)) as TestingPlan
      const expected = await expectedFor(stored)
      const result = await run('get_plan_progress', { planId: plan.id })
      const { data, coverage } = okData<PlanData>(result)

      expect(data.progress.ratio).toBe(clampRate(expected.progress.ratio))
      expect(data.progress.countedTotal).toBe(expected.progress.countedTotal)
      expect(data.progress.targetTotal).toBe(expected.progress.targetTotal)
      expect(data.progress.offPlan.n).toBe(expected.progress.offPlan.n)
      expect(data.progress.targets).toHaveLength(2)
      expected.progress.targets.forEach((t, i) => {
        expect(data.progress.targets[i]).toMatchObject({
          archetypeId: t.target.archetypeId,
          completed: t.completed,
          counted: t.counted,
          record: { wins: t.record.wins, losses: t.record.losses, ties: t.record.ties, n: t.record.n },
        })
        expect(data.progress.targets[i].winRate?.rate).toBe(t.winRate === null ? undefined : clampRate(t.winRate.rate))
      })
      expect(data.analysis.overall.record.n).toBe(expected.analysis.overall.record.n)
      expect(data.analysis.overall.tieRate).toBe(expected.analysis.overall.tieRate === null ? null : clampRate(expected.analysis.overall.tieRate))
      expect(data.analysis.onTargets.record.n).toBe(expected.analysis.onTargets.record.n)
      expect(data.analysis.firstSecond.first).toEqual(expected.analysis.firstSecond.first)
      expect(data.analysis.baseline?.overallOnTargets.record.n).toBe(expected.analysis.baseline?.overallOnTargets.record.n)
      expect(data.analysis.baseline?.adjusted.missing).toBe(expected.analysis.baseline?.adjusted.missing.length)
      expect(data.plan.baselineVersionLabel).toBe('v2.0')
      expect(data.plan.originKind).toBe('manual')
      expect(coverage).toMatchObject({ numerator: expected.progress.countedTotal, denominator: expected.progress.targetTotal })

      const json = JSON.stringify(result)
      for (const word of ['assessments', 'lossCauses', 'ZZ-CAUSE', 'ZZ-NOTES', 'ZZ-PLACE', 'primaryCause']) expect(json).not.toContain(word)
    })

    it('a plan with no matches has null rates', async () => {
      const plan = await createPlan(planInput())
      const { data } = okData<PlanData>(await run('get_plan_progress', { planId: plan.id }))
      expect(data.progress.targets.every(t => t.winRate === null)).toBe(true)
      expect(data.analysis.baseline).toBeNull()
    })

    it('an unknown plan is not_found', async () => {
      expect(await run('get_plan_progress', { planId: 'missing' })).toMatchObject({ ok: false, tool: 'get_plan_progress', error: 'not_found' })
    })

    it('the plan hypothesis is scrubbed and cut at 500', async () => {
      const plan = await createPlan(planInput({ hypothesis: `ZZ-REALNAME says ${'h'.repeat(700)}` }))
      const c = ctx({ scrub: t => t.replaceAll('ZZ-REALNAME', 'Player') })
      const result = await run('get_plan_progress', { planId: plan.id }, c)
      const { data } = okData<PlanData>(result)
      expect(data.plan.hypothesis.length).toBeLessThanOrEqual(500)
      expect(data.plan.hypothesis.startsWith('Player says')).toBe(true)
      expect(JSON.stringify(result)).not.toContain('ZZ-REALNAME')
    })
  })

  describe('list_deck_versions', () => {
    interface VersionsData {
      deck: { id: string; name: string }
      versions: {
        id: string; label: string; cardCount: number; hypothesis: string | null
        diffFromPrevious: { added: unknown[]; removed: unknown[]; changed: unknown[] } | null
        record: { n: number; wins: number }; winRate: { rate: number } | null
      }[]
    }

    it('returns the diff between consecutive versions and each version record', async () => {
      await db.deckVersions.update('v1', { deckCards: [card('Alpha', 4), card('Bravo', 2)], hypothesis: 'ZZ-REALNAME first idea', notes: 'ZZ-VNOTE', hypothesisNotes: 'ZZ-HNOTE' })
      await db.deckVersions.update('v2', { deckCards: [card('Alpha', 3), card('Charlie', 1)], hypothesis: 'x'.repeat(400), hypothesisVerdict: 'confirmed' })
      await seed(V1, ['win'])
      await seed(V1, ['loss'])
      await seed(V2, ['win'])

      const c = ctx({ scrub: t => t.replaceAll('ZZ-REALNAME', 'Player') })
      const result = await run('list_deck_versions', { deckId: 'd1' }, c)
      const { data, coverage } = okData<VersionsData>(result)
      expect(data.deck).toEqual({ id: 'd1', name: 'Fictional Deck' })
      expect(data.versions.map(v => v.id)).toEqual(['v2', 'v1'])
      expect(data.versions[0].diffFromPrevious).toEqual({
        added: [{ name: 'Charlie', from: 0, to: 1 }],
        removed: [{ name: 'Bravo', from: 2, to: 0 }],
        changed: [{ name: 'Alpha', from: 4, to: 3 }],
      })
      expect(data.versions[1].diffFromPrevious).toBeNull()
      expect(data.versions[0].record).toMatchObject({ n: 1, wins: 1 })
      expect(data.versions[1].record).toMatchObject({ n: 2, wins: 1 })
      expect(data.versions[1].winRate?.rate).toBe(0.5)
      expect(data.versions[0].hypothesis?.length).toBe(300)
      expect(data.versions[0].cardCount).toBe(4)
      expect(data.versions[1].hypothesis).toBe('Player first idea')
      expect(coverage).toMatchObject({ numerator: 2, denominator: 2, unit: 'versions' })
      const json = JSON.stringify(result)
      for (const word of ['ZZ-REALNAME', 'ZZ-VNOTE', 'ZZ-HNOTE', 'ZZ-PLACE']) expect(json).not.toContain(word)
    })

    it('a version with no matches has null rates, and no list gives a null diff', async () => {
      const { data } = okData<VersionsData>(await run('list_deck_versions', { deckId: 'd1' }))
      expect(data.versions.every(v => v.winRate === null && v.record.n === 0)).toBe(true)
      expect(data.versions[0].diffFromPrevious).toBeNull()
    })

    it('an unknown deck is not_found', async () => {
      expect(await run('list_deck_versions', { deckId: 'nope' })).toMatchObject({ ok: false, error: 'not_found' })
    })
  })

  describe('get_deck_list', () => {
    interface ListData { deckVersionId: string; label: string; cardCount: number; cards: { name: string; setCode: string | null; number: string | null; quantity: number; isCritical: boolean; role: string | null }[] }

    it('returns structured cards; a text-only version is parsed; neither is no_data', async () => {
      await db.deckVersions.update('v1', { deckCards: [card('Alpha', 4, { role: 'attacker', cardType: 'Pokemon', isCritical: true }), card('Bravo', 2)] })
      const structured = okData<ListData>(await run('get_deck_list', { deckVersionId: 'v1' }))
      expect(structured.data.cardCount).toBe(6)
      expect(structured.data.cards[0]).toMatchObject({ name: 'Alpha', setCode: 'TST', number: '1', quantity: 4, role: 'attacker', isCritical: true })
      expect(structured.data.cards[1].isCritical).toBe(false)
      expect(structured.coverage).toMatchObject({ numerator: 2, denominator: 2, unit: 'cards' })

      await db.deckVersions.update('v2', { cardList: "4 N's Zorua JTG 97\n2 Boss's Orders PAL 172\nTotal cards: 6" })
      const parsed = okData<ListData>(await run('get_deck_list', { deckVersionId: 'v2' }))
      expect(parsed.data.cards).toEqual([
        { name: "N's Zorua", setCode: 'JTG', number: '97', quantity: 4, cardType: null, role: null, isCritical: false },
        { name: "Boss's Orders", setCode: 'PAL', number: '172', quantity: 2, cardType: null, role: null, isCritical: false },
      ])

      await db.deckVersions.add({ id: 'v3', deckId: 'd1', versionLabel: 'empty', createdAt: '2026-08-03T00:00:00.000Z' })
      expect(await run('get_deck_list', { deckVersionId: 'v3' })).toMatchObject({ ok: false, error: 'no_data' })
      expect(await run('get_deck_list', { deckVersionId: 'nope' })).toMatchObject({ ok: false, error: 'not_found' })
    })
  })

  it('tools write nothing', async () => {
    await db.deckVersions.update('v1', { deckCards: [card('Alpha', 4)] })
    const plan = await createPlan(planInput({ baselineVersionId: 'v2' }))
    await seed(V1, ['win'], { testingPlanId: plan.id })
    await seed(V2, ['loss'])
    const before = await snapshotAll()
    await run('get_my_matches', matchArgs())
    await run('get_my_matches', matchArgs({ deckVersionId: null, planId: plan.id }))
    await run('get_plan_progress', { planId: plan.id })
    await run('list_deck_versions', { deckId: 'd1' })
    await run('get_deck_list', { deckVersionId: 'v1' })
    expect(await snapshotAll()).toEqual(before)
  })

  describe('free text and catalog names', () => {
    const catalog = async () => {
      await db.archetypes.bulkAdd([
        { id: 'a1', name: 'Gardevoir ex', icons: [], source: 'limitless', updatedAt: '2026-08-01T00:00:00.000Z' },
        { id: 'custom-zorbo-brew', name: 'Zorbo Brew', icons: [], source: 'custom', updatedAt: '2026-08-01T00:00:00.000Z' },
      ])
    }
    const typed = (deck: string, archetype: string | undefined): Partial<NewSeriesInput> => ({
      context: { opponentDeck: deck, opponentArchetypeId: archetype, opponentDeckConfidence: 'certain', primaryCause: '' },
      games: [game('win', { opponentDeck: deck, opponentArchetypeId: archetype })],
    })

    it('a catalog archetype name replaces the typed opponent label; the typed label is used only without a match', async () => {
      await catalog()
      await seed(V1, ['win'], typed('Garde (Zorbo, zorbo@example.test)', 'a1'))
      await seed(V1, ['win'], typed('my pet deck www.example.test/x', undefined))
      const result = await run('get_my_matches', matchArgs(), ctx({ scrub: standIn(['Zorbo']) }))
      const names = okData<{ series: { opponentName: string }[] }>(result).data.series.map(s => s.opponentName)
      expect(names).toContain('Gardevoir ex')
      expect(names).toContain('my pet deck [removed]')
      expect(JSON.stringify(result)).not.toMatch(/Zorbo|example\.test/)
    })

    it('a custom archetype name is scrubbed, and so is its id', async () => {
      await catalog()
      await seed(V1, ['win'], typed('anything', 'custom-zorbo-brew'))
      const result = await run('get_my_matches', matchArgs(), ctx({ scrub: standIn(['Zorbo']) }))
      const row = okData<{ series: { opponentName: string; opponentArchetypeId: string }[] }>(result).data.series[0]
      expect(row.opponentName).toBe('[name] Brew')
      expect(row.opponentArchetypeId).toBe('[removed]')
      expect(JSON.stringify(result)).not.toMatch(/zorbo/i)
    })

    it('a custom archetype id holding a two-word name joined by hyphens is removed', async () => {
      await seed(V1, ['win'], typed('anything', 'custom-rival-seven-lugia'))
      const result = await run('get_my_matches', matchArgs(), ctx({ scrub: standIn(['Rival Seven']) }))
      const row = okData<{ series: { opponentArchetypeId: string }[] }>(result).data.series[0]
      expect(row.opponentArchetypeId).toBe('[removed]')
      expect(JSON.stringify(result)).not.toMatch(/rival-seven/i)
      expect(okData<MatchesData>(result).coverage.note).toContain('masked name cannot be used as input')
    })

    it('label() redacts e-mail addresses and URLs before clipping', async () => {
      await db.deckVersions.update('v1', { hypothesis: 'ask ann.lee@example.test or see https://example.test/a?b=1 and www.example.test' })
      const result = await run('list_deck_versions', { deckId: 'd1' })
      const hypothesis = okData<{ versions: { id: string; hypothesis: string | null }[] }>(result).data.versions.find(v => v.id === 'v1')?.hypothesis
      expect(hypothesis).toBe('ask [removed] or see [removed] and [removed]')
    })

    it('plan targets use the catalog name, custom ids and names are scrubbed', async () => {
      await catalog()
      const plan = await createPlan(planInput({
        targets: [
          { archetypeId: 'a1', archetypeName: 'typed Gardevoir (Zorbo)', targetMatches: 2 },
          { archetypeId: 'custom-zorbo-brew', archetypeName: 'Zorbo Brew', targetMatches: 2 },
        ],
      }))
      const result = await run('get_plan_progress', { planId: plan.id }, ctx({ scrub: standIn(['Zorbo']) }))
      const targets = okData<{ progress: { targets: { archetypeId: string; archetypeName: string }[] } }>(result).data.progress.targets
      expect(targets.map(t => t.archetypeName)).toEqual(['Gardevoir ex', '[name] Brew'])
      expect(targets.map(t => t.archetypeId)).toEqual(['a1', '[removed]'])
      expect(JSON.stringify(result)).not.toMatch(/zorbo/i)
    })

    it('a deck named by a person uses its catalog archetype name; card names parsed from text are scrubbed', async () => {
      await catalog()
      await db.decks.update('d1', { name: "Zorbo's Gardevoir", archetypeId: 'a1' })
      await db.deckVersions.update('v1', { cardList: "4 Zorbo's Pal ZZZ 1\n2 Boss's Orders PAL 172" })
      await db.deckVersions.update('v2', { cardList: "3 Zorbo's Pal ZZZ 1\n2 Boss's Orders PAL 172" })
      const c = ctx({ scrub: standIn(['Zorbo']) })
      const versions = await run('list_deck_versions', { deckId: 'd1' }, c)
      expect(okData<{ deck: { name: string } }>(versions).data.deck.name).toBe('Gardevoir ex')
      const list = await run('get_deck_list', { deckVersionId: 'v1' }, c)
      expect(okData<{ cards: { name: string }[] }>(list).data.cards[0].name).toBe('[name] Pal')
      expect(JSON.stringify([versions, list])).not.toMatch(/zorbo/i)
      expect(JSON.stringify(versions)).toContain('"name":"[name] Pal"')
    })
  })

  describe('plan scope follows the plan membership rule', () => {
    it('counts only series of the plan version, like planAnalysis, and reports what was left out', async () => {
      const plan = await createPlan(planInput())
      await seed(V1, ['win'], { testingPlanId: plan.id })
      await seed(V1, ['loss'], { testingPlanId: plan.id })
      const other = await seed(V2, ['win'])
      await db.series.update(other, { testingPlanId: plan.id })
      const bare = await seed(V1, ['win'])
      await db.series.update(bare, { testingPlanId: plan.id })
      await db.series.toCollection().modify(r => { if (r.id === bare) delete r.myDeckVersionId })
      await db.matchLogs.where('seriesId').equals(bare).modify(g => { delete g.myDeckVersionId })

      const stored = (await db.testingPlans.get(plan.id)) as TestingPlan
      const rows = await db.series.where('testingPlanId').equals(plan.id).toArray()
      const games = await db.matchLogs.where('seriesId').anyOf(rows.map(r => r.id)).toArray()
      const overall = planAnalysis(stored, groupIntoSeries(games, rows), null).overall

      const { data, coverage } = okData<MatchesData>(await run('get_my_matches', matchArgs({ deckVersionId: null, planId: plan.id })))
      expect(data.record).toMatchObject({ wins: overall.record.wins, losses: overall.record.losses, ties: overall.record.ties, n: overall.record.n })
      expect(data.record.n).toBe(2)
      expect(coverage.exclusions).toMatchObject({ unknownVersion: 1, otherVersion: 1 })
      expect(coverage).toMatchObject({ numerator: 2, denominator: 2 })
    })
  })

  it('an unknown opponent archetype with no matches is not_found', async () => {
    await seed(V1, ['win'])
    expect(await run('get_my_matches', matchArgs({ deckVersionId: null, opponentArchetypeId: 'nope' }))).toMatchObject({ ok: false, error: 'not_found' })
  })

  describe('privacy markers in every scope', () => {
    const DIAG_TEXT = Object.fromEntries(PLAYER_DIAGNOSIS_FIELDS.map(f => [f, `ZZ-DIAG-${f}`]))
    const diagnosisGame = (): NewGame =>
      game('loss', {
        ...(DIAG_TEXT as Partial<NewGame>),
        setupQuality: 5,
        brickLevel: 'heavy',
        pilotScore: 4242,
        avoidableLoss: true,
        prizeImpactLevel: 'decisive',
        prizePlayaroundQuality: 'well_played',
        gameLog: 'ZZ-RAWLOG',
        openingHand: 'ZZ-HAND',
        unseenCards: 'ZZ-UNSEEN',
        prizedCardsRevealed: 'ZZ-PRIZED',
      })
    const diagnosisInput = (extra: Partial<NewSeriesInput> = {}): Partial<NewSeriesInput> => ({
      context: { opponentDeck: 'Gardevoir ex', opponentArchetypeId: 'a1', opponentDeckConfidence: 'certain', primaryCause: 'ZZ-DIAG-primaryCause', secondaryCause: 'ZZ-DIAG-secondaryCause' },
      games: [diagnosisGame()],
      ...extra,
    })
    const MARKERS = ['ZZ-DIAG', 'ZZ-PLACE', 'ZZ-RAWLOG', 'ZZ-HAND', 'ZZ-UNSEEN', 'ZZ-PRIZED', 'ZZ-SNOTE', 'ZZ-SGOAL', '4242']
    const KEYS = ['setupQuality', 'brickLevel', 'primaryCause', 'secondaryCause', 'location', 'notes', 'pilotScore', 'avoidableLoss', 'gameLog', 'turningPoint', 'keyDecision']
    const expectClean = (result: ToolResult, extra: string[] = []) => {
      const json = JSON.stringify(result)
      expect(result.ok).toBe(true)
      for (const m of [...MARKERS, ...extra]) expect(json).not.toContain(m)
      for (const k of KEYS) expect(json).not.toContain(`"${k}"`)
    }
    async function noteEverywhere() {
      await db.series.toCollection().modify(r => { r.note = 'ZZ-SNOTE' })
      await db.sessions.toCollection().modify(x => { x.notes = 'ZZ-SNOTE'; x.goal = 'ZZ-SGOAL' })
    }

    it('get_my_matches in plan scope and in opponent-only scope', async () => {
      const plan = await createPlan(planInput())
      await seed(V1, ['loss'], diagnosisInput({ testingPlanId: plan.id }))
      await noteEverywhere()
      expectClean(await run('get_my_matches', matchArgs({ deckVersionId: null, planId: plan.id })))
      expectClean(await run('get_my_matches', matchArgs({ deckVersionId: null, opponentArchetypeId: 'a1' })))
    })

    it('get_plan_progress with markers in plan notes, conclusions, verdict notes, revisions and every diagnosis field', async () => {
      const plan = await createPlan(planInput({ baselineVersionId: 'v2' }))
      await db.testingPlans.update(plan.id, {
        notes: 'ZZ-PNOTES',
        conclusions: 'ZZ-CONCL',
        verdictNotes: 'ZZ-VERDICTNOTES',
        revisions: [{ at: '2026-08-02T00:00:00.000Z', field: 'hypothesis', previous: 'ZZ-PREVIOUS-HYPOTHESIS' }],
        deckName: 'ZZ-DECKNAME',
        origin: {
          kind: 'meta',
          snapshotId: 'ZZ-SNAPSHOT',
          strategy: 'share',
          params: { budget: 5, topN: null, minShare: 0, minPerTarget: 1, deckArchetypeId: 'ZZ-ORIGINPARAM', allocation: [] },
          methodology: { statsDefinitions: 'ZZ-METHOD', aggregationRules: 'x', exclusionRules: 'x', allocationAlgorithm: 'x', period: null, mappingSet: 'x' },
        },
      })
      await seed(V1, ['loss'], diagnosisInput({ testingPlanId: plan.id }))
      await seed(V2, ['loss'], diagnosisInput())
      await noteEverywhere()
      expectClean(await run('get_plan_progress', { planId: plan.id }), ['ZZ-PNOTES', 'ZZ-CONCL', 'ZZ-VERDICTNOTES', 'ZZ-PREVIOUS', 'ZZ-DECKNAME', 'ZZ-ORIGINPARAM', 'ZZ-SNAPSHOT', 'ZZ-METHOD', 'assessments', 'lossCauses'])
    })

    it('list_deck_versions with intendedMeta, version notes and diagnosis fields', async () => {
      await db.deckVersions.update('v1', { intendedMeta: 'ZZ-INTENDED', notes: 'ZZ-VNOTES', hypothesisNotes: 'ZZ-HNOTES', deckCards: [card('Alpha', 4)] })
      await db.deckVersions.update('v2', { intendedMeta: 'ZZ-INTENDED', notes: 'ZZ-VNOTES', deckCards: [card('Alpha', 3)] })
      await seed(V1, ['loss'], diagnosisInput())
      await noteEverywhere()
      expectClean(await run('list_deck_versions', { deckId: 'd1' }), ['ZZ-INTENDED', 'ZZ-VNOTES', 'ZZ-HNOTES'])
    })

    it('get_deck_list with version notes, hypothesis, intendedMeta and extra lines', async () => {
      await db.deckVersions.update('v1', {
        notes: 'ZZ-VNOTES',
        hypothesis: 'ZZ-HYP',
        hypothesisNotes: 'ZZ-HNOTES',
        intendedMeta: 'ZZ-INTENDED',
        deckCards: [card('Alpha', 4, { setName: 'ZZ-SETNAME', pokewalletId: 'ZZ-PWID' })],
      })
      await db.deckVersions.update('v2', { notes: 'ZZ-VNOTES', cardList: "4 Alpha TST 1\nZZ-EXTRA a note pasted into the list\n2 Bravo TST 2" })
      for (const deckVersionId of ['v1', 'v2']) {
        expectClean(await run('get_deck_list', { deckVersionId }), ['ZZ-VNOTES', 'ZZ-HYP', 'ZZ-HNOTES', 'ZZ-INTENDED', 'ZZ-SETNAME', 'ZZ-PWID', 'ZZ-EXTRA'])
      }
    })

    it('each tool with a name scrubber: the names of the game never appear, not even in labels', async () => {
      const scrub = standIn(['Zorbo'])
      await db.decks.update('d1', { name: "Zorbo's deck" })
      await db.deckVersions.update('v1', { versionLabel: 'for Zorbo', hypothesis: 'beat Zorbo', deckCards: [card('Alpha', 4)] })
      const plan = await createPlan(planInput({ name: 'Zorbo plan', hypothesis: 'Zorbo is the target', baselineVersionId: 'v2' }))
      await seed(V1, ['win'], { testingPlanId: plan.id, ...{ context: { opponentDeck: 'Zorbo deck', opponentArchetypeId: 'a7', opponentDeckConfidence: 'certain', primaryCause: '' }, games: [game('win', { opponentArchetypeId: 'a7' })] } })
      const c = ctx({ scrub })
      const results = [
        await run('get_my_matches', matchArgs(), c),
        await run('get_my_matches', matchArgs({ deckVersionId: null, planId: plan.id }), c),
        await run('get_plan_progress', { planId: plan.id }, c),
        await run('list_deck_versions', { deckId: 'd1' }, c),
        await run('get_deck_list', { deckVersionId: 'v1' }, c),
      ]
      for (const r of results) expect(JSON.stringify(r)).not.toMatch(/zorbo/i)
    })
  })

  describe('contract values', () => {
    it('rates carry 4 decimals', async () => {
      await seed(V1, ['win'])
      await seed(V1, ['loss'])
      await seed(V1, ['loss'])
      const { data } = okData<MatchesData>(await run('get_my_matches', matchArgs()))
      expect(data.winRate?.rate).toBe(0.3333)
      expect(data.tieRate).toBe(0)
    })

    it('a stored value outside a closed list is null with a note naming the field, never replaced', async () => {
      const bogus = (value: string) => value as never
      const cases: { field: 'status' | 'format' | 'verdict'; note: string; key: 'status' | 'format' | 'verdict' }[] = [
        { field: 'status', key: 'status', note: 'plan status not recognized' },
        { field: 'format', key: 'format', note: 'plan format not recognized' },
        { field: 'verdict', key: 'verdict', note: 'plan verdict not recognized' },
      ]
      for (const c of cases) {
        const plan = await createPlan(planInput())
        await seed(V1, ['win'], { testingPlanId: plan.id })
        await db.testingPlans.update(plan.id, { [c.field]: bogus('weird') })
        const result = okData<{ plan: Record<string, unknown> }>(await run('get_plan_progress', { planId: plan.id }))
        expect(result.data.plan[c.key]).toBeNull()
        expect(result.coverage.note).toContain(c.note)
      }
      const origin = await createPlan(planInput())
      await db.testingPlans.update(origin.id, { origin: { kind: bogus('weird') } as never })
      const result = okData<{ plan: { originKind: string | null } }>(await run('get_plan_progress', { planId: origin.id }))
      expect(result.data.plan.originKind).toBeNull()
      expect(result.coverage.note).toContain('plan origin not recognized')
    })

    it('a plan row with no origin object is read: originKind null with the note, in every tool that reads plans', async () => {
      const plan = await createPlan(planInput())
      await seed(V1, ['win'], { testingPlanId: plan.id })
      await db.testingPlans.toCollection().modify(p => { delete (p as { origin?: unknown }).origin })

      const progress = okData<{ plan: { originKind: string | null } }>(await run('get_plan_progress', { planId: plan.id }))
      expect(progress.data.plan.originKind).toBeNull()
      expect(progress.coverage.note).toContain('plan origin not recognized')
      const mine = okData<MatchesData>(await run('get_my_matches', matchArgs({ deckVersionId: null, planId: plan.id })))
      expect(mine.data.record.n).toBe(1)
      expect(okData<{ versions: unknown[] }>(await run('list_deck_versions', { deckId: 'd1' })).data.versions).toHaveLength(2)
    })

    it('a series end, version verdict and card role outside the list are null with a note', async () => {
      const bogus = (value: string) => value as never
      const plan = await createPlan(planInput())
      const id = await seed(V1, ['win'], { testingPlanId: plan.id })
      await db.series.update(id, { end: bogus('weird') })
      await db.deckVersions.update('v1', { hypothesisVerdict: bogus('weird'), deckCards: [card('Alpha', 4, { role: bogus('weird') })] })

      const mine = okData<{ series: { end: string | null }[] }>(await run('get_my_matches', matchArgs()))
      expect(mine.data.series[0].end).toBeNull()
      expect(mine.coverage.note).toContain('a match end was not recognized')
      const versions = okData<{ versions: { id: string; hypothesisVerdict: string | null }[] }>(await run('list_deck_versions', { deckId: 'd1' }))
      expect(versions.data.versions.find(v => v.id === 'v1')?.hypothesisVerdict).toBeNull()
      expect(versions.coverage.note).toContain('a version verdict was not recognized')
      const list = okData<{ cards: { role: string | null }[] }>(await run('get_deck_list', { deckVersionId: 'v1' }))
      expect(list.data.cards[0].role).toBeNull()
      expect(list.coverage.note).toContain('a card role was not recognized')
    })

    it('a custom archetype id masked by the scrub is flagged in the coverage note', async () => {
      await db.archetypes.add({ id: 'custom-zorbo-brew', name: 'Zorbo Brew', icons: [], source: 'custom', updatedAt: '2026-08-01T00:00:00.000Z' })
      await seed(V1, ['win'], { context: { opponentDeck: 'x', opponentArchetypeId: 'custom-zorbo-brew', opponentDeckConfidence: 'certain', primaryCause: '' }, games: [game('win', { opponentArchetypeId: 'custom-zorbo-brew' })] })
      const result = okData<MatchesData>(await run('get_my_matches', matchArgs(), ctx({ scrub: createScrubber(['Zorbo']) })))
      expect(result.coverage.note).toContain('masked name cannot be used as input')
    })
  })

  describe('contact redaction and format marks through the real scrubber', () => {
    const ZW = '\u200B'
    const LRM = '\u200E'
    const LRE = '\u202A'
    const c = ctx({ scrub: createScrubber(['Zorbo', 'Rivalcat']) })
    const out = (text: string) => label(c, text, 200)

    it.each([
      ['a zero-width character after the @', `ask a@${ZW}b.co`],
      ['a zero-width character in the local part', `ask jo${ZW}hn@b.co`],
      ['a soft hyphen and a direction mark', `ask jo\u00ADhn@b${LRM}.co`],
      ['a scheme split by a mark', `see ht${ZW}tps://x.test`],
      ['a hidden address and a name next to a mark', `deck${LRM}Rivalcat a@${ZW}b.co`],
      ['a hidden address next to a visible one', `a@b.co and jo${ZW}hn@c.co`],
    ])('%s: the whole label becomes [removed]', (_name, input) => {
      expect(out(input)).toBe('[removed]')
    })

    it.each([
      ['a Unicode local part', 'ask josé@b.co', 'ask [removed]'],
      ['a decomposed Unicode local part', 'ask jose\u0301@b.co', 'ask [removed]'],
      ['an address whose domain starts with www', 'ask x@www.foo.com', 'ask [removed]'],
      ['an address in angle brackets', 'ask <a@b.co>', 'ask <[removed]>'],
      ['a visible URL', 'see https://example.test/a?b=1 now', 'see [removed] now'],
      ['a URL with a zero-width space inside', `see https://exa${ZW}mple.test/a`, 'see [removed]'],
    ])('a visible contact is replaced in place: %s', (_name, input, expected) => {
      expect(out(input)).toBe(expected)
    })

    it.each([
      ['a mark between a word and the name', `deck${LRM}Rivalcat`],
      ['a mark between the name and a word', `Rivalcat${LRM}brew`],
      ['an embedding mark before the name', `foo${LRE}Rivalcat`],
      ['a zero-width space around the name', `x${ZW}Rivalcat${ZW}y`],
    ])('%s leaves no part of the name', (_name, input) => {
      const result = out(input)
      expect(result).not.toMatch(/rivalcat/i)
      expect(result).toContain('[name]')
    })

    it('a plain label is unchanged', () => {
      expect(out('Gardevoir ex, v2 list (testing)')).toBe('Gardevoir ex, v2 list (testing)')
    })

    it('a 100,000 character label is cut before the contact scan: fast, and the result is clipped', () => {
      const huge = 'a.'.repeat(50_000)
      const started = performance.now()
      const result = label(c, huge, 40)
      expect(performance.now() - started).toBeLessThan(100)
      expect(result.length).toBeLessThanOrEqual(40)
    })

    it('an address that crosses the cut is dropped whole, never shown in part', () => {
      const text = `ask ${'w'.repeat(10)} locpart@${'d'.repeat(300)}.com`
      const result = label(c, text, 40)
      expect(result).not.toContain('locpart')
      expect(result).not.toContain('@')
    })

    it('documented limit: bare domains and spelled-out addresses are not detected', () => {
      expect(out('x.com/path')).toBe('x.com/path')
      expect(out('name at example dot com')).toBe('name at example dot com')
    })
  })
})
