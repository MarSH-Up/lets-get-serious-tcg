import type { Archetype } from '../types'
import { db } from '../db/database'

let seeding: Promise<void> | null = null

/**
 * Writes the bundled archetypes into an empty table (first run, new device).
 * Never overwrites existing rows. Concurrent calls in this tab share one write;
 * other tabs are serialized by the read-write transaction, which re-checks the
 * count, so the seed lands exactly once. Ids are deterministic, so a device
 * that seeds before sync delivers the same rows converges on them.
 */
export function ensureArchetypeSeed(): Promise<void> {
  seeding ??= db
    .transaction('rw', db.archetypes, async () => {
      if ((await db.archetypes.count()) === 0) await db.archetypes.bulkAdd(ARCHETYPE_SEED)
    })
    .finally(() => {
      seeding = null
    })
  return seeding
}

// Bundled snapshot of meta archetypes so the app works offline and without a
// Limitless API key. Syncing from Limitless overwrites rows by id.
// Icon slugs match the Limitless sprite CDN (r2.limitlesstcg.net/pokemon/gen9/).
const SEED_DATE = '2026-08-17T00:00:00.000Z'

function seed(id: string, name: string, icons: string[]): Archetype {
  return { id, name, icons, source: 'seed', updatedAt: SEED_DATE }
}

export const ARCHETYPE_SEED: Archetype[] = [
  seed('charizard-ex', 'Charizard ex', ['charizard', 'pidgeot']),
  seed('gardevoir-ex', 'Gardevoir ex', ['gardevoir']),
  seed('miraidon-ex', 'Miraidon ex', ['miraidon']),
  seed('regidrago-vstar', 'Regidrago VSTAR', ['regidrago']),
  seed('chien-pao-ex', 'Chien-Pao ex', ['chien-pao', 'baxcalibur']),
  seed('lost-zone-box', 'Lost Zone Box', ['comfey', 'sableye']),
  seed('raging-bolt-ex', 'Raging Bolt ex', ['raging-bolt']),
  seed('dragapult-ex', 'Dragapult ex', ['dragapult']),
  seed('terapagos-ex', 'Terapagos ex', ['terapagos']),
  seed('gholdengo-ex', 'Gholdengo ex', ['gholdengo']),
  seed('iron-hands-ex', 'Iron Hands ex', ['iron-hands']),
  seed('roaring-moon-ex', 'Roaring Moon ex', ['roaring-moon']),
  seed('lugia-vstar', 'Lugia VSTAR', ['lugia', 'archeops']),
  seed('arceus-vstar', 'Arceus VSTAR', ['arceus']),
  seed('palkia-vstar', 'Palkia VSTAR', ['palkia-origin']),
  seed('entei-v', 'Entei V', ['entei']),
  seed('comfey-lz', 'Comfey Lost Zone', ['comfey']),
  seed('pidgeot-control', 'Pidgeot Control', ['pidgeot']),
  seed('snorlax-stall', 'Snorlax Stall', ['snorlax']),
  seed('cornerstone-ogerpon-ex', 'Cornerstone Ogerpon ex', ['ogerpon-cornerstone']),
  seed('iron-crown-ex', 'Iron Crown ex', ['iron-crown']),
  seed('bloodmoon-ursaluna-ex', 'Bloodmoon Ursaluna ex', ['ursaluna-bloodmoon']),
  seed('froslass-ex', 'Froslass ex', ['froslass', 'munkidori']),
  seed('regis-box', 'Regis Box', ['regigigas']),
  seed('dusknoir-control', 'Dusknoir Control', ['dusknoir']),
]
