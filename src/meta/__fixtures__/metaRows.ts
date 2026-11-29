import tournamentsFixture from '../../providers/__fixtures__/tournaments.json'
import { db } from '../../db/database'
import type { DatasetGranularity, PairingOutcome, TournamentPhase } from '../../providers/types'
import type { MetaPairing, MetaStanding, MetaTournament } from '../types'

/** Test rows built from the committed provider fixtures. Fictional names only, no network. */

export const NOW = new Date('2026-11-29T12:00:00.000Z')
const P = 'limitless-play' as const
const DAY_MS = 86_400_000

export const SWISS: TournamentPhase[] = [{ phase: 1, type: 'SWISS', rounds: 6, mode: 'BO1' }]

function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * DAY_MS).toISOString()
}

/** A Limitless Play row from fixture row `index`, 70 players, `ageDays` old (completed). */
export function playTournament(index: number, ageDays = 3, overrides: Partial<MetaTournament> = {}): MetaTournament {
  const source = tournamentsFixture[index]
  return {
    id: `${P}:${source.id}`,
    provider: P,
    externalId: source.id,
    name: `Fictional Cup ${index + 1}`,
    date: daysAgo(ageDays),
    format: source.format,
    players: 70,
    organizerId: String(source.organizerId),
    organizerName: null,
    country: null,
    city: null,
    platform: null,
    classification: { setting: 'unknown', official: 'unknown', status: 'unknown' },
    phases: null,
    hasDecklists: null,
    multideck: null,
    granularity: ['tournamentMetadata'],
    importId: null,
    pinned: false,
    provenance: { provider: P, externalId: source.id, sourceUrl: null, sourceName: 'Limitless Play' },
    discoveredAt: daysAgo(ageDays),
    updatedAt: daysAgo(ageDays),
    ...overrides,
  }
}

/** Every Limitless Play level held: standings, details (phases) and pairings. */
export function held(t: MetaTournament, extra: DatasetGranularity[] = []): MetaTournament {
  return {
    ...t,
    phases: SWISS,
    hasDecklists: extra.includes('decklists'),
    multideck: false,
    granularity: ['tournamentMetadata', 'standings', 'individualPairings', ...extra],
  }
}

export function standing(t: MetaTournament, n: number, externalArchetype: string | null): MetaStanding {
  const player = `player-${String(n).padStart(2, '0')}`
  return {
    id: `${t.id}:${player}`,
    tournamentId: t.id,
    player,
    displayName: player,
    country: null,
    placing: n,
    record: { wins: 3, losses: 3, ties: 0 },
    dropRound: null,
    archetype: externalArchetype
      ? { provider: P, externalId: externalArchetype, name: externalArchetype, icons: [] }
      : null,
    provenance: { provider: P, externalId: t.externalId, sourceUrl: null, sourceName: 'Limitless Play' },
  }
}

function playerName(n: number): string {
  return `player-${String(n).padStart(2, '0')}`
}

/** One phase-1 pairing between `player-NN` rows; `p2` null is a bye. */
export function pairing(t: MetaTournament, round: number, p1: number, p2: number | null, outcome: PairingOutcome): MetaPairing {
  const player1 = playerName(p1)
  return {
    id: `${t.id}:1:${round}:${player1}`,
    tournamentId: t.id,
    round,
    phase: 1,
    table: null,
    player1,
    player2: p2 === null ? null : playerName(p2),
    outcome,
    provenance: { provider: P, externalId: t.externalId, sourceUrl: null, sourceName: 'Limitless Play' },
  }
}

/** Ten standings: 5 × ext-zeta, 3 × ext-gamma, 2 × ext-alpha. */
export function tenStandings(t: MetaTournament): MetaStanding[] {
  const plan = ['ext-zeta', 'ext-zeta', 'ext-zeta', 'ext-zeta', 'ext-zeta', 'ext-gamma', 'ext-gamma', 'ext-gamma', 'ext-alpha', 'ext-alpha']
  return plan.map((ext, i) => standing(t, i + 1, ext))
}

export const ARCHETYPE_NAMES: Record<string, string> = {
  'ext-zeta': 'Zeta Box',
  'ext-gamma': 'Gamma Toolbox',
  'ext-alpha': 'Alpha Control',
}

/** Personal archetypes with auto mappings for the fixture external ids. */
export async function seedArchetypeMappings(): Promise<void> {
  const at = NOW.toISOString()
  await db.archetypes.bulkPut(
    Object.entries(ARCHETYPE_NAMES).map(([ext, name]) => ({ id: ext, name, icons: [], source: 'limitless' as const, updatedAt: at })),
  )
  await db.archetypeMappings.bulkPut(
    Object.keys(ARCHETYPE_NAMES).map(ext => ({
      id: `${P}:${ext}`,
      provider: P,
      externalId: ext,
      archetypeId: ext,
      mappedBy: 'auto' as const,
      createdAt: at,
      updatedAt: at,
    })),
  )
}
