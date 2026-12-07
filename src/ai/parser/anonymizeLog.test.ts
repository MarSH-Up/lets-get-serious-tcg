import { describe, it, expect } from 'vitest'
import { anonymizeLine, createScrubber, customIdHoldsName, hasNameFragment, aliasNames } from './anonymizeLog'

const NAMES = { me: 'player-01', opponent: 'player-02' }

describe('anonymizeLine', () => {
  it('aliases both players and keeps possessives', () => {
    expect(anonymizeLine("player-01's Testmon used Probe.", NAMES)).toEqual({
      text: "Player's Testmon used Probe.",
      removed: false,
    })
    expect(anonymizeLine("player-02 took a Prize card.", NAMES).text).toBe('Opponent took a Prize card.')
    expect(anonymizeLine("Testmon was added to player-01's hand.", NAMES).text).toBe("Testmon was added to Player's hand.")
  })

  it('matching ignores case', () => {
    expect(anonymizeLine('PLAYER-01 drew a card.', NAMES).text).toBe('Player drew a card.')
    expect(anonymizeLine("Player-02's Turn", NAMES).text).toBe("Opponent's Turn")
  })

  it('card possessives survive', () => {
    const out = anonymizeLine("player-01 played Tester's Plan.", NAMES)
    expect(out).toEqual({ text: "Player played Tester's Plan.", removed: false })
  })

  it('mangled line with a username fragment is removed', () => {
    expect(anonymizeLine('layer-01 played Testmon', NAMES)).toEqual({ text: '[line removed]', removed: true })
    expect(anonymizeLine('player-0 attached Probe Energy', NAMES)).toEqual({ text: '[line removed]', removed: true })
    expect(anonymizeLine('on the Benchplayer-02 drew a card.', NAMES).removed).toBe(true)
  })

  it('the aliases and ordinary log words are not mistaken for a fragment', () => {
    const out = anonymizeLine('player-01 played Testmon to the Bench.', NAMES)
    expect(out.removed).toBe(false)
    expect(out.text).toBe('Player played Testmon to the Bench.')
  })

  it('swapped names are replaced in one pass, never twice', () => {
    const out = anonymizeLine('Opponent drew a card. Player drew a card.', { me: 'Opponent', opponent: 'Player' })
    expect(out.text).toBe('Player drew a card. Opponent drew a card.')
  })

  it('handles names with spaces, apostrophes, unicode and regex characters', () => {
    const hostile = ["Ash K's Dad", 'Zoë Ünal', 'a.b*c(d)[e]', 'Ṫest  Sp ace', '山田太郎']
    for (const name of hostile) {
      const out = anonymizeLine(`${name}'s Testmon used Probe. ${name} wins.`, { me: name, opponent: 'Rival One' })
      expect(out.text.toLowerCase()).not.toContain(name.toLowerCase())
      expect(out.text).toBe("Player's Testmon used Probe. Player wins.")
    }
  })

  it('matches names across different spacing, curly apostrophes and composed forms', () => {
    const out = anonymizeLine('Zoe\u0308 \u00dcnal drew a card. O\u2019Neil drew a card.', { me: 'Zo\u00eb  \u00dcnal', opponent: "O'Neil" })
    expect(out.text).toBe('Player drew a card. Opponent drew a card.')
  })

  it('removes zero-width characters used to split a name', () => {
    const out = anonymizeLine('pla\u200Byer-01 drew a card.', NAMES)
    expect(out.text.toLowerCase()).not.toContain('player-01')
  })

  it('a name equal to a card name is aliased in full and never leaks', () => {
    const out = anonymizeLine('Testmon played Testmon to the Bench.', { me: 'Testmon', opponent: 'player-02' })
    expect(out.text).toBe('Player played Player to the Bench.')
    expect(anonymizeLine('Opponent used Testmon ex.', { me: 'Testmon ex', opponent: 'x-rival' }).text).toBe('Opponent used Player.')
  })

  it('does not replace a name that is only part of a longer word', () => {
    const out = anonymizeLine('Ashley drew a card.', { me: 'Ash', opponent: 'player-02' })
    expect(out.text).toBe('Ashley drew a card.')
  })

  it('fragments are tested per word, so a space never makes ordinary text look like a name', () => {
    const names = { me: 'Ash Ketchum', opponent: "Ash K's Dad" }
    expect(anonymizeLine('Player used Test Slash on Opponent.', names).removed).toBe(false)
    expect(anonymizeLine('Player used ketchu on Opponent.', names).removed).toBe(true)
  })

  it('handles missing names and empty lines', () => {
    expect(anonymizeLine('Hello there', { me: null, opponent: null })).toEqual({ text: 'Hello there', removed: false })
    expect(anonymizeLine('', NAMES)).toEqual({ text: '', removed: false })
  })

  it('short names are aliased as whole tokens but never fragment-checked', () => {
    const out = anonymizeLine('Al drew a card. Alpha drew a card.', { me: 'Al', opponent: 'Bo' })
    expect(out).toEqual({ text: 'Player drew a card. Alpha drew a card.', removed: false })
  })
})

