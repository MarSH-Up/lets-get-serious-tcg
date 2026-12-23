import { beforeEach, describe, expect, it } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from './database'
import { setDeckArchetype, setVersionArchetype } from './deckArchetypeRepo'
import type { Archetype, Deck, DeckVersion } from '@/types'

const CREATED = '2026-08-01T00:00:00.000Z'
const DECK: Deck = { id: 'd1', name: 'Dragapult', archetype: 'Dragapult', createdAt: CREATED }
const VERSION: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: CREATED }
const ARCHETYPES: Archetype[] = [
  { id: 'dragapult-ex', name: 'Dragapult ex', icons: ['dragapult'], source: 'seed', updatedAt: CREATED },
  { id: 'gardevoir-ex', name: 'Gardevoir ex', icons: ['gardevoir'], source: 'seed', updatedAt: CREATED },
]

beforeEach(async () => {
  await Promise.all([db.decks.clear(), db.deckVersions.clear(), db.archetypes.clear()])
  await db.archetypes.bulkAdd(ARCHETYPES)
  await db.decks.add({ ...DECK })
  await db.deckVersions.add({ ...VERSION })
})

describe('deckArchetypeRepo', () => {
  it('setDeckArchetype writes and clears', async () => {
    await setDeckArchetype('d1', 'dragapult-ex')
    expect((await db.decks.get('d1'))?.archetypeId).toBe('dragapult-ex')

    await setDeckArchetype('d1', null)
    const cleared = await db.decks.get('d1')
    expect(cleared).toEqual(DECK)
    expect('archetypeId' in (cleared ?? {})).toBe(false)
  })

  it('unknown archetype id throws and writes nothing', async () => {
    await expect(setDeckArchetype('d1', 'nope')).rejects.toThrow()
    await expect(setVersionArchetype('v1', 'nope')).rejects.toThrow()
    expect(await db.decks.get('d1')).toEqual(DECK)
    expect(await db.deckVersions.get('v1')).toEqual(VERSION)
  })

  it('setVersionArchetype(null) restores "same as deck"', async () => {
    await setDeckArchetype('d1', 'dragapult-ex')
    await setVersionArchetype('v1', 'gardevoir-ex')
    expect((await db.deckVersions.get('v1'))?.archetypeId).toBe('gardevoir-ex')

    await setVersionArchetype('v1', null)
    const restored = await db.deckVersions.get('v1')
    expect(restored).toEqual(VERSION)
    expect('archetypeId' in (restored ?? {})).toBe(false)
    expect((await db.decks.get('d1'))?.archetypeId).toBe('dragapult-ex')
  })

  it('a deck or version that is not there throws, never a silent no-op', async () => {
    await expect(setDeckArchetype('ghost', 'dragapult-ex')).rejects.toThrow()
    await expect(setDeckArchetype('ghost', null)).rejects.toThrow()
    await expect(setVersionArchetype('ghost', 'dragapult-ex')).rejects.toThrow()
    await expect(setVersionArchetype('ghost', null)).rejects.toThrow()
    expect(await db.decks.get('ghost')).toBeUndefined()
  })
})
