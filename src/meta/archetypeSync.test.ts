import { beforeEach, describe, expect, it } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from '../db/database'
import { metaDb } from './db'
import { ARCHETYPE_SEED } from '../data/archetypeSeed'
import standingsFixture from '../providers/__fixtures__/standings.json'
import { LpStandings, toStandings } from '../providers/limitlessPlay.schemas'
import type { ExternalArchetype } from '../providers/types'
import type { Archetype } from '../types'
import {
  buildArchetypeResolver,
  mappingId,
  recordExternalArchetypes,
  setUserMapping,
  syncArchetypes,
} from './archetypeSync'

const NOW = '2026-11-29T12:00:00.000Z'
const LATER = '2026-11-30T12:00:00.000Z'

const seen: ExternalArchetype[] = toStandings(LpStandings.parse(standingsFixture), {
  fetchedAt: NOW,
  tournamentId: 'fixture-tournament',
})
  .map(s => s.archetype)
  .filter((a): a is ExternalArchetype => a !== null)

function manual(name: string, externalId = name): ExternalArchetype {
  return { provider: 'manual-import', externalId, name, icons: [] }
}

function custom(id: string, name: string): Archetype {
  return { id, name, icons: [], source: 'custom', updatedAt: '2026-01-01T00:00:00.000Z' }
}

