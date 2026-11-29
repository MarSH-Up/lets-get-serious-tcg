import { z } from 'zod'

// The one place that encodes what a TCGdex response looks like. Every field name
// and shape below is an assumption until the Task 2 live probe confirms it; a
// mismatch surfaces as a parse failure (a source_failure limitation), never as
// silently wrong data. Objects are loose: unknown fields are allowed, only the
// fields the mapper reads are typed.

const cardCount = z.looseObject({ total: z.number(), official: z.number() })

export const TcgdexSeries = z.looseObject({
  id: z.string(),
  name: z.string(),
  sets: z.array(z.looseObject({ id: z.string(), name: z.string(), cardCount })),
})

export const TcgdexSet = z.looseObject({
  id: z.string(),
  name: z.string(),
  releaseDate: z.string(),
  serie: z.looseObject({ id: z.string(), name: z.string() }),
  abbreviation: z.looseObject({ official: z.string().optional() }).optional(),
  cardCount,
  cards: z.array(z.looseObject({ id: z.string(), localId: z.string(), name: z.string() })),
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
  id: z.string(),
  localId: z.string(),
  name: z.string(),
  category: z.enum(['Pokemon', 'Trainer', 'Energy']),
  hp: z.number().optional(),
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
  retreat: z.number().optional(),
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
