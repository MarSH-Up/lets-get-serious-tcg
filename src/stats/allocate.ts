export interface AllocationInput {
  archetypeId: string
  weight: number
  min: number
}

export type InfeasibleReason = 'invalid_budget' | 'no_candidates' | 'budget_below_minimum' | 'zero_weight'

export type AllocationResult =
  | { ok: true; allocations: { archetypeId: string; matches: number }[]; dropped: string[] }
  | { ok: false; reason: InfeasibleReason; message: string; needed?: number }

const EPSILON = 1e-9

function compareIds(a: string, b: string): number {
  if (a < b) return -1
  return a > b ? 1 : 0
}

function validate(items: AllocationInput[]): void {
  const seen = new Set<string>()
  for (const { archetypeId, weight, min } of items) {
    if (!Number.isFinite(weight) || weight < 0) throw new RangeError(`Invalid weight for ${archetypeId}`)
    if (!Number.isInteger(min) || min < 0) throw new RangeError(`Invalid minimum for ${archetypeId}`)
    if (seen.has(archetypeId)) throw new RangeError(`Duplicate archetype id ${archetypeId}`)
    seen.add(archetypeId)
  }
}

function infeasible(reason: InfeasibleReason, message: string, needed?: number): AllocationResult {
  return needed === undefined ? { ok: false, reason, message } : { ok: false, reason, message, needed }
}

function belowMinimumMessage(budget: number, items: AllocationInput[], needed: number): string {
  const withMin = items.filter(i => i.min > 0)
  const common = withMin.every(i => i.min === withMin[0].min) ? `${withMin[0].min} each` : null
  const minimum = common === null ? 'minimums' : `minimum of ${common}`
  return `A budget of ${budget} matches cannot give ${withMin.length} archetypes their ${minimum} (${needed} needed).`
}

/**
 * Splits a whole-number budget by largest remainder. Pure and deterministic: input order never matters,
 * ties go to the smaller archetype id, and a feasible result always sums to the budget exactly.
 */
export function allocate(budget: number, items: AllocationInput[]): AllocationResult {
  validate(items)
  if (!Number.isInteger(budget) || budget < 1) {
    return infeasible('invalid_budget', 'The budget must be a whole number of matches, at least 1.')
  }
  if (items.length === 0) return infeasible('no_candidates', 'No archetype qualifies with these settings.')

  const sorted = [...items].sort((a, b) => compareIds(a.archetypeId, b.archetypeId))
  const minimumTotal = sorted.reduce((sum, i) => sum + i.min, 0)
  if (minimumTotal > budget) {
    return infeasible('budget_below_minimum', belowMinimumMessage(budget, sorted, minimumTotal), minimumTotal)
  }

  const remaining = budget - minimumTotal
  // Scale by the largest weight so huge or denormal finite weights never overflow, underflow or divide to NaN.
  const maxWeight = sorted.reduce((max, i) => Math.max(max, i.weight), 0)
  const scaled = sorted.map(i => (maxWeight === 0 ? 0 : i.weight / maxWeight))
  const weightTotal = scaled.reduce((sum, w) => sum + w, 0)
  if (remaining > 0 && weightTotal === 0) {
    return infeasible('zero_weight', `No archetype has a weight to share the remaining ${remaining} matches.`)
  }

  const shares = sorted.map((item, index) => {
    const quota = remaining > 0 ? (remaining * scaled[index]) / weightTotal : 0
    const base = Math.floor(quota + EPSILON)
    return { item, base, fraction: quota - base, bonus: 0 }
  })
  const leftover = remaining - shares.reduce((sum, s) => sum + s.base, 0)
  const byRemainder = [...shares].sort((a, b) =>
    Math.abs(a.fraction - b.fraction) <= EPSILON ? compareIds(a.item.archetypeId, b.item.archetypeId) : b.fraction - a.fraction,
  )
  byRemainder.slice(0, leftover).forEach(s => {
    s.bonus = 1
  })

  const counted = shares.map(s => ({ archetypeId: s.item.archetypeId, matches: s.item.min + s.base + s.bonus }))
  const allocations = counted
    .filter(c => c.matches >= 1)
    .sort((a, b) => b.matches - a.matches || compareIds(a.archetypeId, b.archetypeId))
  const dropped = counted.filter(c => c.matches === 0).map(c => c.archetypeId)
  return { ok: true, allocations, dropped }
}
