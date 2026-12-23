import { describe, expect, it } from 'vitest'
import { playTournament } from './__fixtures__/metaRows'
import { countryOptions, organizerOptions } from './organizers'

describe('organizerOptions', () => {
  it('names an organizer when any stored tournament has its name, named ones first, then ids in numeric order', () => {
    const options = organizerOptions([
      playTournament(0, 3, { organizerId: '1031' }),
      playTournament(1, 3, { organizerId: '1031', organizerName: 'Fictional Org' }),
      playTournament(2, 3, { organizerId: '42' }),
      playTournament(3, 3, { organizerId: '7', organizerName: 'Zeta Events' }),
      playTournament(4, 3, { organizerId: '1031' }),
      playTournament(0, 3, { organizerId: '100' }),
    ])
    expect(options).toEqual([
      { id: '1031', name: 'Fictional Org' },
      { id: '7', name: 'Zeta Events' },
      { id: '42', name: 'Organizer 42' },
      { id: '100', name: 'Organizer 100' },
    ])
  })

  it('skips tournaments without an organizer and returns nothing for no tournaments', () => {
    expect(organizerOptions([])).toEqual([])
    expect(organizerOptions([playTournament(0, 3, { organizerId: null })])).toEqual([])
  })
})

describe('countryOptions', () => {
  it('lists each stored country once, sorted, and skips tournaments without one', () => {
    expect(
      countryOptions([
        playTournament(0, 3, { country: 'FR' }),
        playTournament(1, 3, { country: 'BR' }),
        playTournament(2, 3, { country: 'FR' }),
        playTournament(3, 3, { country: null }),
      ]),
    ).toEqual(['BR', 'FR'])
    expect(countryOptions([])).toEqual([])
  })
})

