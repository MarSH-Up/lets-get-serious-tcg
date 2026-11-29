import { db } from '@/db/database'
import { checkPlanCompatibility } from '@/db/testingPlanRepo'
import type { Session, TestingPlan } from '@/types'

/**
 * The plan a form logs into. `undefined`: nothing chosen yet, so the session
 * default applies while it is still compatible. `null`: an explicit "No plan",
 * which overrides the session default and is never re-filled from it. A string:
 * that plan.
 */
export type PlanChoice = string | null | undefined

export type PlanSession = Pick<Session, 'myDeckVersionId' | 'testingPlanId'>

/** Spec 6.8 per series: same version, a format that takes the form's BO1/BO3 mode, an active plan. */
export function acceptsSession(plan: TestingPlan, session: PlanSession, bestOf: 1 | 3): boolean {
  return checkPlanCompatibility(plan, { myDeckVersionId: session.myDeckVersionId, bestOf, gameCount: 0 }) === null
}

/**
 * The plan a save writes. An explicit plan is passed through so the repository
 * can refuse it with its reason; "No plan" writes none; nothing chosen falls
 * back to the session default while that plan still accepts the series.
 */
export async function resolvePlanChoice(choice: PlanChoice, session: PlanSession, bestOf: 1 | 3): Promise<string | undefined> {
  if (choice === null) return undefined
  if (choice !== undefined) return choice
  if (session.testingPlanId === undefined) return undefined
  const plan = await db.testingPlans.get(session.testingPlanId)
  return plan && acceptsSession(plan, session, bestOf) ? plan.id : undefined
}

/** The session default while it is still among the plans offered. */
export function sessionDefault(session: PlanSession, options: TestingPlan[]): string | undefined {
  const id = session.testingPlanId
  return id !== undefined && options.some(p => p.id === id) ? id : undefined
}
