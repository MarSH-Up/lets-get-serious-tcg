import { describe, it, expect } from 'vitest'
import { normalizePokemonSlug, searchPokemonSlugs } from './sprites'
import { POKEMON_SLUGS } from '../data/pokemonIndex'

describe('POKEMON_SLUGS', () => {
  it('covers the full dex including forms', () => {
    expect(POKEMON_SLUGS.length).toBeGreaterThan(1300)
    expect(POKEMON_SLUGS).toContain('zoroark')
    expect(POKEMON_SLUGS).toContain('zoroark-hisui')
    expect(POKEMON_SLUGS).toContain('dragapult')
  })
})

describe('normalizePokemonSlug', () => {
  it('converts display names to CDN slug format', () => {
    expect(normalizePokemonSlug('Iron Hands')).toBe('iron-hands')
    expect(normalizePokemonSlug('  Zoroark ')).toBe('zoroark')
  })
})

describe('searchPokemonSlugs', () => {
  it('finds pokemon by prefix, prefix matches first', () => {
    const results = searchPokemonSlugs('zor')
    expect(results[0]).toBe('zorua')
    expect(results).toContain('zoroark')
    expect(results).toContain('zoroark-hisui')
  })

  it('falls back to substring matches after prefix matches', () => {
    const results = searchPokemonSlugs('drag', 20)
    expect(results).toContain('dragapult')
    const prefixCount = results.filter(s => s.startsWith('drag')).length
    expect(results.slice(0, prefixCount).every(s => s.startsWith('drag'))).toBe(true)
  })

  it('returns empty for blank input and respects the limit', () => {
    expect(searchPokemonSlugs('  ')).toEqual([])
    expect(searchPokemonSlugs('a', 3)).toHaveLength(3)
  })
})
