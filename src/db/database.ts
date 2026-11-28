import Dexie, { type Table } from 'dexie'
import dexieCloud from 'dexie-cloud-addon'
import type { Session, Deck, DeckVersion, MatchLog, Archetype } from '../types'
import { backfillSeriesIds } from '../utils/series'

/**
 * SPIKE — multi-device sync. Set VITE_DEXIE_CLOUD_URL to the database URL
 * printed by `npx dexie-cloud create` to turn syncing on. With the variable
 * unset the addon is never attached and the app behaves exactly as before,
 * fully local. Existing ids are uuid v4, which satisfies Dexie Cloud's only
 * hard requirement on primary keys: they must be globally unique strings.
 */
export const CLOUD_URL: string = import.meta.env.VITE_DEXIE_CLOUD_URL ?? ''
export const cloudEnabled = CLOUD_URL.length > 0

class PokemonTrackerDB extends Dexie {
  sessions!: Table<Session>
  decks!: Table<Deck>
  deckVersions!: Table<DeckVersion>
  matchLogs!: Table<MatchLog>
  archetypes!: Table<Archetype>

  constructor() {
    super('pokemon-tracker', cloudEnabled ? { addons: [dexieCloud] } : undefined)
    this.version(1).stores({
      sessions: '&id, isActive, createdAt',
      decks: '&id, name, createdAt',
      deckVersions: '&id, deckId, createdAt',
      matchLogs: '&id, sessionId, createdAt, result',
    })
    this.version(2).stores({
      archetypes: '&id, name, source',
    })
    // Series grouping: infer seriesId for logs written before the field existed.
    this.version(3)
      .stores({
        matchLogs: '&id, sessionId, createdAt, result, seriesId',
      })
      .upgrade(async (tx) => {
        const table = tx.table<MatchLog>('matchLogs')
        const all = await table.toArray()
        for (const { id, seriesId } of backfillSeriesIds(all)) {
          await table.update(id, { seriesId })
        }
      })

    if (cloudEnabled) {
      this.cloud.configure({
        databaseUrl: CLOUD_URL,
        // Local-first stays the default: you can log a match before signing in,
        // and it uploads once you do.
        requireAuth: false,
      })
    }
  }
}

export const db = new PokemonTrackerDB()

// Dev-only handle for debugging from the browser console. Never in production.
if (import.meta.env.DEV) {
  ;(globalThis as unknown as { db: PokemonTrackerDB }).db = db
}
