// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import DeckVersions from './DeckVersions'
import { DeckArchetypeField } from '../components/meta/DeckArchetypeField'
import { db } from '../db/database'
import { useActiveSession } from '../store/useActiveSession'
import type { Archetype, Deck, DeckVersion } from '../types'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

let desktop = false
beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: desktop, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

const CREATED = '2026-08-01T00:00:00.000Z'
const ARCHETYPES: Archetype[] = [
  { id: 'dragapult-ex', name: 'Dragapult ex', icons: ['dragapult'], source: 'seed', updatedAt: CREATED },
  { id: 'gardevoir-ex', name: 'Gardevoir ex', icons: ['gardevoir'], source: 'seed', updatedAt: CREATED },
  { id: 'charizard-ex', name: 'Charizard ex', icons: ['charizard'], source: 'seed', updatedAt: CREATED },
]
const DECK: Deck = { id: 'dA', name: 'My pile', archetype: 'Dragapult ex', createdAt: CREATED }
const VERSION: DeckVersion = { id: 'vA', deckId: 'dA', versionLabel: 'v1.0.0', createdAt: CREATED }

beforeEach(async () => {
  desktop = false
  await Promise.all([db.matchLogs.clear(), db.series.clear(), db.decks.clear(), db.deckVersions.clear(), db.sessions.clear(), db.archetypes.clear()])
  useActiveSession.getState().clearSession()
  await db.archetypes.bulkAdd(ARCHETYPES)
})
afterEach(cleanup)

async function openDeck(deck: Deck = DECK) {
  await db.decks.add(deck)
  await db.deckVersions.add(VERSION)
  render(<MemoryRouter><DeckVersions /></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(deck.name) }))
}

function eachLayout(run: () => void) {
  for (const layout of ['mobile', 'desktop'] as const) {
    describe(`DeckVersions archetype (${layout})`, () => {
      beforeEach(() => {
        desktop = layout === 'desktop'
      })
      run()
    })
  }
}

eachLayout(() => {
  it('deck archetype set from the picker', async () => {
    await openDeck({ ...DECK, archetype: 'Unrelated label' })
    expect(await screen.findByText('Competitive archetype: Not set')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Use .*\?$/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Set competitive archetype of My pile' }))
    const sheet = await screen.findByRole('dialog')
    fireEvent.change(within(sheet).getByRole('searchbox', { name: 'Search archetypes' }), { target: { value: 'garde' } })
    expect(within(sheet).queryByRole('button', { name: /Charizard/ })).toBeNull()
    const row = within(sheet).getByRole('button', { name: /Gardevoir ex/ })
    expect(row.className).toMatch(/min-h-10/)
    fireEvent.click(row)

    await waitFor(async () => expect((await db.decks.get('dA'))?.archetypeId).toBe('gardevoir-ex'))
    expect(await screen.findByText('Competitive archetype: Gardevoir ex')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Change competitive archetype of My pile' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Not set' }))
    await waitFor(async () => expect((await db.decks.get('dA'))?.archetypeId).toBeUndefined())
  })

  it('suggestion by exact name needs a tap', async () => {
    await openDeck()
    const suggestion = await screen.findByRole('button', { name: 'Use Dragapult ex for My pile' })
    expect(suggestion.textContent).toBe('Use Dragapult ex?')
    expect(suggestion.className).toMatch(/min-h-10/)
    expect((await db.decks.get('dA'))?.archetypeId).toBeUndefined()

    fireEvent.click(suggestion)
    await waitFor(async () => expect((await db.decks.get('dA'))?.archetypeId).toBe('dragapult-ex'))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Use Dragapult ex/ })).toBeNull())
  })

  it('version override and reset', async () => {
    await openDeck()
    fireEvent.click(await screen.findByRole('button', { name: 'Use Dragapult ex for My pile' }))
    expect(await screen.findByText('Archetype: Same as deck (Dragapult ex)')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Use deck's/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Override archetype of v1.0.0' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /Charizard ex/ }))
    await waitFor(async () => expect((await db.deckVersions.get('vA'))?.archetypeId).toBe('charizard-ex'))
    expect(await screen.findByText('Archetype: Charizard ex')).toBeTruthy()
    expect((await db.decks.get('dA'))?.archetypeId).toBe('dragapult-ex')

    fireEvent.click(screen.getByRole('button', { name: "Use deck's archetype for v1.0.0" }))
    await waitFor(async () => expect((await db.deckVersions.get('vA'))?.archetypeId).toBeUndefined())
    expect(await screen.findByText('Archetype: Same as deck (Dragapult ex)')).toBeTruthy()
  })
})

describe('DeckArchetypeField failures', () => {
  beforeEach(() => {
    desktop = false
    vi.mocked(toast.error).mockClear()
  })

  it('a save that cannot happen shows an error and keeps the sheet open', async () => {
    const ghost: Deck = { id: 'ghost', name: 'Ghost deck', archetype: '', createdAt: CREATED }
    render(<MemoryRouter><DeckArchetypeField kind="deck" deck={ghost} /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Set competitive archetype of Ghost deck' }))
    const sheet = await screen.findByRole('dialog')
    fireEvent.click(within(sheet).getByRole('button', { name: /Gardevoir ex/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(await db.decks.get('ghost')).toBeUndefined()
  })

  it('the same holds for a version row that is not there', async () => {
    const version: DeckVersion = { id: 'ghost-v', deckId: 'dA', versionLabel: 'v9', createdAt: CREATED }
    render(<MemoryRouter><DeckArchetypeField kind="version" version={version} deck={DECK} /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Override archetype of v9' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /Gardevoir ex/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('an archetype removed from the catalog reads Unknown archetype plus its id', async () => {
    const deck: Deck = { ...DECK, archetypeId: 'gone-ex' }
    const version: DeckVersion = { ...VERSION, archetypeId: 'gone-too' }
    render(
      <MemoryRouter>
        <DeckArchetypeField kind="deck" deck={deck} />
        <DeckArchetypeField kind="version" version={version} deck={deck} />
      </MemoryRouter>,
    )
    expect(await screen.findByText('Competitive archetype: Unknown archetype (gone-ex)')).toBeTruthy()
    expect(screen.getByText('Archetype: Unknown archetype (gone-too)')).toBeTruthy()
  })

  it('actions are at least 40 px wide and tall', async () => {
    render(<MemoryRouter><DeckArchetypeField kind="deck" deck={DECK} /></MemoryRouter>)
    const set = await screen.findByRole('button', { name: 'Set competitive archetype of My pile' })
    expect(set.className).toMatch(/min-h-10/)
    expect(set.className).toMatch(/min-w-10/)
  })
})
