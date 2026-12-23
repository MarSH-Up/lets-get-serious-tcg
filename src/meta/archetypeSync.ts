import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'
import { ensureArchetypeSeed } from '../data/archetypeSeed'
import type { ExternalArchetype, ProviderId } from '../providers/types'
import type { Archetype, ArchetypeMapping } from '../types'
import { metaDb } from './db'
import type { ArchetypeResolver } from './types'

export function mappingId(provider: ProviderId, externalId: string): string {
  return `${provider}:${externalId}`
}

export interface ArchetypeSyncResult {
  created: number
  autoMapped: number
  unchanged: number
  unmapped: number
}

function dedupeByExternalId(seen: ExternalArchetype[]): ExternalArchetype[] {
  const byId = new Map<string, ExternalArchetype>()
  for (const entry of seen) {
    if (!byId.has(entry.externalId)) byId.set(entry.externalId, entry)
  }
  return [...byId.values()]
}

/** The one archetype whose name matches exactly (case and outer spaces ignored), or null when none or several do. */
export function findByExactName(archetypes: Archetype[], name: string): Archetype | null {
  const wanted = name.trim().toLowerCase()
  const matches = archetypes.filter(a => a.name.trim().toLowerCase() === wanted)
  return matches.length === 1 ? matches[0] : null
}

function autoMapping(provider: ProviderId, externalId: string, archetypeId: string, now: string): ArchetypeMapping {
  return {
    id: mappingId(provider, externalId),
    provider,
    externalId,
    archetypeId,
    mappedBy: 'auto',
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * Adds the archetype rows and mappings that standings reveal. Only adds: it
 * never edits or deletes an existing archetype or mapping, so user mappings and
 * custom rows always win. Seeds the bundled catalog first so a fresh device does
 * not end up with a non-empty table that blocks the seed. One transaction.
 */
export async function syncArchetypes(
  provider: ProviderId,
  seen: ExternalArchetype[],
  now: string,
): Promise<ArchetypeSyncResult> {
  await ensureArchetypeSeed()
  const entries = dedupeByExternalId(seen)
  const result: ArchetypeSyncResult = { created: 0, autoMapped: 0, unchanged: 0, unmapped: 0 }

  await db.transaction('rw', db.archetypes, db.archetypeMappings, async () => {
    const archetypes = await db.archetypes.toArray()
    const ids = new Set(archetypes.map(a => a.id))
    const existing = await db.archetypeMappings.bulkGet(entries.map(e => mappingId(provider, e.externalId)))
    const newArchetypes: Archetype[] = []
    const newMappings: ArchetypeMapping[] = []

    entries.forEach((entry, index) => {
      if (existing[index]) {
        result.unchanged += 1
        return
      }
      if (ids.has(entry.externalId)) {
        newMappings.push(autoMapping(provider, entry.externalId, entry.externalId, now))
        result.autoMapped += 1
        return
      }
      if (provider === 'limitless-play') {
        newArchetypes.push({
          id: entry.externalId,
          name: entry.name,
          icons: entry.icons.slice(0, 2),
          source: 'limitless',
          updatedAt: now,
        })
        ids.add(entry.externalId)
        newMappings.push(autoMapping(provider, entry.externalId, entry.externalId, now))
        result.created += 1
        result.autoMapped += 1
        return
      }
      if (provider === 'manual-import') {
        const match = findByExactName(archetypes, entry.name)
        if (match) {
          newMappings.push(autoMapping(provider, entry.externalId, match.id, now))
          result.autoMapped += 1
          return
        }
      }
      result.unmapped += 1
    })

    if (newArchetypes.length > 0) await db.archetypes.bulkAdd(newArchetypes)
    if (newMappings.length > 0) await db.archetypeMappings.bulkAdd(newMappings)
  })

  return result
}

export async function setUserMapping(
  provider: ProviderId,
  externalId: string,
  archetypeId: string,
  now: string,
): Promise<void> {
  await db.transaction('rw', db.archetypes, db.archetypeMappings, async () => {
    if (!(await db.archetypes.get(archetypeId))) throw new Error(`Unknown archetype: ${archetypeId}`)
    const id = mappingId(provider, externalId)
    const current = await db.archetypeMappings.get(id)
    await db.archetypeMappings.put({
      id,
      provider,
      externalId,
      archetypeId,
      mappedBy: 'user',
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
    })
  })
}

export async function recordExternalArchetypes(
  provider: ProviderId,
  seen: ExternalArchetype[],
  now: string,
): Promise<void> {
  const entries = dedupeByExternalId(seen)
  await metaDb.transaction('rw', metaDb.externalArchetypes, async () => {
    const ids = entries.map(e => mappingId(provider, e.externalId))
    const existing = await metaDb.externalArchetypes.bulkGet(ids)
    await metaDb.externalArchetypes.bulkPut(
      entries.map((entry, index) => ({
        id: ids[index],
        provider,
        externalId: entry.externalId,
        name: entry.name,
        icons: entry.icons,
        firstSeenAt: existing[index]?.firstSeenAt ?? now,
        lastSeenAt: now,
      })),
    )
  })
}

export function buildArchetypeResolver(mappings: ArchetypeMapping[]): ArchetypeResolver {
  const byId = new Map(mappings.map(m => [m.id, m.archetypeId]))
  return (provider, externalId) => byId.get(mappingId(provider, externalId)) ?? null
}

/** Live view of the mappings. Read-only: writes go through syncArchetypes and setUserMapping. */
export function useArchetypeMappings(): { mappings: ArchetypeMapping[]; resolve: ArchetypeResolver; loading: boolean } {
  const rows = useLiveQuery(() => db.archetypeMappings.toArray(), [])
  const mappings = useMemo(() => rows ?? [], [rows])
  const resolve = useMemo(() => buildArchetypeResolver(mappings), [mappings])
  return { mappings, resolve, loading: rows === undefined }
}
