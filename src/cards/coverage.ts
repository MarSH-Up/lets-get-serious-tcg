import { cardKey, normalizeCardName, normalizeSetCode } from './keys.ts'
import { lookupByKey } from './lookup.ts'
import type {
  CardIndex,
  CardKey,
  CardLimitation,
  CardRef,
  CoverageEntry,
  CoverageReport,
} from './types.ts'

const KIND_ORDER: CardLimitation['kind'][] = [
  'unknown_set',
  'unknown_card',
  'key_collision',
  'name_mismatch',
  'incomplete_record',
]

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function evaluate(index: CardIndex, ref: CardRef): CoverageEntry {
  const key = cardKey(ref.set, ref.number)
  const result = lookupByKey(index, ref.set, ref.number)
  switch (result.status) {
    case 'unknown_set':
      return { ref, key, status: 'unknown_set', card: null, gaps: [] }
    case 'unknown_card':
      return { ref, key, status: 'unknown_card', card: null, gaps: [] }
    case 'collision':
      return { ref, key, status: 'collision', card: null, gaps: [] }
    case 'found': {
      if (normalizeCardName(ref.name) !== normalizeCardName(result.card.name)) {
        return { ref, key, status: 'name_mismatch', card: null, gaps: [] }
      }
      const gaps = result.card.gaps
      return { ref, key, status: gaps.length > 0 ? 'resolved_with_gaps' : 'resolved', card: result.card, gaps }
    }
  }
}

function collectLimitations(index: CardIndex, entries: CoverageEntry[]): CardLimitation[] {
  const unknownSets = new Map<string, number>()
  const unknownCards = new Map<CardKey, boolean>()
  const collisions = new Map<CardKey, string[]>()
  const mismatches = new Map<string, Extract<CardLimitation, { kind: 'name_mismatch' }>>()
  const incomplete = new Map<CardKey, Extract<CardLimitation, { kind: 'incomplete_record' }>>()

  for (const entry of entries) {
    const result = lookupByKey(index, entry.ref.set, entry.ref.number)
    if (entry.status === 'unknown_set') {
      const code = normalizeSetCode(entry.ref.set)
      unknownSets.set(code, (unknownSets.get(code) ?? 0) + 1)
    } else if (entry.status === 'unknown_card' && result.status === 'unknown_card') {
      unknownCards.set(entry.key, result.sourceFailure)
    } else if (entry.status === 'collision' && result.status === 'collision') {
      collisions.set(entry.key, result.candidates.map((c) => c.sourceId))
    } else if (entry.status === 'name_mismatch' && result.status === 'found') {
      mismatches.set(`${entry.key}\u0000${entry.ref.name}`, {
        kind: 'name_mismatch',
        key: entry.key,
        referenced: entry.ref.name,
        found: result.card.name,
      })
    } else if (entry.status === 'resolved_with_gaps') {
      incomplete.set(entry.key, { kind: 'incomplete_record', key: entry.key, gaps: entry.gaps })
    }
  }

  const limitations: CardLimitation[] = [
    ...[...unknownSets.entries()].map(([setCode, lines]) => ({ kind: 'unknown_set' as const, setCode, lines })),
    ...[...unknownCards.entries()].map(([key, sourceFailure]) => ({ kind: 'unknown_card' as const, key, sourceFailure })),
    ...[...collisions.entries()].map(([key, sourceIds]) => ({ kind: 'key_collision' as const, key, sourceIds })),
    ...mismatches.values(),
    ...incomplete.values(),
  ]

  return limitations.sort((a, b) => {
    const byKind = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
    if (byKind !== 0) return byKind
    return compareText(sortKey(a), sortKey(b))
  })
}

function sortKey(l: CardLimitation): string {
  switch (l.kind) {
    case 'unknown_set':
      return l.setCode
    case 'name_mismatch':
      return `${l.key}\u0000${l.referenced}`
    case 'unknown_card':
    case 'key_collision':
    case 'incomplete_record':
      return l.key
    case 'ambiguous_name':
    case 'name_not_found':
      return l.name
  }
}

export function coverageFor(index: CardIndex, refs: ReadonlyArray<CardRef>): CoverageReport {
  const entries = refs.map((ref) => evaluate(index, ref))
  const isResolved = (e: CoverageEntry): boolean => e.status === 'resolved' || e.status === 'resolved_with_gaps'

  return {
    dataVersion: index.artifact.dataVersion,
    entries,
    lines: { total: entries.length, resolved: entries.filter(isResolved).length },
    cards: {
      total: entries.reduce((sum, e) => sum + e.ref.count, 0),
      resolved: entries.filter(isResolved).reduce((sum, e) => sum + e.ref.count, 0),
    },
    limitations: collectLimitations(index, entries),
    complete: entries.every((e) => e.status === 'resolved'),
  }
}
