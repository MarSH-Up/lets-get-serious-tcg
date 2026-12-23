import { cardKey, normalizeCardName, normalizeSetCode } from './keys.ts'
import { compareCardKeys, lookupByKey } from './lookup.ts'
import type {
  CardIndex,
  CardKey,
  CardLimitation,
  CardRef,
  CoverageEntry,
  CoverageReport,
  KeyLookup,
} from './types.ts'

interface Evaluated {
  entry: CoverageEntry
  result: KeyLookup
}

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

function evaluate(index: CardIndex, ref: CardRef): Evaluated {
  const key = cardKey(ref.set, ref.number)
  const result = lookupByKey(index, ref.set, ref.number)
  const unresolved = (status: CoverageEntry['status']): Evaluated => ({
    entry: { ref, key, status, card: null, gaps: [] },
    result,
  })
  switch (result.status) {
    case 'unknown_set':
      return unresolved('unknown_set')
    case 'unknown_card':
      return unresolved('unknown_card')
    case 'collision':
      return unresolved('collision')
    case 'found': {
      if (normalizeCardName(ref.name) !== normalizeCardName(result.card.name)) return unresolved('name_mismatch')
      const gaps = [...result.card.gaps]
      const status = gaps.length > 0 ? 'resolved_with_gaps' : 'resolved'
      return { entry: { ref, key, status, card: result.card, gaps }, result }
    }
  }
}

function collectLimitations(evaluated: Evaluated[]): CardLimitation[] {
  const unknownSets = new Map<string, number>()
  const unknownCards = new Map<CardKey, boolean>()
  const collisions = new Map<CardKey, string[]>()
  const mismatches = new Map<string, Extract<CardLimitation, { kind: 'name_mismatch' }>>()
  const incomplete = new Map<CardKey, Extract<CardLimitation, { kind: 'incomplete_record' }>>()

  for (const { entry, result } of evaluated) {
    switch (result.status) {
      case 'unknown_set': {
        const code = normalizeSetCode(entry.ref.set)
        unknownSets.set(code, (unknownSets.get(code) ?? 0) + 1)
        break
      }
      case 'unknown_card':
        unknownCards.set(entry.key, result.sourceFailure)
        break
      case 'collision':
        collisions.set(entry.key, result.candidates.map((c) => c.sourceId).sort(compareText))
        break
      case 'found':
        if (entry.status === 'name_mismatch') {
          const id = `${entry.key}\u0000${normalizeCardName(entry.ref.name)}`
          if (!mismatches.has(id)) {
            mismatches.set(id, {
              kind: 'name_mismatch',
              key: entry.key,
              referenced: entry.ref.name,
              found: result.card.name,
            })
          }
        } else if (entry.status === 'resolved_with_gaps') {
          incomplete.set(entry.key, { kind: 'incomplete_record', key: entry.key, gaps: [...entry.gaps] })
        }
        break
    }
  }

  const limitations: CardLimitation[] = [
    ...[...unknownSets.entries()].map(([setCode, lines]) => ({ kind: 'unknown_set' as const, setCode, lines })),
    ...[...unknownCards.entries()].map(([key, sourceFailure]) => ({ kind: 'unknown_card' as const, key, sourceFailure })),
    ...[...collisions.entries()].map(([key, sourceIds]) => ({ kind: 'key_collision' as const, key, sourceIds })),
    ...mismatches.values(),
    ...incomplete.values(),
  ]
  return limitations.sort(compareLimitations)
}

function compareLimitations(a: CardLimitation, b: CardLimitation): number {
  const byKind = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
  if (byKind !== 0) return byKind
  if (a.kind === 'unknown_set' && b.kind === 'unknown_set') return compareText(a.setCode, b.setCode)
  if (a.kind === 'name_mismatch' && b.kind === 'name_mismatch') {
    return (
      compareCardKeys(a.key, b.key) ||
      compareText(normalizeCardName(a.referenced), normalizeCardName(b.referenced))
    )
  }
  if ('key' in a && 'key' in b) return compareCardKeys(a.key, b.key)
  return 0
}

export function coverageFor(index: CardIndex, refs: ReadonlyArray<CardRef>): CoverageReport {
  const evaluated = refs.map((ref) => evaluate(index, ref))
  const entries = evaluated.map((e) => e.entry)
  const resolved = entries.filter((e) => e.status === 'resolved' || e.status === 'resolved_with_gaps')

  return {
    dataVersion: index.artifact.dataVersion,
    entries,
    lines: { total: entries.length, resolved: resolved.length },
    cards: {
      total: entries.reduce((sum, e) => sum + e.ref.count, 0),
      resolved: resolved.reduce((sum, e) => sum + e.ref.count, 0),
    },
    limitations: collectLimitations(evaluated),
    complete: entries.every((e) => e.status === 'resolved'),
  }
}
