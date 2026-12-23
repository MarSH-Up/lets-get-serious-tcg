import { describe, it, expect } from 'vitest'
import { MAX_STATE_BYTES, STATE_TTL_MS } from '../../shared/ai/limits.ts'
import { AiError } from './errors.ts'
import { openState, sealState } from './sealedState.ts'
import type { SealedState } from './sealedState.ts'

const KEY = 'test-key-for-sealed-state'
const NOW = 1_800_000_000_000

function state(overrides: Partial<SealedState> = {}): SealedState {
  return {
    v: 1,
    sub: 'player-01@example.test',
    reviewId: 'review-1',
    tier: 'quick',
    model: 'test-model-quick',
    promptVersion: 'p1',
    cardDataVersion: 'none',
    issuedAt: NOW,
    expiresAt: NOW + 900_000,
    round: 1,
    finalize: false,
    bytesUsed: 1234,
    usage: { inputTokens: 100, outputTokens: 20 },
    input: [{ role: 'user', content: 'Player drew Testmon. ü' }, { type: 'function_call', call_id: 'c1', name: 'get_card', arguments: '{}' }],
    pending: [{ callId: 'c2', name: 'get_deck_list' }],
    toolCalls: [
      {
        callId: 'c1',
        name: 'get_card',
        executedBy: 'server',
        status: 'ok',
        error: null,
        arguments: { name: 'Testmon', setCode: null, number: null },
        bytes: 200,
        provenance: null,
        coverage: null,
        truncated: false,
      },
    ],
    events: { e1: 'o', e2: 'i', e3: 'u' },
    cardRefs: ['Testmon'],
    ...overrides,
  }
}

function codeOf(run: () => unknown): string | null {
  try {
    run()
    return null
  } catch (error) {
    return error instanceof AiError ? error.code : 'not-an-ai-error'
  }
}

const EXPECT = { sub: 'player-01@example.test', now: NOW + 1000 }

function flip(text: string, index: number): string {
  const replacement = text[index] === 'a' ? 'b' : 'a'
  return text.slice(0, index) + replacement + text.slice(index + 1)
}

describe('sealed state', () => {
  it('round trip', () => {
    const original = state()
    const sealed = sealState(original, KEY)
    expect(sealed).toMatch(/^[A-Za-z0-9_-]+\.[0-9a-f]{64}$/)
    expect(openState(sealed, KEY, EXPECT)).toEqual(original)
  })

  it('one flipped character in payload or signature is state_invalid', () => {
    const sealed = sealState(state(), KEY)
    const dot = sealed.indexOf('.')
    expect(codeOf(() => openState(flip(sealed, 5), KEY, EXPECT))).toBe('state_invalid')
    expect(codeOf(() => openState(flip(sealed, dot - 1), KEY, EXPECT))).toBe('state_invalid')
    expect(codeOf(() => openState(flip(sealed, dot + 3), KEY, EXPECT))).toBe('state_invalid')
    expect(codeOf(() => openState(flip(sealed, sealed.length - 1), KEY, EXPECT))).toBe('state_invalid')
  })

  it('malformed or truncated strings are state_invalid', () => {
    const sealed = sealState(state(), KEY)
    const [payload, signature] = sealed.split('.')
    for (const bad of [
      '',
      'abc',
      payload,
      `${payload}.`,
      `.${signature}`,
      sealed.slice(0, -1),
      sealed.slice(1),
      `${sealed}.extra`,
      `${payload}.${signature.toUpperCase()}`,
      `${payload}=.${signature}`,
    ]) {
      expect(codeOf(() => openState(bad, KEY, EXPECT)), bad.slice(0, 20)).toBe('state_invalid')
    }
  })

  it('a validly signed payload of the wrong shape is state_invalid', () => {
    const wrongVersion = { ...state(), v: 2 } as unknown as SealedState
    expect(codeOf(() => openState(sealState(wrongVersion, KEY), KEY, EXPECT))).toBe('state_invalid')
  })

  it('state sealed for another sub is state_invalid', () => {
    const sealed = sealState(state({ sub: 'player-02@example.test' }), KEY)
    expect(codeOf(() => openState(sealed, KEY, EXPECT))).toBe('state_invalid')
  })

  it('expired state is state_expired', () => {
    const sealed = sealState(state(), KEY)
    expect(codeOf(() => openState(sealed, KEY, { ...EXPECT, now: NOW + 900_000 }))).toBe('state_expired')
    expect(codeOf(() => openState(sealed, KEY, { ...EXPECT, now: NOW + 900_001 }))).toBe('state_expired')
    expect(codeOf(() => openState(sealed, KEY, { ...EXPECT, now: NOW + 899_999 }))).toBeNull()
  })

  it('a state whose lifetime exceeds STATE_TTL_MS is state_invalid', () => {
    const exact = sealState(state({ expiresAt: NOW + STATE_TTL_MS }), KEY)
    expect(codeOf(() => openState(exact, KEY, EXPECT))).toBeNull()
    const long = sealState(state({ expiresAt: NOW + STATE_TTL_MS + 1 }), KEY)
    expect(codeOf(() => openState(long, KEY, EXPECT))).toBe('state_invalid')
  })

  it('a state issued in the future beyond the clock skew is state_invalid', () => {
    const skewed = sealState(state({ issuedAt: NOW + 30_000, expiresAt: NOW + 30_000 + STATE_TTL_MS }), KEY)
    expect(codeOf(() => openState(skewed, KEY, { ...EXPECT, now: NOW }))).toBeNull()
    const future = sealState(state({ issuedAt: NOW + 60_001, expiresAt: NOW + 60_001 + STATE_TTL_MS }), KEY)
    expect(codeOf(() => openState(future, KEY, { ...EXPECT, now: NOW }))).toBe('state_invalid')
  })

  it('a different API key cannot open it', () => {
    const sealed = sealState(state(), KEY)
    expect(codeOf(() => openState(sealed, 'test-key-other', EXPECT))).toBe('state_invalid')
  })

  it('payload above MAX_STATE_BYTES throws state_too_large', () => {
    const big = state({ input: [{ blob: 'x'.repeat(MAX_STATE_BYTES) }] })
    expect(codeOf(() => sealState(big, KEY))).toBe('state_too_large')
    const tooLong = `${'a'.repeat(MAX_STATE_BYTES)}.${'0'.repeat(64)}`
    expect(codeOf(() => openState(tooLong, KEY, EXPECT))).toBe('state_invalid')
  })

  it('the sealed string does not contain the API key', () => {
    const sealed = sealState(state(), KEY)
    expect(sealed).not.toContain(KEY)
    expect(Buffer.from(sealed.split('.')[0], 'base64url').toString('utf8')).not.toContain(KEY)
  })

  it('an empty key refuses to seal or open', () => {
    expect(codeOf(() => sealState(state(), ''))).toBe('not_configured')
    const sealed = sealState(state(), KEY)
    expect(codeOf(() => openState(sealed, '', EXPECT))).toBe('not_configured')
  })
})
