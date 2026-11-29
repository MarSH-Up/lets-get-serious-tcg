// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import DeckVersions from './DeckVersions'
import { db } from '../db/database'
import { useActiveSession } from '../store/useActiveSession'
import type { Deck, DeckVersion } from '../types'
import type { ResolveResult } from '../services/pokewallet'

/** Decks on a phone (useIsDesktop false): save feedback, role controls, confirms, links. */

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

// The resolver is held open so the in-progress state can be observed and clicked through.
const resolver = vi.hoisted(() => ({ release: null as null | (() => void), calls: 0 }))
vi.mock('../services/localResolver', () => ({
  resolveDeckListLocal: async (
    cards: { quantity: number; name: string; setCode: string; cardNumber: string }[],
    onProgress: (done: number, total: number) => void,
  ): Promise<ResolveResult[]> => {
    resolver.calls += 1
    onProgress(1, cards.length)
    await new Promise<void>((resolve) => { resolver.release = resolve })
    return cards.map((c) => ({
      quantity: c.quantity, name: c.name, setCode: c.setCode, cardNumber: c.cardNumber,
      card: {
        id: `${c.setCode}-${c.cardNumber}`,
        card_info: {
          name: c.name, clean_name: c.name, set_name: 'Set', set_code: c.setCode, set_id: '',
          card_number: c.cardNumber, rarity: '', card_type: '', hp: '', stage: null, card_text: null,
          attacks: [], weakness: '', resistance: null, retreat_cost: '',
        },
        tcgplayer: null, cardmarket: null,
      },
    }))
  },
}))

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

const DECK: Deck = { id: 'dA', name: 'Dragapult', archetype: '', createdAt: '2026-08-01T00:00:00.000Z' }
const VERSION: DeckVersion = {
  id: 'vA', deckId: 'dA', versionLabel: 'v1.0.0',
  deckCards: [{ pokewalletId: 'p1', name: 'Dreepy', setCode: 'TWM', setName: 'TWM', cardNumber: '128', quantity: 4, role: 'starter' }],
  createdAt: '2026-08-01T00:00:00.000Z',
}
const LIST = '4 Dreepy TWM 128\n2 Drakloak TWM 129'

beforeEach(async () => {
  resolver.release = null
  resolver.calls = 0
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.decks.clear(), db.deckVersions.clear(), db.sessions.clear()])
  useActiveSession.getState().clearSession()
})
afterEach(cleanup)

function renderDecks() {
  return render(<MemoryRouter><DeckVersions /></MemoryRouter>)
}

async function openDeck() {
  await db.decks.add(DECK)
  await db.deckVersions.add(VERSION)
  renderDecks()
  fireEvent.click(await screen.findByRole('button', { name: /Dragapult/ }))
}

function pasteList() {
  fireEvent.change(screen.getByPlaceholderText(/Paste a PTCG Live/), { target: { value: LIST } })
}

const minHeight = (el: HTMLElement) => el.style.minHeight

describe('Saving a deck or version on a phone (D2)', () => {
  it('disables Save Deck with progress text while the list resolves, so it cannot double submit', async () => {
    renderDecks()
    fireEvent.click(await screen.findByRole('button', { name: '+ New Deck' }))
    fireEvent.change(screen.getByPlaceholderText('Name'), { target: { value: 'Gardevoir' } })
    pasteList()
    fireEvent.click(screen.getByRole('button', { name: 'Save Deck' }))

    const busy = await screen.findByRole('button', { name: 'Resolving 1 / 2…' })
    expect((busy as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(busy)
    expect(resolver.calls).toBe(1)

    resolver.release?.()
    await waitFor(async () => expect(await db.decks.count()).toBe(1))
    expect(await db.deckVersions.count()).toBe(1)
  })

  it('disables Save Version with progress text while the list resolves', async () => {
    await openDeck()
    fireEvent.click(screen.getByRole('button', { name: '+ New version' }))
    pasteList()
    fireEvent.click(screen.getByRole('button', { name: 'Save Version' }))

    const busy = await screen.findByRole('button', { name: 'Resolving 1 / 2…' })
    expect((busy as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(busy)
    expect(resolver.calls).toBe(1)

    resolver.release?.()
    await waitFor(async () => expect(await db.deckVersions.count()).toBe(2))
  })
})

describe('Card roles on a phone (D3)', () => {
  async function openRoles() {
    renderDecks()
    fireEvent.click(await screen.findByRole('button', { name: '+ New Deck' }))
    pasteList()
    return screen.getByRole('group', { name: 'Dreepy' })
  }

  it('gives the role select a label and a 40 px height', async () => {
    const row = await openRoles()
    const select = within(row).getByLabelText('Role for Dreepy') as HTMLSelectElement
    expect(minHeight(select)).toBe('40px')
  })

  it('shows a visible "Critical" toggle of 40 px that reflects its state', async () => {
    const row = await openRoles()
    const toggle = within(row).getByRole('button', { name: /Critical/ })
    expect(toggle.textContent).toMatch(/Critical/)
    expect(minHeight(toggle)).toBe('40px')
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(toggle)
    expect(within(row).getByRole('button', { name: /Critical/ }).getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps the chosen role and critical flag on the saved version', async () => {
    const row = await openRoles()
    fireEvent.change(within(row).getByLabelText('Role for Dreepy'), { target: { value: 'starter' } })
    fireEvent.click(within(row).getByRole('button', { name: /Critical/ }))
    fireEvent.change(screen.getByPlaceholderText('Name'), { target: { value: 'Gardevoir' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Deck' }))
    await waitFor(() => expect(resolver.release).not.toBeNull())
    resolver.release?.()
    await waitFor(async () => expect(await db.deckVersions.count()).toBe(1))
    const saved = (await db.deckVersions.toArray())[0].deckCards?.find((c) => c.name === 'Dreepy')
    expect(saved).toMatchObject({ role: 'starter', isCritical: true })
  })
})

describe('Deck row actions on a phone (Y6)', () => {
  it('makes the Images link a 40 px target', async () => {
    await openDeck()
    expect(minHeight(screen.getByRole('button', { name: 'Images →' }))).toBe('40px')
  })

  it('makes Edit a 40 px target next to it', async () => {
    await openDeck()
    expect(minHeight(screen.getByRole('button', { name: 'Edit →' }))).toBe('40px')
  })

  it('makes the delete trigger, Cancel and Delete at least 40 px', async () => {
    await openDeck()
    const trigger = screen.getByRole('button', { name: 'Delete deck' })
    expect(minHeight(trigger)).toBe('40px')
    fireEvent.click(trigger)
    expect(minHeight(screen.getByRole('button', { name: 'Cancel' }))).toBe('40px')
    expect(minHeight(screen.getByRole('button', { name: 'Delete' }))).toBe('40px')
  })

  it('still deletes the deck after confirming', async () => {
    await openDeck()
    fireEvent.click(screen.getByRole('button', { name: 'Delete deck' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect(await db.decks.count()).toBe(0))
  })
})
