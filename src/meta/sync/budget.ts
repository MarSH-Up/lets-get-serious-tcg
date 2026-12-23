import type { ProviderId } from '../../providers/types'
import { metaDb } from '../db'
import { BUDGET_WINDOW_MS, MIN_REQUEST_SPACING_MS, REQUEST_BUDGET } from '../limits'
import type { RateBudgetState } from '../types'

/**
 * Conservative persisted request budget (spec 6.6). Response headers are not
 * readable cross-origin, so the budget is counted locally and stored in
 * `lgs-meta`: reloads and cache clears never reset it. Every read-modify-write
 * runs in one rw transaction on `rateBudget`, which IndexedDB serializes
 * across tabs.
 */

export interface BudgetStatus {
  used: number
  limit: number
  windowMs: number
  pausedUntil: number | null
  nextFreeAt: number
  lastSuccessAt: string | null
}

export type AcquireResult = { ok: true } | { ok: false; retryAt: number }

function emptyState(provider: ProviderId): RateBudgetState {
  return { id: provider, requests: [], pausedUntil: null, lastSuccessAt: null, last429At: null }
}

async function readState(provider: ProviderId): Promise<RateBudgetState> {
  return (await metaDb.rateBudget.get(provider)) ?? emptyState(provider)
}

/** Timestamps still inside the rolling window, oldest first. */
function inWindow(requests: number[], now: number): number[] {
  return requests.filter(t => t > now - BUDGET_WINDOW_MS).sort((a, b) => a - b)
}

/** Earliest time a request can be granted given the state, or `now` if one can be granted right away. */
function nextFreeAt(requests: number[], pausedUntil: number | null, now: number): number {
  let at = now
  if (pausedUntil !== null && pausedUntil > at) at = pausedUntil
  const last = requests[requests.length - 1]
  if (last !== undefined) at = Math.max(at, last + MIN_REQUEST_SPACING_MS)
  if (requests.length >= REQUEST_BUDGET) {
    at = Math.max(at, requests[requests.length - REQUEST_BUDGET] + BUDGET_WINDOW_MS)
  }
  return at
}

/** Grants one request slot and records it, or says when to retry. */
export async function acquireRequest(provider: ProviderId, now: number): Promise<AcquireResult> {
  return metaDb.transaction('rw', metaDb.rateBudget, async () => {
    const state = await readState(provider)
    const requests = inWindow(state.requests, now)
    const retryAt = nextFreeAt(requests, state.pausedUntil, now)
    if (retryAt > now) {
      await metaDb.rateBudget.put({ ...state, requests })
      return { ok: false, retryAt }
    }
    await metaDb.rateBudget.put({ ...state, requests: [...requests, now] })
    return { ok: true }
  })
}

/**
 * Blocks every acquisition until `until` (a 429 pauses for a full window).
 * A shorter pause never cuts an existing longer one. `at` is when the 429 was
 * seen, stored as `last429At`.
 */
export async function pauseProvider(provider: ProviderId, until: number, at: number = Date.now()): Promise<void> {
  await metaDb.transaction('rw', metaDb.rateBudget, async () => {
    const state = await readState(provider)
    const pausedUntil = Math.max(state.pausedUntil ?? until, until)
    await metaDb.rateBudget.put({ ...state, pausedUntil, last429At: at })
  })
}

export async function recordSuccess(provider: ProviderId, at: string): Promise<void> {
  await metaDb.transaction('rw', metaDb.rateBudget, async () => {
    const state = await readState(provider)
    await metaDb.rateBudget.put({ ...state, lastSuccessAt: at })
  })
}

export async function budgetStatus(provider: ProviderId, now: number): Promise<BudgetStatus> {
  const state = await readState(provider)
  const requests = inWindow(state.requests, now)
  const pausedUntil = state.pausedUntil !== null && state.pausedUntil > now ? state.pausedUntil : null
  return {
    used: requests.length,
    limit: REQUEST_BUDGET,
    windowMs: BUDGET_WINDOW_MS,
    pausedUntil,
    nextFreeAt: nextFreeAt(requests, pausedUntil, now),
    lastSuccessAt: state.lastSuccessAt,
  }
}

/** Estimated time to run `pendingRequests` requests under the budget. */
export function etaMs(pendingRequests: number, s: BudgetStatus, now: number): number {
  if (pendingRequests <= 0) return 0
  const pause = Math.max(0, (s.pausedUntil ?? 0) - now)
  const free = pause > 0 ? s.limit : Math.max(0, s.limit - s.used)
  if (pendingRequests <= free) return pause + pendingRequests * MIN_REQUEST_SPACING_MS
  return pause + Math.ceil((pendingRequests - free) / s.limit) * s.windowMs
}

export function formatEta(ms: number): string {
  if (ms <= 0) return 'now'
  if (ms < 60_000) return 'under 1 min'
  const minutes = Math.round(ms / 60_000)
  if (minutes < 60) return `~${minutes} min`
  return `~${Math.floor(minutes / 60)} h ${minutes % 60} min`
}
