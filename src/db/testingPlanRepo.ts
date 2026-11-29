import { v4 as uuidv4 } from 'uuid'
import { db } from './database'
import { setSeriesPlan, type Mutation } from './seriesRepo'
import type { DeckVersion, MetaPlanParams, MetaPlanStrategyKind, PlanFormat, PlanOrigin, PlanRevision, PlanStatus, PlanTarget, TestingPlan } from '../types'

/**
 * The only write path for testing plans (spec 6.8). Deck and version names are
 * snapshotted from the database by id, never resolved by name. Every multi-row
 * write runs in one Dexie transaction.
 */

export type PlanInput = Omit<TestingPlan, 'id' | 'createdAt' | 'updatedAt' | 'completedAt' | 'skillObjectives' | 'origin'
  | 'revisions' | 'deckName' | 'versionLabel' | 'baselineVersionLabel'>
export type PlanPatch = Partial<PlanInput & Pick<TestingPlan, 'verdict' | 'verdictNotes' | 'conclusions' | 'notes'>>
export const SNAPSHOT_GONE_MESSAGE = 'The snapshot behind these targets no longer exists'

/** What a caller knows about where the targets came from; the methodology is read from the stored snapshot, never passed in. */
export type PlanOriginDraft = { kind: 'meta'; snapshotId: string; strategy: MetaPlanStrategyKind; params: MetaPlanParams }
export type Incompatibility = 'version_mismatch' | 'format_mismatch' | 'plan_not_active' | 'unknown_version'

export interface DeletedPlan {
  plan: TestingPlan
  seriesIds: string[]
  sessionIds: string[]
}

export class PlanLockedError extends Error {
  constructor(message = 'This plan already has matches, so its deck and version are fixed. Duplicate it to test another version.') {
    super(message)
    this.name = 'PlanLockedError'
  }
}

export class PlanValidationError extends Error {
  readonly errors: string[]

  constructor(errors: string | string[]) {
    const list = Array.isArray(errors) ? errors : [errors]
    super(list.join('. '))
    this.name = 'PlanValidationError'
    this.errors = list
  }
}

const PLAN_KEYS = ['name', 'deckId', 'deckVersionId', 'baselineVersionId', 'hypothesis', 'format', 'targets', 'status',
  'verdict', 'verdictNotes', 'notes', 'conclusions'] as const
const REVISED_FIELDS = ['hypothesis', 'targets', 'format'] as const
const FORMATS: readonly PlanFormat[] = ['bo1', 'bo3', 'mixed']
const STATUSES: readonly PlanStatus[] = ['active', 'completed', 'archived']

type PlanKey = typeof PLAN_KEYS[number]
type Labels = Pick<TestingPlan, 'deckName' | 'versionLabel' | 'baselineVersionLabel'>

function now(): string {
  return new Date().toISOString()
}

/** Drops undefined-valued keys so stored plans carry no empty fields. */
function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}

/** Runtime allowlist: TypeScript types vanish at runtime, so unknown keys are refused here. */
function assertPlanKeys(value: object): void {
  const refused = Object.keys(value).filter(k => !(PLAN_KEYS as readonly string[]).includes(k))
  if (refused.length > 0) throw new PlanValidationError(`A plan cannot set: ${refused.join(', ')}`)
}

function sameTargets(a: PlanTarget[], b: PlanTarget[]): boolean {
  return a.length === b.length && a.every((t, i) => t.archetypeId === b[i].archetypeId
    && t.archetypeName === b[i].archetypeName
    && t.targetMatches === b[i].targetMatches
    && t.targetWinRate === b[i].targetWinRate)
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return sameTargets(a as PlanTarget[], b as PlanTarget[])
  return a === b
}

/** Spec 6.8: BO3 means `bestOf === 3`, anything else is BO1. */
function acceptsBestOf(format: PlanFormat, bestOf: number | undefined): boolean {
  if (format === 'mixed') return true
  return (format === 'bo3') === (bestOf === 3)
}

