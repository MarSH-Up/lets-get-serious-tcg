import { describe, it, expect } from 'vitest'
import { ARCHETYPE_SEED } from './archetypeSeed'

describe('ARCHETYPE_SEED', () => {
  it('has unique ids', () => {
    const ids = ARCHETYPE_SEED.map(a => a.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('every entry has a name, at least one icon, and seed source', () => {
    for (const a of ARCHETYPE_SEED) {
      expect(a.name.length).toBeGreaterThan(0)
      expect(a.icons.length).toBeGreaterThan(0)
      expect(a.source).toBe('seed')
    }
  })

  it('icon slugs are lowercase kebab-case (CDN url format)', () => {
    for (const a of ARCHETYPE_SEED) {
      for (const icon of a.icons) {
        expect(icon).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      }
    }
  })
})
