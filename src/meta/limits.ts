/** Tunable constants for the Limitless Play cache and sync queue. */

export const LIMITLESS_API_URL = 'https://play.limitlesstcg.com/api'
export const LIMITLESS_SITE_URL = 'https://play.limitlesstcg.com'
export const DISCOVERY_QUERY = { game: 'PTCG', format: 'STANDARD' } as const
export const DISCOVERY_PAGE_SIZE = 500

/** Requests allowed per rolling window, persisted so reloads do not reset it. */
export const REQUEST_BUDGET = 40
export const BUDGET_WINDOW_MS = 300_000
export const MIN_REQUEST_SPACING_MS = 1_000

export const LEASE_MS = 60_000
export const MAX_ATTEMPTS = 5
export const BACKOFF_BASE_MS = 5_000
export const BACKOFF_MAX_MS = 300_000

/** A Limitless Play tournament older than this reads as completed. */
export const COMPLETED_AFTER_HOURS = 24
export const REVALIDATE_AFTER_MS = 3_600_000
/** How often the app host looks for live tournaments due for revalidation while the app is open. */
export const REVALIDATE_CHECK_MS = 300_000
export const DISCOVERY_STALE_MS = 1_800_000

export const AUTO_SCOPE = { days: 30, minPlayers: 64 } as const
