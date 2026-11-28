import { db } from '../db/database'
import type { Archetype } from '../types'

// Proxied in dev (vite.config.ts) and prod (vercel.json) because the
// Limitless API does not send CORS headers for browser clients.
const BASE_URL = '/api/limitless'
const STORAGE_KEY = 'limitless_api_key'

export function getLimitlessApiKey(): string {
  return localStorage.getItem(STORAGE_KEY) || ''
}

export function setLimitlessApiKey(key: string): void {
  localStorage.setItem(STORAGE_KEY, key)
}

export function clearLimitlessApiKey(): void {
  localStorage.removeItem(STORAGE_KEY)
}

// ─── /games/PTCG/decks — deck categorization rules ────────────────────────────

export interface LimitlessDeckRule {
  identifier: string
  name: string
  icons?: string[]
  priority?: number
  variants?: LimitlessDeckRule[]
}

export function mapLimitlessDecks(rules: LimitlessDeckRule[], updatedAt: string): Archetype[] {
  return rules
    .filter(r => r.identifier && r.name)
    .map(r => ({
      id: r.identifier,
      name: r.name,
      icons: (r.icons ?? []).slice(0, 2),
      source: 'limitless' as const,
      updatedAt,
    }))
}

export async function fetchArchetypeRules(key: string): Promise<LimitlessDeckRule[]> {
  const res = await fetch(`${BASE_URL}/games/PTCG/decks`, {
    headers: { 'X-Access-Key': key },
  })
  if (!res.ok) {
    throw new Error(`Limitless API error: ${res.status}`)
  }
  return res.json()
}

// Overwrites seed/limitless rows by id; custom archetypes (custom- prefix)
// are never touched because their ids don't collide with Limitless identifiers.
export async function syncArchetypesFromLimitless(): Promise<number> {
  const key = getLimitlessApiKey()
  if (!key) throw new Error('No Limitless API key saved')
  const rules = await fetchArchetypeRules(key)
  const archetypes = mapLimitlessDecks(rules, new Date().toISOString())
  await db.archetypes.bulkPut(archetypes)
  return archetypes.length
}
