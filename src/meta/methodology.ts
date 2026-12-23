import type { CompetitivePeriod, FrozenMapping, MethodologyVersion } from '../types'

/** Rule versions every M4 figure is computed with (spec 6.9). Bump one when its rule changes. */
export const METHODOLOGY_VERSIONS = {
  statsDefinitions: 'lgs-stats-6.3/1',
  aggregationRules: 'sum-then-divide/1',
  exclusionRules: 'valid-pairing/2',
  allocationAlgorithm: 'largest-remainder/1',
} as const

const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193

/** FNV-1a 32 over the UTF-8 bytes of `text`, as 8 lowercase hex digits. */
function fnv1a32(text: string): string {
  let hash = FNV_OFFSET
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte
    hash = Math.imul(hash, FNV_PRIME)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** Identifies a set of mappings regardless of order: `ms1-` + FNV-1a 32 over the sorted lines. */
export function mappingSetId(mappings: FrozenMapping[]): string {
  const lines = mappings.map(m => `${m.provider}\t${m.externalId}\t${m.archetypeId}\n`)
  lines.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0))
  return `ms1-${fnv1a32(lines.join(''))}`
}

export function methodologyFor(
  period: Pick<CompetitivePeriod, 'id' | 'version'> | null,
  mappings: FrozenMapping[],
): MethodologyVersion {
  return {
    ...METHODOLOGY_VERSIONS,
    period: period ? { id: period.id, version: period.version } : null,
    mappingSet: mappingSetId(mappings),
  }
}
