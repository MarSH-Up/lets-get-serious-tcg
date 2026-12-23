import { db } from '../../db/database'
import { ARCHETYPE_SEED } from '../../data/archetypeSeed'
import { toOutcome } from '../../providers/limitlessPlay.schemas'
import type { DatasetGranularity, ExternalArchetype, Provenance } from '../../providers/types'
import { findByExactName, mappingId, recordExternalArchetypes, syncArchetypes } from '../archetypeSync'
import { metaDb } from '../db'
import { storeSuggestedLinks, suggestStoredLinks, type LinkSuggestion } from '../links'
import { ANALYSES_BY_LEVEL, analysesFor, type MetaAnalysis } from '../metaStats'
import type {
  MetaAggregateMatchup,
  MetaAggregateMeta,
  MetaDecklist,
  MetaPairing,
  MetaStanding,
  MetaTournament,
  OfficialImport,
} from '../types'
import {
  OfficialDatasetSchema,
  OfficialImportError,
  parseOfficialDataset,
  type ArchetypeRef,
  type OfficialDatasetV1,
  type OfficialTournamentV1,
} from './schema'

/**
 * Manual official imports (spec 5, 6.5). Imports are pinned (cache cleanup never
 * deletes them), idempotent by tournament identity (`manual-import:${source}:${externalId}`)
 * and removed only by an explicit delete.
 */

const PROVIDER = 'manual-import'

export interface ImportDraft {
  dataset: OfficialDatasetV1
  tournaments: {
    input: OfficialTournamentV1
    id: string
    alreadyImported: boolean
    enables: MetaAnalysis[]
    unavailable: MetaAnalysis[]
    suggestedLinks: LinkSuggestion[]
  }[]
  /** Archetype names that resolve neither by id nor by exact name: they stay unclassified until mapped. */
  unresolvedArchetypes: string[]
}

const ALL_ANALYSES: MetaAnalysis[] = [...new Set(Object.values(ANALYSES_BY_LEVEL).flat())]
const LEVEL_ORDER = Object.keys(ANALYSES_BY_LEVEL) as DatasetGranularity[]

function slug(value: string): string {
  const slugged = value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slugged || 'unnamed'
}

/** External id of an archetype given by name only: "Raging Bolt ex" → "raging-bolt-ex". */
export function slugifyArchetypeName(name: string): string {
  return slug(name)
}

export function officialTournamentId(dataset: OfficialDatasetV1, externalId: string): string {
  return `${PROVIDER}:${slug(dataset.source.name)}:${externalId}`
}

