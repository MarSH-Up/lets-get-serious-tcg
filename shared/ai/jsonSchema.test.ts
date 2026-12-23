import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { toStrictJsonSchema } from './jsonSchema.ts'
import { ReviewOutputSchema } from './reviewOutput.ts'
import { TOOL_INPUT_SCHEMAS, TOOL_NAMES } from './tools.ts'

type Node = Record<string, unknown>

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Every JSON object reachable from the root, the root included. */
function allNodes(root: unknown): Node[] {
  const out: Node[] = []
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit)
      return
    }
    if (!isNode(value)) return
    out.push(value)
    Object.values(value).forEach(visit)
  }
  visit(root)
  return out
}

function expectStrict(schema: Node): void {
  const nodes = allNodes(schema)
  const objects = nodes.filter(n => n.type === 'object')
  expect(objects.length).toBeGreaterThan(0)
  for (const node of objects) {
    expect(node.additionalProperties).toBe(false)
    expect(isNode(node.properties)).toBe(true)
    expect(node.required).toEqual(Object.keys(node.properties as Node))
  }
  for (const node of nodes) {
    for (const banned of ['$schema', 'minLength', 'maxLength', 'default', 'propertyNames', 'allOf', 'not', 'if']) {
      expect(Object.keys(node)).not.toContain(banned)
    }
  }
}

describe('toStrictJsonSchema', () => {
  it('review output schema is strict', () => {
    const schema = toStrictJsonSchema(ReviewOutputSchema)
    expect(schema.type).toBe('object')
    expectStrict(schema)
  })

  it('every tool input schema is strict', () => {
    for (const name of TOOL_NAMES) {
      const schema = toStrictJsonSchema(TOOL_INPUT_SCHEMAS[name])
      expect(schema.type).toBe('object')
      expectStrict(schema)
    }
  })

  it('an optional property throws', () => {
    expect(() => toStrictJsonSchema(z.object({ a: z.string().optional() }))).toThrow()
  })

  it('a root that is not an object throws', () => {
    expect(() => toStrictJsonSchema(z.string())).toThrow()
  })

  it('a record throws, since strict mode cannot express it', () => {
    expect(() => toStrictJsonSchema(z.object({ a: z.record(z.string(), z.number()) }))).toThrow()
  })

  it('nullable becomes a type union or anyOf with null', () => {
    const schema = toStrictJsonSchema(z.object({ a: z.string().max(5).nullable() }))
    const a = (schema.properties as Node).a as Node
    const typeUnion = Array.isArray(a.type) && a.type.includes('null')
    const anyOfNull = Array.isArray(a.anyOf) && a.anyOf.some(v => isNode(v) && v.type === 'null')
    expect(typeUnion || anyOfNull).toBe(true)
    expect(schema.required).toEqual(['a'])
  })
})
