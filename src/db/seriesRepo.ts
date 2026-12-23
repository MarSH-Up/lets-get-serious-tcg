import { v4 as uuidv4 } from 'uuid'
import { db } from './database'
import type { AiReview } from '../ai/types'
import { contextFromGame, gamesDecideMatch, inPlayOrder } from '../utils/series'
import { checkPlanCompatibility, type Incompatibility } from './testingPlanRepo'
import type {
  AssessmentScope,
  BrickLevel,
  Deck,
  DeckVersion,
  MatchLog,
  MatchResult,
  SeriesContext,
  SeriesEnd,
  SeriesRow,
  Session,
  SetupQuality,
} from '../types'

/**
 * The only write path for multi-game data. Every mutation runs in one Dexie
 * transaction over the series row and its games, and returns the state before
 * and after so the caller can offer an exact undo.
 */

export type NewGame = Omit<MatchLog, 'id' | 'seriesId' | 'createdAt' | 'myDeckId' | 'myDeckVersionId'
  | 'sessionId' | 'sessionDate' | 'sessionType' | 'location' | 'myDeck' | 'myDeckVersion' | 'bestOf'>

export interface NewSeriesInput {
  session: Session
  deck: Deck
  version: DeckVersion
  context: Omit<SeriesContext, 'sessionId' | 'sessionDate' | 'sessionType' | 'location' | 'myDeck' | 'myDeckVersion' | 'bestOf'>
  bestOf?: 1 | 3
  end: SeriesEnd
  resultOverride?: MatchResult
  assessmentScope?: AssessmentScope
  /** May be empty only for concession, administrative and intentional_draw. */
  games: NewGame[]
  /** Explicit plan for this series; it must accept the series (spec 6.8). */
  testingPlanId?: string
}

export const GAME_EDITABLE = ['result', 'firstOrSecond', 'gameNumber', 'setupQuality', 'brickLevel', 'pilotScore',
  'prizeImpactLevel', 'prizeIssueType', 'prizePlayaroundQuality', 'keyPrizedCards',
  'turningPoint', 'keyDecision', 'deadCard', 'standoutCard', 'notes'] as const
export const SERIES_CONTEXT_EDITABLE = ['opponentDeck', 'opponentArchetypeId', 'opponentDeckConfidence', 'roundNumber',
  'format', 'primaryCause', 'secondaryCause', 'avoidableLoss', 'matchupFamiliarity'] as const

export const SERIES_ASSESSMENT_EDITABLE = ['setupQuality', 'brickLevel'] as const

export type GameEdit = Partial<Pick<MatchLog, typeof GAME_EDITABLE[number]>>
export type SeriesContextEdit = Partial<Pick<MatchLog, typeof SERIES_CONTEXT_EDITABLE[number]>>
export interface SeriesAssessmentEdit {
  setupQuality?: SetupQuality
  brickLevel?: BrickLevel
}

/** State of a series at one moment. `row: null` means the series had no row. */
export interface SeriesSnapshot {
  seriesId: string
  row: SeriesRow | null
  games: MatchLog[]
}

export interface Mutation {
  before: SeriesSnapshot
  after: SeriesSnapshot
  /** AI reviews deleted with the games by this mutation; absent when it deleted none. */
  reviews?: AiReview[]
}

export class SeriesValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SeriesValidationError'
  }
}

export class UndoConflictError extends Error {
  constructor(message = 'This match changed since; undo is no longer possible') {
    super(message)
    this.name = 'UndoConflictError'
  }
}

type SeriesLevel = Pick<MatchLog, typeof SERIES_CONTEXT_EDITABLE[number]>

const KNOWN_ENDS: readonly SeriesEnd[] = ['decided', 'time', 'concession', 'administrative', 'intentional_draw', 'abandoned']
const OVERRIDE_RESULTS: Partial<Record<SeriesEnd, readonly MatchResult[]>> = {
  concession: ['win', 'loss'],
  administrative: ['win', 'loss', 'tie'],
  intentional_draw: ['tie'],
}
const SETUP_VALUES: readonly SetupQuality[] = [1, 2, 3, 4, 5]
const BRICK_VALUES: readonly BrickLevel[] = ['none', 'mild', 'moderate', 'heavy']
const LEGACY_FIX_KEYS = ['end', 'resultOverride', 'removeGameIds'] as const
const PLAN_PATCH_KEYS = ['testingPlanId', 'addedToPlanAt'] as const
const INCOMPATIBILITY_MESSAGES: Record<Incompatibility, string> = {
  version_mismatch: 'This match was played with another deck version than the plan tests',
  format_mismatch: 'This plan does not take matches of this format',
  plan_not_active: 'This plan no longer takes new matches',
  unknown_version: 'This match has no recorded deck version, so it cannot join a plan',
}

