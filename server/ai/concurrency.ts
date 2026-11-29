/** Reviews allowed at once in one server instance. */
export const MAX_CONCURRENT_REVIEWS = 2

/** A per-instance slot counter. tryAcquire returns an idempotent release function, or null when full. */
export function createLimiter(max: number): { tryAcquire(): (() => void) | null } {
  if (!Number.isSafeInteger(max) || max <= 0) throw new RangeError('limiter max must be a positive integer')
  let active = 0
  return {
    tryAcquire() {
      if (active >= max) return null
      active += 1
      let released = false
      return () => {
        if (released) return
        released = true
        active -= 1
      }
    },
  }
}
