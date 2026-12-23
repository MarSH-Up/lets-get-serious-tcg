import { z } from 'zod'
import type { DatasetGranularity, DecklistEntry, OfficialRecord, TournamentPhase } from '../../providers/types'

/**
 * Manual official dataset format, version 1 (spec 6.5). Each tournament declares
 * its granularity levels; every declared level must carry its section and every
 * section must be backed by its declared level, so views never compute an
 * analysis from data the dataset does not claim to hold.
 */

export interface ArchetypeRef {
  id?: string
  name: string
  icons?: string[]
}

export interface OfficialTournamentV1 {
  externalId: string
  name: string
  /** YYYY-MM-DD */
  date: string
  format: string
  setting: 'in_person' | 'online'
  granularity: DatasetGranularity[]
  players?: number
  organizer?: string
  country?: string
  city?: string
  phases?: TournamentPhase[]
  metagame?: { archetype: ArchetypeRef; entries: number }[]
  matchups?: { a: ArchetypeRef; b: ArchetypeRef; wins: number; losses: number; ties: number }[]
  standings?: {
    player: string
    country?: string
    placing: number | null
    record: OfficialRecord
    dropRound?: number
    archetype: ArchetypeRef | null
  }[]
  pairings?: { round: number; phase: number; table?: number; player1: string; player2?: string; winner?: string | 0 | -1 }[]
  decklists?: { player: string; cards: DecklistEntry[] }[]
}

export interface OfficialDatasetV1 {
  kind: 'lgs-official-dataset'
  version: 1
  source: { name: string; url?: string }
  tournaments: OfficialTournamentV1[]
}

export class OfficialImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OfficialImportError'
  }
}

type Section = 'metagame' | 'matchups' | 'standings' | 'pairings' | 'decklists'

/** The section each data level must carry. `tournamentMetadata` is the tournament itself. */
export const SECTION_BY_LEVEL: Record<Exclude<DatasetGranularity, 'tournamentMetadata'>, Section> = {
  aggregateMetagameCounts: 'metagame',
  aggregateMatchupCounts: 'matchups',
  standings: 'standings',
  individualPairings: 'pairings',
  decklists: 'decklists',
}

const LEVELS = [
  'tournamentMetadata',
  'aggregateMetagameCounts',
  'aggregateMatchupCounts',
  'standings',
  'individualPairings',
  'decklists',
] as const satisfies readonly DatasetGranularity[]

const MAX_ISSUES_SHOWN = 3

const text = z.string().trim().min(1)
const count = z.number().int().min(0)
const positive = z.number().int().min(1)

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'expected a date as YYYY-MM-DD')
  .refine((day) => !Number.isNaN(Date.parse(`${day}T00:00:00Z`)), 'not a real date')

const ArchetypeRefSchema = z.object({
  id: text.optional(),
  name: text,
  icons: z.array(z.string()).optional(),
})

const RecordSchema = z.object({ wins: count, losses: count, ties: count })

const PhaseSchema = z.object({ phase: positive, type: text, rounds: count, mode: text })

const CardSchema = z.object({
  section: z.enum(['pokemon', 'trainer', 'energy']),
  count: positive,
  set: z.string(),
  number: z.string(),
  name: text,
})

const TournamentSchema = z.object({
  externalId: text,
  name: text,
  date: isoDay,
  format: text,
  setting: z.enum(['in_person', 'online']),
  granularity: z.array(z.enum(LEVELS)).min(1),
  players: count.optional(),
  organizer: text.optional(),
  country: text.optional(),
  city: text.optional(),
  phases: z.array(PhaseSchema).optional(),
  metagame: z.array(z.object({ archetype: ArchetypeRefSchema, entries: count })).optional(),
  matchups: z
    .array(z.object({ a: ArchetypeRefSchema, b: ArchetypeRefSchema, wins: count, losses: count, ties: count }))
    .optional(),
  standings: z
    .array(
      z.object({
        player: text,
        country: text.optional(),
        placing: positive.nullable(),
        record: RecordSchema,
        dropRound: positive.optional(),
        archetype: ArchetypeRefSchema.nullable(),
      }),
    )
    .optional(),
  pairings: z
    .array(
      z.object({
        round: positive,
        phase: positive,
        table: positive.optional(),
        player1: text,
        player2: text.optional(),
        /** Username of player1 or player2; 0 = tie, -1 = double loss; missing = unknown. */
        winner: z.union([text, z.literal(0), z.literal(-1)]).optional(),
      }),
    )
    .optional(),
  decklists: z.array(z.object({ player: text, cards: z.array(CardSchema).min(1) })).optional(),
})

