import type { DecklistEntry } from '../providers/types'

const SECTIONS: Array<{ section: DecklistEntry['section']; heading: string }> = [
  { section: 'pokemon', heading: 'Pokémon' },
  { section: 'trainer', heading: 'Trainer' },
  { section: 'energy', heading: 'Energy' },
]

/**
 * A decklist as PTCG Live imports it: per section a "Pokémon: N" total, then
 * "<count> <name> <set> <number>" per card, sections apart by a blank line.
 * Empty sections are left out.
 */
export function decklistText(cards: DecklistEntry[]): string {
  return SECTIONS.flatMap(({ section, heading }) => {
    const rows = cards.filter(c => c.section === section)
    if (rows.length === 0) return []
    const total = rows.reduce((sum, c) => sum + c.count, 0)
    return [[`${heading}: ${total}`, ...rows.map(c => `${c.count} ${c.name} ${c.set} ${c.number}`)].join('\n')]
  }).join('\n\n')
}
