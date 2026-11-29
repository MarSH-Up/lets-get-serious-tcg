import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { MetaDataset } from './dataset'
import { metaDb } from './db'
import { playerArchetypeIndex } from './metaStats'
import type { ArchetypeResolver, MetaDecklist, MetaStanding, MetaTournament } from './types'

/** One cached decklist of an archetype, with the tournament and the player's standing it belongs to. */
export interface ArchetypeListRow {
  tournament: MetaTournament
  standing: MetaStanding
  decklist: MetaDecklist
}

function playerKey(tournamentId: string, player: string): string {
  return `${tournamentId}\u0000${player}`
}

function compareText(x: string, y: string): number {
  if (x < y) return -1
  if (x > y) return 1
  return 0
}

/** Placing ascending; unplaced last. */
function comparePlacing(x: number | null, y: number | null): number {
  if (x === y) return 0
  if (x === null) return 1
  if (y === null) return -1
  return x - y
}

/**
 * The decklists of `archetypeId` among the given tournaments: standings that resolve to it and have a
 * list. Newest tournament first, then placing ascending (unplaced last), then player.
 */
export function archetypeDecklists(
  archetypeId: string,
  tournaments: MetaTournament[],
  standings: MetaStanding[],
  decklists: MetaDecklist[],
  resolve: ArchetypeResolver,
): ArchetypeListRow[] {
  const tournamentOf = new Map(tournaments.map(t => [t.id, t]))
  const standingOf = new Map(standings.map(s => [playerKey(s.tournamentId, s.player), s]))
  const archetypeOf = playerArchetypeIndex(standings, resolve)
  const rows: ArchetypeListRow[] = []
  for (const decklist of decklists) {
    const tournament = tournamentOf.get(decklist.tournamentId)
    const standing = standingOf.get(playerKey(decklist.tournamentId, decklist.player))
    if (!tournament || !standing) continue
    if (archetypeOf(decklist.tournamentId, decklist.player) !== archetypeId) continue
    rows.push({ tournament, standing, decklist })
  }
  return rows.sort(
    (x, y) =>
      compareText(y.tournament.date, x.tournament.date) ||
      compareText(x.tournament.id, y.tournament.id) ||
      comparePlacing(x.standing.placing, y.standing.placing) ||
      compareText(x.standing.player, y.standing.player),
  )
}

/** Decklists held in the local cache for the selection's tournaments. Reads only; undefined while loading. */
function useCachedDecklists(key: string | undefined): MetaDecklist[] | undefined {
  return useLiveQuery(async () => {
    if (key === undefined) return undefined
    if (key === '') return []
    return metaDb.decklists.where('tournamentId').anyOf(key.split('\n')).toArray()
  }, [key])
}

/** Cached lists of the given tournaments whose player has no standing row: they cannot be attributed to an archetype. */
export function decklistsWithoutStanding(tournaments: MetaTournament[], standings: MetaStanding[], decklists: MetaDecklist[]): number {
  const selected = new Set(tournaments.map(t => t.id))
  const known = new Set(standings.map(s => playerKey(s.tournamentId, s.player)))
  return decklists.filter(d => selected.has(d.tournamentId) && !known.has(playerKey(d.tournamentId, d.player))).length
}

/** The rows of `archetypeId` and the count of cached lists without a standing; undefined while loading. Never downloads. */
export function useArchetypeDecklists(
  archetypeId: string,
  dataset: MetaDataset | undefined,
): { rows: ArchetypeListRow[]; withoutStanding: number } | undefined {
  const decklists = useCachedDecklists(dataset?.meta.deduped.map(t => t.id).join('\n'))
  return useMemo(() => {
    if (!dataset || !decklists) return undefined
    const { deduped } = dataset.meta
    return {
      rows: archetypeDecklists(archetypeId, deduped, dataset.standings, decklists, dataset.resolve),
      withoutStanding: decklistsWithoutStanding(deduped, dataset.standings, decklists),
    }
  }, [archetypeId, dataset, decklists])
}

/** Live decklists of `archetypeId` for the dataset's tournaments; undefined while loading. Never downloads. */
export function useArchetypeDecklistRows(archetypeId: string, dataset: MetaDataset | undefined): ArchetypeListRow[] | undefined {
  return useArchetypeDecklists(archetypeId, dataset)?.rows
}
