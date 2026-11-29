import { db } from './database'

/** Plain Dexie updates, so Dexie Cloud syncs them. The archetype id must exist in the catalog. */

async function assertKnownArchetype(archetypeId: string): Promise<void> {
  if ((await db.archetypes.get(archetypeId)) === undefined) throw new Error(`Unknown archetype: ${archetypeId}`)
}

/** Maps a deck to a competitive archetype; null removes the field. */
export async function setDeckArchetype(deckId: string, archetypeId: string | null): Promise<void> {
  if (archetypeId === null) {
    await db.decks.update(deckId, { archetypeId: undefined })
    return
  }
  await assertKnownArchetype(archetypeId)
  await db.decks.update(deckId, { archetypeId })
}

/** Overrides the deck's archetype for one version; null means "same as deck". */
export async function setVersionArchetype(versionId: string, archetypeId: string | null): Promise<void> {
  if (archetypeId === null) {
    await db.deckVersions.update(versionId, { archetypeId: undefined })
    return
  }
  await assertKnownArchetype(archetypeId)
  await db.deckVersions.update(versionId, { archetypeId })
}
