import type {
  ArtifactLimitation,
  CardKey,
  CardKnowledgeArtifact,
  CardRecord,
  CardScope,
  CardSet,
} from '../types.ts'
import { fnv1a64Hex } from './rules.ts'

export interface SourceFailure {
  sourceId: string
  key: CardKey | null
  reason: 'not_found' | 'invalid' | 'http_error' | 'no_set_code'
}

export interface AssembleInput {
  scope: CardScope
  sets: CardSet[]
  cards: CardRecord[]
  failures: SourceFailure[]
}

const MIT_LICENSE_NOTICE = [
  'MIT License',
  '',
  'Copyright (c) 2021 TCGdex',
  '',
  'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:',
  '',
  'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.',
  '',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
].join('\n')

export const TCGDEX_SOURCE: CardKnowledgeArtifact['source'] = {
  id: 'tcgdex',
  name: 'TCGdex',
  url: 'https://tcgdex.dev',
  apiBase: 'https://api.tcgdex.net/v2/en',
  dataRepository: 'https://github.com/tcgdex/cards-database',
  license: 'MIT',
  licenseNotice: MIT_LICENSE_NOTICE,
  disclaimer:
    'Card names and text are the property of The Pokémon Company, Nintendo, Creatures Inc. and GAME FREAK inc. TCGdex is not affiliated with Nintendo or The Pokémon Company, and the MIT licence covers only the TCGdex compilation. This file is a personal, non-commercial copy.',
}

const RULE_BOX_NOTE =
  'TCGdex does not provide rule box text (Pokémon ex, Mega Evolution ex, Tera, ACE SPEC); rulesText holds only the card effect text.'

const EMPTY_GENERATED_AT = '1970-01-01T00:00:00.000Z'

function compare(a: string, b: string): number {
  if (a < b) return -1
  return a > b ? 1 : 0
}

function collisionsOf(cards: CardRecord[]): ArtifactLimitation[] {
  const byKey = new Map<CardKey, CardRecord[]>()
  for (const card of cards) {
    byKey.set(card.key, [...(byKey.get(card.key) ?? []), card])
  }
  return [...byKey]
    .filter(([, records]) => records.length > 1)
    .sort(([a], [b]) => compare(a, b))
    .map(([key, records]) => ({
      kind: 'key_collision',
      key,
      sourceIds: records.map((r) => r.sourceId).sort(compare),
    }))
}

function failureLimitations(failures: SourceFailure[]): ArtifactLimitation[] {
  return [...failures]
    .sort((a, b) => compare(a.sourceId, b.sourceId) || compare(a.reason, b.reason))
    .map((f) => ({ kind: 'source_failure', sourceId: f.sourceId, key: f.key, reason: f.reason }))
}

// retrievedAt is bookkeeping, not content: re-fetching unchanged records must
// not change the version. sourceUpdatedAt stays in because it is the source's.
function contentHash(sets: CardSet[], cards: CardRecord[], limitations: ArtifactLimitation[]): string {
  const content = cards.map((card) => ({ ...card, retrievedAt: undefined }))
  return fnv1a64Hex(JSON.stringify([sets, content, limitations]))
}

export function assembleArtifact(input: AssembleInput): CardKnowledgeArtifact {
  const cards = [...input.cards].sort((a, b) => compare(a.key, b.key) || compare(a.sourceId, b.sourceId))
  const sets = [...input.sets].sort(
    (a, b) => compare(a.releaseDate, b.releaseDate) || compare(a.sourceId, b.sourceId),
  )
  const limitations: ArtifactLimitation[] = [
    ...collisionsOf(cards),
    ...failureLimitations(input.failures),
    { kind: 'field_not_in_source', field: 'ruleBoxText', note: RULE_BOX_NOTE },
  ]
  const generatedAt = cards.reduce(
    (latest, card) => (card.retrievedAt > latest ? card.retrievedAt : latest),
    EMPTY_GENERATED_AT,
  )
  return {
    format: 'lgs-card-knowledge',
    schemaVersion: 1,
    dataVersion: `tcgdex-${contentHash(sets, cards, limitations)}`,
    generatedAt,
    source: TCGDEX_SOURCE,
    scope: input.scope,
    sets,
    cards,
    limitations,
  }
}

function recordLines(records: readonly object[]): string {
  if (records.length === 0) return '[]'
  const lines = records.map((record) => `    ${JSON.stringify(record)}`)
  return `[\n${lines.join(',\n')}\n  ]`
}

function indentBlock(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(/\n/g, '\n  ')
}

export function serializeArtifact(a: CardKnowledgeArtifact): string {
  const fields = [
    `  "format": ${JSON.stringify(a.format)}`,
    `  "schemaVersion": ${JSON.stringify(a.schemaVersion)}`,
    `  "dataVersion": ${JSON.stringify(a.dataVersion)}`,
    `  "generatedAt": ${JSON.stringify(a.generatedAt)}`,
    `  "source": ${indentBlock(a.source)}`,
    `  "scope": ${indentBlock(a.scope)}`,
    `  "sets": ${recordLines(a.sets)}`,
    `  "cards": ${recordLines(a.cards)}`,
    `  "limitations": ${recordLines(a.limitations)}`,
  ]
  return `{\n${fields.join(',\n')}\n}\n`
}
