// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { AiStatus } from '../../../shared/ai/protocol.ts'

const cloud = vi.hoisted(() => ({ signedIn: false }))
vi.mock('../../hooks/useCloudSync', () => ({
  useCloudSync: () => ({ enabled: true, signedIn: cloud.signedIn, phase: 'in-sync', label: 'Up to date' }),
}))

import { ACCESS_UNCHECKED_TEXT, deriveAvailability, useAiStatus, VERIFICATION_PENDING_TEXT } from './useAiStatus'

const READY: AiStatus = {
  protocol: 1,
  enabled: true,
  configured: true,
  devMock: false,
  access: 'allowed',
  accessReason: null,
  promptVersion: 'p1',
  cardDataVersion: 'cards-1',
  tiers: { quick: 'model-q', deep: 'model-d' },
  limits: { maxInputBytes: 300_000, maxToolRounds: 4, maxToolCalls: 12, maxFindings: 8 },
}

beforeEach(() => {
  cloud.signedIn = false
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe('deriveAvailability', () => {
  it('null status is unavailable', () => {
    expect(deriveAvailability(null, true)).toEqual({ state: 'unavailable' })
  })
  it('not enabled is disabled', () => {
    expect(deriveAvailability({ ...READY, enabled: false }, true)).toEqual({ state: 'disabled' })
  })
  it('not configured is not_configured', () => {
    expect(deriveAvailability({ ...READY, configured: false }, true)).toEqual({ state: 'not_configured' })
  })
  it('verification pending comes before the sign-in check, signed in or not', () => {
    const pending: AiStatus = { ...READY, access: 'denied', accessReason: 'verification_pending' }
    expect(deriveAvailability(pending, false)).toEqual({ state: 'verification_pending' })
    expect(deriveAvailability(pending, true)).toEqual({ state: 'verification_pending' })
    expect(VERIFICATION_PENDING_TEXT).toBe('Sign-in verification pending')
  })
  it('the server reports configured false while verification is pending: still the pending state', () => {
    const pending: AiStatus = { ...READY, configured: false, access: 'denied', accessReason: 'verification_pending' }
    expect(deriveAvailability(pending, true)).toEqual({ state: 'verification_pending' })
    expect(deriveAvailability({ ...pending, enabled: false }, true)).toEqual({ state: 'disabled' })
  })
  it('signed out is sign_in_required', () => {
    expect(deriveAvailability(READY, false)).toEqual({ state: 'sign_in_required' })
  })
  it('access denied carries its reason', () => {
    expect(deriveAvailability({ ...READY, access: 'denied', accessReason: 'not_allowlisted' }, true)).toEqual({
      state: 'denied',
      reason: 'not_allowlisted',
    })
  })
  it('access denied because the token check is down is access_unchecked, not an allowlist answer', () => {
    expect(deriveAvailability({ ...READY, access: 'denied', accessReason: 'auth_unavailable' }, true)).toEqual({ state: 'access_unchecked' })
  })
  it('access denied because the token expired asks to sign in again', () => {
    expect(deriveAvailability({ ...READY, access: 'denied', accessReason: 'expired' }, true)).toEqual({ state: 'sign_in_required' })
  })
  it('access denied because the token is invalid asks to sign in again', () => {
    expect(deriveAvailability({ ...READY, access: 'denied', accessReason: 'invalid_token' }, true)).toEqual({ state: 'sign_in_required' })
  })
  it('access denied without a reason stays denied', () => {
    expect(deriveAvailability({ ...READY, access: 'denied', accessReason: null }, true)).toEqual({ state: 'denied', reason: 'denied' })
  })
  it('allowed and signed in is ready with the status', () => {
    expect(deriveAvailability(READY, true)).toEqual({ state: 'ready', status: READY })
  })
  it('unknown access for a signed-in user is not ready: the server could not check', () => {
    expect(deriveAvailability({ ...READY, access: 'unknown' }, true)).toEqual({ state: 'access_unchecked' })
    expect(ACCESS_UNCHECKED_TEXT).toBe('Could not check access right now, try again in a minute')
  })
  it('unknown access while signed out is still sign_in_required', () => {
    expect(deriveAvailability({ ...READY, access: 'unknown' }, false)).toEqual({ state: 'sign_in_required' })
  })
  it('unknown access in the dev mock is ready, in a DEV build only', () => {
    const mock = { ...READY, devMock: true, access: 'unknown' as const }
    expect(deriveAvailability(mock, true)).toEqual({ state: 'ready', status: mock })
  })
  it('devMock is ready without signing in, in a DEV build only', () => {
    const mock = { ...READY, devMock: true }
    expect(deriveAvailability(mock, false)).toEqual({ state: 'ready', status: mock })
    vi.stubEnv('DEV', false)
    expect(deriveAvailability(mock, false)).toEqual({ state: 'sign_in_required' })
  })
})

function Probe({ fetchImpl }: { fetchImpl: typeof fetch }) {
  const availability = useAiStatus({ fetch: fetchImpl })
  return <div data-testid="state">{availability.state}</div>
}

describe('useAiStatus', () => {
  it('loads once per mount and reports ready', async () => {
    cloud.signedIn = true
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(READY), { status: 200 }))
    render(<Probe fetchImpl={fetchMock as unknown as typeof fetch} />)
    expect(screen.getByTestId('state').textContent).toBe('loading')
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('ready'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('an endpoint answering index.html is unavailable', async () => {
    const fetchMock = vi.fn(async () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))
    render(<Probe fetchImpl={fetchMock as unknown as typeof fetch} />)
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('unavailable'))
  })

  it('a fetch that throws ends in unavailable, never a stuck loading', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('boom')
    })
    render(<Probe fetchImpl={fetchMock as unknown as typeof fetch} />)
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('unavailable'))
  })

  it('a signed-in user whose token cannot be read gets the sign-in prompt, not access_unchecked', async () => {
    cloud.signedIn = true
    const unknownAccess = { ...READY, access: 'unknown' as const }
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(unknownAccess), { status: 200 }))
    render(<Probe fetchImpl={fetchMock as unknown as typeof fetch} />)
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('sign_in_required'))
  })

  it('bumping refreshKey asks again without remounting', async () => {
    cloud.signedIn = true
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(READY), { status: 200 }))
    function Keyed({ refreshKey }: { refreshKey: number }) {
      const availability = useAiStatus({ fetch: fetchMock as unknown as typeof fetch, refreshKey })
      return <div data-testid="state">{availability.state}</div>
    }
    const view = render(<Keyed refreshKey={0} />)
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('ready'))
    view.rerender(<Keyed refreshKey={1} />)
    expect(screen.getByTestId('state').textContent).toBe('loading')
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('ready'))
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('asks again when the sign-in state changes', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(READY), { status: 200 }))
    const view = render(<Probe fetchImpl={fetchMock as unknown as typeof fetch} />)
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('sign_in_required'))
    cloud.signedIn = true
    view.rerender(<Probe fetchImpl={fetchMock as unknown as typeof fetch} />)
    await waitFor(() => expect(screen.getByTestId('state').textContent).toBe('ready'))
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