/** `completedAt` records the current completion; leaving 'completed' for 'active' clears it. */
function completedAtFor(plan: Pick<TestingPlan, 'status' | 'completedAt'> | null, status: PlanStatus, at: string): string | undefined {
  if (status === 'completed') return plan?.status === 'completed' ? plan.completedAt : at
  return status === 'active' ? undefined : plan?.completedAt
}

export function checkPlanCompatibility(
  plan: TestingPlan,
  s: { myDeckVersionId?: string; bestOf?: 1 | 3; gameCount: number },
): Incompatibility | null {
  if (plan.status !== 'active') return 'plan_not_active'
  if (s.myDeckVersionId === undefined) return 'unknown_version'
  if (s.myDeckVersionId !== plan.deckVersionId) return 'version_mismatch'
  if (!acceptsBestOf(plan.format, s.bestOf)) return 'format_mismatch'
  return null
}

/** The target, format and status rules alone, without the deck identity. */
export function validateTargets(input: Pick<PlanInput, 'targets' | 'format' | 'status'>): string[] {
  const errors: string[] = []
  if (!FORMATS.includes(input.format)) errors.push(`Unknown format: ${String(input.format)}`)
  if (!STATUSES.includes(input.status)) errors.push(`Unknown status: ${String(input.status)}`)
  const targets = Array.isArray(input.targets) ? input.targets : []
  if (targets.length === 0) errors.push('Add at least one target matchup')
  const ids = targets.map(t => t.archetypeId)
  if (new Set(ids).size < ids.length) errors.push('Each archetype can be a target only once')
  if (targets.some(t => !Number.isInteger(t.targetMatches) || t.targetMatches < 1)) {
    errors.push('Target matches must be a whole number of at least 1')
  }
  const badRate = (rate: number | undefined) => rate !== undefined && (!Number.isInteger(rate) || rate < 0 || rate > 100)
  if (targets.some(t => badRate(t.targetWinRate))) errors.push('Target win rate must be a whole number from 0 to 100')
  return errors
}

function validateIdentity(input: Pick<PlanInput, 'deckId' | 'deckVersionId' | 'baselineVersionId'>, versions: DeckVersion[]): string[] {
  const errors: string[] = []
  const version = versions.find(v => v.id === input.deckVersionId)
  if (!version || version.deckId !== input.deckId) errors.push('The version under test must belong to the deck')
  if (input.baselineVersionId !== undefined) {
    const baseline = versions.find(v => v.id === input.baselineVersionId)
    if (!baseline || baseline.deckId !== input.deckId) errors.push('The baseline must be a version of the same deck')
    else if (baseline.id === input.deckVersionId) errors.push('The baseline must differ from the version under test')
  }
  return errors
}

/** Returns one message per broken rule; [] when the input is valid. */
export function validatePlanInput(input: PlanInput, versions: DeckVersion[]): string[] {
  return [...validateTargets(input), ...validateIdentity(input, versions)]
}

/** Checks the deck identity against the database and returns its names. Runs inside the caller's transaction. */
async function identityLabels(input: Pick<PlanInput, 'deckId' | 'deckVersionId' | 'baselineVersionId'>): Promise<Labels> {
  const [deck, versions] = await Promise.all([
    db.decks.get(input.deckId),
    db.deckVersions.where('deckId').equals(input.deckId).toArray(),
  ])
  if (!deck) throw new PlanValidationError('The deck no longer exists')
  const errors = validateIdentity(input, versions)
  if (errors.length > 0) throw new PlanValidationError(errors)
  const label = (id: string | undefined) => versions.find(v => v.id === id)?.versionLabel
  return {
    deckName: deck.name,
    versionLabel: label(input.deckVersionId) ?? '',
    baselineVersionLabel: label(input.baselineVersionId),
  }
}

/** Runs inside the caller's transaction; a snapshot that is gone refuses the plan, since its methodology cannot be copied. */
async function resolveOrigin(draft: PlanOriginDraft | undefined): Promise<PlanOrigin> {
  if (draft === undefined) return { kind: 'manual' }
  const snapshot = await db.metaSnapshots.get(draft.snapshotId)
  if (!snapshot) throw new PlanValidationError(SNAPSHOT_GONE_MESSAGE)
  return { kind: 'meta', snapshotId: draft.snapshotId, strategy: draft.strategy, params: draft.params, methodology: snapshot.methodology }
}