describe('aliasNames and hasNameFragment', () => {
  it('aliasNames only replaces and hasNameFragment only inspects', () => {
    expect(aliasNames("player-01's Turn", NAMES)).toBe("Player's Turn")
    expect(hasNameFragment('layer-01 played', NAMES)).toBe(true)
    expect(hasNameFragment("Player's Turn", NAMES)).toBe(false)
  })
})

describe('format characters never glue a name to its neighbor', () => {
  it('createScrubber replaces the name next to a direction mark, joiner or embedding', () => {
    const scrub = createScrubber(['Ash'])
    expect(scrub('foo\u200EAsh')).toBe('foo [name]')
    expect(scrub('Ash\u200Ebrew')).toBe('[name] brew')
    expect(scrub('deck\u202AAsh')).toBe('deck [name]')
    expect(scrub('deck\u2066Ash\u2069 list')).toBe('deck [name] list')
  })

  it('aliasNames sees the same name across a format mark', () => {
    expect(aliasNames('foo\u200Eplayer-01 drew a card.', NAMES)).toBe('foo Player drew a card.')
    expect(aliasNames('player-01\u200Fdrew a card.', NAMES)).toBe('Player drew a card.')
  })
})

describe('player names match across format marks', () => {
  it('a mark inside a name does not split it (label and line)', () => {
    expect(createScrubber(['Hero'])('He\u200Bro Testmon')).toBe('[name] Testmon')
    expect(aliasNames('Hero played He\u200Bro Plan.', { me: 'Hero', opponent: null })).toBe('Player played Player Plan.')
  })

  it('names of 4 to 8 characters split by a mark at every position are caught', () => {
    for (const name of ['Ashy', 'Rival', 'Hero22', 'Zackary', 'Rivalcat']) {
      for (let i = 1; i < name.length; i++) {
        const split = `${name.slice(0, i)}\u200B${name.slice(i)}`
        expect(createScrubber([name])(`deck ${split}`)).toBe('deck [name]')
        expect(aliasNames(`${split} drew a card.`, { me: name, opponent: null })).toBe('Player drew a card.')
        expect(aliasNames(`${split} drew a card.`, { me: null, opponent: name })).toBe('Opponent drew a card.')
      }
    }
  })

  it('names with spaces match across marks between and inside words', () => {
    const scrub = createScrubber(['Ash Ketchum'])
    expect(scrub('foo\u200EAsh Ketchum')).toBe('foo [name]')
    expect(scrub('Ash\u200B Ket\u200Bchum\u200Ebrew')).toBe('[name] brew')
  })

  it('the fragment test also looks at the text with the marks deleted', () => {
    expect(hasNameFragment('He\u200Bro?', { me: 'Hero', opponent: null })).toBe(true)
    expect(hasNameFragment('Rival\u200Bcat deck', { me: null, opponent: 'Rivalcat' })).toBe(true)
  })
})

describe('createScrubber', () => {
  it('scrubber replaces names in free text and ignores names under 3 characters', () => {
    const scrub = createScrubber(['Zed Rogers', 'player-02', 'Al', ''])
    expect(scrub('Zed Rogers deck vs player-02 and Al')).toBe('[name] deck vs [name] and Al')
    expect(scrub("PLAYER-02's Zoroark list")).toBe('[name] Zoroark list')
    expect(scrub('nothing to hide')).toBe('nothing to hide')
  })

  it('does not replace a name inside a longer word and handles regex characters', () => {
    const scrub = createScrubber(['a.b*c', 'Ash'])
    expect(scrub('Ashley a.b*c axbbc')).toBe('Ashley [name] axbbc')
  })

  it('replaces the longer name first and every occurrence', () => {
    const scrub = createScrubber(['Ash', 'Ash Ketchum'])
    expect(scrub('Ash Ketchum and Ash and Ash Ketchum')).toBe('[name] and [name] and [name]')
  })

  it('returns text unchanged when there are no usable names', () => {
    expect(createScrubber([])('Anything')).toBe('Anything')
    expect(createScrubber(['ab'])('ab')).toBe('ab')
  })
})

describe('customIdHoldsName', () => {
  it('finds a name in a custom id whatever joins its words', () => {
    expect(customIdHoldsName('custom-player-02-lugia', ['player-02'])).toBe(true)
    expect(customIdHoldsName('custom-rival-seven-lugia', ['Rival Seven'])).toBe(true)
    expect(customIdHoldsName('custom-player-02-lugia', ['Player_02'])).toBe(true)
    expect(customIdHoldsName('custom-xrivalsevenx', ['Rival Seven'])).toBe(true)
  })

  it('leaves an id without a name, and ignores missing names and the aliases', () => {
    expect(customIdHoldsName('custom-lugia-box', ['player-02', 'Rival Seven'])).toBe(false)
    expect(customIdHoldsName('custom-player-lugia', [null, 'Player', 'opponent'])).toBe(false)
  })
})
