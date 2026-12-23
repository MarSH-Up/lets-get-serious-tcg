import type { CompetitivePeriod } from '../types'

/**
 * Bundled legality windows. Both are `unverified` until the rotation dates are
 * confirmed against an official source, so the resolver reports tournaments
 * inside them as "inferred", never "verified". `legalExpansions` stays empty:
 * the meta filters only use the date window; it can be edited in the periods sheet.
 * Ids are deterministic so two devices converge on the same rows.
 */
export const COMPETITIVE_PERIOD_SEED: CompetitivePeriod[] = [
  {
    id: 'standard-2025-ghi',
    name: 'Standard (G, H, I)',
    format: 'STANDARD',
    platform: 'any',
    effectiveFrom: '2025-04-11',
    effectiveTo: '2026-04-09',
    legalExpansions: [],
    regulationMarks: ['G', 'H', 'I'],
    source: 'bundled',
    verification: 'unverified',
    version: 1,
  },
  {
    id: 'standard-2026-hij',
    name: 'Standard (H, I, J)',
    format: 'STANDARD',
    platform: 'any',
    effectiveFrom: '2026-04-10',
    legalExpansions: [],
    regulationMarks: ['H', 'I', 'J'],
    source: 'bundled',
    verification: 'unverified',
    version: 1,
  },
]