/** Runs inside the caller's transaction over plans, decks, versions and (for a meta origin) snapshots. */
async function insertPlan(input: PlanInput, origin: PlanOrigin): Promise<TestingPlan> {
  assertPlanKeys(input)
  const errors = validateTargets(input)
  if (errors.length > 0) throw new PlanValidationError(errors)
  const labels = await identityLabels(input)
  const at = now()
  const plan: TestingPlan = compact({
    ...input,
    ...labels,
    id: uuidv4(),
    skillObjectives: [],
    origin,
    revisions: [],
    createdAt: at,
    updatedAt: at,
    completedAt: completedAtFor(null, input.status, at),
  })
  await db.testingPlans.add(plan)
  return plan
}

/** Without an origin the plan is manual. A meta origin stores the snapshot's own methodology. */
export async function createPlan(input: PlanInput, origin?: PlanOriginDraft): Promise<TestingPlan> {
  return db.transaction('rw', [db.testingPlans, db.decks, db.deckVersions, db.metaSnapshots], async () => insertPlan(input, await resolveOrigin(origin)))
}

/**
 * Edits a plan. Deck and version are locked once the plan has series; a format
 * change must keep every series compatible; hypothesis, targets and format
 * changes are appended to `revisions`.
 */
export async function updatePlan(id: string, patch: PlanPatch): Promise<void> {
  assertPlanKeys(patch)
  await db.transaction('rw', [db.testingPlans, db.series, db.decks, db.deckVersions], async () => {
    const plan = await db.testingPlans.get(id)
    if (!plan) throw new PlanValidationError('Plan not found')
    const next: TestingPlan = { ...plan, ...patch }
    const changed = (key: PlanKey) => key in patch && !sameValue(plan[key], next[key])
    const members = await db.series.where('testingPlanId').equals(id).toArray()

    const identityChanged = changed('deckId') || changed('deckVersionId')
    if (identityChanged && members.length > 0) throw new PlanLockedError()
    const errors = validateTargets(next)
    if (errors.length > 0) throw new PlanValidationError(errors)
    if (changed('format') && members.some(r => !acceptsBestOf(next.format, r.bestOf))) {
      throw new PlanValidationError('Some matches in this plan do not fit that format')
    }

    // Names are snapshots: refreshed only when the identity they describe changes.
    let labels: Partial<Labels> = {}
    if (identityChanged || changed('baselineVersionId')) {
      const fresh = await identityLabels(next)
      labels = identityChanged ? fresh : { baselineVersionLabel: fresh.baselineVersionLabel }
    }

    const at = now()
    const revisions: PlanRevision[] = REVISED_FIELDS.filter(changed).map(field => ({ at, field, previous: plan[field] }))
    await db.testingPlans.put(compact({
      ...next,
      ...labels,
      revisions: [...plan.revisions, ...revisions],
      completedAt: changed('status') ? completedAtFor(plan, next.status, at) : plan.completedAt,
      updatedAt: at,
    }))
  })
}

/**
 * A new active plan for another version of the same deck (never the source's
 * own version): same hypothesis, format and targets, no series.
 */
export async function duplicatePlan(id: string, deckVersionId: string): Promise<TestingPlan> {
  return db.transaction('rw', [db.testingPlans, db.decks, db.deckVersions], async () => {
    const source = await db.testingPlans.get(id)
    if (!source) throw new PlanValidationError('Plan not found')
    const version = await db.deckVersions.get(deckVersionId)
    if (!version || version.deckId !== source.deckId || version.id === source.deckVersionId) {
      throw new PlanValidationError('A copy tests another version of the same deck')
    }
    return insertPlan({
      name: `${source.name} (copy)`,
      deckId: source.deckId,
      deckVersionId,
      hypothesis: source.hypothesis,
      format: source.format,
      targets: source.targets,
      status: 'active',
    }, source.origin)
  })
}

