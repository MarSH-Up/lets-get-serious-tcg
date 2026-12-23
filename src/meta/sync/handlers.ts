import type { LimitlessPlayProvider } from '../../providers/limitlessPlay'
import type {
  DatasetGranularity,
  Pairing,
  Standing,
  TournamentDetails,
  TournamentSummary,
} from '../../providers/types'
import { recordExternalArchetypes, syncArchetypes } from '../archetypeSync'
import { metaDb } from '../db'
import { DISCOVERY_PAGE_SIZE } from '../limits'
import type { DiscoveryRun, MetaDecklist, MetaPairing, MetaStanding, MetaTournament, SyncJob } from '../types'
import { enqueueJobs } from './jobs'
import { planAutomatic } from './planner'

/**
 * One job = exactly one provider request, then storage. Provider errors are
 * thrown untouched (the runner classifies them) and are always thrown before
 * any write, so a failed endpoint never touches what is already stored. Each
 * endpoint stores independently: a pairings failure never hides standings.
 */

export interface HandlerDeps {
  provider: LimitlessPlayProvider
  now: () => Date
  autoConsent: () => boolean
}

const PROVIDER = 'limitless-play' as const

function tournamentRowId(externalId: string): string {
  return `${PROVIDER}:${externalId}`
}

/** The provider's id for a job's tournament (`limitless-play:<externalId>`). */
function externalIdOf(job: SyncJob): string {
  const prefix = `${PROVIDER}:`
  if (job.tournamentId === null || !job.tournamentId.startsWith(prefix)) {
    throw new Error(`Sync job ${job.id} has no Limitless Play tournament`)
  }
  return job.tournamentId.slice(prefix.length)
}

function withLevels(current: DatasetGranularity[], add: DatasetGranularity[], remove: DatasetGranularity[] = []) {
  const levels = new Set(current)
  for (const level of add) levels.add(level)
  for (const level of remove) levels.delete(level)
  return [...levels]
}

function newTournament(s: TournamentSummary, nowIso: string): MetaTournament {
  return {
    id: tournamentRowId(s.id),
    provider: PROVIDER,
    externalId: s.id,
    name: s.name,
    date: s.date,
    format: s.format,
    players: s.players,
    organizerId: s.organizerId,
    organizerName: null,
    country: null,
    city: null,
    platform: null,
    classification: s.classification,
    phases: null,
    hasDecklists: null,
    multideck: null,
    granularity: ['tournamentMetadata'],
    importId: null,
    pinned: false,
    provenance: s.provenance,
    discoveredAt: nowIso,
    updatedAt: nowIso,
  }
}

/**
 * Summary fields onto a known row. Details-only fields (phases, decklists,
 * multideck, organizer name, platform), the classification and the levels held
 * are never overwritten by a list row.
 */
function mergeSummary(row: MetaTournament, s: TournamentSummary, nowIso: string): MetaTournament {
  return {
    ...row,
    name: s.name,
    date: s.date,
    format: s.format,
    players: s.players,
    organizerId: s.organizerId ?? row.organizerId,
    granularity: withLevels(row.granularity, ['tournamentMetadata']),
    provenance: s.provenance,
    updatedAt: nowIso,
  }
}

function emptyRun(job: SyncJob, nowIso: string): DiscoveryRun {
  return {
    id: job.runId ?? job.id,
    provider: PROVIDER,
    startedAt: nowIso,
    finishedAt: null,
    windowFrom: job.windowFrom ?? '',
    pages: 0,
    seen: 0,
    added: 0,
    reachedWindowStart: false,
    error: null,
    oldestByPage: {},
  }
}

/** Epoch ms of the page's oldest row; NaN when the page is empty or a date is unreadable. */
function oldestOf(page: TournamentSummary[]): number {
  return page.length === 0 ? Number.NaN : Math.min(...page.map(s => new Date(s.date).getTime()))
}

/** Full page whose oldest row is not older than the window start. A missing windowFrom stops paging. */
function hasNextPage(page: TournamentSummary[], oldest: number, windowFrom: string | null): boolean {
  if (page.length < DISCOVERY_PAGE_SIZE || windowFrom === null) return false
  const from = new Date(windowFrom).getTime()
  return !Number.isNaN(oldest) && !Number.isNaN(from) && oldest >= from
}

/** Oldest date of the pages before `pageNumber`; NaN when none is known. */
function oldestBefore(oldestByPage: Record<string, string | null>, pageNumber: number): number {
  const before = Object.entries(oldestByPage).flatMap(([page, iso]) =>
    Number(page) < pageNumber && iso !== null ? [new Date(iso).getTime()] : [],
  )
  const valid = before.filter(t => !Number.isNaN(t))
  return valid.length === 0 ? Number.NaN : Math.min(...valid)
}

