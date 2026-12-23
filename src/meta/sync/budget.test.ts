import { describe, it, expect, beforeEach } from 'vitest'
import 'fake-indexeddb/auto'
import { MetaDB, metaDb } from '../db'
import { BUDGET_WINDOW_MS, MIN_REQUEST_SPACING_MS, REQUEST_BUDGET } from '../limits'
import {
  acquireRequest,
  budgetStatus,
  etaMs,
  formatEta,
  pauseProvider,
  recordSuccess,
  type BudgetStatus,
} from './budget'

const P = 'limitless-play' as const
const T0 = 1_800_000_000_000

async function grant(times: number[]): Promise<void> {
  for (const t of times) {
    expect(await acquireRequest(P, t)).toEqual({ ok: true })
  }
}

function spaced(count: number, from = T0): number[] {
  return Array.from({ length: count }, (_, i) => from + i * MIN_REQUEST_SPACING_MS)
}

describe('request budget', () => {
  beforeEach(async () => {
    await metaDb.open()
    await metaDb.rateBudget.clear()
  })

  it('allows 40 requests per rolling window', async () => {
    const times = spaced(REQUEST_BUDGET)
    await grant(times)
    const next = times[times.length - 1] + MIN_REQUEST_SPACING_MS
    expect(await acquireRequest(P, next)).toEqual({ ok: false, retryAt: T0 + 300_000 })
    expect(await acquireRequest(P, T0 + BUDGET_WINDOW_MS)).toEqual({ ok: true })
  })

  it('enforces 1 s spacing', async () => {
    await grant([T0])
    expect(await acquireRequest(P, T0 + 999)).toEqual({ ok: false, retryAt: T0 + 1_000 })
    expect(await acquireRequest(P, T0 + 1_000)).toEqual({ ok: true })
    expect((await budgetStatus(P, T0 + 1_000)).used).toBe(2)
  })

  it('pause blocks every acquisition until pausedUntil', async () => {
    const until = T0 + BUDGET_WINDOW_MS
    await pauseProvider(P, until, T0)
    expect(await acquireRequest(P, T0)).toEqual({ ok: false, retryAt: until })
    expect(await acquireRequest(P, until - 1)).toEqual({ ok: false, retryAt: until })
    expect(await acquireRequest(P, until)).toEqual({ ok: true })
    const row = await metaDb.rateBudget.get(P)
    expect(row?.last429At).toBe(T0)
  })

  it('a shorter pause never cuts a longer one', async () => {
    await pauseProvider(P, T0 + 10_000, T0)
    await pauseProvider(P, T0 + 5_000, T0 + 1)
    expect((await budgetStatus(P, T0)).pausedUntil).toBe(T0 + 10_000)
  })

  it('budget persists across a reopened database', async () => {
    await grant(spaced(3))
    await recordSuccess(P, '2026-11-29T12:00:00.000Z')
    const now = T0 + 3_000
    const before = await budgetStatus(P, now)
    expect(before.used).toBe(3)

    metaDb.close()
    const reopened = new MetaDB()
    const row = await reopened.rateBudget.get(P)
    expect(row?.requests).toHaveLength(3)
    reopened.close()

    await metaDb.open()
    const after = await budgetStatus(P, now)
    expect(after.used).toBe(before.used)
    expect(after.lastSuccessAt).toBe('2026-11-29T12:00:00.000Z')
  })

  it('concurrent acquisitions at the last slot grant exactly one', async () => {
    await grant(spaced(REQUEST_BUDGET - 1))
    const now = T0 + (REQUEST_BUDGET - 1) * MIN_REQUEST_SPACING_MS
    expect((await budgetStatus(P, now)).used).toBe(REQUEST_BUDGET - 1)
    const results = await Promise.all([acquireRequest(P, now), acquireRequest(P, now)])
    expect(results.filter(r => r.ok)).toHaveLength(1)
    expect((await budgetStatus(P, now)).used).toBe(REQUEST_BUDGET)
  })

  it('budgetStatus reports nextFreeAt', async () => {
    expect((await budgetStatus(P, T0)).nextFreeAt).toBe(T0)
    const times = spaced(REQUEST_BUDGET)
    await grant(times)
    const now = times[times.length - 1] + 5_000
    const s = await budgetStatus(P, now)
    expect(s).toMatchObject({ used: 40, limit: 40, windowMs: 300_000, pausedUntil: null, lastSuccessAt: null })
    expect(s.nextFreeAt).toBe(T0 + BUDGET_WINDOW_MS)
  })
})

describe('etaMs', () => {
  const now = T0
  const status = (overrides: Partial<BudgetStatus> = {}): BudgetStatus => ({
    used: 0,
    limit: 40,
    windowMs: 300_000,
    pausedUntil: null,
    nextFreeAt: now,
    lastSuccessAt: null,
    ...overrides,
  })

  it('estimates from the free slots, the window and the pause', () => {
    expect(etaMs(0, status(), now)).toBe(0)
    expect(etaMs(10, status({ used: 0 }), now)).toBe(10_000)
    expect(etaMs(80, status({ used: 40 }), now)).toBe(600_000)
    expect(etaMs(10, status({ pausedUntil: now + 120_000 }), now)).toBe(130_000)
  })

  it('formats an ETA', () => {
    expect(formatEta(0)).toBe('now')
    expect(formatEta(30_000)).toBe('under 1 min')
    expect(formatEta(130_000)).toBe('~2 min')
    expect(formatEta(600_000)).toBe('~10 min')
    expect(formatEta(5_400_000)).toBe('~1 h 30 min')
  })
})
