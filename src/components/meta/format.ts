import type { MetaTournament } from '@/meta/types'
import type { MetaFilters } from '@/meta/filters'
import { formatPct } from '@/utils/wilson'

export function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** Local HH:MM; prefixed with the local date when it is not on the same day as `now`. */
export function clockTime(ms: number, now: number): string {
  const at = new Date(ms)
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`
  if (at.toDateString() === new Date(now).toDateString()) return time
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${time}`
}

/** "Based on X of Y matching tournaments", the coverage line every meta figure carries. */
export function basedOn(withData: number, total: number): string {
  return `Based on ${withData} of ${plural(total, 'matching tournament')}`
}

const SOURCE_LABEL: Record<MetaFilters['source'], string> = { play: 'Play', official: 'Official', all: 'All sources' }
const DATE_LABEL: Record<MetaFilters['datePreset'], string> = {
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
  season: 'Current season',
  custom: 'Custom dates',
}

/** One line naming the active filters, e.g. "Play · Last 30 days · ≥64 players". */
export function filterSummary(f: MetaFilters, window: { from: string; to: string }): string {
  const date = f.datePreset === 'custom' ? `${window.from} to ${window.to}` : DATE_LABEL[f.datePreset]
  const parts = [SOURCE_LABEL[f.source], date]
  if (f.minPlayers > 0) parts.push(`≥${f.minPlayers} players`)
  if (f.settings.length > 0) parts.push(f.settings.map(s => s.replace('_', ' ')).join(' / '))
  if (f.bestOf.length > 0) parts.push(f.bestOf.map(b => b.toUpperCase()).join(' / '))
  if (f.phase !== 'all') parts.push(f.phase === 'swiss' ? 'Swiss' : 'Top cut')
  return parts.join(' · ')
}

type Classification = MetaTournament['classification']

export const SETTING_LABEL: Record<Classification['setting'], string> = {
  online: 'Online',
  in_person: 'In person',
  unknown: 'Setting unknown',
}

export const STATUS_LABEL: Record<Classification['status'], string> = {
  live: 'Live',
  completed: 'Completed',
  unknown: 'Status unknown',
}

export const OFFICIAL_LABEL: Record<Classification['official'], string> = {
  yes: 'Official',
  no: 'Not official',
  unknown: 'Official unknown',
}

/** UTC calendar day of a tournament date. */
export function tournamentDay(date: string): string {
  return date.slice(0, 10)
}

export function playersLabel(players: number | null): string {
  return players === null ? 'Players unknown' : plural(players, 'player')
}

/** A failed download's stored error in plain words; the raw text stays available as the detail. */
export function failureReason(lastError: string | null): string {
  if (lastError === null) return 'The download failed for an unknown reason.'
  if (lastError.startsWith('invalid_payload')) return 'Limitless Play sent data this app could not read.'
  if (lastError.includes('could not reach the network')) return 'Could not reach Limitless Play (offline or blocked).'
  if (lastError.includes('gave no response')) return 'Limitless Play did not answer in time.'
  const status = /failed with status (\d{3})/.exec(lastError)?.[1]
  if (status === '404') return 'Limitless Play no longer has this data (not found).'
  if (status === '429') return 'Limitless Play asked us to slow down.'
  if (status) return `Limitless Play answered with an error (status ${status}).`
  return 'The download failed for an unexpected reason.'
}

/** A countdown as m:ss, rounded up to the next whole second. */
export function countdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(seconds / 60)}:${pad(seconds % 60)}`
}

/** An archetype's meta share with one decimal; a non-zero share that would read 0.0% reads <0.1%. */
export function formatShare(numerator: number, denominator: number): string {
  const pct = (numerator / denominator) * 100
  if (pct > 0 && pct < 0.05) return '<0.1%'
  return `${pct.toFixed(1)}%`
}

/** A W-L-T record, e.g. "6-3-1". */
export function recordText(r: { wins: number; losses: number; ties: number }): string {
  return `${r.wins}-${r.losses}-${r.ties}`
}

/** A rate as a whole percentage; a missing rate (n = 0) reads "No data", never 0% or 50%. */
export function rateText(rate: number | null): string {
  return rate === null ? 'No data' : formatPct(rate)
}

/** What an overall rate line needs: the non-mirror sums, the archetype's mirror cell (or none) and the switch. */
export interface OverallLineInput {
  nonMirror: { W: number; L: number; T: number; n: number }
  mirror: { n: number } | null
  includeMirrors: boolean
}

/**
 * The record line and the mirror note under an overall rate, one wording for every page. The record is the
 * non-mirror W-L-T; with mirrors on, n adds the mirror cell's match count (each mirror match once). The
 * mirror cell's own W-L-T are player observations, two per match, and are never printed. `n` is the sample
 * the line shows, for the "Small sample" label next to it.
 */
export function overallLine({ nonMirror, mirror, includeMirrors }: OverallLineInput): { record: string; note: string | null; n: number } {
  const record = recordText({ wins: nonMirror.W, losses: nonMirror.L, ties: nonMirror.T })
  if (mirror === null) return { record: `${record} · n = ${nonMirror.n}`, note: null, n: nonMirror.n }
  const matches = plural(mirror.n, 'mirror match', 'mirror matches')
  if (!includeMirrors) return { record: `${record} · n = ${nonMirror.n}`, note: `${matches} not counted`, n: nonMirror.n }
  const n = nonMirror.n + mirror.n
  return { record: `${record} non-mirror · n = ${n}`, note: `Includes ${matches}; the interval uses non-mirror matches only`, n }
}

/** A UTC day (or a timestamp, read as its UTC day) as "Nov 23", or "Nov 23, 2026" with `years`. */
export function dayLabel(day: string, { years = false }: { years?: boolean } = {}): string {
  return new Date(`${day.slice(0, 10)}T00:00:00.000Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(years ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  })
}

/** The day a snapshot was saved, as every snapshot page and the plan origin card show it: its UTC day. */
export function savedDay(createdAt: string): string {
  return createdAt.slice(0, 10)
}

