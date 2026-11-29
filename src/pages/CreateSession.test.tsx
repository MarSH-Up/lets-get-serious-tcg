// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import CreateSession from './CreateSession'
import { db } from '../db/database'
import type { PlanFormat, TestingPlan } from '../types'

/** New session (a single, phone-first layout): the optional default testing plan. */

const { navigate, toast } = vi.hoisted(() => ({
  navigate: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('sonner', () => ({ toast }))
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => navigate }
})

beforeAll(() => {
  // Radix Select needs these, and jsdom does not implement them.
  window.HTMLElement.prototype.scrollIntoView = () => {}
  window.HTMLElement.prototype.hasPointerCapture = () => false
  window.HTMLElement.prototype.releasePointerCapture = () => {}
})

function plan(id: string, format: PlanFormat, overrides: Partial<TestingPlan> = {}): TestingPlan {
  return {
    id, name: `Plan ${id}`, deckId: 'd1', deckVersionId: 'v1', deckName: 'Dragapult Dusknoir', versionLabel: 'v1.0.0',
    hypothesis: 'Beats Gardevoir', format,
    targets: [{ archetypeId: 'gardevoir', archetypeName: 'Gardevoir ex', targetMatches: 5 }],
    skillObjectives: [], origin: { kind: 'manual' }, revisions: [], status: 'active',
    createdAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  }
}

async function pickSelect(placeholder: string, option: string) {
  const trigger = screen.getByText(placeholder).closest('button')!
  fireEvent.keyDown(trigger, { key: 'Enter' })
  fireEvent.click(await screen.findByRole('option', { name: option }))
}

/** Fills everything but the plan; the deck has one version, which is then chosen for you. */
async function fillSession(format: 'BO1' | 'BO3') {
  render(<MemoryRouter><CreateSession /></MemoryRouter>)
  await pickSelect('Select type…', 'Testing session')
  fireEvent.click(screen.getByRole('button', { name: format }))
  fireEvent.change(screen.getByPlaceholderText('Location'), { target: { value: 'Home' } })
  await waitFor(() => expect(screen.getByText('Select deck…')).toBeTruthy())
  await pickSelect('Select deck…', 'Dragapult Dusknoir')
}

beforeEach(async () => {
  navigate.mockClear()
  toast.success.mockClear()
  toast.error.mockClear()
  await db.open()
  await Promise.all([db.sessions.clear(), db.decks.clear(), db.deckVersions.clear(), db.testingPlans.clear()])
  await db.decks.add({ id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' })
  await db.deckVersions.add({ id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' })
})

afterEach(cleanup)

describe('Starting a session with a testing plan', () => {
  it('saves the chosen plan as the session default', async () => {
    await db.testingPlans.add(plan('p1', 'bo3'))
    await fillSession('BO3')

    const group = await screen.findByRole('radiogroup', { name: 'Testing plan' })
    for (const radio of within(group).getAllByRole('radio')) expect(radio.style.minHeight).toBe('40px')
    fireEvent.click(within(group).getByRole('radio', { name: 'Plan p1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start Session' }))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/'))
    const [session] = await db.sessions.toArray()
    expect(session).toMatchObject({ myDeckVersionId: 'v1', bestOf: 3, testingPlanId: 'p1' })
  })

  it('offers only active plans of the chosen version that take the chosen format', async () => {
    await db.deckVersions.add({ id: 'v2', deckId: 'd1', versionLabel: 'v2.0.0', createdAt: '2026-08-02T00:00:00.000Z' })
    await db.testingPlans.bulkAdd([
      plan('one', 'bo1'),
      plan('three', 'bo3'),
      plan('other', 'bo1', { deckVersionId: 'v2' }),
      plan('archived', 'bo1', { status: 'archived' }),
    ])
    await fillSession('BO1')
    await pickSelect('Select version…', 'v1.0.0')

    await screen.findByRole('radio', { name: 'Plan one' })
    expect(screen.queryByRole('radio', { name: 'Plan three' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Plan other' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Plan archived' })).toBeNull()
  })

  it('starts without a plan by default', async () => {
    await db.testingPlans.add(plan('p1', 'bo1'))
    await fillSession('BO1')
    await screen.findByRole('radio', { name: 'Plan p1' })

    fireEvent.click(screen.getByRole('button', { name: 'Start Session' }))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/'))
    const [session] = await db.sessions.toArray()
    expect('testingPlanId' in session).toBe(false)
  })

  it('refuses a plan that no longer takes the chosen format', async () => {
    await db.testingPlans.add(plan('p1', 'bo1'))
    await fillSession('BO1')
    fireEvent.click(await screen.findByRole('radio', { name: 'Plan p1' }))
    fireEvent.click(screen.getByRole('button', { name: 'BO3' }))

    fireEvent.click(screen.getByRole('button', { name: 'Start Session' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The testing plan does not take this deck version or format'))
    expect(await db.sessions.count()).toBe(0)
  })
})

describe('Starting a session ends the others', () => {
  it('leaves exactly one active session: the new one', async () => {
    const old = { type: 'league' as const, location: 'Store', sessionDate: '2026-08-10', myDeckId: 'd1', myDeckVersionId: 'v1', isActive: true }
    await db.sessions.bulkAdd([
      { ...old, id: 'old-1', createdAt: '2026-08-10T09:00:00.000Z' },
      { ...old, id: 'old-2', createdAt: '2026-08-11T09:00:00.000Z' },
    ])
    await fillSession('BO1')

    fireEvent.click(screen.getByRole('button', { name: 'Start Session' }))

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/'))
    const active = (await db.sessions.toArray()).filter(s => s.isActive)
    expect(active).toHaveLength(1)
    expect(['old-1', 'old-2']).not.toContain(active[0].id)
  })
})