/**
 * The run after one page. A page whose oldest row is not older than the pages
 * before it (e.g. the provider ignored `page`) stops the run with an error and
 * without claiming the window start was reached. The same page running again
 * (lease takeover, a completion that failed after commit) reaches the same
 * verdict and is not counted twice; once the run has finished it is left as is.
 */
function nextRun(
  run: DiscoveryRun,
  pageNumber: number,
  page: TournamentSummary[],
  added: number,
  nowIso: string,
  windowFrom: string | null,
): { run: DiscoveryRun; next: boolean } {
  const oldestByPage = run.oldestByPage ?? {}
  const counted = String(pageNumber) in oldestByPage
  // A late write for a page already counted in a finished run (lease takeover after the run
  // moved on) keeps the run's verdict: it neither reopens it nor clears its error, and never
  // re-enqueues (or revives a failed) next page.
  if (counted && run.finishedAt !== null) return { run, next: false }
  const oldest = oldestOf(page)
  const previous = oldestBefore(oldestByPage, pageNumber)
  const updated: DiscoveryRun = {
    ...run,
    pages: counted ? run.pages : run.pages + 1,
    seen: counted ? run.seen : run.seen + page.length,
    added: run.added + added,
    oldestByPage: { ...oldestByPage, [pageNumber]: Number.isNaN(oldest) ? null : new Date(oldest).toISOString() },
    error: null,
    finishedAt: null,
  }
  if (!Number.isNaN(oldest) && !Number.isNaN(previous) && oldest >= previous) {
    const error = `Discovery stopped at page ${pageNumber}: no older tournaments than the previous page`
    return { run: { ...updated, finishedAt: nowIso, error }, next: false }
  }
  if (hasNextPage(page, oldest, windowFrom)) return { run: updated, next: true }
  return { run: { ...updated, reachedWindowStart: true, finishedAt: nowIso }, next: false }
}

/**
 * Records a discovery page that will not be retried on its run, so the run
 * reads as finished with an error instead of in progress forever.
 */
export async function markDiscoveryFailed(job: SyncJob, message: string, nowIso: string): Promise<void> {
  if (job.endpoint !== 'discovery' || job.runId === null) return
  const runId = job.runId
  await metaDb.transaction('rw', metaDb.discoveryRuns, async () => {
    const run = (await metaDb.discoveryRuns.get(runId)) ?? emptyRun(job, nowIso)
    await metaDb.discoveryRuns.put({ ...run, error: message, finishedAt: nowIso })
  })
}

async function runDiscovery(job: SyncJob, deps: HandlerDeps): Promise<void> {
  const pageNumber = job.page
  if (pageNumber === null) throw new Error(`Discovery job ${job.id} has no page`)
  const page = await deps.provider.listTournaments({ page: pageNumber, limit: DISCOVERY_PAGE_SIZE })
  const now = deps.now()
  const nowIso = now.toISOString()

  await metaDb.transaction('rw', [metaDb.tournaments, metaDb.discoveryRuns, metaDb.syncJobs, metaDb.syncState], async () => {
    const ids = [...new Set(page.map(s => tournamentRowId(s.id)))]
    const known = new Map(
      (await metaDb.tournaments.bulkGet(ids)).flatMap(row => (row ? [[row.id, row] as const] : [])),
    )
    const rows = new Map<string, MetaTournament>()
    for (const s of page) {
      const id = tournamentRowId(s.id)
      const current = rows.get(id) ?? known.get(id)
      rows.set(id, current ? mergeSummary(current, s, nowIso) : newTournament(s, nowIso))
    }
    await metaDb.tournaments.bulkPut([...rows.values()])

    const stored = (job.runId ? await metaDb.discoveryRuns.get(job.runId) : undefined) ?? emptyRun(job, nowIso)
    const { run, next } = nextRun(stored, pageNumber, page, rows.size - known.size, nowIso, job.windowFrom)
    await metaDb.discoveryRuns.put(run)

    if (next) {
      await enqueueJobs(
        [
          {
            provider: PROVIDER,
            endpoint: 'discovery',
            tournamentId: null,
            page: pageNumber + 1,
            windowFrom: job.windowFrom ?? undefined,
            runId: job.runId ?? undefined,
            reason: 'discovery',
          },
        ],
        now.getTime(),
      )
    }
    if (deps.autoConsent()) {
      const existingIds = new Set(await metaDb.syncJobs.where('tournamentId').anyOf(ids).primaryKeys())
      await enqueueJobs(planAutomatic([...rows.values()], existingIds, now), now.getTime())
    }
  })
}

