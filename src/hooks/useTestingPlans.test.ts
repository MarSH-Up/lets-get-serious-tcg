// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { renderHook, cleanup, waitFor } from '@testing-library/react'
import { db } from '../db/database'
import { createPlan, type PlanInput } from '../db/testingPlanRepo'
import { createSeries, type NewSeriesInput } from '../db/seriesRepo'
import { useTestingPlans, usePlanSeries } from './useTestingPlans'
import type { Deck, DeckVersion, Session } from '../types'

const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
const V1: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' }
const SESSION: Session = {
  id: 's1',
  type: 'testing',
  location: 'online',
  sessionDate: '2026-08-18',
  myDeckId: 'd1',
  myDeckVersionId: 'v1',
  bestOf: 1,
  isActive: true,
  createdAt: '2026-08-18T09:00:00.000Z',
}

const PLAN: PlanInput = {
  name: 'Gardevoir test',
  deckId: 'd1',
  deckVersionId: 'v1',
  hypothesis: 'h',
  format: 'mixed',
  targets: [{ archetypeId: 'a1', archetypeName: 'Gardevoir ex', targetMatches: 5 }],
  status: 'active',
}

function bo1(overrides: Partial<NewSeriesInput> = {}): NewSeriesInput {
  return {
    session: SESSION,
    deck: DECK,
    version: V1,
    context: { opponentDeck: 'Gardevoir ex', opponentDeckConfidence: 'certain', primaryCause: '' },
    bestOf: 1,
    end: 'decided',
    games: [{
      opponentDeck: 'Gardevoir ex',
      opponentDeckConfidence: 'certain',
      result: 'win',
      firstOrSecond: 'first',
      setupQuality: 3,
      brickLevel: 'none',
      primaryCause: '',
    }],
    ...overrides,
  }
}

beforeEach(async () => {
  await db.open()
  await Promise.all([
    db.matchLogs.clear(),
    db.sessions.clear(),
    db.decks.clear(),
    db.deckVersions.clear(),
    db.series.clear(),
    db.testingPlans.clear(),
  ])
  await db.decks.add(DECK)
  await db.deckVersions.add(V1)
  await db.sessions.add(SESSION)
})

afterEach(() => cleanup())

describe('testing plan hooks', () => {
  it('useTestingPlans lists every plan once loaded', async () => {
    await createPlan(PLAN)
    await createPlan({ ...PLAN, name: 'Second', status: 'archived' })
    const { result } = renderHook(() => useTestingPlans())
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.plans.map(p => p.name).sort()).toEqual(['Gardevoir test', 'Second'])
  })

  it('usePlanSeries returns finalized and not finalized series of the plan only', async () => {
    const plan = await createPlan(PLAN)
    const other = await createPlan({ ...PLAN, name: 'Other' })
    const { row: done } = await createSeries(bo1({ testingPlanId: plan.id }))
    const { row: abandoned } = await createSeries(bo1({ testingPlanId: plan.id, end: 'abandoned' }))
    await createSeries(bo1({ testingPlanId: other.id }))
    await createSeries(bo1())

    const { result } = renderHook(() => usePlanSeries(plan.id))
    await waitFor(() => expect(result.current.loading).toBe(false))
    const byId = new Map(result.current.series.map(s => [s.seriesId, s]))
    expect([...byId.keys()].sort()).toEqual([done.id, abandoned.id].sort())
    expect(byId.get(done.id)?.finalized).toBe(true)
    expect(byId.get(done.id)?.games).toHaveLength(1)
    expect(byId.get(abandoned.id)?.finalized).toBe(false)
  })

  it('dangling plan id: a series pointing to a deleted plan is in no plan', async () => {
    const plan = await createPlan(PLAN)
    const { row } = await createSeries(bo1())
    await db.series.update(row.id, { testingPlanId: 'ghost-plan' })

    const real = renderHook(() => usePlanSeries(plan.id))
    const ghost = renderHook(() => usePlanSeries('ghost-plan'))
    await waitFor(() => expect(real.result.current.loading).toBe(false))
    await waitFor(() => expect(ghost.result.current.loading).toBe(false))
    expect(real.result.current.series).toEqual([])
    expect(ghost.result.current.series).toEqual([])
  })

  it('usePlanSeries with no plan id is empty', async () => {
    const { result } = renderHook(() => usePlanSeries(undefined))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.series).toEqual([])
  })
})
