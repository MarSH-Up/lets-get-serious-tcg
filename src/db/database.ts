import Dexie, { type Table } from 'dexie'
import dexieCloud from 'dexie-cloud-addon'
import type {
  Session,
  Deck,
  DeckVersion,
  MatchLog,
  Archetype,
  SeriesRow,
  TestingPlan,
  ArchetypeMapping,
  CompetitivePeriod,
  TournamentPeriodOverride,
  MetaSnapshot,
} from '../types'
import type { AiReview } from '../ai/types'
import { applySchema } from './schema'

/**
 * SPIKE — multi-device sync. Set VITE_DEXIE_CLOUD_URL to the database URL
 * printed by `npx dexie-cloud create` to turn syncing on. With the variable
 * unset the addon is never attached and the app behaves exactly as before,
 * fully local. Existing ids are uuid v4, which satisfies Dexie Cloud's only
 * hard requirement on primary keys: they must be globally unique strings.
 */
export const CLOUD_URL: string = import.meta.env.VITE_DEXIE_CLOUD_URL ?? ''
export const cloudEnabled = CLOUD_URL.length > 0

export class PokemonTrackerDB extends Dexie {
  sessions!: Table<Session>
  decks!: Table<Deck>
  deckVersions!: Table<DeckVersion>
  matchLogs!: Table<MatchLog>
  archetypes!: Table<Archetype>
  series!: Table<SeriesRow>
  testingPlans!: Table<TestingPlan>
  archetypeMappings!: Table<ArchetypeMapping>
  competitivePeriods!: Table<CompetitivePeriod>
  tournamentPeriodOverrides!: Table<TournamentPeriodOverride>
  metaSnapshots!: Table<MetaSnapshot>
  aiReviews!: Table<AiReview>

  constructor() {
    super('pokemon-tracker', cloudEnabled ? { addons: [dexieCloud] } : undefined)
    applySchema(this)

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
