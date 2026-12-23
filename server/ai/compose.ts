import { randomUUID } from 'node:crypto'
import { createDexieTokenValidator, DATABASE_CLAIM_VERIFIED } from './auth.ts'
import type { TokenValidator } from './auth.ts'
import { loadCardSource } from './cardKnowledge.ts'
import { createLimiter, MAX_CONCURRENT_REVIEWS } from './concurrency.ts'
import { readAiEnv } from './env.ts'
import { AiError } from './errors.ts'
import { logReview } from './log.ts'
import { createOpenAiProvider } from './openaiProvider.ts'
import type { ReviewProvider } from './provider.ts'
import type { ReviewDeps } from './reviewHandler.ts'

/**
 * Production wiring for the Vercel functions. Never imports server/ai/testing
 * or server/dev (pinned by boundary.test.ts). Without configuration the
 * provider and validator reject everything; the handlers refuse earlier anyway.
 */

const REJECTING_VALIDATOR: TokenValidator = {
  async validate() {
    return { valid: false, reason: 'auth_unavailable' }
  },
}

const REJECTING_PROVIDER: ReviewProvider = {
  id: 'none',
  formatWithTools: true,
  async runTurn() {
    throw new AiError('not_configured', 'no provider configured')
  },
}

export function productionDeps(env: Record<string, string | undefined>): ReviewDeps {
  const aiEnv = readAiEnv(env)
  const config = aiEnv.config
  return {
    env: aiEnv,
    validator: config === null ? REJECTING_VALIDATOR : createDexieTokenValidator({ databaseUrl: config.dexieCloudUrl }),
    provider: config === null ? REJECTING_PROVIDER : createOpenAiProvider({ apiKey: config.openaiApiKey }),
    cards: () => loadCardSource(),
    limiter: createLimiter(MAX_CONCURRENT_REVIEWS),
    now: () => Date.now(),
    newId: () => randomUUID(),
    log: (entry) => logReview(entry),
    // Fail closed until the owner confirms the token check refuses other databases (auth.ts).
    signInVerified: DATABASE_CLAIM_VERIFIED,
  }
}
