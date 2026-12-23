import type { MatchupCell, MetaSnapshot, SnapshotArchetype, SnapshotSource } from '../../types'
import { DEFAULT_FILTERS } from '../filters'
import { methodologyFor } from '../methodology'

/** A saved snapshot with fixed counts for UI and builder tests. Fictional events only. */

function archetype(archetypeId: string, nameAtTime: string, entries: number, wins: number, losses: number, ties: number): SnapshotArchetype {
  return {
    archetypeId,
    nameAtTime,
    iconsAtTime: [archetypeId.split('-')[0]],
    entries,
    record: { wins, losses, ties },
    officialRecordEntries: entries,
  }
}

function source(externalId: string, name: string, date: string, pairings: boolean): SnapshotSource {
  return {
    provider: 'limitless-play',
    externalId,
    name,
    date,
    granularity: pairings ? ['tournamentMetadata', 'standings', 'individualPairings'] : ['tournamentMetadata', 'standings'],
  }
}

function pair(a: string, b: string, W: number, L: number, T: number): MatchupCell[] {
  return [
    { a, b, W, L, T, n: W + L + T },
    { a: b, b: a, W: L, L: W, T, n: W + L + T },
  ]
}

const SOURCES: SnapshotSource[] = [
  source('fixture-event-1', 'Fictional Cup 1', '2026-11-08T14:00:00.000Z', true),
  source('fixture-event-2', 'Fictional Cup 2', '2026-11-15T14:00:00.000Z', true),
  source('fixture-event-3', 'Fictional Cup 3', '2026-11-22T14:00:00.000Z', true),
  source('fixture-event-4', 'Fictional Cup 4', '2026-11-26T14:00:00.000Z', false),
]

const CELLS: MatchupCell[] = [
  ...pair('dragapult-ex', 'charizard-ex', 4, 4, 0),
  ...pair('dragapult-ex', 'gardevoir-ex', 12, 6, 2),
  // Mirror: 3 decided, 1 tied → { W: D, L: D, T: 2T, n: D + T }.
  { a: 'dragapult-ex', b: 'dragapult-ex', W: 3, L: 3, T: 2, n: 4 },
].sort((x, y) => (x.a + '|' + x.b < y.a + '|' + y.b ? -1 : 1))

/**
 * 'snap-1': dragapult-ex 40, gardevoir-ex 30, charizard-ex 20, n-zoroark 10 entries (classified 100 of 110);
 * cells dragapult-ex/gardevoir-ex 12-6-2, dragapult-ex/charizard-ex 4-4-0 (both orientations), the dragapult-ex
 * mirror 3 decided and 1 tied; nothing for charizard-ex/n-zoroark. Pairings held for 3 of 4 tournaments.
 */
export function sampleSnapshot(overrides: Partial<MetaSnapshot> = {}): MetaSnapshot {
  return {
    id: 'snap-1',
    name: 'Sample snapshot',
    createdAt: '2026-11-29T12:00:00.000Z',
    methodology: methodologyFor(null, []),
    filters: { ...DEFAULT_FILTERS },
    sources: SOURCES.map(s => ({ ...s, granularity: [...s.granularity] })),
    period: null,
    coverage: {
      tournaments: 4,
      tournamentsWithData: 4,
      totalEntries: 110,
      classifiedEntries: 100,
      pairingTournamentsWithData: 3,
      totalPairings: 38,
      validPairings: 32,
      exclusions: {
        'pairing.multideck': 0,
        'pairing.phaseFiltered': 0,
        'pairing.bye': 2,
        'pairing.doubleLoss': 1,
        'pairing.unknownOutcome': 0,
        'pairing.unclassified': 3,
        'aggregate.mirror': 0,
        'aggregate.unmapped': 0,
        'aggregate.duplicate': 0,
        'aggregate.phaseUnknown': 0,
        'share.unclassified': 10,
        'share.multideck': 0,
      },
      provisional: false,
    },
    archetypes: [
      archetype('dragapult-ex', 'Dragapult ex', 40, 130, 100, 10),
      archetype('gardevoir-ex', 'Gardevoir ex', 30, 95, 80, 5),
      archetype('charizard-ex', 'Charizard ex', 20, 60, 55, 5),
      archetype('n-zoroark', "N's Zoroark ex", 10, 28, 30, 2),
    ],
    matchupCells: CELLS.map(c => ({ ...c })),
    frozenMappings: [],
    dataRange: {
      from: '2026-10-30',
      to: '2026-11-29',
      firstEvent: '2026-11-08',
      lastEvent: '2026-11-26',
    },
    ...overrides,
  }
}
