import { describe, expect, it } from 'vitest'
import type { DatasetGranularity, ProviderId } from '../../providers/types'
import type { MetaTournament, SyncEndpoint, SyncJob } from '../types'
import { etaMs, type BudgetStatus } from './budget'
import { jobId, type JobSpec } from './jobs'
import { downloadEstimate, planAutomatic, planRefresh, planRevalidation, planSelection } from './planner'

const NOW = new Date('2026-11-29T12:00:00.000Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR

function tournament(
  externalId: string,
  ageMs: number,
  players: number | null,
  overrides: Partial<MetaTournament> = {},
): MetaTournament {
  const provider: ProviderId = overrides.provider ?? 'limitless-play'
  return {
    id: `${provider}:${externalId}`,
    provider,
    externalId,
    name: `Fictional Cup ${externalId}`,
    date: new Date(NOW.getTime() - ageMs).toISOString(),
    format: 'STANDARD',
    players,
    organizerId: null,
    organizerName: null,
    country: null,
    city: null,
    platform: null,
    classification: { setting: 'unknown', official: 'unknown', status: 'unknown' },
    phases: null,
    hasDecklists: null,
    multideck: null,
    granularity: ['tournamentMetadata'],
    importId: null,
    pinned: false,
    provenance: { provider, externalId, sourceUrl: null, sourceName: 'Limitless Play' },
    discoveredAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...overrides,
  }
}

function doneJob(t: MetaTournament, endpoint: SyncEndpoint, fetchedAgoMs: number): SyncJob {
  const spec = { provider: t.provider, endpoint, tournamentId: t.id, page: null }
  return {
    ...spec,
    id: jobId(spec),
    windowFrom: null,
    runId: null,
    status: 'done',
    priority: 0,
    reason: 'manual',
    attempts: 0,
    leaseOwner: null,
    leaseUntil: null,
    nextAttemptAt: 0,
    lastError: null,
    fetchedAt: new Date(NOW.getTime() - fetchedAgoMs).toISOString(),
    createdAt: 0,
    updatedAt: 0,
  }
}

function summary(specs: JobSpec[]): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const s of specs) {
    const key = s.tournamentId ?? 'none'
    out[key] = [...(out[key] ?? []), `${s.endpoint}:${s.reason}`]
  }
  return out
}

describe('progressive download planner', () => {
  it('bands', () => {
    const ts = [
      tournament('a', 3 * DAY, 130),
      tournament('b', 3 * DAY, 70),
      tournament('c', 20 * DAY, 70),
      tournament('d', 20 * DAY, 40),
      tournament('e', 40 * DAY, 500),
      tournament('f', 3 * DAY, 500, { provider: 'manual-import' }),
    ]
    const specs = planAutomatic(ts, new Set(), NOW)
    expect(summary(specs)).toEqual({
      'limitless-play:a': ['standings:recent128', 'details:recent128', 'pairings:recent128'],
      'limitless-play:b': ['standings:recent64', 'details:recent64', 'pairings:recent64'],
      'limitless-play:c': ['standings:window', 'details:window', 'pairings:window'],
    })
    expect(specs.every(s => s.provider === 'limitless-play' && s.page === null)).toBe(true)
  })

  it('skips existing job ids', () => {
    const a = tournament('a', 3 * DAY, 130)
    const existing = new Set([jobId({ provider: 'limitless-play', endpoint: 'standings', tournamentId: a.id, page: null })])
    expect(summary(planAutomatic([a], existing, NOW))).toEqual({
      'limitless-play:a': ['details:recent128', 'pairings:recent128'],
    })
  })

  it('planSelection skips held endpoints', () => {
    const held: DatasetGranularity[] = ['tournamentMetadata', 'standings', 'decklists']
    const ts = [
      tournament('held', 40 * DAY, 20, { granularity: held, phases: [{ phase: 1, type: 'SWISS', rounds: 5, mode: 'BO1' }] }),
      tournament('none', 40 * DAY, 20),
      tournament('pairs', 40 * DAY, 20, { granularity: ['tournamentMetadata', 'individualPairings'] }),
      tournament('import', 3 * DAY, 500, { provider: 'manual-import' }),
    ]
    expect(summary(planSelection(ts, 'manual'))).toEqual({
      'limitless-play:held': ['pairings:manual'],
      'limitless-play:none': ['standings:manual', 'details:manual', 'pairings:manual'],
      'limitless-play:pairs': ['standings:manual', 'details:manual'],
    })
    expect(summary(planSelection([ts[1]], 'window'))['limitless-play:none']).toEqual([
      'standings:window',
      'details:window',
      'pairings:window',
    ])
  })

  it('planRefresh asks for every endpoint manually', () => {
    const t = tournament('done', 3 * DAY, 200, { granularity: ['tournamentMetadata', 'standings', 'individualPairings'] })
    expect(summary(planRefresh(t))).toEqual({
      'limitless-play:done': ['standings:manual', 'details:manual', 'pairings:manual'],
    })
    expect(planRefresh(tournament('x', DAY, 10, { provider: 'manual-import' }))).toEqual([])
  })

  it('planRevalidation', () => {
    const live = tournament('live', 2 * HOUR, 200)
    const completed = tournament('completed', 3 * DAY, 200)
    const fresh = tournament('fresh', 2 * HOUR, 200)
    const jobs = [
      doneJob(live, 'standings', 2 * HOUR),
      doneJob(completed, 'standings', 2 * HOUR),
      doneJob(fresh, 'standings', 10 * 60_000),
    ]
    expect(summary(planRevalidation([live, completed, fresh], jobs, NOW))).toEqual({
      'limitless-play:live': ['standings:revalidate', 'pairings:revalidate'],
    })
  })

  it('downloadEstimate', () => {
    const ts = ['a', 'b', 'c', 'd'].map(id => tournament(id, 10 * DAY, 100))
    const specs = planSelection(ts, 'manual')
    const budget: BudgetStatus = {
      used: 35,
      limit: 40,
      windowMs: 300_000,
      pausedUntil: null,
      nextFreeAt: NOW.getTime(),
      lastSuccessAt: null,
    }
    const estimate = downloadEstimate(specs, budget, NOW.getTime())
    expect(estimate).toEqual({ tournaments: 4, requests: 12, etaMs: etaMs(12, budget, NOW.getTime()) })
    expect(estimate.etaMs).toBeGreaterThan(0)
    expect(downloadEstimate([...specs, ...specs], budget, NOW.getTime()).requests).toBe(12)
  })
})