type TournamentInput = z.infer<typeof TournamentSchema>

/** Problems a single tournament has with its declared levels, as readable sentences. */
function levelProblems(t: TournamentInput): string[] {
  const problems: string[] = []
  if (!t.granularity.includes('tournamentMetadata')) {
    problems.push("level 'tournamentMetadata' must always be declared")
  }
  for (const [level, section] of Object.entries(SECTION_BY_LEVEL) as [DatasetGranularity, Section][]) {
    const declared = t.granularity.includes(level)
    const rows = t[section]
    if (declared && (rows === undefined || rows.length === 0)) {
      problems.push(`level '${level}' declared but section '${section}' is missing or empty`)
    }
    if (!declared && rows !== undefined) {
      problems.push(`section '${section}' present but level '${level}' not declared`)
    }
  }
  const players = new Set<string>()
  for (const s of t.standings ?? []) {
    if (players.has(s.player)) problems.push(`player '${s.player}' appears more than once in standings`)
    players.add(s.player)
  }
  const decklists = new Set<string>()
  for (const d of t.decklists ?? []) {
    if (decklists.has(d.player)) problems.push(`player '${d.player}' has more than one decklist`)
    decklists.add(d.player)
  }
  const pairings = new Set<string>()
  for (const p of t.pairings ?? []) {
    const key = `phase ${p.phase} round ${p.round} ${p.table === undefined ? `player '${p.player1}'` : `table ${p.table}`}`
    if (pairings.has(key)) problems.push(`pairing at ${key} appears more than once`)
    pairings.add(key)
    if (typeof p.winner === 'string' && p.winner !== p.player1 && p.winner !== p.player2) {
      problems.push(`pairing at ${key}: winner '${p.winner}' is neither player1 nor player2`)
    }
  }
  return problems
}

export const OfficialDatasetSchema: z.ZodType<OfficialDatasetV1> = z
  .object({
    kind: z.literal('lgs-official-dataset', { error: 'not an LGS official dataset (kind must be "lgs-official-dataset")' }),
    version: z.literal(1, { error: 'unsupported dataset version (expected 1)' }),
    source: z.object({ name: text, url: z.url().optional() }),
    tournaments: z.array(TournamentSchema).min(1),
  })
  .superRefine((dataset, ctx) => {
    const seen = new Set<string>()
    dataset.tournaments.forEach((t, index) => {
      if (seen.has(t.externalId)) {
        ctx.addIssue({ code: 'custom', path: ['tournaments', index], message: `externalId '${t.externalId}' appears more than once` })
      }
      seen.add(t.externalId)
      for (const message of levelProblems(t)) {
        ctx.addIssue({ code: 'custom', path: ['tournaments', index], message })
      }
    })
  })

function tournamentLabel(raw: unknown, index: number): string {
  if (typeof raw === 'object' && raw !== null && 'tournaments' in raw && Array.isArray(raw.tournaments)) {
    const entry: unknown = raw.tournaments[index]
    if (typeof entry === 'object' && entry !== null && 'name' in entry && typeof entry.name === 'string') {
      return `Tournament '${entry.name}'`
    }
  }
  return `Tournament #${index + 1}`
}

/** "Tournament 'Name': path: message" for issues inside a tournament, "path: message" otherwise. */
function describeIssue(raw: unknown, issue: z.core.$ZodIssue): string {
  const [head, index, ...rest] = issue.path
  if (head === 'tournaments' && typeof index === 'number') {
    const where = rest.map(String).join('.')
    return `${tournamentLabel(raw, index)}: ${where ? `${where}: ` : ''}${issue.message}`
  }
  const where = issue.path.map(String).join('.')
  return where ? `${where}: ${issue.message}` : issue.message
}

/** Parses and validates a dataset. Throws OfficialImportError with a readable message. */
export function parseOfficialDataset(input: string): OfficialDatasetV1 {
  let raw: unknown
  try {
    raw = JSON.parse(input)
  } catch {
    throw new OfficialImportError('The dataset is not valid JSON.')
  }
  const parsed = OfficialDatasetSchema.safeParse(raw)
  if (parsed.success) return parsed.data
  const issues = parsed.error.issues
  const shown = issues.slice(0, MAX_ISSUES_SHOWN).map((issue) => describeIssue(raw, issue))
  const more = issues.length > MAX_ISSUES_SHOWN ? ` (and ${issues.length - MAX_ISSUES_SHOWN} more)` : ''
  throw new OfficialImportError(`${shown.join('; ')}${more}`)
}
