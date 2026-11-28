import { describe, it, expect, vi } from 'vitest'

vi.mock('../db/database', () => ({ db: {} }))

import { mapLimitlessDecks, type LimitlessDeckRule } from './limitless'

const NOW = '2026-08-17T12:00:00.000Z'

describe('mapLimitlessDecks', () => {
  it('maps API rules to archetypes with limitless source', () => {
    const rules: LimitlessDeckRule[] = [
      {
        identifier: 'charizard-pidgeot',
        name: 'Charizard Pidgeot',
        icons: ['charizard', 'pidgeot'],
        priority: 10,
        variants: [{ identifier: 'charizard-dusknoir', name: 'Charizard Dusknoir' }],
      },
    ]
    expect(mapLimitlessDecks(rules, NOW)).toEqual([
      {
        id: 'charizard-pidgeot',
        name: 'Charizard Pidgeot',
        icons: ['charizard', 'pidgeot'],
        source: 'limitless',
        updatedAt: NOW,
      },
    ])
  })

  it('keeps at most two icons and defaults to none', () => {
    const rules: LimitlessDeckRule[] = [
      { identifier: 'a', name: 'A', icons: ['x', 'y', 'z'] },
      { identifier: 'b', name: 'B' },
    ]
    const mapped = mapLimitlessDecks(rules, NOW)
    expect(mapped[0].icons).toEqual(['x', 'y'])
    expect(mapped[1].icons).toEqual([])
  })

  it('drops rules missing identifier or name', () => {
    const rules = [
      { identifier: '', name: 'Broken' },
      { identifier: 'ok', name: 'OK' },
      { identifier: 'no-name', name: '' },
    ] as LimitlessDeckRule[]
    expect(mapLimitlessDecks(rules, NOW).map(a => a.id)).toEqual(['ok'])
  })
})