function applyDetails(row: MetaTournament, d: TournamentDetails, nowIso: string): MetaTournament {
  return {
    ...row,
    name: d.name,
    date: d.date,
    format: d.format,
    players: d.players,
    organizerId: d.organizerId,
    organizerName: d.organizerName,
    platform: d.platform,
    classification: { ...row.classification, setting: d.classification.setting, official: d.classification.official },
    phases: d.phases,
    hasDecklists: d.hasDecklists,
    multideck: d.multideck,
    granularity: withLevels(row.granularity, ['tournamentMetadata']),
    provenance: d.provenance,
    updatedAt: nowIso,
  }
}

async function runDetails(job: SyncJob, deps: HandlerDeps): Promise<void> {
  const externalId = externalIdOf(job)
  const details = await deps.provider.getDetails(externalId)
  const nowIso = deps.now().toISOString()
  await metaDb.transaction('rw', metaDb.tournaments, async () => {
    const id = tournamentRowId(externalId)
    const row = (await metaDb.tournaments.get(id)) ?? newTournament(details, nowIso)
    await metaDb.tournaments.put(applyDetails(row, details, nowIso))
  })
}

function toStandingRow(tournamentId: string, s: Standing): MetaStanding {
  return {
    id: `${tournamentId}:${s.player}`,
    tournamentId,
    player: s.player,
    displayName: s.displayName,
    country: s.country,
    placing: s.placing,
    record: s.record,
    dropRound: s.dropRound,
    archetype: s.archetype,
    provenance: s.provenance,
  }
}

function toDecklistRows(tournamentId: string, standings: Standing[]): MetaDecklist[] {
  return standings.flatMap(s =>
    s.decklist === null ? [] : [{ id: `${tournamentId}:${s.player}`, tournamentId, player: s.player, cards: s.decklist }],
  )
}

/** Adds and removes levels on a known tournament row, inside the caller's transaction. */
async function updateLevels(tournamentId: string, add: DatasetGranularity[], remove: DatasetGranularity[], nowIso: string) {
  const row = await metaDb.tournaments.get(tournamentId)
  if (!row) return
  await metaDb.tournaments.put({ ...row, granularity: withLevels(row.granularity, add, remove), updatedAt: nowIso })
}

async function runStandings(job: SyncJob, deps: HandlerDeps): Promise<void> {
  const externalId = externalIdOf(job)
  const tournamentId = tournamentRowId(externalId)
  const standings = await deps.provider.getStandings(externalId)
  const nowIso = deps.now().toISOString()
  const decklists = toDecklistRows(tournamentId, standings)

  await metaDb.transaction('rw', [metaDb.standings, metaDb.decklists, metaDb.tournaments], async () => {
    await metaDb.standings.where('tournamentId').equals(tournamentId).delete()
    await metaDb.decklists.where('tournamentId').equals(tournamentId).delete()
    await metaDb.standings.bulkPut(standings.map(s => toStandingRow(tournamentId, s)))
    await metaDb.decklists.bulkPut(decklists)
    const hasLists = decklists.length > 0
    await updateLevels(tournamentId, hasLists ? ['standings', 'decklists'] : ['standings'], hasLists ? [] : ['decklists'], nowIso)
  })

  const seen = standings.flatMap(s => (s.archetype ? [s.archetype] : []))
  await syncArchetypes(PROVIDER, seen, nowIso)
  await recordExternalArchetypes(PROVIDER, seen, nowIso)
}

function toPairingRow(tournamentId: string, p: Pairing): MetaPairing {
  return {
    id: `${tournamentId}:${p.phase}:${p.round}:${p.table ?? p.player1}`,
    tournamentId,
    round: p.round,
    phase: p.phase,
    table: p.table,
    player1: p.player1,
    player2: p.player2,
    outcome: p.outcome,
    provenance: p.provenance,
  }
}

async function runPairings(job: SyncJob, deps: HandlerDeps): Promise<void> {
  const externalId = externalIdOf(job)
  const tournamentId = tournamentRowId(externalId)
  const pairings = await deps.provider.getPairings(externalId)
  const nowIso = deps.now().toISOString()

  await metaDb.transaction('rw', [metaDb.pairings, metaDb.tournaments], async () => {
    await metaDb.pairings.where('tournamentId').equals(tournamentId).delete()
    await metaDb.pairings.bulkPut(pairings.map(p => toPairingRow(tournamentId, p)))
    await updateLevels(tournamentId, ['individualPairings'], [], nowIso)
  })
}

export async function runJob(job: SyncJob, deps: HandlerDeps): Promise<void> {
  if (job.provider !== PROVIDER) throw new Error(`Sync job ${job.id} is not a Limitless Play job`)
  switch (job.endpoint) {
    case 'discovery':
      return runDiscovery(job, deps)
    case 'details':
      return runDetails(job, deps)
    case 'standings':
      return runStandings(job, deps)
    case 'pairings':
      return runPairings(job, deps)
  }
}
