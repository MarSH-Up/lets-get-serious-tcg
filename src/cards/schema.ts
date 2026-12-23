import { z } from 'zod'
import type { CardKnowledgeArtifact } from './types.ts'

export const CARD_KNOWLEDGE_FORMAT = 'lgs-card-knowledge'
export const CARD_KNOWLEDGE_SCHEMA_VERSION = 1
export const CARD_KNOWLEDGE_FILE = 'public/cards/card-knowledge.v1.json'

export class CardKnowledgeFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CardKnowledgeFormatError'
  }
}

const legalitySchema = z.enum(['legal', 'not_legal', 'unknown'])
const gapSchema = z.enum(['regulationMark', 'legality', 'text', 'hp', 'retreat'])
const text = z.string()
const nonEmpty = z.string().min(1)

const attackSchema = z.strictObject({
  name: text,
  cost: z.array(text),
  damage: text.nullable(),
  text: text.nullable(),
})

const abilitySchema = z.strictObject({ name: text, type: text, text })

const typeValueSchema = z.strictObject({ type: text, value: text.nullable() })

const setSchema = z.strictObject({
  code: nonEmpty,
  sourceId: nonEmpty,
  name: nonEmpty,
  series: text,
  releaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  total: z.number().int().nonnegative(),
})

const cardSchema = z.strictObject({
  key: nonEmpty,
  setCode: nonEmpty,
  number: nonEmpty,
  name: nonEmpty,
  supertype: z.enum(['Pokemon', 'Trainer', 'Energy']),
  subtypes: z.array(text),
  stage: text.nullable(),
  evolvesFrom: text.nullable(),
  hp: z.number().int().nonnegative().nullable(),
  types: z.array(text),
  attacks: z.array(attackSchema),
  abilities: z.array(abilitySchema),
  rulesText: text.nullable(),
  weaknesses: z.array(typeValueSchema),
  resistances: z.array(typeValueSchema),
  retreatCost: z.number().int().nonnegative().nullable(),
  regulationMark: text.nullable(),
  legality: z.strictObject({ standard: legalitySchema, expanded: legalitySchema }),
  rarity: text.nullable(),
  rulesId: nonEmpty,
  gaps: z.array(gapSchema),
  source: z.literal('tcgdex'),
  sourceId: nonEmpty,
  sourceSetId: nonEmpty,
  sourceUpdatedAt: text.nullable(),
  retrievedAt: nonEmpty,
})

const limitationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('key_collision'), key: nonEmpty, sourceIds: z.array(text) }),
  z.strictObject({
    kind: z.literal('source_failure'),
    sourceId: nonEmpty,
    key: nonEmpty.nullable(),
    reason: z.enum(['not_found', 'invalid', 'http_error', 'no_set_code']),
  }),
  z.strictObject({
    kind: z.literal('field_not_in_source'),
    field: z.literal('ruleBoxText'),
    note: text,
  }),
])

const artifactSchema = z.strictObject({
  format: z.literal(CARD_KNOWLEDGE_FORMAT),
  schemaVersion: z.literal(CARD_KNOWLEDGE_SCHEMA_VERSION),
  dataVersion: nonEmpty,
  generatedAt: nonEmpty,
  source: z.strictObject({
    id: z.literal('tcgdex'),
    name: z.literal('TCGdex'),
    url: z.literal('https://tcgdex.dev'),
    apiBase: z.literal('https://api.tcgdex.net/v2/en'),
    dataRepository: z.literal('https://github.com/tcgdex/cards-database'),
    license: z.literal('MIT'),
    licenseNotice: text,
    disclaimer: text,
  }),
  scope: z.strictObject({
    source: z.literal('tcgdex'),
    series: z.array(text),
    excludedSets: z.array(text),
  }),
  sets: z.array(setSchema),
  cards: z.array(cardSchema),
  limitations: z.array(limitationSchema),
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function recordKeyAt(raw: unknown, index: number): string | null {
  if (!isRecord(raw) || !Array.isArray(raw.cards)) return null
  const card: unknown = raw.cards[index]
  return isRecord(card) && typeof card.key === 'string' ? card.key : null
}

function describeIssue(raw: unknown, issue: z.core.$ZodIssue): string {
  const path = issue.path.map(String).join('.')
  const [section, index] = issue.path
  if (section === 'cards' && typeof index === 'number') {
    const key = recordKeyAt(raw, index)
    if (key !== null) return `card ${key} (${path}): ${issue.message}`
  }
  return `${path || 'artifact'}: ${issue.message}`
}

export function parseCardKnowledge(raw: unknown): CardKnowledgeArtifact {
  if (isRecord(raw)) {
    if (raw.format !== CARD_KNOWLEDGE_FORMAT) {
      throw new CardKnowledgeFormatError(
        `Unsupported card knowledge format: field "format" must be "${CARD_KNOWLEDGE_FORMAT}"`,
      )
    }
    if (raw.schemaVersion !== CARD_KNOWLEDGE_SCHEMA_VERSION) {
      throw new CardKnowledgeFormatError(
        `Unsupported card knowledge schema: field "schemaVersion" must be ${CARD_KNOWLEDGE_SCHEMA_VERSION}`,
      )
    }
  }
  const result = artifactSchema.safeParse(raw)
  if (!result.success) {
    const first = result.error.issues[0]
    const detail = first ? describeIssue(raw, first) : 'invalid artifact'
    throw new CardKnowledgeFormatError(`Invalid card knowledge artifact, ${detail}`)
  }
  return result.data
}

export function parseCardKnowledgeText(text: string): CardKnowledgeArtifact {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new CardKnowledgeFormatError('Card knowledge artifact is not valid JSON')
  }
  return parseCardKnowledge(raw)
}
