import { describe, it, expect } from 'vitest'
import { parseGameLog, splitGameLogs, unseenFromDeck, suggestArchetype, basePokemonName } from './ptcgLiveLog'
import { SAMPLE_GAME_LOG } from './__fixtures__/sampleGameLog'

const ME = 'PlayerOne'

describe('parseGameLog on a real PTCG Live log', () => {
  const parsed = parseGameLog(SAMPLE_GAME_LOG, ME)

  it('identifies both players from the setup block', () => {
    expect(parsed.me).toBe('PlayerOne')
    expect(parsed.opponent).toBe('PlayerTwo')
  })

  it('reads the coin flip, including that the flip winner chose', () => {
    // PlayerOne won the toss and chose to go second.
    expect(parsed.firstOrSecond).toBe('second')
  })

  it('reads the result and the concession', () => {
    expect(parsed.result).toBe('win')
    expect(parsed.concededBy).toBe('PlayerTwo')
  })

  it('counts the turns actually played', () => {
    // Nine well-formed headers; the one mangled to "PlTwos Turn" is correctly skipped.
    expect(parsed.turnCount).toBe(9)
  })

  it('tracks the prize trade for both players', () => {
    expect(parsed.prizesTaken).toEqual({ me: 4, opponent: 2 })
  })

  it('captures the opening hand', () => {
    expect(parsed.openingHand).toEqual([
      "Black Belt's Training",
      "N's Zekrom",
      "N's PP Up",
      "N's Zorua",
      "Boss's Orders",
      "N's PP Up",
      "Lillie's Determination",
    ])
  })

  it('reveals only the prize cards actually picked up', () => {
    expect(parsed.prizeCardsRevealed).toEqual([
      'Yveltal',
      'Ultra Ball',
      'Night Stretcher',
      'Buddy-Buddy Poffin',
    ])
  })

  it('leaves the opponent hidden prizes out — their pickups are unnamed', () => {
    expect(parsed.prizeCardsRevealed).not.toContain('A card')
  })

  it('collects the opponent Pokémon for archetype detection', () => {
    expect(parsed.opponentPokemon).toEqual(
      expect.arrayContaining(['Yveltal', 'Scraggy', 'Mega Scrafty ex', 'Munkidori', 'Pecharunt ex', 'Toxel', 'Toxtricity']),
    )
  })

  it('does not mistake the opponent trainer cards for Pokémon', () => {
    expect(parsed.opponentPokemon).not.toContain('Poké Pad')
    expect(parsed.opponentPokemon).not.toContain('Energy Recycler')
  })

  it('collects my cards seen without swallowing the opponent cards', () => {
    expect(parsed.myCardsSeen).toEqual(expect.arrayContaining(["N's Zorua", "N's Zekrom", 'Cyrano', 'Secret Box']))
    expect(parsed.myCardsSeen).not.toContain('Air Balloon')
  })

  it('survives the copy-paste corruption without throwing', () => {
    expect(() => parseGameLog(SAMPLE_GAME_LOG, ME)).not.toThrow()
    expect(parsed.warnings).not.toContain('Could not find the players in this log')
  })
})

