import { useLiveQuery } from 'dexie-react-hooks'
import { v4 as uuidv4 } from 'uuid'
import { db } from '../db/database'
import type { Deck, DeckVersion } from '../types'

/** Live view of decks and their versions, kept in step with the database. */
export function useDecks() {
  const data = useLiveQuery(async () => {
    const [decks, versions] = await Promise.all([
      db.decks.orderBy('createdAt').reverse().toArray(),
      db.deckVersions.orderBy('createdAt').reverse().toArray(),
    ])
    return { decks, versions }
  }, [])

  const decks = data?.decks ?? []
  const versions = data?.versions ?? []

  async function createDeck(data: { name: string; archetype: string; pokemon?: string[] }): Promise<Deck> {
    const deck: Deck = { ...data, id: uuidv4(), createdAt: new Date().toISOString() }
    await db.decks.add(deck)
    return deck
  }

  async function updateDeck(id: string, data: Partial<Pick<Deck, 'name' | 'archetype' | 'pokemon'>>) {
    await db.decks.update(id, data)
  }

  async function createVersion(data: Omit<DeckVersion, 'id' | 'createdAt'>): Promise<DeckVersion> {
    const version: DeckVersion = { ...data, id: uuidv4(), createdAt: new Date().toISOString() }
    await db.deckVersions.add(version)
    return version
  }

  async function updateVersion(id: string, data: Partial<Omit<DeckVersion, 'id' | 'createdAt'>>) {
    await db.deckVersions.update(id, data)
  }

  async function deleteDeck(id: string) {
    await db.deckVersions.where('deckId').equals(id).delete()
    await db.decks.delete(id)
  }

  function versionsForDeck(deckId: string) {
    return versions.filter((v) => v.deckId === deckId)
  }

  /** Kept for callers written before live queries; reads refresh on their own now. */
  async function refresh(): Promise<void> {}

  return {
    decks,
    versions,
    loading: data === undefined,
    createDeck,
    updateDeck,
    createVersion,
    updateVersion,
    deleteDeck,
    versionsForDeck,
    refresh,
  }
}
