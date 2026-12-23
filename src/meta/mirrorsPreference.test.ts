// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MATRIX_MIRRORS_KEY, readIncludeMirrors, writeIncludeMirrors } from './mirrorsPreference'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('include mirrors preference', () => {
  it("is stored under lgs.meta.matrix.mirrors as 'true' or 'false' and is off by default", () => {
    expect(MATRIX_MIRRORS_KEY).toBe('lgs.meta.matrix.mirrors')
    expect(readIncludeMirrors()).toBe(false)
    writeIncludeMirrors(true)
    expect(localStorage.getItem(MATRIX_MIRRORS_KEY)).toBe('true')
    expect(readIncludeMirrors()).toBe(true)
    writeIncludeMirrors(false)
    expect(localStorage.getItem(MATRIX_MIRRORS_KEY)).toBe('false')
    expect(readIncludeMirrors()).toBe(false)
  })

  it('reads any other stored value as off', () => {
    localStorage.setItem(MATRIX_MIRRORS_KEY, 'yes')
    expect(readIncludeMirrors()).toBe(false)
  })

  it('falls back to off and never throws when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    expect(readIncludeMirrors()).toBe(false)
    expect(() => writeIncludeMirrors(true)).not.toThrow()
  })
})
