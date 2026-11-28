import { describe, it, expect } from 'vitest'
import { groupUnmappedOpponents, opponentGroupKey, resolveOpponentGroup } from './opponentMerge'
import type { Archetype, MatchLog } from '../types'

function matchWith(overrides: Partial<MatchLog>): MatchLog {
  return {
    id: 'id',
    sessionId: 's1',
    sessionDate: '2026-08-17',
    sessionType: 'testing',
    location: 'local',
    myDeck: 'Gardevoir ex',
    myDeckVersion: 'v1',
    opponentDeck: 'Charizard',
    opponentDeckConfidence: 'certain',
    result: 'win',
    firstOrSecond: 'first',
    setupQuality: 3,
    brickLevel: 'none',
    primaryCause: '',
    createdAt: '2026-08-17T10:00:00.000Z',
    ...overrides,
  }
}

const ARCHETYPES: Archetype[] = [
  { id: 'charizard-ex', name: 'Charizard ex', icons: ['charizard', 'pidgeot'], source: 'seed', updatedAt: '' },
]

describe('groupUnmappedOpponents', () => {
  it('counts unmapped opponents and sorts by frequency then name', () => {
    const matches = [
      matchWith({ opponentDeck: 'Zard' }),
      matchWith({ opponentDeck: 'Zard' }),
      matchWith({ opponentDeck: 'Miraidon' }),
      matchWith({ opponentDeck: 'Arceus' }),
    ]
    expect(groupUnmappedOpponents(matches)).toEqual([
      { text: 'Zard', count: 2 },
      { text: 'Arceus', count: 1 },
      { text: 'Miraidon', count: 1 },
    ])
  })

  it('skips matches already linked to an archetype and empty names', () => {
    const matches = [
      matchWith({ opponentDeck: 'Charizard ex', opponentArchetypeId: 'charizard-ex' }),
      matchWith({ opponentDeck: '   ' }),
      matchWith({ opponentDeck: 'Rogue deck' }),
    ]
    expect(groupUnmappedOpponents(matches)).toEqual([{ text: 'Rogue deck', count: 1 }])
  })

  it('trims whitespace so variants of the same text group together', () => {
    const matches = [
      matchWith({ opponentDeck: 'Zard ' }),
      matchWith({ opponentDeck: 'Zard' }),
    ]
    expect(groupUnmappedOpponents(matches)).toEqual([{ text: 'Zard', count: 2 }])
  })
})

describe('opponentGroupKey', () => {
  it('uses the archetype id when linked', () => {
    expect(opponentGroupKey(matchWith({ opponentArchetypeId: 'charizard-ex' }))).toBe('charizard-ex')
  })

  it('falls back to a legacy key from the raw text', () => {
    expect(opponentGroupKey(matchWith({ opponentDeck: ' Zard ' }))).toBe('legacy:Zard')
  })

  it('returns empty for blank opponent text', () => {
    expect(opponentGroupKey(matchWith({ opponentDeck: '  ' }))).toBe('')
  })
})

describe('resolveOpponentGroup', () => {
  it('resolves archetype keys to name and icons', () => {
    expect(resolveOpponentGroup('charizard-ex', ARCHETYPES)).toEqual({
      name: 'Charizard ex',
      icons: ['charizard', 'pidgeot'],
    })
  })

  it('resolves legacy keys to the raw text with no icons', () => {
    expect(resolveOpponentGroup('legacy:Zard', ARCHETYPES)).toEqual({ name: 'Zard', icons: [] })
  })

  it('degrades gracefully for an archetype id no longer in the table', () => {
    expect(resolveOpponentGroup('deleted-deck', ARCHETYPES)).toEqual({ name: 'deleted-deck', icons: [] })
  })
})
