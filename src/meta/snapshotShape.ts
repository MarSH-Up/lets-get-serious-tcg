import { z } from 'zod'
/**
 * Every field the snapshot pages, the snapshot modes of the matrix and benchmark, and plans from the meta
 * read, with its type. Validation only: loose objects, so keys a newer app adds still pass, and the row is
 * kept exactly as stored. A restore refuses a file with a snapshot that fails it; a stored row that fails
 * it is shown as unreadable instead of breaking the page.
 */
const text = z.string()
const count = z.number()

const MethodologyShape = z.looseObject({
  statsDefinitions: text,
  aggregationRules: text,
  exclusionRules: text,
  allocationAlgorithm: text,
  mappingSet: text,
  period: z.looseObject({ id: text, version: count }).nullable(),
})

const FiltersShape = z.looseObject({
  source: text,
  datePreset: text,
  from: text.nullable(),
  to: text.nullable(),
  period: text,
  settings: z.array(text),
  minPlayers: count,
  bestOf: z.array(text),
  phase: text,
  statuses: z.array(text),
  organizerId: text.nullable(),
  country: text.nullable(),
})

const CoverageShape = z.looseObject({
  tournaments: count,
  tournamentsWithData: count,
  totalEntries: count,
  classifiedEntries: count,
  pairingTournamentsWithData: count,
  totalPairings: count,
  validPairings: count,
  aggregateMatches: count.optional(),
  exclusions: z.record(text, count),
  provisional: z.boolean(),
})

const ArchetypeShape = z.looseObject({
  archetypeId: text,
  nameAtTime: text,
  iconsAtTime: z.array(text),
  entries: count,
  record: z.looseObject({ wins: count, losses: count, ties: count }),
  officialRecordEntries: count,
})

const CellShape = z.looseObject({ a: text, b: text, W: count, L: count, T: count, n: count })

export const SnapshotShape = z.looseObject({
  id: text,
  name: text,
  createdAt: text,
  methodology: MethodologyShape,
  filters: FiltersShape,
  sources: z.array(z.looseObject({ provider: text, externalId: text, name: text, date: text, granularity: z.array(text) })),
  period: z.looseObject({ id: text, name: text, version: count }).nullable(),
  coverage: CoverageShape,
  archetypes: z.array(ArchetypeShape),
  matchupCells: z.array(CellShape),
  frozenMappings: z.array(z.looseObject({ provider: text, externalId: text, archetypeId: text })),
  dataRange: z.looseObject({ from: text, to: text, firstEvent: text.nullable(), lastEvent: text.nullable() }),
})

/**
 * Whether a value has everything the pages read. Not a type guard on purpose: a stored row is typed
 * MetaSnapshot already, and the unreadable branch still needs its id.
 */
export function isReadableSnapshot(value: unknown): boolean {
  return SnapshotShape.safeParse(value).success
}

/** A snapshot syncs as one record; above this size the save sheet and a restore say so. */
export const LARGE_SNAPSHOT_BYTES = 1024 * 1024

/** Size of a snapshot as stored and synced: its JSON in UTF-8 bytes. */
export function snapshotBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length
}

/** The longest name a snapshot may have, in characters: the save sheet, the default name and the repository share it. */
export const SNAPSHOT_NAME_MAX = 80

