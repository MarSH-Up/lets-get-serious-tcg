import type { MetaTournament } from './types'

/**
 * Organizers of the stored tournaments for the filter sheet. The list endpoint has only the id; the name
 * comes with details, so an organizer is named when any of its tournaments has one. Named organizers
 * first, then the id fallbacks in numeric order.
 */
export function organizerOptions(ts: MetaTournament[]): Array<{ id: string; name: string }> {
  const names = new Map<string, string | null>()
  for (const t of ts) {
    if (t.organizerId === null) continue
    if (t.organizerName || !names.has(t.organizerId)) names.set(t.organizerId, t.organizerName || null)
  }
  const named = [...names].flatMap(([id, name]) => (name ? [{ id, name }] : []))
  const unnamed = [...names].flatMap(([id, name]) => (name ? [] : [{ id, name: `Organizer ${id}` }]))
  return [
    ...named.sort((a, b) => a.name.localeCompare(b.name)),
    ...unnamed.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
  ]
}

/** Countries of the stored tournaments for the filter sheet, each once, sorted. */
export function countryOptions(ts: MetaTournament[]): string[] {
  return [...new Set(ts.flatMap(t => (t.country ? [t.country] : [])))].sort()
}

