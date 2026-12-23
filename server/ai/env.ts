import { DEFAULT_MAX_INPUT_BYTES } from '../../shared/ai/limits.ts'

/**
 * Highest accepted AI_MAX_INPUT_BYTES. A review's state carries its whole input; above this,
 * later rounds would no longer fit MAX_STATE_BYTES and would be refused (before payment).
 */
export const MAX_INPUT_BYTES_CAP = 800_000

/** Server-only AI review configuration. Present only when every required variable is valid. */
export interface AiConfig {
  openaiApiKey: string
  modelQuick: string
  modelDeep: string | null
  dexieCloudUrl: string
  /** Trimmed, ASCII lowercased. */
  allowedUsers: string[]
  maxInputBytes: number
  maxOutputTokens: { quick: number; deep: number }
  requestTimeoutMs: number
}

export interface AiEnv {
  enabled: boolean
  configured: boolean
  config: AiConfig | null
}

type Env = Record<string, string | undefined>

function text(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

/** Whole numbers only; anything else falls back to the default, then the result is clamped. */
function boundedInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const trimmed = value?.trim() ?? ''
  const parsed = /^-?\d+$/.test(trimmed) ? Number(trimmed) : fallback
  return Math.min(max, Math.max(min, parsed))
}

/** An https URL without credentials, query or fragment, returned without a trailing slash. */
function httpsUrl(value: string | undefined): string | null {
  const raw = text(value)
  if (raw === null) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return null
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

/** Lowercases A to Z only. Unicode case folding could map a non-ASCII letter onto an allowlisted ASCII one. */
export function asciiLowerCase(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32))
}

function allowlist(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((entry) => asciiLowerCase(entry.trim()))
    .filter((entry) => entry !== '')
}

/** Reads the M6 variables. Never throws: missing or invalid configuration turns the feature off. */
export function readAiEnv(env: Env): AiEnv {
  const enabled = env.AI_REVIEW_ENABLED === 'true'
  const openaiApiKey = text(env.OPENAI_API_KEY)
  const modelQuick = text(env.OPENAI_MODEL_QUICK)
  const dexieCloudUrl = httpsUrl(env.DEXIE_CLOUD_URL)
  const allowedUsers = allowlist(env.LGS_AI_ALLOWED_USERS)

  if (openaiApiKey === null || modelQuick === null || dexieCloudUrl === null || allowedUsers.length === 0) {
    return { enabled, configured: false, config: null }
  }

  return {
    enabled,
    configured: true,
    config: {
      openaiApiKey,
      modelQuick,
      modelDeep: text(env.OPENAI_MODEL_DEEP),
      dexieCloudUrl,
      allowedUsers,
      maxInputBytes: boundedInt(env.AI_MAX_INPUT_BYTES, DEFAULT_MAX_INPUT_BYTES, 10_000, MAX_INPUT_BYTES_CAP),
      maxOutputTokens: {
        quick: boundedInt(env.AI_MAX_OUTPUT_TOKENS_QUICK, 12_000, 1_000, 64_000),
        deep: boundedInt(env.AI_MAX_OUTPUT_TOKENS_DEEP, 30_000, 1_000, 64_000),
      },
      requestTimeoutMs: boundedInt(env.AI_REQUEST_TIMEOUT_MS, 90_000, 5_000, 120_000),
    },
  }
}
