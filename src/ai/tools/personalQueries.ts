import { db } from '../../db/database'
import { groupIntoSeries } from '../../utils/series'
import type { MatchSeries } from '../../utils/series'
import type { Deck, DeckVersion, MatchLog, SeriesRow, TestingPlan } from '../../types'

/**
 * Read-only access to the personal database for the AI tools. No writes, no
 * hooks, no network: only reads, grouped through the same groupIntoSeries as
 * History, so the numbers match what the app shows.
 */

export interface SeriesScope {
  deckVersionId: string | null
  planId: string | null
  opponentArchetypeId: string | null
}

export function versionOf(s: MatchSeries): string | undefined {
  return s.row?.myDeckVersionId ?? s.lead?.myDeckVersionId
}

/** Same reads as usePlanSeries: rows by plan, their games, standalone legacy logs keyed by id. */
async function readPlanSeries(planId: string): Promise<MatchSeries[]> {
  const rows = await db.series.where('testingPlanId').equals(planId).toArray()
  const ids = rows.map(r => r.id)
  const [linked, standalone] = await Promise.all([
    db.matchLogs.where('seriesId').anyOf(ids).toArray(),
    db.matchLogs.bulkGet(ids),
  ])
  const unlinked = standalone.filter((g): g is MatchLog => g !== undefined && g.seriesId === undefined)
  return groupIntoSeries([...linked, ...unlinked], rows)
}

/** Series of one deck version, any plan or none, grouped like History. */
async function readVersionSeries(versionId: string): Promise<MatchSeries[]> {
  const [rows, versionGames] = await Promise.all([
    db.series.where('myDeckVersionId').equals(versionId).toArray(),
    db.matchLogs.where('myDeckVersionId').equals(versionId).toArray(),
  ])
  const seriesIds = Array.from(new Set([...rows.map(r => r.id), ...versionGames.flatMap(g => (g.seriesId ? [g.seriesId] : []))]))
  const [games, allRows] = await Promise.all([
    db.matchLogs.where('seriesId').anyOf(seriesIds).toArray(),
    db.series.bulkGet(seriesIds),
  ])
  const unlinked = versionGames.filter(g => g.seriesId === undefined)
  const known = allRows.filter((r): r is SeriesRow => r !== undefined)
  return groupIntoSeries([...games, ...unlinked], known).filter(s => versionOf(s) === versionId)
}

/**
 * Series that carry no deck version at all (legacy logs), of the version's deck: by deck id when
 * the row has one, by deck name when it does not. They are counted, never included.
 */
async function readUnknownVersionSeries(deck: Deck): Promise<MatchSeries[]> {
  const sameDeck = (id: string | undefined, name: string): boolean =>
    id !== undefined ? id === deck.id : name.trim().toLowerCase() === deck.name.trim().toLowerCase()
  const [rows, games] = await Promise.all([
    db.series.filter(r => r.myDeckVersionId === undefined && sameDeck(r.myDeckId, r.context.myDeck)).toArray(),
    db.matchLogs.filter(g => g.myDeckVersionId === undefined && sameDeck(g.myDeckId, g.myDeck)).toArray(),
  ])
  const grouped = groupIntoSeries(games, rows)
  return grouped.filter(s => versionOf(s) === undefined)
}

/**
 * Series for a scope. A plan reads by `series.testingPlanId`; otherwise a deck version reads by
 * `myDeckVersionId`; the other ids filter. `unknownVersion` counts matching series that carry no
 * deck version, when a version was asked.
 */
export async function loadSeries(scope: SeriesScope): Promise<{ series: MatchSeries[]; unknownVersion: number }> {
  const opponent = (s: MatchSeries): boolean =>
    scope.opponentArchetypeId === null || s.context.opponentArchetypeId === scope.opponentArchetypeId

  let base: MatchSeries[]
  if (scope.planId !== null) base = await readPlanSeries(scope.planId)
  else if (scope.deckVersionId !== null) base = await readVersionSeries(scope.deckVersionId)
  else base = await readAll()

  let unknownVersion = 0
  let series = base
  if (scope.deckVersionId !== null) {
    series = base.filter(s => versionOf(s) === scope.deckVersionId)
    if (scope.planId !== null) {
      unknownVersion = base.filter(s => versionOf(s) === undefined && opponent(s)).length
    } else {
      const version = await db.deckVersions.get(scope.deckVersionId)
      const deck = version ? await db.decks.get(version.deckId) : undefined
      if (deck) unknownVersion = (await readUnknownVersionSeries(deck)).filter(opponent).length
    }
  }
  return { series: series.filter(opponent), unknownVersion }
}

/** Opponent-only scope: every series, grouped like History. */
async function readAll(): Promise<MatchSeries[]> {
  const [rows, games] = await Promise.all([db.series.toArray(), db.matchLogs.toArray()])
  return groupIntoSeries(games, rows)
}

/** Whether the ids of a scope exist, and their labels (unscrubbed: callers scrub). */
export async function readScopeLabels(scope: SeriesScope): Promise<{
  planName: string | null
  versionLabel: string | null
  planFound: boolean
  versionFound: boolean
}> {
  const plan = scope.planId !== null ? await db.testingPlans.get(scope.planId) : undefined
  const version = scope.deckVersionId !== null ? await db.deckVersions.get(scope.deckVersionId) : undefined
  return {
    planName: plan?.name ?? null,
    versionLabel: version?.versionLabel ?? null,
    planFound: scope.planId === null || plan !== undefined,
    versionFound: scope.deckVersionId === null || version !== undefined,
  }
}

export async function loadPlanBundle(planId: string): Promise<{
  plan: TestingPlan
  planSeries: MatchSeries[]
  baselineSeries: MatchSeries[] | null
} | null> {
  const plan = await db.testingPlans.get(planId)
  if (!plan) return null
  const planSeries = await readPlanSeries(planId)
  const baselineSeries = plan.baselineVersionId ? await readVersionSeries(plan.baselineVersionId) : null
  return { plan, planSeries, baselineSeries }
}

export async function loadDeckVersions(deckId: string): Promise<{
  deck: Deck
  versions: DeckVersion[]
  seriesByVersion: Map<string, MatchSeries[]>
} | null> {
  const deck = await db.decks.get(deckId)
  if (!deck) return null
  const versions = (await db.deckVersions.where('deckId').equals(deckId).toArray())
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  const seriesByVersion = new Map<string, MatchSeries[]>()
  for (const v of versions) seriesByVersion.set(v.id, await readVersionSeries(v.id))
  return { deck, versions, seriesByVersion }
}

export async function loadDeckVersion(versionId: string): Promise<DeckVersion | null> {
  return (await db.deckVersions.get(versionId)) ?? null
}
