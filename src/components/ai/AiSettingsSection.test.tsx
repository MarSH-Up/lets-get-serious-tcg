// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AiStatus } from '../../../shared/ai/protocol.ts'
import { CONSENT_KEY, giveConsent } from '@/ai/client/consent'
import { AiSettingsSection } from './AiSettingsSection'
import { AVAILABILITY_TEXT } from './copy'

const cloud = vi.hoisted(() => ({ signedIn: true }))
vi.mock('@/hooks/useCloudSync', () => ({
  useCloudSync: () => ({ enabled: true, signedIn: cloud.signedIn, phase: 'in-sync', label: 'Up to date' }),
}))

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

function fetchOf(status: AiStatus | null): typeof fetch {
  return (async () => (status === null ? new Response('{}', { status: 500 }) : new Response(JSON.stringify(status), { status: 200 }))) as unknown as typeof fetch
}

beforeEach(() => {
  cloud.signedIn = true
  localStorage.clear()
})
afterEach(cleanup)

describe('AiSettingsSection', () => {
  const cases: Array<{ name: keyof typeof AVAILABILITY_TEXT; status: AiStatus | null; signedIn?: boolean }> = [
    { name: 'unavailable', status: null },
    { name: 'disabled', status: { ...READY, enabled: false } },
    { name: 'not_configured', status: { ...READY, configured: false } },
    { name: 'verification_pending', status: { ...READY, configured: false, access: 'denied', accessReason: 'verification_pending' } },
    { name: 'access_unchecked', status: { ...READY, access: 'unknown' } },
    { name: 'sign_in_required', status: READY, signedIn: false },
    { name: 'denied', status: { ...READY, access: 'denied', accessReason: 'not_allowlisted' } },
    { name: 'ready', status: READY },
  ]

  for (const { name, status, signedIn } of cases) {
    it(`shows the ${name} state in words`, async () => {
      cloud.signedIn = signedIn ?? true
      render(<AiSettingsSection statusDeps={{ fetch: fetchOf(status) }} />)
      expect(await screen.findByText(AVAILABILITY_TEXT[name])).toBeTruthy()
    })
  }

  it('Check again on an unchecked access asks the server again', async () => {
    const statuses: AiStatus[] = [{ ...READY, access: 'unknown' }, READY]
    let calls = 0
    const fetchImpl = (async () => new Response(JSON.stringify(statuses[Math.min(calls++, 1)]), { status: 200 })) as unknown as typeof fetch
    render(<AiSettingsSection statusDeps={{ fetch: fetchImpl }} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Check again' }))
    expect(await screen.findByText(AVAILABILITY_TEXT.ready)).toBeTruthy()
    expect(calls).toBe(2)
  })

  it('has a text for the loading state too', () => {
    render(<AiSettingsSection statusDeps={{ fetch: (() => new Promise(() => {})) as unknown as typeof fetch }} />)
    expect(screen.getByText(AVAILABILITY_TEXT.loading)).toBeTruthy()
  })

  it('has no input for a key, model or limit and says the key lives on the server', async () => {
    render(<AiSettingsSection statusDeps={{ fetch: fetchOf(READY) }} />)
    await screen.findByText(AVAILABILITY_TEXT.ready)
    expect(screen.queryAllByRole('textbox')).toHaveLength(0)
    expect(screen.queryAllByRole('spinbutton')).toHaveLength(0)
    expect(document.querySelectorAll('input, select, textarea')).toHaveLength(0)
    expect(screen.getByText(/configured on the server and cannot be entered here/)).toBeTruthy()
  })

  it('turning consent on opens the sheet and stores it only after agreeing', async () => {
    render(<AiSettingsSection statusDeps={{ fetch: fetchOf(READY) }} />)
    const toggle = screen.getByRole('switch')
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(localStorage.getItem(CONSENT_KEY)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /i agree/i }))
    await waitFor(() => expect(localStorage.getItem(CONSENT_KEY)).not.toBeNull())
    await waitFor(() => expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true'))
  })

  it('turning consent off removes it and shows the date it was given', async () => {
    giveConsent('2026-12-01T10:00:00.000Z')
    render(<AiSettingsSection statusDeps={{ fetch: fetchOf(READY) }} />)
    expect(screen.getByText('Turned on on 2026-12-01')).toBeTruthy()
    fireEvent.click(screen.getByRole('switch'))
    expect(localStorage.getItem(CONSENT_KEY)).toBeNull()
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText('Turned off')).toBeTruthy()
  })

  it('shows the model names only when ready', async () => {
    const ready = render(<AiSettingsSection statusDeps={{ fetch: fetchOf(READY) }} />)
    expect(await screen.findByText(/Quick: model-q · Deep: model-d/)).toBeTruthy()
    ready.unmount()
    cleanup()
    render(<AiSettingsSection statusDeps={{ fetch: fetchOf({ ...READY, enabled: false }) }} />)
    await screen.findByText(AVAILABILITY_TEXT.disabled)
    expect(screen.queryByText(/model-q/)).toBeNull()
  })
})
