import { beforeEach, describe, expect, it, vi } from 'vitest'
import 'fake-indexeddb/auto'
import * as archetypeSync from '../archetypeSync'
import { db } from '../../db/database'
import { clearProviderCache, metaDb } from '../db'
import type { MetaTournament } from '../types'
import fixture from '../__fixtures__/official-dataset.v1.json'
import { limitlessLabsProvider } from '../../providers/limitlessLabs'
import { OfficialImportError, parseOfficialDataset } from './schema'
import { deleteOfficialImport, draftOfficialImport, importOfficialDataset, retryOfficialImportArchetypes } from './importer'

vi.mock('../archetypeSync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../archetypeSync')>()
  return { ...actual, syncArchetypes: vi.fn(actual.syncArchetypes) }
})

const NOW = '2026-11-29T12:00:00.000Z'
const TEXT = JSON.stringify(fixture)
const A_ID = 'manual-import:sample-official-results:sample-regional-a'
const B_ID = 'manual-import:sample-official-results:sample-regional-b'

type Json = Record<string, unknown>

function variant(edit: (dataset: Json & { tournaments: Json[] }) => void): string {
  const copy = JSON.parse(TEXT) as Json & { tournaments: Json[] }
  edit(copy)
  return JSON.stringify(copy)
}

function lpTournament(overrides: Partial<MetaTournament> = {}): MetaTournament {
  return {
    id: 'limitless-play:abc',
    provider: 'limitless-play',
    externalId: 'abc',
    name: 'Fictional Online Cup',
    date: '2026-11-21T15:00:00.000Z',
    format: 'STANDARD',
    players: 64,
    organizerId: null,
    organizerName: null,
    country: null,
    city: null,
    platform: null,
    classification: { setting: 'online', official: 'no', status: 'completed' },
    phases: null,
    hasDecklists: null,
    multideck: null,
    granularity: ['tournamentMetadata'],
    importId: null,
    pinned: false,
    provenance: { provider: 'limitless-play', externalId: 'abc', fetchedAt: NOW, sourceUrl: null, sourceName: 'Limitless Play' },
    discoveredAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

async function metaCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const table of metaDb.tables) counts[table.name] = await table.count()
  return counts
}

async function clearAll(): Promise<void> {
  await Promise.all(metaDb.tables.map((t) => t.clear()))
  await db.archetypes.clear()
  await db.archetypeMappings.clear()
}

