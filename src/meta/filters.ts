import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { CompetitivePeriod } from '../types'
import type { TournamentClassification } from '../providers/types'
import type { MetaTournament, PeriodResolution, PhaseFilter } from './types'
import { tournamentStatus } from './status'

type Setting = TournamentClassification['setting']
type Status = TournamentClassification['status']
type BestOf = 'bo1' | 'bo3'

export type DatePreset = '7d' | '30d' | '90d' | 'season' | 'custom'
/** play = provider limitless-play; official = classification.official 'yes' (its own category). */
export type MetaSource = 'play' | 'official' | 'all'

export const MIN_PLAYER_PRESETS = [32, 64, 128, 256] as const

export interface MetaFilters {
  source: MetaSource
  datePreset: DatePreset
  from: string | null
  to: string | null
  period: 'current' | 'any' | string
  /** [] = all */
  settings: Setting[]
  /** Integer >= 0. */
  minPlayers: number
  /** [] = all */
  bestOf: BestOf[]
  phase: PhaseFilter
  /** [] = all */
  statuses: Status[]
  organizerId: string | null
  country: string | null
}

export const DEFAULT_FILTERS: MetaFilters = {
  source: 'play',
  datePreset: '30d',
  from: null,
  to: null,
  period: 'current',
  settings: [],
  minPlayers: 64,
  bestOf: [],
  phase: 'all',
  statuses: ['completed'],
  organizerId: null,
  country: null,
}

export const FILTERS_STORAGE_KEY = 'lgs.meta.filters.v1'

export const FILTER_PARAM = {
  source: 'src',
  datePreset: 'date',
  from: 'from',
  to: 'to',
  period: 'period',
  settings: 'setting',
  minPlayers: 'min',
  bestOf: 'bo',
  phase: 'phase',
  statuses: 'status',
  organizerId: 'org',
  country: 'country',
} as const

const SOURCES: readonly MetaSource[] = ['play', 'official', 'all']
const PRESETS: readonly DatePreset[] = ['7d', '30d', '90d', 'season', 'custom']
const SETTINGS: readonly Setting[] = ['online', 'in_person', 'unknown']
const BEST_OF: readonly BestOf[] = ['bo1', 'bo3']
const PHASES: readonly PhaseFilter[] = ['all', 'swiss', 'top_cut']
const STATUSES: readonly Status[] = ['live', 'completed', 'unknown']
const MAX_TEXT = 120

/* ---------- field validators: a value or undefined when invalid ---------- */

function oneOf<T extends string>(allowed: readonly T[], value: unknown): T | undefined {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : undefined
}

function listOf<T extends string>(allowed: readonly T[], value: unknown): T[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.map(v => oneOf(allowed, v))
  if (items.some(v => v === undefined)) return undefined
  return [...new Set(items as T[])]
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_TEXT ? value : undefined
}

function minPlayers(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}

function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const ms = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value
}

interface DateGroup {
  datePreset: DatePreset
  from: string | null
  to: string | null
}

function dateGroup(preset: unknown, from: unknown, to: unknown): DateGroup | undefined {
  const datePreset = oneOf(PRESETS, preset)
  if (!datePreset) return undefined
  if (datePreset !== 'custom') return { datePreset, from: null, to: null }
  if (!isDay(from) || !isDay(to) || from > to) return undefined
  return { datePreset, from, to }
}

/* ---------- parsing ---------- */

