import { z } from 'zod'
import type {
  DecklistEntry,
  ExternalArchetype,
  Pairing,
  PairingOutcome,
  Provenance,
  Standing,
  TournamentDetails,
  TournamentSummary,
} from './types'

const PROVIDER = 'limitless-play'
const SOURCE_NAME = 'Limitless Play'
const SITE_URL = 'https://play.limitlesstcg.com'
const API_URL = `${SITE_URL}/api`

const LpTournamentItem = z.object({
  id: z.string(),
  game: z.string(),
  name: z.string(),
  date: z.string(),
  format: z.string(),
  players: z.number(),
  organizerId: z.number().nullable().optional(),
})

export const LpTournamentList = z.array(LpTournamentItem)

export const LpDetails = LpTournamentItem.omit({ organizerId: true }).extend({
  organizer: z.object({ id: z.number(), name: z.string() }).nullable().optional(),
  platform: z.string().nullable().optional(),
  decklists: z.boolean(),
  multideck: z.boolean().optional(),
  isPublic: z.boolean().optional(),
  isOnline: z.boolean().optional(),
  phases: z.array(
    z.object({
      phase: z.number(),
      type: z.string(),
      rounds: z.number(),
      mode: z.string(),
    }),
  ),
})

const LpDecklistCard = z.object({
  count: z.number(),
  set: z.string(),
  number: z.string(),
  name: z.string(),
})

const LpStanding = z.object({
  player: z.string(),
  name: z.string(),
  country: z.string().nullable().optional(),
  placing: z.number().nullable(),
  record: z.object({ wins: z.number(), losses: z.number(), ties: z.number() }),
  drop: z.number().nullable().optional(),
  /** `{}` on events without decklists: every field can be missing. */
  deck: z
    .object({ id: z.string().optional(), name: z.string().optional(), icons: z.array(z.string()).optional() })
    .nullable()
    .optional(),
  decklist: z
    .object({
      pokemon: z.array(LpDecklistCard),
      trainer: z.array(LpDecklistCard),
      energy: z.array(LpDecklistCard),
    })
    .nullable()
    .optional(),
})

export const LpStandings = z.array(LpStanding)

const LpPairing = z.object({
  round: z.number(),
  phase: z.number(),
  table: z.number().nullable().optional(),
  player1: z.string(),
  player2: z.string().optional(),
  winner: z.union([z.string(), z.number()]).optional(),
  games: z.record(z.string(), z.unknown()).optional(),
})

export const LpPairings = z.array(LpPairing)

export type LpDetailsRow = z.infer<typeof LpDetails>
export type LpTournamentItem = z.infer<typeof LpTournamentItem>
export type LpStandingRow = z.infer<typeof LpStanding>
export type LpPairingRow = z.infer<typeof LpPairing>

export interface MapContext {
  fetchedAt: string
}

export interface TournamentMapContext extends MapContext {
  tournamentId: string
}

function provenance(externalId: string, sourceUrl: string, fetchedAt: string): Provenance {
  return { provider: PROVIDER, externalId, fetchedAt, sourceUrl, sourceName: SOURCE_NAME }
}

export function toTournamentSummary(raw: LpTournamentItem, ctx: MapContext): TournamentSummary {
  return {
    id: raw.id,
    name: raw.name,
    date: raw.date,
    format: raw.format,
    players: raw.players,
    organizerId: raw.organizerId == null ? null : String(raw.organizerId),
    classification: { setting: 'unknown', official: 'unknown', status: 'unknown' },
    provenance: provenance(raw.id, `${SITE_URL}/tournament/${raw.id}`, ctx.fetchedAt),
  }
}

function settingOf(isOnline: boolean | undefined): TournamentDetails['classification']['setting'] {
  if (isOnline === undefined) return 'unknown'
  return isOnline ? 'online' : 'in_person'
}

export function toTournamentDetails(raw: LpDetailsRow, ctx: MapContext): TournamentDetails {
  return {
    id: raw.id,
    name: raw.name,
    date: raw.date,
    format: raw.format,
    players: raw.players,
    organizerId: raw.organizer == null ? null : String(raw.organizer.id),
    classification: { setting: settingOf(raw.isOnline), official: 'no', status: 'unknown' },
    provenance: provenance(raw.id, `${SITE_URL}/tournament/${raw.id}`, ctx.fetchedAt),
    organizerName: raw.organizer?.name ?? null,
    platform: raw.platform ?? null,
    hasDecklists: raw.decklists,
    multideck: raw.multideck ?? false,
    phases: raw.phases,
  }
}

/** A deck without an id (`{}` when the event has no decklists) is an unclassified entry. */
function toArchetype(deck: LpStandingRow['deck']): ExternalArchetype | null {
  if (!deck?.id) return null
  return { provider: PROVIDER, externalId: deck.id, name: deck.name ?? deck.id, icons: deck.icons ?? [] }
}

function toDecklist(decklist: LpStandingRow['decklist']): DecklistEntry[] | null {
  if (!decklist) return null
  const sections = ['pokemon', 'trainer', 'energy'] as const
  return sections.flatMap((section) =>
    decklist[section].map((card) => ({ section, ...card })),
  )
}

export function toStandings(raw: LpStandingRow[], ctx: TournamentMapContext): Standing[] {
  const source = provenance(
    ctx.tournamentId,
    `${API_URL}/tournaments/${ctx.tournamentId}/standings`,
    ctx.fetchedAt,
  )
  return raw.map((row) => ({
    player: row.player,
    displayName: row.name,
    country: row.country ?? null,
    placing: row.placing,
    record: row.record,
    dropRound: row.drop ?? null,
    archetype: toArchetype(row.deck),
    decklist: toDecklist(row.decklist),
    provenance: source,
  }))
}

/** Spec 6.3 outcome mapping; shared with manual official imports. */
export function toOutcome(row: Pick<LpPairingRow, 'player1' | 'player2' | 'winner'>): PairingOutcome {
  if (row.player2 === undefined) return 'bye'
  if (row.winner === 0) return 'tie'
  if (row.winner === -1) return 'doubleLoss'
  if (typeof row.winner !== 'string') return 'unknown'
  if (row.winner === row.player1) return 'player1Win'
  if (row.winner === row.player2) return 'player2Win'
  return 'unknown'
}

export function toPairings(raw: LpPairingRow[], ctx: TournamentMapContext): Pairing[] {
  const source = provenance(
    ctx.tournamentId,
    `${API_URL}/tournaments/${ctx.tournamentId}/pairings`,
    ctx.fetchedAt,
  )
  return raw.map((row) => ({
    round: row.round,
    phase: row.phase,
    table: row.table ?? null,
    player1: row.player1,
    player2: row.player2 ?? null,
    outcome: toOutcome(row),
    provenance: source,
  }))
}