let makeId: () => string = () => uuidv4()

/** Test seam: replaces the id generator so a test can force a collision. */
export function setIdFactory(factory: () => string): void {
  makeId = factory
}

export function resetIdFactory(): void {
  makeId = () => uuidv4()
}

function now(): string {
  return new Date().toISOString()
}

/** Drops undefined-valued keys so stored rows carry no empty fields. */
function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}

function definedKeys(value: object): string[] {
  return Object.entries(value).filter(([, v]) => v !== undefined).map(([k]) => k)
}

/** Structural equality where a missing key and an undefined value are the same. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = definedKeys(a)
  if (keys.length !== definedKeys(b).length) return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  return keys.every(k => deepEqual(left[k], right[k]))
}

/** Runtime allowlist: TypeScript types vanish at runtime, so unknown keys are refused here. */
function assertOnlyKeys(value: unknown, allowed: readonly string[], what: string): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new SeriesValidationError(`Invalid ${what}`)
  }
  const refused = Object.keys(value).filter(k => !allowed.includes(k))
  if (refused.length > 0) {
    throw new SeriesValidationError(`${what} cannot change: ${refused.join(', ')}`)
  }
}

/** A verified "decided" row whose games decide the match; false for any other row. */
function decidedByGames(snapshot: SeriesSnapshot): boolean {
  const row = snapshot.row
  if (row?.verification !== 'verified' || row.end !== 'decided') return false
  return gamesDecideMatch(row.bestOf ?? 1, snapshot.games.map(g => g.result))
}

function hasDuplicateGameNumbers(games: MatchLog[]): boolean {
  const numbers = games.map(g => g.gameNumber).filter((n): n is number => n != null)
  return new Set(numbers).size < numbers.length
}

function validateOutcome(end: SeriesEnd, override: MatchResult | undefined, bestOf: number, results: MatchResult[]): void {
  if (!KNOWN_ENDS.includes(end)) throw new SeriesValidationError(`Unknown end: ${String(end)}`)
  if (bestOf !== 1 && bestOf !== 3) throw new SeriesValidationError('A match is best of 1 or best of 3')

  const allowedOverrides = OVERRIDE_RESULTS[end]
  if (allowedOverrides && !override) throw new SeriesValidationError(`A ${end} needs a result`)
  if (allowedOverrides && override && !allowedOverrides.includes(override)) {
    throw new SeriesValidationError(`A ${end} cannot end in ${override}`)
  }
  if (!allowedOverrides && override !== undefined) {
    throw new SeriesValidationError(`A ${end} takes its result from the games`)
  }
  if (results.length === 0 && !allowedOverrides) throw new SeriesValidationError(`A ${end} needs at least one game`)
  if (results.length > bestOf) throw new SeriesValidationError(`Best of ${bestOf} allows at most ${bestOf} games`)

  if (end === 'decided' && !gamesDecideMatch(bestOf, results)) {
    throw new SeriesValidationError('A decided match needs a winner')
  }
}

/** Series-level facts from the context; optional ones fall back to the lead game. */
function seriesLevel(context: SeriesLevel, lead?: SeriesLevel): SeriesLevel {
  return {
    opponentDeck: context.opponentDeck,
    opponentArchetypeId: context.opponentArchetypeId ?? lead?.opponentArchetypeId,
    opponentDeckConfidence: context.opponentDeckConfidence,
    roundNumber: context.roundNumber ?? lead?.roundNumber,
    format: context.format ?? lead?.format,
    primaryCause: context.primaryCause,
    secondaryCause: context.secondaryCause ?? lead?.secondaryCause,
    avoidableLoss: context.avoidableLoss ?? lead?.avoidableLoss,
    matchupFamiliarity: context.matchupFamiliarity ?? lead?.matchupFamiliarity,
  }
}

