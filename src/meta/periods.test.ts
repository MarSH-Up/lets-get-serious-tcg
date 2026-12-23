import { describe, it, expect, beforeEach } from 'vitest'
import 'fake-indexeddb/auto'
import { db } from '../db/database'
import type { CompetitivePeriod, TournamentPeriodOverride } from '../types'
import { COMPETITIVE_PERIOD_SEED } from '../data/competitivePeriodSeed'
import {
  currentPeriod,
  ensurePeriodSeed,
  resolvePeriod,
  savePeriod,
  setPeriodOverride,
} from './periods'

const NOW = '2026-11-29T12:00:00.000Z'

function period(overrides: Partial<CompetitivePeriod> = {}): CompetitivePeriod {
  return {
    id: 'p1',
    name: 'Test period',
    format: 'STANDARD',
    platform: 'any',
    effectiveFrom: '2026-01-01',
    legalExpansions: [],
    regulationMarks: ['H'],
    source: 'bundled',
    verification: 'verified',
    version: 1,
    ...overrides,
  }
}

const online = (id: string, date: string) => ({ id, date, setting: 'online' as const })

beforeEach(async () => {
  await db.competitivePeriods.clear()
  await db.tournamentPeriodOverrides.clear()
})

describe('ensurePeriodSeed', () => {
  it('inserts, upgrades older bundled rows, never touches user rows', async () => {
    const [first, second] = COMPETITIVE_PERIOD_SEED
    await db.competitivePeriods.put({ ...first, name: 'Old name', version: 0 })
    await db.competitivePeriods.put({ ...second, name: 'My edit', source: 'user', version: 0 })
    await db.competitivePeriods.put(period({ id: 'custom', source: 'user' }))

    await ensurePeriodSeed()

    const rows = await db.competitivePeriods.toArray()
    expect(rows).toHaveLength(3)
    expect(rows.find(r => r.id === first.id)).toEqual(first)
    expect(rows.find(r => r.id === second.id)).toMatchObject({ name: 'My edit', source: 'user', version: 0 })

    await db.competitivePeriods.clear()
    await ensurePeriodSeed()
    expect(await db.competitivePeriods.toArray()).toHaveLength(COMPETITIVE_PERIOD_SEED.length)
  })

  it('does not downgrade a bundled row that already has the same version', async () => {
    const [first] = COMPETITIVE_PERIOD_SEED
    await db.competitivePeriods.put({ ...first, name: 'Same version, kept' })
    await ensurePeriodSeed()
    expect((await db.competitivePeriods.get(first.id))?.name).toBe('Same version, kept')
  })
})

describe('resolvePeriod', () => {
  const verified = period({ id: 'v', effectiveFrom: '2026-04-10' })
  const unverified = period({ id: 'u', effectiveFrom: '2026-04-10', verification: 'unverified' })

  it('an override wins and is verified', () => {
    const override: TournamentPeriodOverride = {
      id: 't1', tournamentId: 't1', periodId: 'other', createdAt: NOW, updatedAt: NOW,
    }
    expect(resolvePeriod(online('t1', '2026-11-01T10:00:00Z'), [verified], [override])).toEqual({
      periodId: 'other',
      confidence: 'verified',
    })
  })

  it('a verified period resolves verified', () => {
    expect(resolvePeriod(online('t1', '2026-11-01T10:00:00Z'), [verified], [])).toEqual({
      periodId: 'v',
      confidence: 'verified',
    })
  })

  it('an unverified period resolves inferred', () => {
    expect(resolvePeriod(online('t1', '2026-11-01T10:00:00Z'), [unverified], [])).toEqual({
      periodId: 'u',
      confidence: 'inferred',
    })
  })

  it('a date before every period is unknown', () => {
    expect(resolvePeriod(online('t1', '2026-01-01T10:00:00Z'), [verified, unverified], [])).toEqual({
      periodId: null,
      confidence: 'unknown',
    })
  })

  it('uses the UTC day and both inclusive bounds', () => {
    const bounded = period({ id: 'b', effectiveFrom: '2026-04-10', effectiveTo: '2026-04-20' })
    expect(resolvePeriod(online('a', '2026-04-20T23:59:59Z'), [bounded], []).periodId).toBe('b')
    expect(resolvePeriod(online('b', '2026-04-21T00:00:00Z'), [bounded], []).periodId).toBeNull()
    expect(resolvePeriod(online('c', '2026-04-10T00:00:00Z'), [bounded], []).periodId).toBe('b')
  })

  it('latest effectiveFrom wins among covering periods', () => {
    const older = period({ id: 'older', effectiveFrom: '2026-01-01' })
    const newer = period({ id: 'newer', effectiveFrom: '2026-06-01' })
    expect(resolvePeriod(online('t', '2026-11-01T10:00:00Z'), [older, newer], []).periodId).toBe('newer')
  })

  it('a live period does not cover an in-person event', () => {
    const live = period({ id: 'live', platform: 'live' })
    expect(
      resolvePeriod({ id: 't', date: '2026-11-01T10:00:00Z', setting: 'in_person' }, [live], []),
    ).toEqual({ periodId: null, confidence: 'unknown' })
    expect(resolvePeriod(online('t', '2026-11-01T10:00:00Z'), [live], []).periodId).toBe('live')
  })

  it('an unknown setting inside a verified live period is inferred', () => {
    const live = period({ id: 'live', platform: 'live' })
    expect(
      resolvePeriod({ id: 't', date: '2026-11-01T10:00:00Z', setting: 'unknown' }, [live], []),
    ).toEqual({ periodId: 'live', confidence: 'inferred' })
  })
})

