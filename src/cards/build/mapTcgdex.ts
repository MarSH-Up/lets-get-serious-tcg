import { cardKey, normalizeCardNumber, normalizeSetCode } from '../keys.ts'
import type { CardGap, CardRecord, CardSet, Legality } from '../types.ts'
import { rulesIdOf } from './rules.ts'
import { TCGDEX_ENERGY_NORMAL, TCGDEX_ENERGY_SPECIAL } from './tcgdexSchemas.ts'
import type { TcgdexCardRow, TcgdexSetRow } from './tcgdexSchemas.ts'

type CardBody = Omit<CardRecord, 'gaps' | 'rulesId'>

export function mapTcgdexSet(raw: TcgdexSetRow): CardSet | null {
  const official = raw.abbreviation?.official?.trim()
  if (!official) return null
  return {
    code: normalizeSetCode(official),
    sourceId: raw.id,
    name: raw.name,
    series: raw.serie.name,
    releaseDate: raw.releaseDate,
    total: raw.cardCount.total,
  }
}

function legalityOf(value: boolean | undefined): Legality {
  if (value === undefined) return 'unknown'
  return value ? 'legal' : 'not_legal'
}

function firstPresent(...values: (string | undefined)[]): string[] {
  const found = values.find((value) => value !== undefined)
  return found === undefined ? [] : [found]
}

function isBasicEnergy(card: CardBody): boolean {
  return card.supertype === 'Energy' && card.subtypes.includes(TCGDEX_ENERGY_NORMAL)
}

export function detectGaps(card: CardBody): CardGap[] {
  const gaps: CardGap[] = []
  // Exemption: basic Energy is always legal by game rule, so it needs neither a
  // regulation mark nor a source legality flag; it never has these two gaps.
  const basicEnergy = isBasicEnergy(card)
  const markMissing = card.regulationMark === null && !basicEnergy
  if (markMissing) gaps.push('regulationMark')
  if (!basicEnergy && (markMissing || card.legality.standard === 'unknown')) gaps.push('legality')

  const isPokemon = card.supertype === 'Pokemon'
  const needsRulesText =
    card.supertype === 'Trainer' || (card.supertype === 'Energy' && card.subtypes.includes(TCGDEX_ENERGY_SPECIAL))
  const pokemonWithoutText = isPokemon && card.attacks.length === 0 && card.abilities.length === 0
  if (pokemonWithoutText || (needsRulesText && card.rulesText === null)) gaps.push('text')
  if (isPokemon && card.hp === null) gaps.push('hp')
  if (isPokemon && card.retreatCost === null) gaps.push('retreat')
  return gaps
}

// Basic Energy is always legal (see detectGaps). For any other card without a
// regulation mark the source's standard legality was observed stale (2026-11-29),
// so it becomes unknown; not_legal only survives for a card that has a mark.
function resolveLegality(card: CardBody, gaps: CardGap[]): CardRecord['legality'] {
  if (isBasicEnergy(card)) return { standard: 'legal', expanded: 'legal' }
  if (gaps.includes('regulationMark')) return { ...card.legality, standard: 'unknown' }
  return card.legality
}

export function mapTcgdexCard(raw: TcgdexCardRow, set: CardSet, retrievedAt: string): CardRecord {
  const content = {
    key: cardKey(set.code, raw.localId),
    setCode: normalizeSetCode(set.code),
    number: normalizeCardNumber(raw.localId),
    name: raw.name,
    supertype: raw.category,
    subtypes: firstPresent(raw.trainerType, raw.energyType, raw.suffix),
    stage: raw.stage ?? null,
    evolvesFrom: raw.evolveFrom ?? null,
    hp: raw.hp ?? null,
    types: raw.types ?? [],
    attacks: (raw.attacks ?? []).map((attack) => ({
      name: attack.name,
      cost: attack.cost ?? [],
      damage: attack.damage === undefined ? null : String(attack.damage),
      text: attack.effect ?? null,
    })),
    abilities: (raw.abilities ?? []).map((ability) => ({
      name: ability.name,
      type: ability.type,
      text: ability.effect,
    })),
    rulesText: raw.effect ?? null,
    weaknesses: (raw.weaknesses ?? []).map((w) => ({ type: w.type, value: w.value ?? null })),
    resistances: (raw.resistances ?? []).map((r) => ({ type: r.type, value: r.value ?? null })),
    retreatCost: raw.retreat ?? null,
    regulationMark: raw.regulationMark ?? null,
    legality: {
      standard: legalityOf(raw.legal?.standard),
      expanded: legalityOf(raw.legal?.expanded),
    },
    rarity: raw.rarity ?? null,
  }
  const provenance = {
    source: 'tcgdex' as const,
    sourceId: raw.id,
    sourceSetId: set.sourceId,
    sourceUpdatedAt: raw.updated ?? null,
    retrievedAt,
  }
  const body: CardBody = { ...content, ...provenance }
  const gaps = detectGaps(body)
  const legality = resolveLegality(body, gaps)
  const rulesId = rulesIdOf(body)
  return { ...content, legality, rulesId, gaps, ...provenance }
}
