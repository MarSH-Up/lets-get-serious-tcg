import { describe, expect, it } from 'vitest'
import type { DecklistEntry } from '@/providers/types'
import { decklistText } from './decklistText'

const card = (section: DecklistEntry['section'], count: number, name: string, set = 'TST', number = '1'): DecklistEntry => ({
  section, count, name, set, number,
})

/** 60 cards: 12 Pokémon, 36 Trainer, 12 Energy, listed out of section order. */
const SIXTY: DecklistEntry[] = [
  card('trainer', 4, 'Fictional Ball', 'TST', '101'),
  card('pokemon', 4, 'Fictional Mon', 'TST', '1'),
  card('energy', 12, 'Basic Fictional Energy', 'TSE', '5'),
  card('pokemon', 3, 'Fictional Mon ex', 'TST', '2'),
  card('trainer', 4, 'Fictional Professor', 'TST', '102'),
  card('pokemon', 5, 'Fictional Basic', 'TST', '3'),
  card('trainer', 28, 'Fictional Stadium', 'TST', '103'),
]

describe('decklistText', () => {
  it('writes the PTCG Live import format: section totals, one line per card, a blank line between sections', () => {
    expect(decklistText(SIXTY)).toBe(
      [
        'Pokémon: 12',
        '4 Fictional Mon TST 1',
        '3 Fictional Mon ex TST 2',
        '5 Fictional Basic TST 3',
        '',
        'Trainer: 36',
        '4 Fictional Ball TST 101',
        '4 Fictional Professor TST 102',
        '28 Fictional Stadium TST 103',
        '',
        'Energy: 12',
        '12 Basic Fictional Energy TSE 5',
      ].join('\n'),
    )
  })

  it('section totals add up to the 60 cards and every card line round-trips', () => {
    const text = decklistText(SIXTY)
    const totals = [...text.matchAll(/^(?:Pokémon|Trainer|Energy): (\d+)$/gm)].map(m => Number(m[1]))
    expect(totals.reduce((a, b) => a + b, 0)).toBe(60)
    const lines = text.split('\n').filter(l => /^\d+ /.test(l))
    const parsed = lines.map(l => {
      const [, count, name, set, number] = /^(\d+) (.+) (\S+) (\S+)$/.exec(l) ?? []
      return { count: Number(count), name, set, number }
    })
    expect(parsed).toEqual(
      [...SIXTY]
        .sort((a, b) => ['pokemon', 'trainer', 'energy'].indexOf(a.section) - ['pokemon', 'trainer', 'energy'].indexOf(b.section))
        .map(({ count, name, set, number }) => ({ count, name, set, number })),
    )
  })

  it('leaves out an empty section', () => {
    expect(decklistText([card('pokemon', 4, 'Fictional Mon')])).toBe('Pokémon: 4\n4 Fictional Mon TST 1')
  })
})
