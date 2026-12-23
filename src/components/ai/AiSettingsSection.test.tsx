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

vi.mock('@/ai/client/authToken', async importOriginal => ({
  ...(await importOriginal<typeof import('@/ai/client/authToken')>()),
  getAccessToken: async () => 'token',
}))

// Review starting is paused in the app; the flag is off here unless a test turns it on.
const features = vi.hoisted(() => ({ paused: false }))
vi.mock('@/constants/features', () => ({
  get AI_REVIEW_PAUSED() {
    return features.paused
  },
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
  features.paused = false
  cloud.signedIn = true
  localStorage.clear()
})
afterEach(cleanup)

describe('AiSettingsSection', () => {
  it('while paused, the section says AI review is paused and makes no status request', async () => {
    features.paused = true
    const fetchImpl = vi.fn(fetchOf(READY))
    const { container } = render(<AiSettingsSection statusDeps={{ fetch: fetchImpl }} />)
    expect(container.textContent).toBe('AI review is paused.')
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(fetchImpl).not.toHaveBeenCalled()
  })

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

  it('the status check failing and a pending verification each explain themselves', async () => {
    const down = render(<AiSettingsSection statusDeps={{ fetch: fetchOf(null) }} />)
    expect(await screen.findByText(/the status could not be read/)).toBeTruthy()
    down.unmount()
    cleanup()
    render(
      <AiSettingsSection statusDeps={{ fetch: fetchOf({ ...READY, configured: false, access: 'denied', accessReason: 'verification_pending' }) }} />,
    )
    expect(await screen.findByText('The owner has not yet confirmed the sign-in check for this deployment.')).toBeTruthy()
  })

  it('a consent withdrawn in another tab shows when this tab is used again', async () => {
    giveConsent('2026-12-01T10:00:00.000Z')
    render(<AiSettingsSection statusDeps={{ fetch: fetchOf(READY) }} />)
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
    localStorage.removeItem(CONSENT_KEY)
    fireEvent(window, new Event('storage'))
    await waitFor(() => expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false'))
  })

  it('the consent sheet states only what the code does', async () => {
    render(<AiSettingsSection statusDeps={{ fetch: fetchOf(READY) }} />)
    fireEvent.click(screen.getByRole('switch'))
    const dialog = await screen.findByRole('dialog')
    const text = (dialog.textContent ?? '').replace(/\s+/g, ' ')
    expect(text).toContain('No game data is sent until you start a review.')
    // What is sent, including the game's own facts and the typed names.
    expect(text).toMatch(/the date, the format, the type of session, best-of and game number, the recorded result, your deck's name and the opponent deck's name/)
    expect(text).toMatch(/your own deck's name, a free-text opponent deck name/)
    // Replacement: links are NOT removed from the game's labels, an unreadable line is only a placeholder.
    expect(text).toMatch(/links in the game's labels, log lines and deck list are NOT removed/)
    expect(text).toMatch(/placeholder, never its text/)
    expect(text).toMatch(/a log line that contains one stops the review/)
    // Never sent: no "session details" (the session type, date and format are sent).
    expect(text).not.toMatch(/session details/i)
    expect(text).toMatch(/the session's goal and notes/)
    expect(text).toMatch(/your opponent's player name/)
    // Receivers and retention, with no promise about a number of days.
    expect(text).toMatch(/keeps no copy and logs only technical metadata/)
    expect(text).toMatch(/may keep requests for a limited time for abuse monitoring, under its own policy/)
    expect(text).not.toMatch(/stores nothing|30 days|\d+ days/)
    // Cost.
    expect(text).toMatch(/The app never starts a review again on its own, but if the model provider fails in the middle of a step, the server may send that one step again once/)
    expect(text).toMatch(/can still have been charged for the steps already made/)
  })
})