async function readSeries(seriesId: string): Promise<SeriesSnapshot> {
  const [row, linked, standalone] = await Promise.all([
    db.series.get(seriesId),
    db.matchLogs.where('seriesId').equals(seriesId).toArray(),
    db.matchLogs.get(seriesId),
  ])
  // A legacy log never given a seriesId is a series of one keyed by its own id.
  const games = standalone && standalone.seriesId === undefined ? [...linked, standalone] : linked
  games.sort((a, b) => a.id.localeCompare(b.id))
  return { seriesId, row: row ?? null, games }
}

/** Refuses, inside the caller's transaction, a plan that would not accept the series. */
async function assertPlanAccepts(planId: string, series: Parameters<typeof checkPlanCompatibility>[1]): Promise<void> {
  const plan = await db.testingPlans.get(planId)
  if (!plan) throw new SeriesValidationError('The testing plan no longer exists')
  const problem = checkPlanCompatibility(plan, series)
  if (problem) throw new SeriesValidationError(INCOMPATIBILITY_MESSAGES[problem])
}

/**
 * The row is the authority. A legacy series has a version only when every game
 * carries the same defined id: the materialized row copies the lead game's id,
 * so a game without one would leave a plan member with no version.
 */
function seriesVersionId(snapshot: SeriesSnapshot): string | undefined {
  if (snapshot.row) return snapshot.row.myDeckVersionId
  const versions = new Set(snapshot.games.map(g => g.myDeckVersionId))
  const [only] = versions
  return versions.size === 1 ? only : undefined
}

function sameSnapshot(a: SeriesSnapshot, b: SeriesSnapshot): boolean {
  return a.seriesId === b.seriesId && deepEqual(a.row, b.row) && deepEqual(a.games, b.games)
}

/**
 * A legacy log never given a seriesId is keyed by its own id. Once it has a row,
 * the log carries that id too, so a later backfill cannot split it from its row.
 * Runs inside the caller's transaction.
 */
async function linkGamesToRow(seriesId: string, games: MatchLog[]): Promise<void> {
  const unlinked = games.filter(g => g.seriesId === undefined)
  if (unlinked.length > 0) await db.matchLogs.bulkUpdate(unlinked.map(g => ({ key: g.id, changes: { seriesId } })))
}

/**
 * Deletes, inside the caller's transaction, the AI reviews of the given games and,
 * when a series is named, every review of that series. Returns the deleted rows.
 */
async function deleteReviews(gameIds: string[], seriesId?: string): Promise<AiReview[]> {
  const [ofGames, ofSeries] = await Promise.all([
    gameIds.length > 0 ? db.aiReviews.where('gameId').anyOf(gameIds).toArray() : [],
    seriesId !== undefined ? db.aiReviews.where('seriesId').equals(seriesId).toArray() : [],
  ])
  const found = [...new Map([...ofGames, ...ofSeries].map(r => [r.id, r])).values()]
  if (found.length > 0) await db.aiReviews.bulkDelete(found.map(r => r.id))
  return found
}

function withReviews(mutation: Mutation, reviews: AiReview[]): Mutation {
  return reviews.length > 0 ? { ...mutation, reviews } : mutation
}

/** Identity of a row built for a series that only had games. */
function legacyRowBase(seriesId: string, games: MatchLog[]): Omit<SeriesRow, 'verification'> {
  const ordered = [...games].sort(inPlayOrder)
  const lead = ordered[0]
  const earliest = games.reduce((min, g) => (g.createdAt < min ? g.createdAt : min), lead.createdAt)
  return {
    id: seriesId,
    sessionId: lead.sessionId,
    myDeckId: lead.myDeckId,
    myDeckVersionId: lead.myDeckVersionId,
    bestOf: lead.bestOf,
    context: compact(contextFromGame(lead)),
    // Keeps the series in its place in History instead of jumping to the top.
    createdAt: earliest,
    updatedAt: now(),
  }
}