describe('official dataset schema', () => {
  it('fixture parses', () => {
    const dataset = parseOfficialDataset(TEXT)
    expect(dataset.tournaments.map((t) => t.name)).toEqual(['Sample Regional A', 'Sample Regional B'])
  })

  it('undeclared section rejected with a readable message', () => {
    const text = variant((d) => {
      d.tournaments[1].pairings = [{ round: 1, phase: 1, player1: 'player-01', player2: 'player-02', winner: 'player-01' }]
    })
    expect(() => parseOfficialDataset(text)).toThrow(OfficialImportError)
    expect(() => parseOfficialDataset(text)).toThrow(
      "Tournament 'Sample Regional B': section 'pairings' present but level 'individualPairings' not declared",
    )
  })

  it('declared level without data rejected', () => {
    const missing = variant((d) => {
      delete d.tournaments[0].decklists
    })
    expect(() => parseOfficialDataset(missing)).toThrow(
      "Tournament 'Sample Regional A': level 'decklists' declared but section 'decklists' is missing or empty",
    )
    const empty = variant((d) => {
      d.tournaments[1].metagame = []
    })
    expect(() => parseOfficialDataset(empty)).toThrow(OfficialImportError)
  })

  it('missing tournamentMetadata rejected', () => {
    const text = variant((d) => {
      d.tournaments[1].granularity = ['aggregateMetagameCounts', 'aggregateMatchupCounts']
    })
    expect(() => parseOfficialDataset(text)).toThrow(
      "Tournament 'Sample Regional B': level 'tournamentMetadata' must always be declared",
    )
  })

  it('fractional or negative counts rejected', () => {
    const fractional = variant((d) => {
      ;(d.tournaments[1].metagame as Json[])[0].entries = 2.5
    })
    expect(() => parseOfficialDataset(fractional)).toThrow(OfficialImportError)
    expect(() => parseOfficialDataset(fractional)).toThrow("Tournament 'Sample Regional B': metagame.0.entries")
    const negative = variant((d) => {
      ;(d.tournaments[1].matchups as Json[])[0].losses = -1
    })
    expect(() => parseOfficialDataset(negative)).toThrow(OfficialImportError)
  })

  it('invalid JSON → OfficialImportError', () => {
    expect(() => parseOfficialDataset('{ "kind": ')).toThrow(OfficialImportError)
    expect(() => parseOfficialDataset('{ "kind": ')).toThrow('not valid JSON')
  })

  it('winner must be one of the two players, trimmed', () => {
    const stranger = variant((d) => {
      ;(d.tournaments[0].pairings as Json[])[0].winner = 'player-99'
    })
    expect(() => parseOfficialDataset(stranger)).toThrow(
      "Tournament 'Sample Regional A': pairing at phase 1 round 1 table 1: winner 'player-99' is neither player1 nor player2",
    )
    const bye = variant((d) => {
      ;(d.tournaments[0].pairings as Json[])[7].winner = 'player-01'
    })
    expect(() => parseOfficialDataset(bye)).toThrow("pairing at phase 1 round 2 player 'player-07': winner 'player-01'")
    const padded = variant((d) => {
      ;(d.tournaments[0].pairings as Json[])[0].winner = '  player-01 '
    })
    expect(parseOfficialDataset(padded).tournaments[0].pairings?.[0].winner).toBe('player-01')
  })

  it('duplicate externalIds and duplicate standings players are rejected', () => {
    const ids = variant((d) => {
      d.tournaments[1].externalId = 'sample-regional-a'
    })
    expect(() => parseOfficialDataset(ids)).toThrow("externalId 'sample-regional-a' appears more than once")
    const players = variant((d) => {
      ;(d.tournaments[0].standings as Json[])[1].player = 'player-01'
    })
    expect(() => parseOfficialDataset(players)).toThrow("player 'player-01' appears more than once in standings")
  })
})

describe('official import draft', () => {
  beforeEach(clearAll)

  it('draft writes nothing', async () => {
    const before = await metaCounts()
    const mappingsBefore = await db.archetypeMappings.count()
    await draftOfficialImport(TEXT)
    expect(await metaCounts()).toEqual(before)
    expect(await db.archetypeMappings.count()).toBe(mappingsBefore)
  })

  it('draft lists enables and unavailable per tournament', async () => {
    const draft = await draftOfficialImport(TEXT)
    const b = draft.tournaments.find((t) => t.id === B_ID)
    expect(b).toBeDefined()
    expect(b?.alreadyImported).toBe(false)
    expect(b?.enables).toEqual(expect.arrayContaining(['metaShare', 'playerCounts', 'matchupCells']))
    expect(b?.unavailable).toEqual(expect.arrayContaining(['officialRecords', 'pairingRecords']))
    expect(b?.enables).not.toContain('officialRecords')
    const a = draft.tournaments.find((t) => t.id === A_ID)
    expect(a?.enables).toEqual(expect.arrayContaining(['officialRecords', 'pairingRecords', 'decklists']))
    expect(a?.unavailable).toEqual(['playerCounts'])
    expect(draft.unresolvedArchetypes).toEqual(['Fictional Pile'])
  })

  it('draft flags tournaments already imported', async () => {
    await importOfficialDataset(parseOfficialDataset(TEXT), NOW)
    const draft = await draftOfficialImport(TEXT)
    expect(draft.tournaments.every((t) => t.alreadyImported)).toBe(true)
  })
})

