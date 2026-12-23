import { useEffect, useRef, useState } from 'react'
import type { AiStatus } from '../../../shared/ai/protocol.ts'
import { useCloudSync } from '../../hooks/useCloudSync'
import { fetchStatus } from './apiClient'
import { cloudTokenSource, getAccessToken } from './authToken'

export type AiAvailability =
  | { state: 'loading' }
  | { state: 'unavailable' }
  | { state: 'disabled' }
  | { state: 'not_configured' }
  | { state: 'verification_pending' }
  | { state: 'access_unchecked' }
  | { state: 'sign_in_required' }
  | { state: 'denied'; reason: string }
  | { state: 'ready'; status: AiStatus }

/** Fixed text for the `verification_pending` state. */
export const VERIFICATION_PENDING_TEXT = 'Sign-in verification pending'

/** Fixed text for the `access_unchecked` state. */
export const ACCESS_UNCHECKED_TEXT = 'Could not check access right now, try again in a minute'

/**
 * Pure mapping from the server's safe metadata. Access `unknown` for a signed-in user means the server could
 * not check (its per-minute limit for token checks): not ready, try again later. The dev mock (DEV builds only) needs no sign-in. While the server has not confirmed that it binds sign-in
 * tokens to this app's database (`verification_pending`), that comes before the configured and sign-in
 * checks: signing in would not help.
 */
export function deriveAvailability(status: AiStatus | null, signedIn: boolean): AiAvailability {
  if (status === null) return { state: 'unavailable' }
  if (!status.enabled) return { state: 'disabled' }
  // While verification is pending the server reports configured: false too, so this check comes first.
  if (status.accessReason === 'verification_pending') return { state: 'verification_pending' }
  if (!status.configured) return { state: 'not_configured' }
  if (status.devMock && import.meta.env.DEV) return { state: 'ready', status }
  if (!signedIn) return { state: 'sign_in_required' }
  if (status.access === 'denied') {
    // Only the allowlist (or an unknown reason) is a real "no": a token check that is down or a stale token is not.
    if (status.accessReason === 'auth_unavailable') return { state: 'access_unchecked' }
    if (status.accessReason === 'expired' || status.accessReason === 'invalid_token') return { state: 'sign_in_required' }
    return { state: 'denied', reason: status.accessReason ?? 'denied' }
  }
  // The server answers `unknown` for a signed-in user when its per-minute limit for token checks is reached.
  if (status.access === 'unknown') return { state: 'access_unchecked' }
  return { state: 'ready', status }
}

/**
 * One status request per mount and per sign-in change (the injected fetch is read once, at mount). A stale answer
 * is ignored. Bump `refreshKey` to ask again without remounting. A signed-in user whose token cannot be read is
 * sent to the sign-in prompt, not told that access could not be checked.
 */
export function useAiStatus(deps?: { fetch?: typeof fetch; refreshKey?: number }): AiAvailability {
  const { signedIn } = useCloudSync()
  const refreshKey = deps?.refreshKey ?? 0
  const requestKey = `${signedIn}:${refreshKey}`
  const [result, setResult] = useState<{ key: string; status: AiStatus | null; tokenMissing: boolean } | null>(null)
  const fetchRef = useRef(deps?.fetch)

  useEffect(() => {
    let current = true
    void (async () => {
      let status: AiStatus | null = null
      let tokenMissing = false
      try {
        const token = signedIn ? await getAccessToken({ source: cloudTokenSource, now: Date.now }) : null
        tokenMissing = signedIn && token === null
        status = await fetchStatus({ fetch: fetchRef.current ?? globalThis.fetch.bind(globalThis), token })
      } catch {
        // Any failure ends as "unavailable", never a stuck loading state.
      }
      if (current) setResult({ key: requestKey, status, tokenMissing })
    })()
    return () => {
      current = false
    }
  }, [signedIn, requestKey])

  if (result === null || result.key !== requestKey) return { state: 'loading' }
  const availability = deriveAvailability(result.status, signedIn)
  if (availability.state === 'access_unchecked' && result.tokenMissing) return { state: 'sign_in_required' }
  return availability
}