export async function createSeries(input: NewSeriesInput): Promise<{ row: SeriesRow; games: MatchLog[] }> {
  return db.transaction('rw', [db.sessions, db.series, db.matchLogs, db.testingPlans], async () => {
    const session = await db.sessions.get(input.session.id)
    if (!session) throw new SeriesValidationError('The session no longer exists')
    if (input.version.deckId !== input.deck.id) throw new SeriesValidationError('The version belongs to another deck')
    if (session.myDeckId !== input.deck.id) throw new SeriesValidationError('The session is played with another deck')
    if (session.myDeckVersionId !== input.version.id) {
      throw new SeriesValidationError('The session is played with another deck version')
    }

    const bestOf = input.bestOf ?? session.bestOf ?? 1
    validateOutcome(input.end, input.resultOverride, bestOf, input.games.map(g => g.result))
    if (input.testingPlanId !== undefined) {
      await assertPlanAccepts(input.testingPlanId, {
        myDeckVersionId: input.version.id,
        bestOf,
        gameCount: input.games.length,
      })
    }

    const createdAt = now()
    const id = makeId()
    const level = seriesLevel(input.context, input.games[0])
    const identity = {
      sessionId: session.id,
      sessionDate: session.sessionDate,
      sessionType: session.type,
      location: session.location,
      myDeck: input.deck.name,
      myDeckVersion: input.version.versionLabel,
      bestOf,
    }

    const row: SeriesRow = compact({
      id,
      sessionId: session.id,
      myDeckId: input.deck.id,
      myDeckVersionId: input.version.id,
      bestOf,
      verification: 'verified',
      end: input.end,
      resultOverride: input.resultOverride,
      assessmentScope: input.assessmentScope,
      testingPlanId: input.testingPlanId,
      context: compact({ ...level, ...identity }),
      createdAt,
      updatedAt: createdAt,
    })
    // Series-level facts always come from the context, so every game copy agrees.
    const games = input.games.map((game, index): MatchLog => compact({
      ...game,
      ...level,
      ...identity,
      id: makeId(),
      seriesId: id,
      myDeckId: input.deck.id,
      myDeckVersionId: input.version.id,
      gameNumber: index + 1,
      createdAt,
    }))

    await db.series.add(row)
    if (games.length > 0) await db.matchLogs.bulkAdd(games)
    return { row, games }
  })
}

export async function updateGame(id: string, edit: GameEdit): Promise<Mutation> {
  assertOnlyKeys(edit, GAME_EDITABLE, 'A game')
  return db.transaction('rw', db.series, db.matchLogs, async () => {
    const game = await db.matchLogs.get(id)
    if (!game) throw new SeriesValidationError('Game not found')
    const before = await readSeries(game.seriesId ?? game.id)
    if (before.row?.assessmentScope === 'series' && ('setupQuality' in edit || 'brickLevel' in edit)) {
      throw new SeriesValidationError('Setup is assessed for the whole match; edit it on the match')
    }
    await db.matchLogs.update(id, edit)
    const after = await readSeries(before.seriesId)

    // Throwing aborts the transaction, so a refused edit writes nothing. Only a change
    // that breaks the match is refused; a series already undecided stays editable.
    if (decidedByGames(before) && !decidedByGames(after)) {
      throw new SeriesValidationError('This change leaves the match undecided. Change how it ended first.')
    }
    if ('gameNumber' in edit && !hasDuplicateGameNumbers(before.games) && hasDuplicateGameNumbers(after.games)) {
      throw new SeriesValidationError('Another game of this match already has that number')
    }
    return { before, after }
  })
}

/** Writes series-level facts to the row context (when a row exists) and every game copy. */
export async function updateSeriesContext(seriesId: string, edit: SeriesContextEdit): Promise<Mutation> {
  assertOnlyKeys(edit, SERIES_CONTEXT_EDITABLE, 'A match')
  return db.transaction('rw', db.series, db.matchLogs, async () => {
    const before = await readSeries(seriesId)
    if (!before.row && before.games.length === 0) throw new SeriesValidationError('Match not found')
    if (before.row) {
      await db.series.put({ ...before.row, context: compact({ ...before.row.context, ...edit }), updatedAt: now() })
    }
    await db.matchLogs.bulkUpdate(before.games.map(g => ({ key: g.id, changes: edit })))
    return { before, after: await readSeries(seriesId) }
  })
}

/** Writes a series-level setup assessment to every game of the series. */
export async function updateSeriesAssessment(seriesId: string, edit: SeriesAssessmentEdit): Promise<Mutation> {
  assertOnlyKeys(edit, SERIES_ASSESSMENT_EDITABLE, 'A match assessment')
  if (edit.setupQuality !== undefined && !SETUP_VALUES.includes(edit.setupQuality)) {
    throw new SeriesValidationError('Setup quality goes from 1 to 5')
  }
  if (edit.brickLevel !== undefined && !BRICK_VALUES.includes(edit.brickLevel)) {
    throw new SeriesValidationError(`Unknown brick level: ${String(edit.brickLevel)}`)
  }
  return db.transaction('rw', db.series, db.matchLogs, async () => {
    const before = await readSeries(seriesId)
    if (!before.row && before.games.length === 0) throw new SeriesValidationError('Match not found')
    await db.matchLogs.bulkUpdate(before.games.map(g => ({ key: g.id, changes: edit })))
    return { before, after: await readSeries(seriesId) }
  })
}