describe('parseGameLog edge cases', () => {
  it('warns instead of guessing when the username does not match', () => {
    const parsed = parseGameLog(SAMPLE_GAME_LOG, 'SomeoneElse')
    expect(parsed.me).toBeNull()
    expect(parsed.result).toBeNull()
    expect(parsed.warnings[0]).toContain('none matches your PTCG Live name')
  })

  it('flips the coin result when the opponent is the one who chose', () => {
    const log = [
      'Rival drew 7 cards for the opening hand.',
      'Me drew 7 cards for the opening hand.',
      'Rival won the coin toss.',
      'Rival decided to go first.',
      'Me wins.',
    ].join('\n')
    expect(parseGameLog(log, 'Me').firstOrSecond).toBe('second')
  })

  it('reports a loss when the opponent is the winner', () => {
    const log = [
      'Me drew 7 cards for the opening hand.',
      'Rival drew 7 cards for the opening hand.',
      'Rival wins.',
    ].join('\n')
    const parsed = parseGameLog(log, 'Me')
    expect(parsed.result).toBe('loss')
    expect(parsed.concededBy).toBeNull()
  })

  it('warns when the log is truncated before the result', () => {
    const log = [
      'Me drew 7 cards for the opening hand.',
      'Rival drew 7 cards for the opening hand.',
      "Me's Turn",
    ].join('\n')
    const parsed = parseGameLog(log, 'Me')
    expect(parsed.result).toBeNull()
    expect(parsed.warnings).toContain('No result line found — pick the result yourself')
  })

  it('handles empty input without throwing', () => {
    expect(() => parseGameLog('', 'Me')).not.toThrow()
    expect(parseGameLog('', 'Me').turnCount).toBe(0)
  })
})

describe('splitGameLogs', () => {
  it('treats a single log as one game', () => {
    expect(splitGameLogs(SAMPLE_GAME_LOG)).toHaveLength(1)
  })

  it('splits a best-of-three paste on the Log markers', () => {
    const text = 'Log 1  Setup\nfoo\n\nLog 2  Setup\nbar\n\nLog 3  Setup\nbaz'
    const logs = splitGameLogs(text)
    expect(logs).toHaveLength(3)
    expect(logs[1]).toContain('bar')
    expect(logs[2]).toContain('baz')
  })

  it('returns nothing for blank input', () => {
    expect(splitGameLogs('   ')).toEqual([])
  })
})

describe('unseenFromDeck', () => {
  it('lists deck cards the log never mentioned and flags the critical ones', () => {
    const unseen = unseenFromDeck(["N's Zorua", 'Ultra Ball'], [
      { name: "N's Zorua", quantity: 4 },
      { name: 'Ultra Ball', quantity: 4 },
      { name: "Boss's Orders", quantity: 1, isCritical: true },
      { name: 'Night Stretcher', quantity: 2 },
    ])
    expect(unseen).toEqual([
      { name: "Boss's Orders", quantity: 1, isCritical: true },
      { name: 'Night Stretcher', quantity: 2, isCritical: false },
    ])
  })

  it('matches card names case- and spacing-insensitively', () => {
    const unseen = unseenFromDeck(['ultra  ball'], [{ name: 'Ultra Ball', quantity: 4 }])
    expect(unseen).toEqual([])
  })
})

describe('suggestArchetype', () => {
  const archetypes = [
    { id: 'charizard-ex', name: 'Charizard ex', icons: ['charizard', 'pidgeot'] },
    { id: 'gardevoir-ex', name: 'Gardevoir ex', icons: ['gardevoir'] },
    { id: 'dragapult-ex', name: 'Dragapult ex', icons: ['dragapult', 'dusknoir'] },
  ]

  it('matches on the sprites of the Pokémon actually played', () => {
    expect(suggestArchetype(['Dragapult ex', 'Dusknoir', 'Duskull'], archetypes)?.id).toBe('dragapult-ex')
  })

  it('prefers the archetype with more matching Pokémon', () => {
    expect(suggestArchetype(['Charizard ex', 'Pidgeot ex'], archetypes)?.id).toBe('charizard-ex')
  })

  it('ignores the ex and Mega decorations on card names', () => {
    expect(basePokemonName('Mega Scrafty ex')).toBe('scrafty')
    expect(basePokemonName("N's Zoroark ex")).toBe('zoroark')
  })

  it('returns null instead of guessing when nothing matches', () => {
    expect(suggestArchetype(['Yveltal', 'Pecharunt ex'], archetypes)).toBeNull()
  })

  it('returns null for an empty board', () => {
    expect(suggestArchetype([], archetypes)).toBeNull()
  })
})
