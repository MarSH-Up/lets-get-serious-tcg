import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'
import type { MetaSnapshot } from '../types'

/** Every saved snapshot, newest first. Undefined while loading. */
export function useMetaSnapshots(): MetaSnapshot[] | undefined {
  return useLiveQuery(() => db.metaSnapshots.orderBy('createdAt').reverse().toArray(), [])
}

/** One saved snapshot. null = not found (or no id), undefined while loading. */
export function useMetaSnapshot(id: string | undefined): MetaSnapshot | null | undefined {
  return useLiveQuery(async () => {
    if (id === undefined) return null
    return (await db.metaSnapshots.get(id)) ?? null
  }, [id])
}
