import type { CompetitiveDataProvider } from './types'

/**
 * Limitless Labs (official results) has no legitimate access path configured yet
 * (spec 6.5). Official views show "Source not configured", never an empty dashboard.
 */
export const limitlessLabsProvider: CompetitiveDataProvider = {
  id: 'limitless-labs',
  status: () => 'not_configured',
  capabilities: {
    discovery: false,
    details: false,
    standings: false,
    pairings: false,
    decklists: false,
    official: false,
    aggregateMeta: false,
    aggregateMatchups: false,
  },
}
