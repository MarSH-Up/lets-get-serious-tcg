import type { Archetype, MatchLog } from '../types'

export interface UnmappedOpponentGroup {
  text: string
  count: number
}

// Groups the free-text opponent decks of logs that are not yet linked to an
// archetype, most frequent first, so the merge tool can offer them for mapping.
export function groupUnmappedOpponents(matches: MatchLog[]): UnmappedOpponentGroup[] {
  const counts = new Map<string, number>()
  for (const m of matches) {
    if (m.opponentArchetypeId) continue
    const text = m.opponentDeck.trim()
    if (!text) continue
    counts.set(text, (counts.get(text) ?? 0) + 1)
  }
  return Array.from(counts.entries())
    .map(([text, count]) => ({ text, count }))
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text))
}

const LEGACY_PREFIX = 'legacy:'

// Stable grouping key for matchup stats: archetype id when linked, the raw
// free text otherwise, so unmigrated logs still aggregate by exact name.
export function opponentGroupKey(m: Pick<MatchLog, 'opponentArchetypeId' | 'opponentDeck'>): string {
  if (m.opponentArchetypeId) return m.opponentArchetypeId
  const text = m.opponentDeck.trim()
  return text ? `${LEGACY_PREFIX}${text}` : ''
}

export function resolveOpponentGroup(
  key: string,
  archetypes: Archetype[],
): { name: string; icons: string[] } {
  if (key.startsWith(LEGACY_PREFIX)) {
    return { name: key.slice(LEGACY_PREFIX.length), icons: [] }
  }
  const archetype = archetypes.find(a => a.id === key)
  return archetype
    ? { name: archetype.name, icons: archetype.icons }
    : { name: key, icons: [] }
}