/** FNV-1a, enough to keep import ids short and deterministic. */
function hash(value: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** Same dataset identity (source + tournaments) → same id on every device. */
function importIdOf(dataset: OfficialDatasetV1): string {
  const externalIds = dataset.tournaments.map((t) => t.externalId).sort()
  return `${PROVIDER}:${slug(dataset.source.name)}:${hash(externalIds.join('\n'))}`
}

function toExternal(ref: ArchetypeRef): ExternalArchetype {
  return { provider: PROVIDER, externalId: ref.id ?? slugifyArchetypeName(ref.name), name: ref.name, icons: ref.icons ?? [] }
}

function archetypeRefs(dataset: OfficialDatasetV1): ExternalArchetype[] {
  const byId = new Map<string, ExternalArchetype>()
  const add = (ref: ArchetypeRef | null) => {
    if (!ref) return
    const external = toExternal(ref)
    if (!byId.has(external.externalId)) byId.set(external.externalId, external)
  }
  for (const t of dataset.tournaments) {
    t.standings?.forEach((s) => add(s.archetype))
    t.metagame?.forEach((m) => add(m.archetype))
    t.matchups?.forEach((m) => {
      add(m.a)
      add(m.b)
    })
  }
  return [...byId.values()]
}

interface TournamentRows {
  tournament: MetaTournament
  standings: MetaStanding[]
  pairings: MetaPairing[]
  decklists: MetaDecklist[]
  aggregateMeta: MetaAggregateMeta[]
  aggregateMatchups: MetaAggregateMatchup[]
}

function buildRows(dataset: OfficialDatasetV1, input: OfficialTournamentV1, importId: string, now: string): TournamentRows {
  const id = officialTournamentId(dataset, input.externalId)
  const provenance: Provenance = {
    provider: PROVIDER,
    externalId: input.externalId,
    importedAt: now,
    sourceUrl: dataset.source.url ?? null,
    sourceName: dataset.source.name,
  }
  const granularity = [...new Set(input.granularity)]
  const tournament: MetaTournament = {
    id,
    provider: PROVIDER,
    externalId: input.externalId,
    name: input.name,
    date: input.date,
    format: input.format,
    players: input.players ?? null,
    organizerId: null,
    organizerName: input.organizer ?? null,
    country: input.country ?? null,
    city: input.city ?? null,
    platform: null,
    classification: { setting: input.setting, official: 'yes', status: 'completed' },
    phases: input.phases ?? null,
    hasDecklists: granularity.includes('decklists'),
    // Official events register one deck per player.
    multideck: false,
    granularity,
    importId,
    pinned: true,
    provenance,
    discoveredAt: now,
    updatedAt: now,
  }
  return {
    tournament,
    standings: (input.standings ?? []).map((s) => ({
      id: `${id}:${s.player}`,
      tournamentId: id,
      player: s.player,
      displayName: s.player,
      country: s.country ?? null,
      placing: s.placing,
      record: s.record,
      dropRound: s.dropRound ?? null,
      archetype: s.archetype ? toExternal(s.archetype) : null,
      provenance,
    })),
    pairings: (input.pairings ?? []).map((p) => ({
      id: `${id}:${p.phase}:${p.round}:${p.table ?? p.player1}`,
      tournamentId: id,
      round: p.round,
      phase: p.phase,
      table: p.table ?? null,
      player1: p.player1,
      player2: p.player2 ?? null,
      outcome: toOutcome(p),
      provenance,
    })),
    decklists: (input.decklists ?? []).map((d) => ({
      id: `${id}:${d.player}`,
      tournamentId: id,
      player: d.player,
      cards: d.cards,
    })),
    aggregateMeta: (input.metagame ?? []).map((m, index) => ({
      id: `${id}:${index}`,
      tournamentId: id,
      archetype: toExternal(m.archetype),
      entries: m.entries,
    })),
    aggregateMatchups: (input.matchups ?? []).map((m, index) => ({
      id: `${id}:${index}`,
      tournamentId: id,
      a: toExternal(m.a),
      b: toExternal(m.b),
      wins: m.wins,
      losses: m.losses,
      ties: m.ties,
    })),
  }
}

function enablesOf(granularity: DatasetGranularity[]): { enables: MetaAnalysis[]; unavailable: MetaAnalysis[] } {
  const enabled = analysesFor(granularity)
  return {
    enables: ALL_ANALYSES.filter((a) => enabled.has(a)),
    unavailable: ALL_ANALYSES.filter((a) => !enabled.has(a)),
  }
}

/** Mirrors syncArchetypes for manual imports without writing: mapping, catalog id, or one exact name. */
async function unresolvedNames(refs: ExternalArchetype[]): Promise<string[]> {
  const mappings = await db.archetypeMappings.bulkGet(refs.map((r) => mappingId(PROVIDER, r.externalId)))
  const stored = await db.archetypes.toArray()
  const catalog = stored.length > 0 ? stored : ARCHETYPE_SEED
  const ids = new Set(catalog.map((a) => a.id))
  const names = refs
    .filter((r, index) => !mappings[index] && !ids.has(r.externalId) && findByExactName(catalog, r.name) === null)
    .map((r) => r.name)
  return [...new Set(names)]
}

/** Validates and previews a dataset. Reads only: nothing is written until importOfficialDataset. */
export async function draftOfficialImport(text: string): Promise<ImportDraft> {
  const dataset = parseOfficialDataset(text)
  const importId = importIdOf(dataset)
  const now = new Date().toISOString()
  const rows = dataset.tournaments.map((input) => buildRows(dataset, input, importId, now).tournament)
  const existing = await metaDb.tournaments.bulkGet(rows.map((t) => t.id))
  const tournaments = await Promise.all(
    dataset.tournaments.map(async (input, index) => ({
      input,
      id: rows[index].id,
      alreadyImported: existing[index] !== undefined,
      ...enablesOf(rows[index].granularity),
      suggestedLinks: await suggestStoredLinks(rows[index]),
    })),
  )
  return { dataset, tournaments, unresolvedArchetypes: await unresolvedNames(archetypeRefs(dataset)) }
}

const childTables = () => [metaDb.standings, metaDb.decklists, metaDb.pairings, metaDb.aggregateMeta, metaDb.aggregateMatchups]

/**
 * Removes imports with their tournaments, child rows and links. Links touching a
 * tournament in `keepLinksOf` survive (a replace imports those tournaments again).
 * Must run inside a metaDb transaction over the import tables.
 */
async function removeImports(importIds: string[], strayTournamentIds: string[], keepLinksOf: Set<string>): Promise<void> {
  const imports = await metaDb.officialImports.bulkGet(importIds)
  const owned = await metaDb.tournaments.where('importId').anyOf(importIds).primaryKeys()
  const tournamentIds = [
    ...new Set([...imports.flatMap((i) => i?.tournamentIds ?? []), ...owned, ...strayTournamentIds]),
  ]
  if (tournamentIds.length > 0) {
    for (const table of childTables()) await table.where('tournamentId').anyOf(tournamentIds).delete()
    await metaDb.tournaments.bulkDelete(tournamentIds)
  }
  const unlinked = tournamentIds.filter((id) => !keepLinksOf.has(id))
  if (unlinked.length > 0) {
    const linkIds = await metaDb.tournamentLinks.where('a').anyOf(unlinked).or('b').anyOf(unlinked).primaryKeys()
    await metaDb.tournamentLinks.bulkDelete(linkIds)
  }
  await metaDb.officialImports.bulkDelete(importIds)
}

/** `pending` when the import committed but resolving its archetypes failed: retryOfficialImportArchetypes catches up. */
export interface ImportOutcome extends OfficialImport {
  archetypeSync: 'done' | 'pending'
}

async function syncImportArchetypes(refs: ExternalArchetype[], now: string): Promise<void> {
  await syncArchetypes(PROVIDER, refs, now)
  await recordExternalArchetypes(PROVIDER, refs, now)
}

const importTables = () => [metaDb.tournaments, ...childTables(), metaDb.officialImports, metaDb.tournamentLinks]

/**
 * Stores a validated dataset in one transaction: the import record (pinned, document
 * verbatim), its tournaments and child rows, and link suggestions. Tournaments already
 * imported throw unless `replace`, which deletes their previous import first in the same
 * transaction. Archetypes are then resolved by id or exact name; others stay unmapped.
 * A failure there does not undo the import: the outcome says `archetypeSync: 'pending'`.
 */
export async function importOfficialDataset(
  dataset: OfficialDatasetV1,
  now: string,
  opts: { replace?: boolean } = {},
): Promise<ImportOutcome> {
  const importId = importIdOf(dataset)
  const rows = dataset.tournaments.map((input) => buildRows(dataset, input, importId, now))
  const tournamentIds = rows.map((r) => r.tournament.id)
  const levels = new Set(rows.flatMap((r) => r.tournament.granularity))
  const record: OfficialImport = {
    id: importId,
    importedAt: now,
    sourceName: dataset.source.name,
    sourceUrl: dataset.source.url ?? null,
    granularity: LEVEL_ORDER.filter((level) => levels.has(level)),
    tournamentIds,
    document: dataset,
  }

  await metaDb.transaction('rw', importTables(), async () => {
    const existing = (await metaDb.tournaments.bulkGet(tournamentIds)).filter((t) => t !== undefined)
    if (existing.length > 0) {
      if (!opts.replace) {
        const names = existing.map((t) => `'${t.name}'`).join(', ')
        throw new OfficialImportError(`Already imported: ${names}. Choose "Replace previous import" to import it again.`)
      }
      const previousImports = [...new Set(existing.map((t) => t.importId).filter((id) => id !== null))]
      const stray = existing.filter((t) => t.importId === null).map((t) => t.id)
      await removeImports(previousImports, stray, new Set(tournamentIds))
    }
    await metaDb.officialImports.put(record)
    await metaDb.tournaments.bulkPut(rows.map((r) => r.tournament))
    await metaDb.standings.bulkPut(rows.flatMap((r) => r.standings))
    await metaDb.pairings.bulkPut(rows.flatMap((r) => r.pairings))
    await metaDb.decklists.bulkPut(rows.flatMap((r) => r.decklists))
    await metaDb.aggregateMeta.bulkPut(rows.flatMap((r) => r.aggregateMeta))
    await metaDb.aggregateMatchups.bulkPut(rows.flatMap((r) => r.aggregateMatchups))
    for (const r of rows) await storeSuggestedLinks(await suggestStoredLinks(r.tournament), now)
  })

  try {
    await syncImportArchetypes(archetypeRefs(dataset), now)
    return { ...record, archetypeSync: 'done' }
  } catch {
    return { ...record, archetypeSync: 'pending' }
  }
}

/**
 * Catches up archetype resolution for every stored import. Idempotent: mappings are
 * only ever added, and only external archetypes not recorded yet are recorded, so a
 * run with nothing left to do writes nothing. Call it on the import screen or at start.
 */
export async function retryOfficialImportArchetypes(now: string): Promise<void> {
  const imports = await metaDb.officialImports.toArray()
  const refs = new Map<string, ExternalArchetype>()
  for (const entry of imports) {
    const parsed = OfficialDatasetSchema.safeParse(entry.document)
    if (!parsed.success) continue
    for (const ref of archetypeRefs(parsed.data)) if (!refs.has(ref.externalId)) refs.set(ref.externalId, ref)
  }
  if (refs.size === 0) return
  const all = [...refs.values()]
  await syncArchetypes(PROVIDER, all, now)
  const recorded = await metaDb.externalArchetypes.bulkGet(all.map((r) => mappingId(PROVIDER, r.externalId)))
  const missing = all.filter((_, index) => recorded[index] === undefined)
  if (missing.length > 0) await recordExternalArchetypes(PROVIDER, missing, now)
}

/** Explicit user action: removes the import, its tournaments, their child rows and links. */
export async function deleteOfficialImport(importId: string): Promise<void> {
  await metaDb.transaction('rw', importTables(), () => removeImports([importId], [], new Set()))
}
