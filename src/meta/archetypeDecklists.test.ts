import { describe, expect, it } from 'vitest'
import { held, playTournament, standing } from './__fixtures__/metaRows'
import { archetypeDecklists, decklistsWithoutStanding } from './archetypeDecklists'
import type { ArchetypeResolver, MetaDecklist, MetaStanding, MetaTournament } from './types'

const byExternal =
  (map: Record<string, string>): ArchetypeResolver =>
  (_provider, externalId) =>
    map[externalId] ?? null

const RESOLVE = byExternal({ 'ext-zeta': 'zeta', 'ext-gamma': 'gamma' })

function list(t: MetaTournament, n: number): MetaDecklist {
  const player = `player-${String(n).padStart(2, '0')}`
  return { id: `${t.id}:${player}`, tournamentId: t.id, player, cards: [] }
}

const NEWER = held(playTournament(0, 2), ['decklists'])
const OLDER = held(playTournament(1, 9), ['decklists'])

describe('archetypeDecklists', () => {
  it('keeps only resolved matches that have a list', () => {
    const standings: MetaStanding[] = [
      standing(NEWER, 1, 'ext-zeta'),
      standing(NEWER, 2, 'ext-gamma'),
      standing(NEWER, 3, 'ext-zeta'),
      standing(NEWER, 4, null),
    ]
    // player-03 has no list; player-04 has a list but no archetype.
    const decklists = [list(NEWER, 1), list(NEWER, 2), list(NEWER, 4)]
    const rows = archetypeDecklists('zeta', [NEWER], standings, decklists, RESOLVE)
    expect(rows.map(r => r.decklist.player)).toEqual(['player-01'])
    expect(rows[0].tournament.id).toBe(NEWER.id)
    expect(rows[0].standing.player).toBe('player-01')
  })

  it('ignores lists of tournaments outside the selection', () => {
    const standings = [standing(NEWER, 1, 'ext-zeta'), standing(OLDER, 1, 'ext-zeta')]
    const rows = archetypeDecklists('zeta', [NEWER], standings, [list(NEWER, 1), list(OLDER, 1)], RESOLVE)
    expect(rows.map(r => r.tournament.id)).toEqual([NEWER.id])
  })

  it('sorts by tournament date desc, then placing asc with unplaced last, then player', () => {
    const unplaced = { ...standing(NEWER, 5, 'ext-zeta'), placing: null }
    const unplacedToo = { ...standing(NEWER, 4, 'ext-zeta'), placing: null }
    const standings = [
      standing(OLDER, 1, 'ext-zeta'),
      unplaced,
      standing(NEWER, 3, 'ext-zeta'),
      unplacedToo,
      standing(NEWER, 2, 'ext-zeta'),
    ]
    const decklists = [list(OLDER, 1), list(NEWER, 5), list(NEWER, 3), list(NEWER, 4), list(NEWER, 2)]
    const rows = archetypeDecklists('zeta', [OLDER, NEWER], standings, decklists, RESOLVE)
    expect(rows.map(r => `${r.tournament.id === NEWER.id ? 'new' : 'old'}:${r.decklist.player}`)).toEqual([
      'new:player-02',
      'new:player-03',
      'new:player-04',
      'new:player-05',
      'old:player-01',
    ])
  })

  it('a user remap moves a list to the other archetype', () => {
    const standings = [standing(NEWER, 1, 'ext-zeta')]
    const decklists = [list(NEWER, 1)]
    expect(archetypeDecklists('zeta', [NEWER], standings, decklists, RESOLVE)).toHaveLength(1)
    expect(archetypeDecklists('gamma', [NEWER], standings, decklists, RESOLVE)).toHaveLength(0)

    const remapped = byExternal({ 'ext-zeta': 'gamma', 'ext-gamma': 'gamma' })
    expect(archetypeDecklists('zeta', [NEWER], standings, decklists, remapped)).toHaveLength(0)
    expect(archetypeDecklists('gamma', [NEWER], standings, decklists, remapped)).toHaveLength(1)
  })

  it('no selection gives no rows', () => {
    expect(archetypeDecklists('zeta', [], [], [], RESOLVE)).toEqual([])
  })
})

describe('decklistsWithoutStanding', () => {
  it('counts lists of the selection whose player has no standing', () => {
    const standings = [standing(NEWER, 1, 'ext-zeta')]
    const decklists = [list(NEWER, 1), list(NEWER, 2), list(OLDER, 1)]
    expect(decklistsWithoutStanding([NEWER], standings, decklists)).toBe(1)
    expect(decklistsWithoutStanding([NEWER, OLDER], standings, decklists)).toBe(2)
    expect(decklistsWithoutStanding([], standings, decklists)).toBe(0)
  })
})