describe('archetype sync from standings', () => {
  beforeEach(async () => {
    await db.archetypes.clear()
    await db.archetypeMappings.clear()
    await metaDb.externalArchetypes.clear()
  })

  it('builds deterministic mapping ids', () => {
    expect(mappingId('limitless-play', 'n-zoroark')).toBe('limitless-play:n-zoroark')
  })

  it('seeds the bundled catalog before creating rows on an empty table', async () => {
    expect(await db.archetypes.count()).toBe(0)
    await syncArchetypes('limitless-play', seen, NOW)
    for (const entry of ARCHETYPE_SEED) {
      expect(await db.archetypes.get(entry.id)).toBeDefined()
    }
    expect((await db.archetypes.get('dragapult-ex'))?.source).toBe('seed')
  })

  it('seed id gets an identity mapping and the row is untouched', async () => {
    const before = ARCHETYPE_SEED.find(a => a.id === 'dragapult-ex')
    await syncArchetypes('limitless-play', [{ ...seen[0], externalId: 'dragapult-ex', name: 'Dragapult ex X' }], NOW)
    expect(await db.archetypes.get('dragapult-ex')).toEqual(before)
    const mapping = await db.archetypeMappings.get('limitless-play:dragapult-ex')
    expect(mapping).toMatchObject({ archetypeId: 'dragapult-ex', mappedBy: 'auto', provider: 'limitless-play' })
  })

  it('unknown id creates a limitless archetype', async () => {
    const result = await syncArchetypes('limitless-play', seen, NOW)
    expect(result).toEqual({ created: 7, autoMapped: 8, unchanged: 0, unmapped: 0 })
    expect(await db.archetypes.get('talonflame-dusknoir')).toEqual({
      id: 'talonflame-dusknoir',
      name: 'Talonflame Dusknoir',
      icons: ['talonflame', 'dusknoir'],
      source: 'limitless',
      updatedAt: NOW,
    })
    expect(await db.archetypeMappings.get('limitless-play:talonflame-dusknoir')).toMatchObject({
      id: 'limitless-play:talonflame-dusknoir',
      archetypeId: 'talonflame-dusknoir',
      mappedBy: 'auto',
    })
  })

  it('keeps at most two icons on created rows', async () => {
    await syncArchetypes(
      'limitless-play',
      [{ provider: 'limitless-play', externalId: 'trio-deck', name: 'Trio', icons: ['a', 'b', 'c'] }],
      NOW,
    )
    expect((await db.archetypes.get('trio-deck'))?.icons).toEqual(['a', 'b'])
  })

  it('user mapping wins', async () => {
    await db.archetypes.put(custom('custom-zoroark', 'My Zoroark'))
    await setUserMapping('limitless-play', 'n-zoroark', 'custom-zoroark', NOW)
    const result = await syncArchetypes('limitless-play', seen, LATER)
    expect(result.unchanged).toBe(1)
    expect(await db.archetypes.get('n-zoroark')).toBeUndefined()
    expect(await db.archetypeMappings.get('limitless-play:n-zoroark')).toMatchObject({
      archetypeId: 'custom-zoroark',
      mappedBy: 'user',
    })
  })

  it('custom archetypes never modified', async () => {
    const mine = custom('talonflame-dusknoir', 'My Talonflame')
    await db.archetypes.put(mine)
    await syncArchetypes('limitless-play', seen, NOW)
    expect(await db.archetypes.get('talonflame-dusknoir')).toEqual(mine)
    expect(await db.archetypeMappings.get('limitless-play:talonflame-dusknoir')).toMatchObject({
      archetypeId: 'talonflame-dusknoir',
      mappedBy: 'auto',
    })
  })

  it('never deletes mappings or archetypes absent from later standings', async () => {
    await syncArchetypes('limitless-play', seen, NOW)
    const archetypes = await db.archetypes.count()
    const mappings = await db.archetypeMappings.count()
    await syncArchetypes('limitless-play', seen.slice(0, 1), LATER)
    expect(await db.archetypes.count()).toBe(archetypes)
    expect(await db.archetypeMappings.count()).toBe(mappings)
  })

  it('idempotent', async () => {
    await syncArchetypes('limitless-play', seen, NOW)
    const rows = await db.archetypes.toArray()
    const mappings = await db.archetypeMappings.toArray()
    const result = await syncArchetypes('limitless-play', seen, LATER)
    expect(result).toEqual({ created: 0, autoMapped: 0, unchanged: 8, unmapped: 0 })
    expect(await db.archetypes.toArray()).toEqual(rows)
    expect(await db.archetypeMappings.toArray()).toEqual(mappings)
  })

  it('manual-import maps by id or exact name, never creates', async () => {
    const before = await (async () => {
      await db.archetypes.bulkAdd(ARCHETYPE_SEED)
      return db.archetypes.count()
    })()
    const result = await syncArchetypes(
      'manual-import',
      [manual('gardevoir EX', 'g1'), manual('Unknown Deck', 'u1'), manual('miraidon-ex', 'miraidon-ex')],
      NOW,
    )
    expect(result).toMatchObject({ created: 0, autoMapped: 2, unmapped: 1 })
    expect(await db.archetypeMappings.get('manual-import:g1')).toMatchObject({
      archetypeId: 'gardevoir-ex',
      mappedBy: 'auto',
    })
    expect(await db.archetypeMappings.get('manual-import:miraidon-ex')).toMatchObject({ archetypeId: 'miraidon-ex' })
    expect(await db.archetypeMappings.get('manual-import:u1')).toBeUndefined()
    expect(await db.archetypes.count()).toBe(before)
  })

  it('manual-import leaves an ambiguous name unmapped', async () => {
    await db.archetypes.bulkAdd([custom('a', 'Twin Deck'), custom('b', 'twin deck')])
    const result = await syncArchetypes('manual-import', [manual('Twin Deck', 't1')], NOW)
    expect(result.unmapped).toBe(1)
    expect(await db.archetypeMappings.get('manual-import:t1')).toBeUndefined()
  })

  it('dedupes seen by externalId', async () => {
    const result = await syncArchetypes('limitless-play', [...seen, ...seen], NOW)
    expect(result.created + result.autoMapped + result.unchanged).toBeGreaterThan(0)
    expect(result.autoMapped).toBe(8)
    expect(await db.archetypeMappings.count()).toBe(8)
  })

  it('setUserMapping rejects unknown archetype', async () => {
    await expect(setUserMapping('limitless-play', 'n-zoroark', 'nope', NOW)).rejects.toThrow()
    expect(await db.archetypeMappings.count()).toBe(0)
  })

  it('setUserMapping keeps createdAt when remapping', async () => {
    await db.archetypes.bulkAdd([custom('x', 'X'), custom('y', 'Y')])
    await setUserMapping('limitless-play', 'n-zoroark', 'x', NOW)
    await setUserMapping('limitless-play', 'n-zoroark', 'y', LATER)
    expect(await db.archetypeMappings.get('limitless-play:n-zoroark')).toMatchObject({
      archetypeId: 'y',
      createdAt: NOW,
      updatedAt: LATER,
      mappedBy: 'user',
    })
  })

  it('resolver returns null for unmapped', async () => {
    await syncArchetypes('limitless-play', seen, NOW)
    const resolve = buildArchetypeResolver(await db.archetypeMappings.toArray())
    expect(resolve('limitless-play', 'dragapult-ex')).toBe('dragapult-ex')
    expect(resolve('limitless-play', 'unknown')).toBeNull()
    expect(resolve('manual-import', 'dragapult-ex')).toBeNull()
  })

  it('external archetypes keep firstSeenAt', async () => {
    await recordExternalArchetypes('limitless-play', seen, NOW)
    await recordExternalArchetypes('limitless-play', [{ ...seen[0], name: 'Renamed' }], LATER)
    const row = await metaDb.externalArchetypes.get(mappingId('limitless-play', seen[0].externalId))
    expect(row).toMatchObject({ firstSeenAt: NOW, lastSeenAt: LATER, name: 'Renamed' })
    expect(await metaDb.externalArchetypes.count()).toBe(8)
  })
})