function parseStored(stored: string | null): Record<string, unknown> {
  if (!stored) return {}
  try {
    const value: unknown = JSON.parse(stored)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function listParam(params: URLSearchParams, key: string): string[] | undefined {
  const raw = params.get(key)
  if (raw === null) return undefined
  return raw === '' ? [] : raw.split(',')
}

function intParam(params: URLSearchParams, key: string): number | undefined {
  const raw = params.get(key)
  return raw !== null && /^\d{1,9}$/.test(raw) ? Number(raw) : undefined
}

function hasFilterParams(params: URLSearchParams): boolean {
  return Object.values(FILTER_PARAM).some(key => params.has(key))
}

/** The URL's raw values, shaped like the stored object so one validation path serves both. */
function rawFromParams(params: URLSearchParams): Record<string, unknown> {
  const P = FILTER_PARAM
  return {
    source: params.get(P.source) ?? undefined,
    datePreset: params.get(P.datePreset) ?? undefined,
    from: params.get(P.from) ?? undefined,
    to: params.get(P.to) ?? undefined,
    period: params.get(P.period) ?? undefined,
    settings: listParam(params, P.settings),
    minPlayers: intParam(params, P.minPlayers),
    bestOf: listParam(params, P.bestOf),
    phase: params.get(P.phase) ?? undefined,
    statuses: listParam(params, P.statuses),
    organizerId: params.get(P.organizerId) ?? undefined,
    country: params.get(P.country) ?? undefined,
  }
}

/**
 * The URL is authoritative whenever it carries any filter key: keys it lacks
 * mean the default, never the recipient's stored value, so a shared link
 * reproduces the same view. With no filter keys at all the stored value is used.
 * The date fields are one unit: a custom range needs a valid from <= to,
 * otherwise the whole unit falls back. Invalid fields fall back alone.
 */
export function parseFilters(params: URLSearchParams, stored: string | null): MetaFilters {
  const raw = hasFilterParams(params) ? rawFromParams(params) : parseStored(stored)
  const d = DEFAULT_FILTERS
  const date = dateGroup(raw.datePreset, raw.from, raw.to) ?? { datePreset: d.datePreset, from: d.from, to: d.to }

  return {
    source: oneOf(SOURCES, raw.source) ?? d.source,
    ...date,
    period: text(raw.period) ?? d.period,
    settings: listOf(SETTINGS, raw.settings) ?? d.settings,
    minPlayers: minPlayers(raw.minPlayers) ?? d.minPlayers,
    bestOf: listOf(BEST_OF, raw.bestOf) ?? d.bestOf,
    phase: oneOf(PHASES, raw.phase) ?? d.phase,
    statuses: listOf(STATUSES, raw.statuses) ?? d.statuses,
    organizerId: text(raw.organizerId) ?? d.organizerId,
    country: text(raw.country) ?? d.country,
  }
}

/** Only fields that differ from the defaults; arrays comma-joined (an emptied list is an empty value). */
export function filtersToParams(f: MetaFilters): URLSearchParams {
  const params = new URLSearchParams()
  const d = DEFAULT_FILTERS
  const P = FILTER_PARAM
  const sameList = (a: readonly string[], b: readonly string[]) => a.join(',') === b.join(',')

  if (f.source !== d.source) params.set(P.source, f.source)
  if (f.datePreset !== d.datePreset) params.set(P.datePreset, f.datePreset)
  if (f.datePreset === 'custom' && f.from && f.to) {
    params.set(P.from, f.from)
    params.set(P.to, f.to)
  }
  if (f.period !== d.period) params.set(P.period, f.period)
  if (!sameList(f.settings, d.settings)) params.set(P.settings, f.settings.join(','))
  if (f.minPlayers !== d.minPlayers) params.set(P.minPlayers, String(f.minPlayers))
  if (!sameList(f.bestOf, d.bestOf)) params.set(P.bestOf, f.bestOf.join(','))
  if (f.phase !== d.phase) params.set(P.phase, f.phase)
  if (!sameList(f.statuses, d.statuses)) params.set(P.statuses, f.statuses.join(','))
  if (f.organizerId !== d.organizerId && f.organizerId) params.set(P.organizerId, f.organizerId)
  if (f.country !== d.country && f.country) params.set(P.country, f.country)
  return params
}

/* ---------- date window ---------- */

function shiftDay(day: string, deltaDays: number): string {
  const ms = Date.parse(`${day}T00:00:00Z`) + deltaDays * 86_400_000
  return new Date(ms).toISOString().slice(0, 10)
}

const PRESET_DAYS = { '7d': 7, '30d': 30, '90d': 90 } as const

/** Inclusive window ending today (UTC day). 'season' starts at the current period, or is 90d without one. */
export function filterWindow(
  f: MetaFilters,
  today: string,
  current: CompetitivePeriod | null,
): { from: string; to: string } {
  const lastDays = (n: number) => ({ from: shiftDay(today, -(n - 1)), to: today })
  switch (f.datePreset) {
    case '7d':
    case '30d':
    case '90d':
      return lastDays(PRESET_DAYS[f.datePreset])
    case 'season':
      return current ? { from: current.effectiveFrom, to: today } : lastDays(90)
    case 'custom':
      return f.from && f.to ? { from: f.from, to: f.to } : lastDays(PRESET_DAYS['30d'])
  }
}

/* ---------- applying ---------- */

export interface FilterContext {
  now: Date
  window: { from: string; to: string }
  currentPeriodId: string | null
  periodOf: (t: MetaTournament) => PeriodResolution
}

export interface FilterResult {
  matching: MetaTournament[]
  awaitingDetails: MetaTournament[]
  excluded: number
}

function utcDay(date: string): string | null {
  const ms = new Date(date).getTime()
  return Number.isNaN(ms) ? null : new Date(ms).toISOString().slice(0, 10)
}

function passesPeriod(t: MetaTournament, f: MetaFilters, ctx: FilterContext): boolean {
  if (f.period === 'any') return true
  const target = f.period === 'current' ? ctx.currentPeriodId : f.period
  if (target === null) return true
  return ctx.periodOf(t).periodId === target
}

/** Filters that need the tournament's phases (or its setting) from the details download. */
function detailsNeeded(f: MetaFilters): boolean {
  return f.settings.length > 0 || f.bestOf.length > 0 || f.phase !== 'all'
}

function passesBasics(t: MetaTournament, f: MetaFilters, ctx: FilterContext): boolean {
  if (f.source === 'play' && t.provider !== 'limitless-play') return false
  if (f.source === 'official' && t.classification.official !== 'yes') return false

  const day = utcDay(t.date)
  if (day === null || day < ctx.window.from || day > ctx.window.to) return false
  if (!passesPeriod(t, f, ctx)) return false
  if (f.minPlayers > 0 && (t.players === null || t.players < f.minPlayers)) return false
  if (f.statuses.length > 0 && !f.statuses.includes(tournamentStatus(t, ctx.now))) return false
  if (f.organizerId !== null && t.organizerId !== f.organizerId) return false
  if (f.country !== null && t.country !== f.country) return false
  return true
}

function passesDetails(t: MetaTournament, f: MetaFilters): boolean {
  if (f.settings.length > 0 && !f.settings.includes(t.classification.setting)) return false
  const phases = t.phases ?? []
  if (f.bestOf.length > 0 && !phases.some(p => (f.bestOf as string[]).includes(p.mode.toLowerCase()))) return false
  if (f.phase === 'top_cut' && !phases.some(p => p.type.toUpperCase() !== 'SWISS')) return false
  return true
}

/**
 * Splits tournaments into matching, awaiting details and excluded. A play
 * tournament without downloaded details that passes every other filter while a
 * detail-dependent filter is active is "awaiting", never silently in or out.
 * Phase 'swiss' / 'all' do not restrict tournaments (they restrict pairings).
 */
export function applyFilters(ts: MetaTournament[], f: MetaFilters, ctx: FilterContext): FilterResult {
  const matching: MetaTournament[] = []
  const awaitingDetails: MetaTournament[] = []
  let excluded = 0
  const needsDetails = detailsNeeded(f)

  for (const t of ts) {
    if (!passesBasics(t, f, ctx)) excluded += 1
    else if (needsDetails && t.provider === 'limitless-play' && t.phases === null) awaitingDetails.push(t)
    else if (passesDetails(t, f)) matching.push(t)
    else excluded += 1
  }
  return { matching, awaitingDetails, excluded }
}

/* ---------- hook ---------- */

function readStored(): string | null {
  try {
    return localStorage.getItem(FILTERS_STORAGE_KEY)
  } catch {
    return null
  }
}

function writeStored(filters: MetaFilters | null): void {
  try {
    if (filters) localStorage.setItem(FILTERS_STORAGE_KEY, JSON.stringify(filters))
    else localStorage.removeItem(FILTERS_STORAGE_KEY)
  } catch {
    // Storage can be blocked or full: the URL still carries the filters.
  }
}

function withFilterParams(current: URLSearchParams, filters: MetaFilters): URLSearchParams {
  const next = new URLSearchParams(current)
  for (const key of Object.values(FILTER_PARAM)) next.delete(key)
  filtersToParams(filters).forEach((value, key) => next.set(key, value))
  return next
}

interface Resolved {
  search: string
  filters: MetaFilters
}

/**
 * Filters mirrored to the URL (replace) and localStorage. Changing them never
 * touches stored data. The resolved filters live in state so a change that
 * leaves the URL string identical (a value going back to its default) still
 * updates the view, and two calls in the same tick both apply.
 */
export function useMetaFilters(): {
  filters: MetaFilters
  setFilters: (patch: Partial<MetaFilters>) => void
  reset: () => void
} {
  const [params, setParams] = useSearchParams()
  const search = params.toString()
  const [resolved, setResolved] = useState<Resolved>(() => ({ search, filters: parseFilters(params, readStored()) }))

  let current = resolved
  if (resolved.search !== search) {
    current = { search, filters: parseFilters(params, readStored()) }
    setResolved(current)
  }
  const { filters } = current

  const latest = useRef(filters)
  useEffect(() => {
    latest.current = filters
  })

  // A link or stored preference shown without filter keys in the URL gets them mirrored once.
  useEffect(() => {
    if (hasFilterParams(params)) return
    const mirrored = filtersToParams(filters)
    if (mirrored.size === 0) return
    setParams(withFilterParams(params, filters), { replace: true })
  }, [params, filters, setParams])

  const commit = useCallback(
    (next: MetaFilters, toStore: MetaFilters | null) => {
      latest.current = next
      writeStored(toStore)
      setResolved({ search, filters: next })
      setParams(prev => withFilterParams(prev, next), { replace: true })
    },
    [search, setParams],
  )

  const setFilters = useCallback(
    (patch: Partial<MetaFilters>) => {
      const next = { ...latest.current, ...patch }
      commit(next, next)
    },
    [commit],
  )
  const reset = useCallback(() => commit(DEFAULT_FILTERS, null), [commit])

  return { filters, setFilters, reset }
}
