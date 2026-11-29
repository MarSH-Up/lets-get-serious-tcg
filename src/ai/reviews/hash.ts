import type { ReviewGameInput } from '../../../shared/ai/gameInput.ts'

/**
 * Deterministic serialization for hashing: object keys sorted by UTF-16 code
 * unit (no locale), `undefined` object values dropped, `undefined` array items
 * written as null. Same output in every browser and in Node.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
}

/** Lowercase hex SHA-256 of the UTF-8 bytes of `text`. */
export async function sha256Hex(text: string, subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<string> {
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Staleness key: sha256(canonicalJson({ parserVersion, input })). Ignores model, prompt and card data. */
export function contentHash(input: ReviewGameInput): Promise<string> {
  return sha256Hex(canonicalJson({ parserVersion: input.parserVersion, input }))
}

/**
 * Idempotency key (spec 6.12) plus the card data version, so a rebuilt card artifact allows a fresh review:
 * sha256(canonicalJson({ parserVersion, promptVersion, model, cardDataVersion, input })).
 */
export function inputHash(args: {
  promptVersion: string
  model: string
  cardDataVersion: string
  input: ReviewGameInput
}): Promise<string> {
  const { promptVersion, model, cardDataVersion, input } = args
  return sha256Hex(canonicalJson({ parserVersion: input.parserVersion, promptVersion, model, cardDataVersion, input }))
}
