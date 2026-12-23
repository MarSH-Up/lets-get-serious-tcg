import { v4 as uuidv4 } from 'uuid'
import { db } from '@/db/database'
import { checkPlanCompatibility, type Incompatibility } from '@/db/testingPlanRepo'
import { useActiveSession } from '@/store/useActiveSession'
import type { MatchResult, Session, TestingPlan } from '@/types'

/**
 * Logging into a testing plan from the Testing Lab (spec 6.8, 13.1): the QuickLog
 * URL a matchup action opens, why the active session cannot take it, and the one
 * way to fix that, a new testing session for the plan. There is no session edit
 * path on purpose. Lives next to the page because it also drives the app's
 * active-session store, which the db layer never imports.
 */

/** Why the active session cannot take a match for this plan; null when it can. */
export type PlanSessionIssue = 'no_session' | Incompatibility

/** QuickLog prefilled with plan and archetype; a BO1 also carries the result, a BO3 opens the series flow. */
export function planLogUrl(planId: string, archetypeId: string, result: MatchResult | null, bestOf: 1 | 3): string {
  const params = new URLSearchParams({ plan: planId, archetype: archetypeId })
  if (bestOf === 1 && result !== null) params.set('result', result)
  return `/quick-log?${params.toString()}`
}

/** Spec 6.8: a session without `bestOf: 3` logs BO1. */
export function sessionBestOf(session: Pick<Session, 'bestOf'>): 1 | 3 {
  return session.bestOf === 3 ? 3 : 1
}

/**
 * checkPlanCompatibility for one action. A mixed plan accepts either format, so
 * the action's own format must also match the session's (a BO3 cannot be logged
 * into a BO1 session).
 */
export function planSessionIssue(
  plan: TestingPlan,
  session: Session | null,
  gameCount: number,
  actionBestOf: 1 | 3,
): PlanSessionIssue | null {
  if (!session) return 'no_session'
  const issue = checkPlanCompatibility(plan, {
    myDeckVersionId: session.myDeckVersionId || undefined,
    bestOf: session.bestOf,
    gameCount,
  })
  if (issue) return issue
  return sessionBestOf(session) === actionBestOf ? null : 'format_mismatch'
}

function today(): string {
  return new Date().toISOString().split('T')[0]
}

/**
 * Ends every active session and starts a testing session for the plan: its deck
 * and version, today's date, the plan as default for new series. `bestOf`
 * follows the plan's format; only a mixed plan uses the argument (default BO1).
 * Throws on an empty location or when the plan's deck or version is gone.
 */
export async function startPlanSession(plan: TestingPlan, location: string, bestOf?: 1 | 3): Promise<Session> {
  const place = location.trim()
  if (place === '') throw new Error('Add a location')

  const { session, deck, version } = await db.transaction('rw', [db.sessions, db.decks, db.deckVersions], async () => {
    const [deck, version] = await Promise.all([db.decks.get(plan.deckId), db.deckVersions.get(plan.deckVersionId)])
    if (!version) throw new Error('This version was deleted; logging is closed for this plan')
    if (!deck) throw new Error('This deck was deleted; logging is closed for this plan')

    // isActive is a boolean, which IndexedDB cannot index, so filter instead of where().
    await db.sessions.filter(s => s.isActive).modify({ isActive: false })
    const session: Session = {
      id: uuidv4(),
      type: 'testing',
      location: place,
      sessionDate: today(),
      myDeckId: plan.deckId,
      myDeckVersionId: plan.deckVersionId,
      bestOf: plan.format === 'bo3' ? 3 : plan.format === 'bo1' ? 1 : bestOf ?? 1,
      testingPlanId: plan.id,
      isActive: true,
      createdAt: new Date().toISOString(),
    }
    await db.sessions.add(session)
    return { session, deck, version }
  })

  useActiveSession.getState().setActiveSession(session, deck, version)
  return session
}