/**
 * Deletes one game. When it was the last one, the row goes too, unless the
 * match ended in a way whose result stands without games.
 */
export async function deleteGame(id: string): Promise<Mutation> {
  return db.transaction('rw', db.series, db.matchLogs, db.aiReviews, async () => {
    const game = await db.matchLogs.get(id)
    if (!game) throw new SeriesValidationError('Game not found')
    const before = await readSeries(game.seriesId ?? game.id)

    await db.matchLogs.delete(id)
    const row = before.row
    const lastGame = before.games.every(g => g.id === id)
    if (!lastGame && decidedByGames(before) && !decidedByGames(await readSeries(before.seriesId))) {
      throw new SeriesValidationError('Deleting this game leaves the match undecided. Delete the whole match from History instead.')
    }
    // Ends that carry an explicit result stand without games.
    if (row && lastGame && !(row.end && OVERRIDE_RESULTS[row.end])) {
      await db.series.delete(row.id)
    }
    const after = await readSeries(before.seriesId)
    // Series-level reviews go only once nothing is left of the series.
    const seriesGone = after.row === null && after.games.length === 0
    const reviews = await deleteReviews([id], seriesGone ? before.seriesId : undefined)
    return withReviews({ before, after }, reviews)
  })
}

export async function deleteSeries(seriesId: string): Promise<Mutation> {
  return db.transaction('rw', db.series, db.matchLogs, db.aiReviews, async () => {
    const before = await readSeries(seriesId)
    if (!before.row && before.games.length === 0) throw new SeriesValidationError('Match not found')
    await db.series.delete(seriesId)
    await db.matchLogs.bulkDelete(before.games.map(g => g.id))
    const reviews = await deleteReviews(before.games.map(g => g.id), seriesId)
    return withReviews({ before, after: { seriesId, row: null, games: [] } }, reviews)
  })
}

/** Manual fix for a suspicious legacy series: records how it ended and marks it verified. */
export async function correctLegacySeries(
  seriesId: string,
  fix: { end: SeriesEnd; resultOverride?: MatchResult; removeGameIds?: string[] },
): Promise<Mutation> {
  assertOnlyKeys(fix, LEGACY_FIX_KEYS, 'A correction')
  return db.transaction('rw', db.series, db.matchLogs, db.aiReviews, async () => {
    const before = await readSeries(seriesId)
    if (before.row?.verification === 'verified') throw new SeriesValidationError('Only legacy matches can be corrected')
    if (before.games.length === 0) throw new SeriesValidationError('Match not found')

    const removeIds = fix.removeGameIds ?? []
    const ownIds = new Set(before.games.map(g => g.id))
    if (removeIds.some(gameId => !ownIds.has(gameId))) {
      throw new SeriesValidationError('Only games of this match can be removed')
    }
    const remaining = before.games.filter(g => !removeIds.includes(g.id))
    // Identity comes from the games that stay; removed strays may belong elsewhere.
    const base = before.row ?? legacyRowBase(seriesId, remaining.length > 0 ? remaining : before.games)
    validateOutcome(fix.end, fix.resultOverride, base.bestOf ?? 1, remaining.map(g => g.result))

    const row: SeriesRow = compact({
      ...base,
      verification: 'verified',
      end: fix.end,
      resultOverride: fix.resultOverride,
      updatedAt: now(),
    })
    if (removeIds.length > 0) await db.matchLogs.bulkDelete(removeIds)
    await db.series.put(row)
    await linkGamesToRow(seriesId, remaining)
    const reviews = await deleteReviews(removeIds)
    return withReviews({ before, after: await readSeries(seriesId) }, reviews)
  })
}

