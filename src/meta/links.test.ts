// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import 'fake-indexeddb/auto'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { db } from '../db/database'
import { metaDb } from './db'
import type { MetaTournament } from './types'
import type { ProviderId } from '../providers/types'
import fixture from './__fixtures__/official-dataset.v1.json'
import { parseOfficialDataset } from './officialImport/schema'
import { draftOfficialImport, importOfficialDataset } from './officialImport/importer'
import { linkId, setLinkStatus, suggestLinks, useTournamentLinks } from './links'

const NOW = '2026-11-29T12:00:00.000Z'
const A_ID = 'manual-import:sample-official-results:sample-regional-a'

function tournament(provider: ProviderId, externalId: string, overrides: Partial<MetaTournament> = {}): MetaTournament {
  return {
    id: `${provider}:${externalId}`,
    provider,
    externalId,
    name: 'Sample Regional A',
    date: '2026-11-21',
    format: 'STANDARD',
    players: 8,
    organizerId: null,
    organizerName: null,
    country: null,
    city: null,
    platform: null,
    classification: { setting: 'in_person', official: 'unknown', status: 'completed' },
    phases: null,
    hasDecklists: null,
    multideck: null,
    granularity: ['tournamentMetadata'],
    importId: null,
    pinned: false,
    provenance: { provider, externalId, fetchedAt: NOW, sourceUrl: null, sourceName: 'Test' },
    discoveredAt: NOW,
    updatedAt: NOW,
    ...overrides,
  }
}

const imported = tournament('manual-import', 'sample-official-results:sample-regional-a', {
  organizerName: 'Sample Organizer',
  city: 'Sample City',
})

beforeEach(async () => {
  await Promise.all(metaDb.tables.map((t) => t.clear()))
  await db.archetypeMappings.clear()
})
afterEach(cleanup)

describe('link suggestions', () => {
  it('same day, same name, other provider → suggested', () => {
    const lp = tournament('limitless-play', 'x1', { date: '2026-11-21T15:00:00.000Z' })
    const [suggestion, ...rest] = suggestLinks(imported, [lp])
    expect(rest).toEqual([])
    expect(suggestion.reasons).toEqual(['date', 'name'])
    expect(suggestion.score).toBeCloseTo(0.9)
    expect([suggestion.a, suggestion.b].sort()).toEqual([imported.id, lp.id].sort())
  })

  it('adds the organizer or city bonus and accepts one day apart', () => {
    const lp = tournament('limitless-play', 'x2', {
      date: '2026-11-22T01:00:00.000Z',
      name: 'Sample Regional A Day 2',
      city: 'sample city',
    })
    const [suggestion] = suggestLinks(imported, [lp])
    expect(suggestion.reasons).toEqual(['date', 'name', 'city'])
    // 3 shared tokens of 5 → jaccard 0.6
    expect(suggestion.score).toBeCloseTo(0.5 + 0.4 * 0.6 + 0.1)
  })

  it('3 days apart → none', () => {
    const lp = tournament('limitless-play', 'x3', { date: '2026-11-24T15:00:00.000Z' })
    expect(suggestLinks(imported, [lp])).toEqual([])
  })

  it('same provider → none', () => {
    const other = tournament('manual-import', 'other:sample-regional-a')
    expect(suggestLinks(imported, [other, imported])).toEqual([])
  })

  it('different names → none', () => {
    const lp = tournament('limitless-play', 'x4', { name: 'Fictional Online Cup' })
    expect(suggestLinks(imported, [lp])).toEqual([])
  })
})

describe('stored links', () => {
  it('import stores a suggested link to a matching provider tournament', async () => {
    const lp = tournament('limitless-play', 'x1', { date: '2026-11-21T15:00:00.000Z' })
    await metaDb.tournaments.add(lp)
    const draft = await draftOfficialImport(JSON.stringify(fixture))
    expect(draft.tournaments.find((t) => t.id === A_ID)?.suggestedLinks).toHaveLength(1)
    expect(await metaDb.tournamentLinks.count()).toBe(0)

    await importOfficialDataset(parseOfficialDataset(JSON.stringify(fixture)), NOW)
    const link = await metaDb.tournamentLinks.get(linkId(A_ID, lp.id))
    expect(link?.status).toBe('suggested')
    expect(link?.score).toBeCloseTo(0.9)
  })

  it('rejected link not re-suggested', async () => {
    const lp = tournament('limitless-play', 'x1', { date: '2026-11-21T15:00:00.000Z' })
    await metaDb.tournaments.add(lp)
    await setLinkStatus(A_ID, lp.id, 'rejected', NOW)

    const draft = await draftOfficialImport(JSON.stringify(fixture))
    expect(draft.tournaments.find((t) => t.id === A_ID)?.suggestedLinks).toEqual([])

    await importOfficialDataset(parseOfficialDataset(JSON.stringify(fixture)), NOW)
    expect((await metaDb.tournamentLinks.get(linkId(A_ID, lp.id)))?.status).toBe('rejected')
  })

  it('confirm sets status confirmed', async () => {
    const lp = tournament('limitless-play', 'x1', { date: '2026-11-21T15:00:00.000Z' })
    await metaDb.tournaments.add(lp)
    await importOfficialDataset(parseOfficialDataset(JSON.stringify(fixture)), NOW)

    const later = '2026-11-30T12:00:00.000Z'
    const link = await setLinkStatus(lp.id, A_ID, 'confirmed', later)
    expect(link.id).toBe(linkId(A_ID, lp.id))
    expect([link.a, link.b]).toEqual([A_ID, lp.id].sort())
    expect(link.status).toBe('confirmed')
    expect(link.createdAt).toBe(NOW)
    expect(link.updatedAt).toBe(later)
    expect(link.score).toBeCloseTo(0.9)
    expect(await metaDb.tournamentLinks.where('status').equals('confirmed').count()).toBe(1)
  })

  it('replace keeps the links of tournaments it imports again', async () => {
    const lp = tournament('limitless-play', 'x1', { date: '2026-11-21T15:00:00.000Z' })
    await metaDb.tournaments.add(lp)
    const dataset = parseOfficialDataset(JSON.stringify(fixture))
    await importOfficialDataset(dataset, NOW)
    await setLinkStatus(A_ID, lp.id, 'confirmed', NOW)
    await importOfficialDataset(dataset, NOW, { replace: true })
    expect((await metaDb.tournamentLinks.get(linkId(A_ID, lp.id)))?.status).toBe('confirmed')
  })

  it('useTournamentLinks lists the links of a tournament live', async () => {
    const { result } = renderHook(() => useTournamentLinks(A_ID))
    await waitFor(() => expect(result.current).toEqual([]))
    await setLinkStatus(A_ID, 'limitless-play:x1', 'confirmed', NOW)
    await waitFor(() => expect(result.current?.map((l) => l.status)).toEqual(['confirmed']))
  })
})
