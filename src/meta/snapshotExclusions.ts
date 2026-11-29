import type { MatchupMatrix } from './matrix'

/**
 * The single place that knows the exclusion keys a snapshot stores in `coverage.exclusions`:
 * `pairing.<key>` and `aggregate.<key>` from the matchup matrix, `share.<key>` from the meta share.
 */

type MatrixExclusions = MatchupMatrix['exclusions']

/** Snapshot key of each live matrix exclusion. */
const SNAPSHOT_KEY_OF: Record<keyof MatrixExclusions, string> = {
  multideck: 'pairing.multideck',
  phaseFiltered: 'pairing.phaseFiltered',
  bye: 'pairing.bye',
  doubleLoss: 'pairing.doubleLoss',
  unknownOutcome: 'pairing.unknownOutcome',
  unclassified: 'pairing.unclassified',
  aggregateMirror: 'aggregate.mirror',
  aggregateUnmapped: 'aggregate.unmapped',
  aggregateDuplicate: 'aggregate.duplicate',
  aggregatePhaseUnknown: 'aggregate.phaseUnknown',
}

const SHARE_PREFIX = 'share.'

export const SNAPSHOT_EXCLUSION_LABELS: Record<string, string> = {
  'pairing.multideck': 'Pairings in multideck events',
  'pairing.phaseFiltered': 'Pairings outside the phase',
  'pairing.bye': 'Byes',
  'pairing.doubleLoss': 'Double losses',
  'pairing.unknownOutcome': 'Unknown outcomes',
  'pairing.unclassified': 'Pairings with an unclassified player',
  'aggregate.mirror': 'Aggregate mirror rows',
  'aggregate.unmapped': 'Unmapped aggregate rows',
  'aggregate.duplicate': 'Duplicate aggregate rows',
  'aggregate.phaseUnknown': 'Aggregate rows without phase',
  'share.unclassified': 'Unclassified entries',
  'share.multideck': 'Multideck entries',
}

/** Human label of a snapshot exclusion key; an unknown key reads as its raw text. */
export function exclusionLabel(key: string): string {
  return Object.hasOwn(SNAPSHOT_EXCLUSION_LABELS, key) ? SNAPSHOT_EXCLUSION_LABELS[key] : key
}

/** The live matrix exclusion shape from a snapshot's keys: every key present, 0 when absent; share keys ignored. */
export function matrixExclusionsFromSnapshot(exclusions: Record<string, number>): MatrixExclusions {
  const read = (key: keyof MatrixExclusions): number => exclusions[SNAPSHOT_KEY_OF[key]] ?? 0
  return {
    multideck: read('multideck'),
    phaseFiltered: read('phaseFiltered'),
    bye: read('bye'),
    doubleLoss: read('doubleLoss'),
    unknownOutcome: read('unknownOutcome'),
    unclassified: read('unclassified'),
    aggregateMirror: read('aggregateMirror'),
    aggregateUnmapped: read('aggregateUnmapped'),
    aggregateDuplicate: read('aggregateDuplicate'),
    aggregatePhaseUnknown: read('aggregatePhaseUnknown'),
  }
}

/** The `share.*` counts of a snapshot, without the prefix. */
export function shareExclusionsFromSnapshot(exclusions: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [key, value] of Object.entries(exclusions)) {
    if (key.startsWith(SHARE_PREFIX)) out[key.slice(SHARE_PREFIX.length)] = value
  }
  return out
}

/** The keys a snapshot stores for a live matrix exclusion object: the reader's key table, written. */
export function snapshotExclusionsFromMatrix(exclusions: MatchupMatrix['exclusions']): Record<string, number> {
  const out: Record<string, number> = {}
  for (const key of Object.keys(SNAPSHOT_KEY_OF) as (keyof MatrixExclusions)[]) out[SNAPSHOT_KEY_OF[key]] = exclusions[key]
  return out
}

/** The `share.*` keys for the entries the meta share left out of the archetype rows. */
export function snapshotShareExclusions(share: { unclassified: number; multideck: number }): Record<string, number> {
  return { [`${SHARE_PREFIX}unclassified`]: share.unclassified, [`${SHARE_PREFIX}multideck`]: share.multideck }
}
