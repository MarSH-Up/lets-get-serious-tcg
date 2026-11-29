import type { ReviewGameInput } from '../../../shared/ai/gameInput.ts'
import type { ReviewTier } from '../types'

const NO_SUBTLE = 'Hashing needs a secure context (https or localhost)'

function fail(message: string): never {
  throw new Error(`canonicalJson: ${message}`)
}

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function nfc(text: string): string {
  return text.normalize('NFC')
}

function canonicalObject(value: object): string {
  if (!isPlainObject(value)) fail('only plain objects and arrays can be hashed')
  const entries = new Map<string, unknown>()
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue
    const normalized = nfc(key)
    if (entries.has(normalized)) fail(`two keys become the same key after Unicode normalization: ${JSON.stringify(normalized)}`)
    entries.set(normalized, item)
  }
  const sorted = [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${sorted.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
}

function canonicalArray(value: readonly unknown[]): string {
  const items: string[] = []
  for (let i = 0; i < value.length; i++) {
    if (!(i in value)) fail('sparse arrays cannot be hashed')
    items.push(canonicalJson(value[i]))
  }
  return `[${items.join(',')}]`
}

/**
 * Deterministic serialization for hashing, identical in every browser and in Node:
 * object keys and string values in Unicode NFC, keys sorted by UTF-16 code unit (no
 * locale), `undefined` object values dropped. Anything that is not plain JSON throws
 * instead of colliding with a real value: non-finite numbers, Date, Map, Set, class
 * instances, functions, symbols, BigInt, sparse arrays and `undefined` in arrays.
 * Two keys that collide after normalization throw.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null'
  switch (typeof value) {
    case 'string':
      return JSON.stringify(nfc(value))
    case 'boolean':
      return value ? 'true' : 'false'
    case 'number':
      return Number.isFinite(value) ? JSON.stringify(value) : fail('numbers must be finite')
    case 'object':
      return Array.isArray(value) ? canonicalArray(value) : canonicalObject(value)
    default:
      return fail(`${typeof value} values cannot be hashed`)
  }
}

function requireSubtle(): SubtleCrypto {
  const subtle = (globalThis.crypto as Crypto | undefined)?.subtle as SubtleCrypto | undefined
  if (!subtle) throw new Error(NO_SUBTLE)
  return subtle
}

/** Call before a paid request: hashing (and so storing the review) needs `crypto.subtle`, which exists only in a secure context. */
export function assertHashingAvailable(): void {
  requireSubtle()
}

/** Lowercase hex SHA-256 of the UTF-8 bytes of `text`. */
export async function sha256Hex(text: string, subtle?: SubtleCrypto): Promise<string> {
  const digest = await (subtle ?? requireSubtle()).digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Staleness key: sha256(canonicalJson({ parserVersion, input })). Ignores model, prompt, tier and card data. */
export function contentHash(input: ReviewGameInput): Promise<string> {
  return sha256Hex(canonicalJson({ parserVersion: input.parserVersion, input }))
}

/**
 * Idempotency key (spec 6.12) plus the card data version, so a rebuilt card artifact allows a fresh
 * review, and the tier, so a deep review is never satisfied by a quick one on the same model:
 * sha256(canonicalJson({ parserVersion, promptVersion, model, tier, cardDataVersion, input })).
 */
export function inputHash(args: {
  promptVersion: string
  model: string
  tier: ReviewTier
  cardDataVersion: string
  input: ReviewGameInput
}): Promise<string> {
  const { promptVersion, model, tier, cardDataVersion, input } = args
  return sha256Hex(canonicalJson({ parserVersion: input.parserVersion, promptVersion, model, tier, cardDataVersion, input }))
}
