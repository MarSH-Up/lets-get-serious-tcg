import { z } from 'zod'

// The one place that encodes what a TCGdex response looks like. Every field name
// and shape below is an assumption until the Task 2 live probe confirms it; a
// mismatch surfaces as a parse failure (a source_failure limitation), never as
// silently wrong data. Objects are loose: unknown fields are allowed, only the
// fields the mapper reads are typed.

// Source enum values the mapper depends on. Each is an assumption about TCGdex
// until the probe confirms it.
export const TCGDEX_ENERGY_NORMAL = 'Normal'
export const TCGDEX_ENERGY_SPECIAL = 'Special'

// The constraints below mirror the artifact schema (src/cards/schema.ts), so a
// bad response fails here (an 'invalid' source failure) instead of producing a
// record that makes the whole artifact unloadable.
const nonEmpty = z.string().min(1)
const count = z.number().int().nonnegative()
const cardCount = z.looseObject({ total: count })

// Only fields the builder reads are required: an unread field must never abort a
// build or drop a set.
export const TcgdexSeries = z.looseObject({
  sets: z.array(z.looseObject({ id: nonEmpty })),
})

// Entries of `cards` are validated one by one by the builder (TcgdexCardBrief), so
// one malformed entry fails that card only, not the whole set.
export const TcgdexCardBrief = z.looseObject({ id: nonEmpty, localId: nonEmpty })

export const TcgdexSet = z.looseObject({
  id: nonEmpty,
  name: nonEmpty,
  releaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  serie: z.looseObject({ name: z.string() }),
  abbreviation: z.looseObject({ official: z.string().optional() }).optional(),
  cardCount,
  cards: z.array(z.unknown()),
})

const attack = z.looseObject({
  name: z.string(),
  cost: z.array(z.string()).optional(),
  damage: z.union([z.number(), z.string()]).optional(),
  effect: z.string().optional(),
})

const ability = z.looseObject({ type: z.string(), name: z.string(), effect: z.string() })

const typeValue = z.looseObject({ type: z.string(), value: z.string().optional() })

export const TcgdexCard = z.looseObject({
  id: nonEmpty,
  localId: nonEmpty,
  name: nonEmpty,
  category: z.enum(['Pokemon', 'Trainer', 'Energy']),
  hp: count.optional(),
  types: z.array(z.string()).optional(),
  stage: z.string().optional(),
  evolveFrom: z.string().optional(),
  suffix: z.string().optional(),
  attacks: z.array(attack).optional(),
  abilities: z.array(ability).optional(),
  effect: z.string().optional(),
  trainerType: z.string().optional(),
  energyType: z.string().optional(),
  weaknesses: z.array(typeValue).optional(),
  resistances: z.array(typeValue).optional(),
  retreat: count.optional(),
  regulationMark: z.string().optional(),
  legal: z
    .looseObject({ standard: z.boolean().optional(), expanded: z.boolean().optional() })
    .optional(),
  rarity: z.string().optional(),
  updated: z.string().optional(),
})

export type TcgdexSeriesRow = z.infer<typeof TcgdexSeries>
export type TcgdexSetRow = z.infer<typeof TcgdexSet>
export type TcgdexCardRow = z.infer<typeof TcgdexCard>