describe('official import', () => {
  beforeEach(clearAll)

  it('import stores pinned official tournaments', async () => {
    const result = await importOfficialDataset(parseOfficialDataset(TEXT), NOW)
    expect(result.tournamentIds.sort()).toEqual([A_ID, B_ID])
    expect(result.importedAt).toBe(NOW)
    expect(result.sourceName).toBe('Sample Official Results')
    expect(result.document).toEqual(fixture)

    const stored = await metaDb.officialImports.get(result.id)
    expect(stored?.tournamentIds.sort()).toEqual([A_ID, B_ID])

    const tournaments = await metaDb.tournaments.toArray()
    expect(tournaments).toHaveLength(2)
    for (const t of tournaments) {
      expect(t.provider).toBe('manual-import')
      expect(t.classification).toEqual({ setting: 'in_person', official: 'yes', status: 'completed' })
      expect(t.pinned).toBe(true)
      expect(t.importId).toBe(result.id)
      expect(t.provenance).toMatchObject({
        provider: 'manual-import',
        importedAt: NOW,
        sourceName: 'Sample Official Results',
        sourceUrl: 'https://example.org/sample-results',
      })
    }
    const a = await metaDb.tournaments.get(A_ID)
    expect(a?.granularity).toEqual(['tournamentMetadata', 'standings', 'individualPairings', 'decklists'])
    expect(a?.organizerName).toBe('Sample Organizer')

    const pairings = await metaDb.pairings.where('tournamentId').equals(A_ID).toArray()
    const outcome = (phase: number, round: number, key: string) =>
      pairings.find((p) => p.id === `${A_ID}:${phase}:${round}:${key}`)?.outcome
    expect(pairings).toHaveLength(9)
    expect(outcome(1, 1, '1')).toBe('player1Win')
    expect(outcome(1, 2, '1')).toBe('player2Win')
    expect(outcome(1, 1, '3')).toBe('tie')
    expect(outcome(1, 1, '4')).toBe('doubleLoss')
    expect(outcome(1, 2, '3')).toBe('unknown')
    expect(outcome(1, 2, 'player-07')).toBe('bye')
    expect(pairings.every((p) => p.provenance.provider === 'manual-import')).toBe(true)

    const standings = await metaDb.standings.where('tournamentId').equals(A_ID).toArray()
    expect(standings).toHaveLength(8)
    const p08 = standings.find((s) => s.player === 'player-08')
    expect(p08?.dropRound).toBe(1)
    expect(p08?.archetype).toEqual({ provider: 'manual-import', externalId: 'fictional-pile', name: 'Fictional Pile', icons: [] })

    const decklists = await metaDb.decklists.where('tournamentId').equals(A_ID).toArray()
    expect(decklists.map((d) => d.player).sort()).toEqual(['player-01', 'player-02'])
    expect(decklists.find((d) => d.player === 'player-01')?.cards).toHaveLength(4)

    expect(await metaDb.aggregateMeta.where('tournamentId').equals(B_ID).count()).toBe(4)
    expect(await metaDb.aggregateMatchups.where('tournamentId').equals(B_ID).count()).toBe(2)
  })

  it('archetypes resolved by id or exact name, others stay unmapped', async () => {
    await importOfficialDataset(parseOfficialDataset(TEXT), NOW)
    expect((await db.archetypeMappings.get('manual-import:dragapult-ex'))?.archetypeId).toBe('dragapult-ex')
    expect((await db.archetypeMappings.get('manual-import:official-gardevoir'))?.archetypeId).toBe('gardevoir-ex')
    expect((await db.archetypeMappings.get('manual-import:charizard-ex'))?.archetypeId).toBe('charizard-ex')
    expect(await db.archetypeMappings.get('manual-import:fictional-pile')).toBeUndefined()
    expect(await db.archetypes.get('fictional-pile')).toBeUndefined()
    expect(await metaDb.externalArchetypes.get('manual-import:fictional-pile')).toBeDefined()
  })

  it('re-import without replace throws; with replace leaves one copy', async () => {
    const dataset = parseOfficialDataset(TEXT)
    await importOfficialDataset(dataset, NOW)
    await expect(importOfficialDataset(dataset, NOW)).rejects.toThrow(OfficialImportError)
    expect(await metaDb.officialImports.count()).toBe(1)

    await importOfficialDataset(dataset, '2026-11-30T12:00:00.000Z', { replace: true })
    expect(await metaDb.officialImports.count()).toBe(1)
    expect(await metaDb.tournaments.count()).toBe(2)
    expect(await metaDb.standings.count()).toBe(8)
    expect(await metaDb.pairings.count()).toBe(9)
    expect(await metaDb.decklists.count()).toBe(2)
    expect(await metaDb.aggregateMeta.count()).toBe(4)
    expect(await metaDb.aggregateMatchups.count()).toBe(2)
    expect((await metaDb.officialImports.toArray())[0].importedAt).toBe('2026-11-30T12:00:00.000Z')
  })

  it('delete removes only that import', async () => {
    const first = await importOfficialDataset(parseOfficialDataset(TEXT), NOW)
    const otherText = variant((d) => {
      d.source = { name: 'Other Official Results' }
    })
    const second = await importOfficialDataset(parseOfficialDataset(otherText), NOW)
    await metaDb.tournaments.add(lpTournament())

    await deleteOfficialImport(first.id)

    expect(await metaDb.officialImports.get(first.id)).toBeUndefined()
    expect(await metaDb.officialImports.get(second.id)).toBeDefined()
    expect(await metaDb.tournaments.get(A_ID)).toBeUndefined()
    expect(await metaDb.tournaments.get(B_ID)).toBeUndefined()
    expect(await metaDb.tournaments.count()).toBe(3)
    expect(await metaDb.standings.where('tournamentId').equals(A_ID).count()).toBe(0)
    expect(await metaDb.standings.count()).toBe(8)
    expect(await metaDb.aggregateMeta.count()).toBe(4)
  })

  it('archetype sync failing after the commit keeps the import and retries idempotently', async () => {
    vi.mocked(archetypeSync.syncArchetypes).mockRejectedValueOnce(new Error('personal db busy'))
    const result = await importOfficialDataset(parseOfficialDataset(TEXT), NOW)
    expect(result.archetypeSync).toBe('pending')
    expect(await metaDb.officialImports.count()).toBe(1)
    expect(await metaDb.tournaments.count()).toBe(2)
    expect(await db.archetypeMappings.get('manual-import:dragapult-ex')).toBeUndefined()

    await retryOfficialImportArchetypes('2026-11-30T12:00:00.000Z')
    expect((await db.archetypeMappings.get('manual-import:dragapult-ex'))?.archetypeId).toBe('dragapult-ex')
    expect((await db.archetypeMappings.get('manual-import:official-gardevoir'))?.archetypeId).toBe('gardevoir-ex')
    const seen = await metaDb.externalArchetypes.get('manual-import:fictional-pile')
    expect(seen?.firstSeenAt).toBe('2026-11-30T12:00:00.000Z')

    const mappings = await db.archetypeMappings.toArray()
    await retryOfficialImportArchetypes('2026-12-01T12:00:00.000Z')
    expect(await db.archetypeMappings.toArray()).toEqual(mappings)
    expect(await metaDb.externalArchetypes.get('manual-import:fictional-pile')).toEqual(seen)
  })

  it('a successful import reports archetype sync done', async () => {
    const result = await importOfficialDataset(parseOfficialDataset(TEXT), NOW)
    expect(result.archetypeSync).toBe('done')
  })

  it("clearProviderCache('limitless-play') leaves imports intact", async () => {
    await importOfficialDataset(parseOfficialDataset(TEXT), NOW)
    await metaDb.tournaments.add(lpTournament())
    expect(await clearProviderCache('limitless-play')).toBe(1)
    expect(await clearProviderCache('manual-import')).toBe(0)
    expect(await metaDb.officialImports.count()).toBe(1)
    expect(await metaDb.tournaments.count()).toBe(2)
    expect(await metaDb.standings.count()).toBe(8)
    expect(await metaDb.pairings.count()).toBe(9)
  })
})

describe('Limitless Labs', () => {
  it('Labs stub is not_configured with no capabilities', () => {
    expect(limitlessLabsProvider.id).toBe('limitless-labs')
    expect(limitlessLabsProvider.status()).toBe('not_configured')
    expect(Object.values(limitlessLabsProvider.capabilities).every((c) => c === false)).toBe(true)
    expect(limitlessLabsProvider.listTournaments).toBeUndefined()
  })
})