/** Gives a legacy series a row (e.g. to join a plan) without inventing how it ended. */
export async function materializeLegacyRow(
  seriesId: string,
  patch: Pick<SeriesRow, 'testingPlanId' | 'addedToPlanAt'>,
): Promise<Mutation> {
  assertOnlyKeys(patch, PLAN_PATCH_KEYS, 'A legacy row')
  return db.transaction('rw', db.series, db.matchLogs, async () => {
    const before = await readSeries(seriesId)
    if (before.row) throw new SeriesValidationError('This match already has a row')
    if (before.games.length === 0) throw new SeriesValidationError('Match not found')

    const row: SeriesRow = compact({
      ...legacyRowBase(seriesId, before.games),
      verification: 'legacy_assumed',
      testingPlanId: patch.testingPlanId,
      addedToPlanAt: patch.addedToPlanAt,
    })
    await db.series.add(row)
    await linkGamesToRow(seriesId, before.games)
    return { before, after: await readSeries(seriesId) }
  })
}

/**
 * Explicitly adds a whole series to a plan, or removes it with `null`. A legacy
 * series without a row gets a legacy_assumed row, so it stays
 * legacy_assumed_finalized. Pass the result to `undo` to revert.
 */
export async function setSeriesPlan(seriesId: string, planId: string | null): Promise<Mutation> {
  return db.transaction('rw', [db.testingPlans, db.series, db.matchLogs], async () => {
    const before = await readSeries(seriesId)
    if (!before.row && before.games.length === 0) throw new SeriesValidationError('Match not found')
    const unchanged = planId === null ? !before.row?.testingPlanId : before.row?.testingPlanId === planId
    if (unchanged) return { before, after: before }

    const at = now()
    if (planId === null) {
      if (before.row) {
        await db.series.put(compact({ ...before.row, testingPlanId: undefined, addedToPlanAt: undefined, updatedAt: at }))
      }
      return { before, after: await readSeries(seriesId) }
    }

    const lead = [...before.games].sort(inPlayOrder)[0]
    await assertPlanAccepts(planId, {
      myDeckVersionId: seriesVersionId(before),
      bestOf: before.row ? before.row.bestOf : lead?.bestOf,
      gameCount: before.games.length,
    })
    if (!before.row) return materializeLegacyRow(seriesId, { testingPlanId: planId, addedToPlanAt: at })
    await db.series.put({ ...before.row, testingPlanId: planId, addedToPlanAt: at, updatedAt: at })
    return { before, after: await readSeries(seriesId) }
  })
}

/**
 * Links every unlinked game and series whose opponent text is `text` to an
 * archetype, in one transaction, so the series context that matchup stats read
 * agrees with its games. Returns how many matches (series) were linked, counting
 * a series with no games and counting a best of three once.
 */
export async function linkOpponentArchetype(text: string, archetypeId: string): Promise<number> {
  const unlinked = (deck: string, linkedTo?: string) => !linkedTo && deck.trim() === text
  return db.transaction('rw', db.series, db.matchLogs, async () => {
    const linked = new Set<string>()
    const rows = await db.series.filter(r => unlinked(r.context.opponentDeck, r.context.opponentArchetypeId)).toArray()
    await db.series.bulkPut(rows.map(r => ({
      ...r,
      context: { ...r.context, opponentArchetypeId: archetypeId },
      updatedAt: now(),
    })))
    for (const r of rows) linked.add(r.id)
    await db.matchLogs
      .filter(m => unlinked(m.opponentDeck, m.opponentArchetypeId))
      .modify(m => {
        m.opponentArchetypeId = archetypeId
        linked.add(m.seriesId ?? m.id)
      })
    return linked.size
  })
}

/** Restores the exact state before `m`, refusing if the series changed since. */
export async function undo(m: Mutation): Promise<void> {
  const { seriesId } = m.after
  if (m.before.seriesId !== seriesId) throw new SeriesValidationError('Invalid undo')
  await db.transaction('rw', db.series, db.matchLogs, db.aiReviews, async () => {
    const current = await readSeries(seriesId)
    if (!sameSnapshot(current, m.after)) throw new UndoConflictError()

    if (m.before.row) await db.series.put(m.before.row)
    else await db.series.delete(seriesId)

    const restoredIds = new Set(m.before.games.map(g => g.id))
    const extra = current.games.filter(g => !restoredIds.has(g.id)).map(g => g.id)
    if (extra.length > 0) {
      await db.matchLogs.bulkDelete(extra)
      // A review of a game created by the undone mutation goes with it, so no orphan stays.
      // Practically reachable only inside the undo window: a review cannot finish that fast.
      await deleteReviews(extra)
    }
    if (m.before.games.length > 0) await db.matchLogs.bulkPut(m.before.games)
    if (m.reviews && m.reviews.length > 0) await db.aiReviews.bulkPut(m.reviews)
  })
}
