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
import { toolResultSchema, validateToolInput } from '../../../shared/ai/tools.ts'
import type { ClientToolName, ToolResult } from '../../../shared/ai/tools.ts'
import { byteLength } from '../../../shared/ai/anonymize.ts'
import type { Deck, DeckCard, DeckVersion, MatchLog, MatchResult, Session, TestingPlan } from '../../types'
import { createToolContext } from './context'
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

      expect(data.progress.ratio).toBe(expected.progress.ratio)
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
        expect(data.progress.targets[i].winRate?.rate).toBe(t.winRate?.rate)
      })
      expect(data.analysis.overall.record.n).toBe(expected.analysis.overall.record.n)
      expect(data.analysis.overall.tieRate).toBe(expected.analysis.overall.tieRate)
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
})
