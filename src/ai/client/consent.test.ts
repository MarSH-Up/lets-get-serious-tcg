// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONSENT_KEY, getConsent, giveConsent, hasCurrentConsent, withdrawConsent } from './consent'
import { CONSENT_VERSION } from '../../../shared/ai/limits.ts'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('consent', () => {
  it('no entry means no consent', () => {
    expect(getConsent()).toBeNull()
    expect(hasCurrentConsent()).toBe(false)
  })

  it('give then read', () => {
    giveConsent('2026-11-29T10:00:00.000Z')
    expect(getConsent()).toEqual({ version: CONSENT_VERSION, acceptedAt: '2026-11-29T10:00:00.000Z' })
    expect(hasCurrentConsent()).toBe(true)
    expect(CONSENT_KEY).toBe('lgs.ai.consent.v1')
  })

  it('an older version is not current consent', () => {
    localStorage.setItem(CONSENT_KEY, JSON.stringify({ version: CONSENT_VERSION - 1, acceptedAt: '2026-01-01T00:00:00.000Z' }))
    expect(getConsent()).toEqual({ version: CONSENT_VERSION - 1, acceptedAt: '2026-01-01T00:00:00.000Z' })
    expect(hasCurrentConsent()).toBe(false)
  })

  it('malformed JSON or a wrong shape is treated as no consent', () => {
    for (const raw of ['{not json', '"yes"', '{"version":"1","acceptedAt":"x"}', '{"version":1}', 'null']) {
      localStorage.setItem(CONSENT_KEY, raw)
      expect(getConsent()).toBeNull()
      expect(hasCurrentConsent()).toBe(false)
    }
  })

  it('blocked storage means no consent and never throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    expect(getConsent()).toBeNull()
    expect(() => giveConsent('2026-11-29T10:00:00.000Z')).not.toThrow()
    expect(hasCurrentConsent()).toBe(false)
  })

  it('withdraw removes the key', () => {
    giveConsent('2026-11-29T10:00:00.000Z')
    withdrawConsent()
    expect(localStorage.getItem(CONSENT_KEY)).toBeNull()
    expect(hasCurrentConsent()).toBe(false)
  })

  it('stores only the version and the date, nothing else', () => {
    giveConsent('2026-11-29T10:00:00.000Z')
    expect(Object.keys(JSON.parse(localStorage.getItem(CONSENT_KEY) ?? '{}')).sort()).toEqual(['acceptedAt', 'version'])
  })
})
