import { describe, it, expect } from 'vitest'
import { createLimiter, MAX_CONCURRENT_REVIEWS } from './concurrency.ts'

describe('createLimiter', () => {
  it('third acquire of a limiter of 2 is null until a release', () => {
    const limiter = createLimiter(2)
    const first = limiter.tryAcquire()
    const second = limiter.tryAcquire()
    expect(first).toBeTypeOf('function')
    expect(second).toBeTypeOf('function')
    expect(limiter.tryAcquire()).toBeNull()
    first?.()
    const third = limiter.tryAcquire()
    expect(third).toBeTypeOf('function')
    expect(limiter.tryAcquire()).toBeNull()
  })

  it('double release frees one slot only', () => {
    const limiter = createLimiter(2)
    const first = limiter.tryAcquire()
    limiter.tryAcquire()
    first?.()
    first?.()
    expect(limiter.tryAcquire()).toBeTypeOf('function')
    expect(limiter.tryAcquire()).toBeNull()
  })

  it('a non-finite or non-positive max throws', () => {
    for (const max of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1.5]) {
      expect(() => createLimiter(max), String(max)).toThrow(RangeError)
    }
    expect(createLimiter(1).tryAcquire()).toBeTypeOf('function')
  })

  it('reviews are capped at 2 per instance', () => {
    expect(MAX_CONCURRENT_REVIEWS).toBe(2)
  })
})
