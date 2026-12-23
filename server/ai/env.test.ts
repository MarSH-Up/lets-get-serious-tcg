import { describe, it, expect } from 'vitest'
import { readAiEnv } from './env.ts'

const FULL: Record<string, string> = {
  AI_REVIEW_ENABLED: 'true',
  OPENAI_API_KEY: 'test-key',
  OPENAI_MODEL_QUICK: 'test-model-quick',
  OPENAI_MODEL_DEEP: 'test-model-deep',
  DEXIE_CLOUD_URL: 'https://example-db.dexie.test',
  LGS_AI_ALLOWED_USERS: 'player-01@example.test',
}

function without(key: string): Record<string, string | undefined> {
  return { ...FULL, [key]: undefined }
}

describe('readAiEnv', () => {
  it('empty env is disabled, not configured and does not throw', () => {
    const env = readAiEnv({})
    expect(env).toEqual({ enabled: false, configured: false, config: null })
  })

  it('AI_REVIEW_ENABLED "TRUE", "1", " true" are all false', () => {
    for (const value of ['TRUE', '1', ' true', 'yes', '']) {
      expect(readAiEnv({ ...FULL, AI_REVIEW_ENABLED: value }).enabled).toBe(false)
    }
    expect(readAiEnv(FULL).enabled).toBe(true)
  })

  it('configured needs key, quick model, https database URL and one allowed user', () => {
    const full = readAiEnv(FULL)
    expect(full.configured).toBe(true)
    expect(full.config?.openaiApiKey).toBe('test-key')
    expect(full.config?.modelQuick).toBe('test-model-quick')
    expect(full.config?.modelDeep).toBe('test-model-deep')
    expect(full.config?.dexieCloudUrl).toBe('https://example-db.dexie.test')

    for (const key of ['OPENAI_API_KEY', 'OPENAI_MODEL_QUICK', 'DEXIE_CLOUD_URL', 'LGS_AI_ALLOWED_USERS']) {
      const env = readAiEnv(without(key))
      expect(env.configured, key).toBe(false)
      expect(env.config, key).toBeNull()
    }
    for (const value of ['   ', '']) {
      expect(readAiEnv({ ...FULL, OPENAI_API_KEY: value }).configured).toBe(false)
      expect(readAiEnv({ ...FULL, OPENAI_MODEL_QUICK: value }).configured).toBe(false)
    }
    for (const url of [
      'http://example-db.dexie.test',
      'not a url',
      'ftp://example-db.dexie.test',
      'https://user:pass@example-db.dexie.test',
      'https://example-db.dexie.test?x=1',
      'https://example-db.dexie.test/#frag',
    ]) {
      expect(readAiEnv({ ...FULL, DEXIE_CLOUD_URL: url }).configured, url).toBe(false)
    }
    expect(readAiEnv({ ...FULL, LGS_AI_ALLOWED_USERS: ' , ,' }).configured).toBe(false)
  })

  it('configured does not depend on enabled, and the deep model is optional', () => {
    const env = readAiEnv({ ...FULL, AI_REVIEW_ENABLED: undefined, OPENAI_MODEL_DEEP: undefined })
    expect(env.enabled).toBe(false)
    expect(env.configured).toBe(true)
    expect(env.config?.modelDeep).toBeNull()
  })

  it('the database URL loses its trailing slash', () => {
    const env = readAiEnv({ ...FULL, DEXIE_CLOUD_URL: 'https://example-db.dexie.test/' })
    expect(env.config?.dexieCloudUrl).toBe('https://example-db.dexie.test')
  })

  it('limits default and clamp', () => {
    const defaults = readAiEnv(FULL).config
    expect(defaults?.maxInputBytes).toBe(300_000)
    expect(defaults?.maxOutputTokens).toEqual({ quick: 12_000, deep: 30_000 })
    expect(defaults?.requestTimeoutMs).toBe(90_000)

    const high = readAiEnv({
      ...FULL,
      AI_MAX_INPUT_BYTES: '99999999',
      AI_MAX_OUTPUT_TOKENS_QUICK: '100000',
      AI_MAX_OUTPUT_TOKENS_DEEP: '100000',
      AI_REQUEST_TIMEOUT_MS: '999999',
    }).config
    // At most 800 000: above it a review's later rounds no longer fit the sealed state (refused before payment).
    expect(high?.maxInputBytes).toBe(800_000)
    expect(readAiEnv({ ...FULL, AI_MAX_INPUT_BYTES: '2000000' }).config?.maxInputBytes).toBe(800_000)
    expect(readAiEnv({ ...FULL, AI_MAX_INPUT_BYTES: '800000' }).config?.maxInputBytes).toBe(800_000)
    expect(high?.maxOutputTokens).toEqual({ quick: 64_000, deep: 64_000 })
    expect(high?.requestTimeoutMs).toBe(120_000)

    const low = readAiEnv({
      ...FULL,
      AI_MAX_INPUT_BYTES: '1',
      AI_MAX_OUTPUT_TOKENS_QUICK: '0',
      AI_MAX_OUTPUT_TOKENS_DEEP: '-5',
      AI_REQUEST_TIMEOUT_MS: '10',
    }).config
    expect(low?.maxInputBytes).toBe(10_000)
    expect(low?.maxOutputTokens).toEqual({ quick: 1_000, deep: 1_000 })
    expect(low?.requestTimeoutMs).toBe(5_000)

    const junk = readAiEnv({
      ...FULL,
      AI_MAX_INPUT_BYTES: 'abc',
      AI_MAX_OUTPUT_TOKENS_QUICK: '1e4',
      AI_MAX_OUTPUT_TOKENS_DEEP: '12.5',
      AI_REQUEST_TIMEOUT_MS: '',
    }).config
    expect(junk?.maxInputBytes).toBe(300_000)
    expect(junk?.maxOutputTokens).toEqual({ quick: 12_000, deep: 30_000 })
    expect(junk?.requestTimeoutMs).toBe(90_000)

    expect(readAiEnv({ ...FULL, AI_MAX_INPUT_BYTES: ' 50000 ' }).config?.maxInputBytes).toBe(50_000)
  })

  it('allowlist is trimmed and lowercased', () => {
    const env = readAiEnv({ ...FULL, LGS_AI_ALLOWED_USERS: ' Player-01@Example.TEST ,, player-02@example.test ,' })
    expect(env.config?.allowedUsers).toEqual(['player-01@example.test', 'player-02@example.test'])
  })

  it('allowlist lowercases ASCII only', () => {
    const env = readAiEnv({ ...FULL, LGS_AI_ALLOWED_USERS: 'PLAYER-03@EXAMPLE.TESTK,İx@example.test' })
    expect(env.config?.allowedUsers).toEqual(['player-03@example.testK', 'İx@example.test'])
  })
})
