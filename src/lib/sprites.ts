import { POKEMON_SLUGS } from '../data/pokemonIndex'

const SPRITE_CDN = 'https://r2.limitlesstcg.net/pokemon/gen9'

export function spriteUrl(slug: string): string {
  return `${SPRITE_CDN}/${slug}.png`
}

// "Iron Hands" → "iron-hands", matching Limitless slug format.
export function normalizePokemonSlug(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

// Prefix matches first, then substring matches, over the full Pokémon index.
export function searchPokemonSlugs(query: string, limit = 6): string[] {
  const q = normalizePokemonSlug(query)
  if (!q) return []
  const starts = POKEMON_SLUGS.filter(s => s.startsWith(q))
  const contains = POKEMON_SLUGS.filter(s => !s.startsWith(q) && s.includes(q))
  return [...starts, ...contains].slice(0, limit)
}