/**
 * Sets the status. Becoming 'completed' stamps `completedAt`; going back to
 * 'active' clears it, since it describes the current completion; 'archived'
 * keeps whatever it had.
 */
export async function setPlanStatus(id: string, status: PlanStatus): Promise<void> {
  if (!STATUSES.includes(status)) throw new PlanValidationError(`Unknown status: ${String(status)}`)
  await db.transaction('rw', db.testingPlans, async () => {
    const plan = await db.testingPlans.get(id)
    if (!plan) throw new PlanValidationError('Plan not found')
    if (plan.status === status) return
    const at = now()
    await db.testingPlans.put(compact({ ...plan, status, completedAt: completedAtFor(plan, status, at), updatedAt: at }))
  })
}

/**
 * Deletes the plan and clears it from its series and sessions in one
 * transaction. Logs are never deleted. Pass the result to `restorePlan` to undo.
 */
export async function deletePlan(id: string): Promise<DeletedPlan> {
  return db.transaction('rw', [db.testingPlans, db.series, db.sessions], async () => {
    const plan = await db.testingPlans.get(id)
    if (!plan) throw new PlanValidationError('Plan not found')
    const series = await db.series.where('testingPlanId').equals(id).toArray()
    const sessions = await db.sessions.filter(s => s.testingPlanId === id).toArray()
    const seriesIds = series.map(r => r.id)
    const sessionIds = sessions.map(s => s.id)

    // Only the reference goes, so restorePlan can put back exactly what was there.
    await db.series.where('id').anyOf(seriesIds).modify(r => { delete r.testingPlanId })
    await db.sessions.where('id').anyOf(sessionIds).modify(s => { delete s.testingPlanId })
    await db.testingPlans.delete(id)
    return { plan, seriesIds, sessionIds }
  })
}

export interface RestoredPlan {
  /** Series that joined another plan after the delete and kept it. */
  seriesKeptElsewhere: number
  /** Sessions that took another default plan after the delete and kept it. */
  sessionsKeptElsewhere: number
}

/** Undoes `deletePlan`. A series or session that joined another plan meanwhile keeps it, and is counted. */
export async function restorePlan(d: DeletedPlan): Promise<RestoredPlan> {
  return db.transaction('rw', [db.testingPlans, db.series, db.sessions], async () => {
    await db.testingPlans.put(d.plan)
    const restoredSeries = await db.series.where('id').anyOf(d.seriesIds)
      .filter(r => r.testingPlanId === undefined)
      .modify(r => { r.testingPlanId = d.plan.id })
    const restoredSessions = await db.sessions.where('id').anyOf(d.sessionIds)
      .filter(s => s.testingPlanId === undefined)
      .modify(s => { s.testingPlanId = d.plan.id })
    const [seriesLeft, sessionsLeft] = await Promise.all([
      db.series.where('id').anyOf(d.seriesIds).count(),
      db.sessions.where('id').anyOf(d.sessionIds).count(),
    ])
    return {
      seriesKeptElsewhere: seriesLeft - restoredSeries,
      sessionsKeptElsewhere: sessionsLeft - restoredSessions,
    }
  })
}

/**
 * Explicitly adds a whole series to a plan (or removes it with `null`), setting
 * `addedToPlanAt`. Throws when the plan does not accept the series. Undo with
 * the series repository's `undo(mutation)`.
 */
export async function assignSeriesToPlan(seriesId: string, planId: string | null): Promise<Mutation> {
  return setSeriesPlan(seriesId, planId)
}

/** Series whose plan no longer exists here (e.g. deleted on another device). Returns series ids. */
export async function findDanglingPlanRefs(): Promise<string[]> {
  return db.transaction('r', [db.testingPlans, db.series], async () => {
    const [rows, plans] = await Promise.all([db.series.orderBy('testingPlanId').toArray(), db.testingPlans.toArray()])
    const known = new Set(plans.map(p => p.id))
    return rows.filter(r => r.testingPlanId !== undefined && !known.has(r.testingPlanId)).map(r => r.id)
  })
}
