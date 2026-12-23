import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'
import { COMPETITIVE_PERIOD_SEED } from '../data/competitivePeriodSeed'
import type { CompetitivePeriod, PeriodPlatform, TournamentPeriodOverride } from '../types'
import type { TournamentClassification } from '../providers/types'
import type { PeriodResolution } from './types'

type Setting = TournamentClassification['setting']

/**
 * Inserts missing bundled periods and replaces bundled rows that carry a lower
 * version. Rows with source 'user' (including an edited bundled period) are
 * never touched. Runs in one transaction so concurrent tabs converge.
 */
export async function ensurePeriodSeed(): Promise<void> {
  await db.transaction('rw', db.competitivePeriods, async () => {
    for (const seed of COMPETITIVE_PERIOD_SEED) {
      const existing = await db.competitivePeriods.get(seed.id)
      if (!existing) await db.competitivePeriods.add(seed)
      else if (existing.source === 'bundled' && existing.version < seed.version) {
        await db.competitivePeriods.put(seed)
      }
    }
  })
}

function utcDay(date: string): string | null {
  const ms = new Date(date).getTime()
  return Number.isNaN(ms) ? null : new Date(ms).toISOString().slice(0, 10)
}

function covers(period: CompetitivePeriod, day: string): boolean {
  return period.effectiveFrom <= day && (period.effectiveTo === undefined || day <= period.effectiveTo)
}

function platformFits(platform: PeriodPlatform, setting: Setting): boolean {
  if (platform === 'any' || setting === 'unknown') return true
  return platform === (setting === 'online' ? 'live' : 'in_person')
}

function latestFirst(a: CompetitivePeriod, b: CompetitivePeriod): number {
  return b.effectiveFrom.localeCompare(a.effectiveFrom)
}

/**
 * Override → verified. Otherwise the covering period (UTC day of the start,
 * platform that fits) with the latest start wins: verified → 'verified',
 * unverified → 'inferred'. An unknown setting never reaches 'verified'.
 */
export function resolvePeriod(
  t: { id: string; date: string; setting: Setting },
  periods: CompetitivePeriod[],
  overrides: TournamentPeriodOverride[],
): PeriodResolution {
  const override = overrides.find(o => o.tournamentId === t.id)
  if (override) return { periodId: override.periodId, confidence: 'verified' }

  const day = utcDay(t.date)
  if (day === null) return { periodId: null, confidence: 'unknown' }

  const match = periods
    .filter(p => covers(p, day) && platformFits(p.platform, t.setting))
    .sort(latestFirst)[0]
  if (!match) return { periodId: null, confidence: 'unknown' }

  const verified = match.verification === 'verified' && t.setting !== 'unknown'
  return { periodId: match.id, confidence: verified ? 'verified' : 'inferred' }
}

/** The period covering `today` (YYYY-MM-DD): platform 'any' first, then the latest start. */
export function currentPeriod(periods: CompetitivePeriod[], today: string): CompetitivePeriod | null {
  const covering = periods.filter(p => covers(p, today)).sort(latestFirst)
  return covering.find(p => p.platform === 'any') ?? covering[0] ?? null
}

type PeriodInput = Omit<CompetitivePeriod, 'id' | 'source' | 'version'> & { id?: string }

/** Saves a user period: new → uuid, version 1; edit → version + 1. Editing a bundled row makes it a user row. */
export async function savePeriod(input: PeriodInput): Promise<CompetitivePeriod> {
  if (input.effectiveTo !== undefined && input.effectiveTo < input.effectiveFrom) {
    throw new Error('A period cannot end before it starts')
  }
  const { id: givenId, ...fields } = input
  return db.transaction('rw', db.competitivePeriods, async () => {
    const existing = givenId ? await db.competitivePeriods.get(givenId) : undefined
    const period: CompetitivePeriod = {
      ...fields,
      id: givenId ?? crypto.randomUUID(),
      source: 'user',
      version: existing ? existing.version + 1 : 1,
    }
    await db.competitivePeriods.put(period)
    return period
  })
}

/** Pins a tournament to a period by hand; null removes the override. The override id is the tournament id. */
export async function setPeriodOverride(tournamentId: string, periodId: string | null, now: string): Promise<void> {
  if (periodId === null) {
    await db.tournamentPeriodOverrides.delete(tournamentId)
    return
  }
  await db.transaction('rw', db.tournamentPeriodOverrides, async () => {
    const existing = await db.tournamentPeriodOverrides.get(tournamentId)
    await db.tournamentPeriodOverrides.put({
      id: tournamentId,
      tournamentId,
      periodId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    })
  })
}

export function useCompetitivePeriods(): {
  periods: CompetitivePeriod[]
  overrides: TournamentPeriodOverride[]
  loading: boolean
} {
  const periods = useLiveQuery(() => db.competitivePeriods.toArray(), [])
  const overrides = useLiveQuery(() => db.tournamentPeriodOverrides.toArray(), [])
  return {
    periods: periods ?? [],
    overrides: overrides ?? [],
    loading: periods === undefined || overrides === undefined,
  }
}
