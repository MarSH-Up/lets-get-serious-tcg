import { CONSENT_VERSION } from '../../../shared/ai/limits.ts'

/** Consent is a per-device preference in localStorage; it does not sync. Never put a token or a key here. */
export const CONSENT_KEY = 'lgs.ai.consent.v1'

export interface Consent {
  version: number
  acceptedAt: string
}

/** Null on a missing entry, malformed JSON, a wrong shape or blocked storage. */
export function getConsent(): Consent | null {
  try {
    const raw = localStorage.getItem(CONSENT_KEY)
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const { version, acceptedAt } = parsed as Record<string, unknown>
    if (typeof version !== 'number' || !Number.isInteger(version) || typeof acceptedAt !== 'string') return null
    return { version, acceptedAt }
  } catch {
    return null
  }
}

/** Only the current consent version counts: a new tool list or prompt bumps it and asks again. */
export function hasCurrentConsent(): boolean {
  return getConsent()?.version === CONSENT_VERSION
}

export function giveConsent(now: string): void {
  try {
    const consent: Consent = { version: CONSENT_VERSION, acceptedAt: now }
    localStorage.setItem(CONSENT_KEY, JSON.stringify(consent))
  } catch {
    // Blocked storage: consent stays absent, so no review can start.
  }
}

export function withdrawConsent(): void {
  try {
    localStorage.removeItem(CONSENT_KEY)
  } catch {
    // Nothing stored that could be removed.
  }
}
