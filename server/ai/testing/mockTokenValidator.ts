import type { TokenValidator } from '../auth.ts'

type MockEntry = { sub: string; exp?: number } | 'invalid' | 'unavailable'

/** Test validator: unknown tokens are invalid. Never touches the network. */
export function mockTokenValidator(tokens: Record<string, MockEntry>): TokenValidator {
  return {
    async validate(token) {
      const entry = Object.hasOwn(tokens, token) ? tokens[token] : 'invalid'
      if (entry === 'invalid') return { valid: false, reason: 'invalid_token' }
      if (entry === 'unavailable') return { valid: false, reason: 'auth_unavailable' }
      return { valid: true, sub: entry.sub, exp: entry.exp ?? null }
    },
  }
}
