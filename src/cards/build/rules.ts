import { normalizeCardName } from '../keys.ts'
import type { CardRecord, CardTypeValue } from '../types.ts'

type SignatureInput = Omit<CardRecord, 'gaps' | 'rulesId'>

const FNV_OFFSET_BASIS = 0xcbf29ce484222325n
const FNV_PRIME = 0x100000001b3n

export function fnv1a64Hex(text: string): string {
  let hash = FNV_OFFSET_BASIS
  for (const byte of new TextEncoder().encode(text)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * FNV_PRIME)
  }
  return hash.toString(16).padStart(16, '0')
}

function normalizeText(text: string): string {
  return text.normalize('NFKC').replace(/[’‘ʼ]/g, "'").toLowerCase().replace(/\s+/g, ' ').trim()
}

function normalizeOptional(text: string | null): string | null {
  return text === null ? null : normalizeText(text)
}

function typeValues(values: CardTypeValue[]): (string | null)[][] {
  return values.map((entry) => [normalizeText(entry.type), normalizeOptional(entry.value)])
}

// Reprint equivalence: the normalized name plus every printed gameplay field, in
// a fixed order. Rarity, regulation mark, legality, set, number, illustrator and
// source fields are left out. Including HP, costs and damage can only split
// prints into more variants (more ambiguous flags), never merge two cards that
// play differently.
export function rulesSignature(card: SignatureInput): string {
  return JSON.stringify([
    normalizeCardName(card.name),
    card.supertype,
    card.subtypes.map(normalizeText).sort(),
    normalizeOptional(card.stage),
    normalizeOptional(card.evolvesFrom),
    card.hp,
    card.types.map(normalizeText),
    card.abilities.map((a) => [normalizeText(a.type), normalizeText(a.name), normalizeText(a.text)]),
    card.attacks.map((a) => [
      normalizeText(a.name),
      a.cost.map(normalizeText),
      normalizeOptional(a.damage),
      normalizeOptional(a.text),
    ]),
    normalizeOptional(card.rulesText),
    typeValues(card.weaknesses),
    typeValues(card.resistances),
    card.retreatCost,
  ])
}

export function rulesIdOf(card: SignatureInput): string {
  return fnv1a64Hex(rulesSignature(card))
}
