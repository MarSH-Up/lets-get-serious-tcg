import { z } from 'zod'

/**
 * Converts a Zod schema into a JSON Schema accepted by OpenAI strict mode
 * (structured outputs and strict function tools): every object closed and
 * fully required, unsupported keywords removed. Throws instead of emitting a
 * schema strict mode would reject or silently loosen.
 */

type JsonNode = Record<string, unknown>

const DROPPED_KEYS = new Set(['$schema', 'default', 'minLength', 'maxLength', 'propertyNames'])
const FORBIDDEN_KEYS = ['allOf', 'not', 'if']
const SUPPORTED_FORMATS = new Set(['date-time', 'time', 'date', 'duration', 'email', 'hostname', 'ipv4', 'ipv6', 'uuid'])

function isNode(value: unknown): value is JsonNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function strictObject(node: JsonNode, path: string): void {
  if (isNode(node.additionalProperties)) {
    throw new Error(`toStrictJsonSchema: ${path || 'root'} is a record, which strict mode cannot express`)
  }
  const properties = isNode(node.properties) ? node.properties : {}
  const keys = Object.keys(properties)
  const required = Array.isArray(node.required) ? node.required : []
  const optional = keys.filter(k => !required.includes(k))
  if (optional.length > 0) {
    throw new Error(`toStrictJsonSchema: optional properties at ${path || 'root'}: ${optional.join(', ')}; use nullable`)
  }
  node.properties = properties
  node.additionalProperties = false
  node.required = keys
}

function clean(value: unknown, path: string): unknown {
  if (Array.isArray(value)) return value.map((item, i) => clean(item, `${path}[${i}]`))
  if (!isNode(value)) return value
  for (const key of FORBIDDEN_KEYS) {
    if (key in value) throw new Error(`toStrictJsonSchema: unsupported keyword ${key} at ${path || 'root'}`)
  }
  const out: JsonNode = {}
  for (const [key, child] of Object.entries(value)) {
    if (DROPPED_KEYS.has(key)) continue
    if (key === 'format' && (typeof child !== 'string' || !SUPPORTED_FORMATS.has(child))) continue
    // Property names are user keys, not keywords: recurse into each value without filtering the names.
    if (key === 'properties' && isNode(child)) {
      out.properties = Object.fromEntries(Object.entries(child).map(([name, sub]) => [name, clean(sub, `${path}.${name}`)]))
      continue
    }
    out[key] = clean(child, path)
  }
  if (out.type === 'object') strictObject(out, path)
  return out
}

export function toStrictJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const raw: unknown = z.toJSONSchema(schema)
  if (!isNode(raw) || raw.type !== 'object') {
    throw new Error('toStrictJsonSchema: the root must be an object schema')
  }
  return clean(raw, '') as Record<string, unknown>
}