describe('currentPeriod', () => {
  it('resolves the seed to Standard (H, I, J) on 2026-11-29', () => {
    expect(currentPeriod(COMPETITIVE_PERIOD_SEED, '2026-11-29')?.id).toBe('standard-2026-hij')
  })

  it('prefers a platform any period over a more recent platform specific one', () => {
    const any = period({ id: 'any', effectiveFrom: '2026-01-01' })
    const live = period({ id: 'live', platform: 'live', effectiveFrom: '2026-06-01' })
    expect(currentPeriod([live, any], '2026-11-29')?.id).toBe('any')
  })

  it('falls back to a platform specific period, or null when none covers today', () => {
    const live = period({ id: 'live', platform: 'live' })
    expect(currentPeriod([live], '2026-11-29')?.id).toBe('live')
    expect(currentPeriod([live], '2025-01-01')).toBeNull()
  })
})

describe('savePeriod', () => {
  const input = {
    name: 'Mine',
    format: 'STANDARD',
    platform: 'any' as const,
    effectiveFrom: '2026-06-01',
    legalExpansions: [],
    regulationMarks: ['H'],
    verification: 'unverified' as const,
  }

  it('creates a user period at version 1, then bumps the version on edit', async () => {
    const created = await savePeriod(input)
    expect(created).toMatchObject({ source: 'user', version: 1 })
    expect(created.id).toMatch(/[0-9a-f-]{36}/)

    const edited = await savePeriod({ ...input, id: created.id, name: 'Renamed' })
    expect(edited).toMatchObject({ id: created.id, name: 'Renamed', version: 2, source: 'user' })
    expect(await db.competitivePeriods.count()).toBe(1)
  })

  it('editing a bundled period turns it into a user period that the seed no longer overwrites', async () => {
    await ensurePeriodSeed()
    const [first] = COMPETITIVE_PERIOD_SEED
    await savePeriod({ ...input, id: first.id, name: 'Verified by me', verification: 'verified' })
    await ensurePeriodSeed()
    expect(await db.competitivePeriods.get(first.id)).toMatchObject({
      name: 'Verified by me',
      source: 'user',
      version: 2,
    })
  })

  it('throws when effectiveTo is before effectiveFrom and writes nothing', async () => {
    await expect(savePeriod({ ...input, effectiveTo: '2026-05-31' })).rejects.toThrow()
    expect(await db.competitivePeriods.count()).toBe(0)
  })
})

describe('setPeriodOverride', () => {
  it('creates an override keyed by tournament id, keeps createdAt on change, and null removes it', async () => {
    await setPeriodOverride('t1', 'p1', NOW)
    await setPeriodOverride('t1', 'p2', '2026-11-30T00:00:00.000Z')
    expect(await db.tournamentPeriodOverrides.get('t1')).toEqual({
      id: 't1',
      tournamentId: 't1',
      periodId: 'p2',
      createdAt: NOW,
      updatedAt: '2026-11-30T00:00:00.000Z',
    })

    await setPeriodOverride('t1', null, NOW)
    expect(await db.tournamentPeriodOverrides.count()).toBe(0)
  })
})
