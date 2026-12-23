import { db } from './database'

/** Plain Dexie updates, so Dexie Cloud syncs them. The archetype id must exist in the catalog, the row must exist. */

async function assertKnownArchetype(archetypeId: string): Promise<void> {
  if ((await db.archetypes.get(archetypeId)) === undefined) throw new Error(`Unknown archetype: ${archetypeId}`)
}

/** Maps a deck to a competitive archetype; null removes the field. */
export async function setDeckArchetype(deckId: string, archetypeId: string | null): Promise<void> {
  await db.transaction('rw', db.decks, db.archetypes, async () => {
    if (archetypeId !== null) await assertKnownArchetype(archetypeId)
    if ((await db.decks.get(deckId)) === undefined) throw new Error(`Unknown deck: ${deckId}`)
    await db.decks.update(deckId, { archetypeId: archetypeId ?? undefined })
  })
}

/** Overrides the deck's archetype for one version; null means "same as deck". */
export async function setVersionArchetype(versionId: string, archetypeId: string | null): Promise<void> {
  await db.transaction('rw', db.deckVersions, db.archetypes, async () => {
    if (archetypeId !== null) await assertKnownArchetype(archetypeId)
    if ((await db.deckVersions.get(versionId)) === undefined) throw new Error(`Unknown deck version: ${versionId}`)
    await db.deckVersions.update(versionId, { archetypeId: archetypeId ?? undefined })
  })
}
