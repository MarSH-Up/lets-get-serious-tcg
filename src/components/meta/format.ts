import type { MetaFilters } from '@/meta/filters'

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
