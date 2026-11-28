export interface WinRateEstimate {
  /** Observed rate, wins / total. NaN-free: 0 when there are no games. */
  rate: number
  low: number
  high: number
  total: number
  /** Width of the interval — how much the sample is still guessing. */
  spread: number
  /** True while the sample is too small for the rate to mean much. */
  small: boolean
}

const Z_95 = 1.959963984540054

/**
 * Wilson score interval for a win rate. Preferred over the naive
 * wins/total ± margin because it behaves sanely at small samples and at
 * rates near 0 or 1 — exactly where a testing log spends most of its life.
 */
export function winRate(wins: number, total: number, z = Z_95): WinRateEstimate {
  if (total <= 0) return { rate: 0, low: 0, high: 0, total: 0, spread: 1, small: true }

  const p = wins / total
  const z2 = z * z
  const denominator = 1 + z2 / total
  const centre = p + z2 / (2 * total)
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)

  const low = Math.max(0, (centre - margin) / denominator)
  const high = Math.min(1, (centre + margin) / denominator)

  return {
    rate: p,
    low,
    high,
    total,
    spread: high - low,
    // Below ten games the interval is wider than ±15 points in practice:
    // the number is a headline, not a finding.
    small: total < 10,
  }
}

export function formatPct(n: number): string {
  return `${Math.round(n * 100)}%`
}

/** "42% (18–71%, n=7)" — the number and how much to trust it, together. */
export function formatWinRate(estimate: WinRateEstimate): string {
  if (estimate.total === 0) return '—'
  const low = Math.round(estimate.low * 100)
  return `${formatPct(estimate.rate)} (${low}–${formatPct(estimate.high)}, n=${estimate.total})`
}
