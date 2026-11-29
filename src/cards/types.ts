import type { DecklistEntry } from '../providers/types.ts'

export type CardKey = string // `${SETCODE}|${number}`, e.g. 'SSP|57', '30C|B'
export type Supertype = 'Pokemon' | 'Trainer' | 'Energy'
export type Legality = 'legal' | 'not_legal' | 'unknown'
export type CardGap = 'regulationMark' | 'legality' | 'text' | 'hp' | 'retreat'

export interface CardAttack {
  name: string
  cost: string[]
  damage: string | null
  text: string | null
}

export interface CardAbility {
  name: string
  type: string
  text: string
}

export interface CardTypeValue {
  type: string
  value: string | null
}

export interface CardSet {
  code: string
  sourceId: string
  name: string
  series: string
  releaseDate: string // YYYY-MM-DD
  total: number
}

export interface CardRecord {
  key: CardKey
  setCode: string
  number: string
  name: string
  supertype: Supertype
  subtypes: string[]
  stage: string | null
  evolvesFrom: string | null
  hp: number | null
  types: string[]
  attacks: CardAttack[]
  abilities: CardAbility[]
  rulesText: string | null
  weaknesses: CardTypeValue[]
  resistances: CardTypeValue[]
  retreatCost: number | null
  regulationMark: string | null
  legality: { standard: Legality; expanded: Legality }
  rarity: string | null
  rulesId: string // equal rulesId + equal normalized name = reprint
  gaps: CardGap[]
  source: 'tcgdex'
  sourceId: string
  sourceSetId: string
  sourceUpdatedAt: string | null
  retrievedAt: string
}

export interface CardScope {
  source: 'tcgdex'
  series: string[]
  excludedSets: string[]
}

export type ArtifactLimitation =
  | { kind: 'key_collision'; key: CardKey; sourceIds: string[] }
  | {
      kind: 'source_failure'
      sourceId: string
      key: CardKey | null
      reason: 'not_found' | 'invalid' | 'http_error' | 'no_set_code'
    }
  | { kind: 'field_not_in_source'; field: 'ruleBoxText'; note: string }

export interface CardKnowledgeArtifact {
  format: 'lgs-card-knowledge'
  schemaVersion: 1
  dataVersion: string
  generatedAt: string
  source: {
    id: 'tcgdex'
    name: 'TCGdex'
    url: 'https://tcgdex.dev'
    apiBase: 'https://api.tcgdex.net/v2/en'
    dataRepository: 'https://github.com/tcgdex/cards-database'
    license: 'MIT'
    licenseNotice: string
    disclaimer: string
  }
  scope: CardScope
  sets: CardSet[]
  cards: CardRecord[]
  limitations: ArtifactLimitation[]
}

export type CardLimitation =
  | { kind: 'unknown_set'; setCode: string; lines: number }
  | { kind: 'unknown_card'; key: CardKey; sourceFailure: boolean }
  | { kind: 'key_collision'; key: CardKey; sourceIds: string[] }
  | { kind: 'name_mismatch'; key: CardKey; referenced: string; found: string }
  | { kind: 'incomplete_record'; key: CardKey; gaps: CardGap[] }
  | { kind: 'ambiguous_name'; name: string; variants: number }
  | { kind: 'name_not_found'; name: string }

export type KeyLookup =
  | { status: 'found'; key: CardKey; card: CardRecord; set: CardSet; reprintKeys: CardKey[] }
  | { status: 'collision'; key: CardKey; candidates: CardRecord[] }
  | { status: 'unknown_set'; key: CardKey; setCode: string }
  | { status: 'unknown_card'; key: CardKey; sets: CardSet[]; sourceFailure: boolean }

export interface CardVariant {
  rulesId: string
  representative: CardRecord
  printKeys: CardKey[]
}

export interface NameLookup {
  query: string
  normalizedName: string
  status: 'unique' | 'ambiguous' | 'not_found'
  ambiguous: boolean
  variants: CardVariant[]
}

// DecklistEntry fits; ParsedCard maps as { count: quantity, set: setCode, number: cardNumber, name }
export type CardRef = Pick<DecklistEntry, 'count' | 'set' | 'number' | 'name'>

export type CoverageStatus =
  | 'resolved'
  | 'resolved_with_gaps'
  | 'name_mismatch'
  | 'collision'
  | 'unknown_set'
  | 'unknown_card'

export interface CoverageEntry {
  ref: CardRef
  key: CardKey
  status: CoverageStatus
  card: CardRecord | null
  gaps: CardGap[]
}

export interface CoverageReport {
  dataVersion: string
  entries: CoverageEntry[]
  lines: { total: number; resolved: number } // resolved = 'resolved' | 'resolved_with_gaps'
  cards: { total: number; resolved: number } // sums of count
  limitations: CardLimitation[] // deduplicated, deterministic order
  complete: boolean // every entry 'resolved'
}

export interface CardKnowledgeSummary {
  dataVersion: string
  generatedAt: string
  license: 'MIT'
  sourceName: 'TCGdex'
  cards: number
  sets: number
  newestSet: CardSet | null
  recordsWithGaps: number
  gapsBySet: { setCode: string; setName: string; records: number; gaps: CardGap[] }[]
  limitations: ArtifactLimitation[]
}

// Opaque beyond this field; build with createCardIndex.
export interface CardIndex {
  readonly artifact: CardKnowledgeArtifact
}
