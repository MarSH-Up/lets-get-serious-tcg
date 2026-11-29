import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'
import type { Archetype } from '../types'

export function slugifyArchetypeName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

/**
 * Live view of the archetype table. Read-only on purpose: Dexie forbids writes
 * inside a live query (ReadOnlyError), so the bundled seed is written once at
 * startup by ensureArchetypeSeed() and this view picks it up when it lands.
 */
export function useArchetypes() {
  const archetypes = useLiveQuery(() => db.archetypes.orderBy('name').toArray(), [])

  const rows = archetypes ?? []

  async function addCustomArchetype(name: string, icons: string[] = []): Promise<Archetype> {
    const trimmed = name.trim()
    const existing = rows.find(a => a.name.toLowerCase() === trimmed.toLowerCase())
    if (existing) return existing
    const archetype: Archetype = {
      id: `custom-${slugifyArchetypeName(trimmed)}`,
      name: trimmed,
      icons: icons.slice(0, 2),
      source: 'custom',
      updatedAt: new Date().toISOString(),
    }
    await db.archetypes.put(archetype)
    return archetype
  }

  function getArchetype(id: string | undefined): Archetype | undefined {
    if (!id) return undefined
    return rows.find(a => a.id === id)
  }

  /** Kept for callers written before live queries; reads refresh on their own now. */
  async function refresh(): Promise<void> {}

  return { archetypes: rows, loading: archetypes === undefined, refresh, addCustomArchetype, getArchetype }
}
