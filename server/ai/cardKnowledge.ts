import { MAX_PRELOADED_CARDS } from '../../shared/ai/limits.ts'
import type { CardBrief, ToolResult } from '../../shared/ai/tools.ts'
import type { ReviewGameInput } from '../../shared/ai/gameInput.ts'

/**
 * Card knowledge for the review server. Everything in M6 uses
 * CardKnowledgeSource; the binding to M5a's src/cards (createM5aCardSource,
 * loadCardSource) is the only place that imports src/cards and is added in
 * Task 4 Step 1. Lookups never guess: a missing or ambiguous card is reported
 * with a limitation sentence.
 */

export type { CardBrief }

export interface CardAnswer {
  status: 'found' | 'ambiguous' | 'missing'
  query: { name: string; setCode: string | null; number: string | null }
  /** At most 3. */
  cards: CardBrief[]
  limitation: string | null
}

export interface DeckCardCoverage {
  lines: { total: number; resolved: number }
  cards: { total: number; resolved: number }
  /** At most 20 sentences. */
  limitations: string[]
}

export interface CardKnowledgeSource {
  /** M5a artifact.dataVersion ('tcgdex-<16 hex>'); 'none' when there is no artifact. */
  dataVersion: string
  /** Artifact-wide limitations as sentences (for example: rule-box text is not in the source). */
  artifactNotes: string[]
  byKey(setCode: string, number: string): CardAnswer
  byName(name: string): CardAnswer
  deckCoverage(refs: { count: number; set: string; number: string; name: string }[]): DeckCardCoverage
}

const MAX_CARDS = 3
const MAX_LIMITATION_CHARS = 200
const NO_CARD_DATA = 'Card data is not available on the server'

function missing(query: CardAnswer['query']): CardAnswer {
  return { status: 'missing', query, cards: [], limitation: NO_CARD_DATA }
}

export const EMPTY_CARD_SOURCE: CardKnowledgeSource = {
  dataVersion: 'none',
  artifactNotes: [],
  byKey: (setCode, number) => missing({ name: '', setCode, number }),
  byName: name => missing({ name, setCode: null, number: null }),
  deckCoverage: refs => ({
    lines: { total: refs.length, resolved: 0 },
    cards: { total: refs.reduce((sum, r) => sum + r.count, 0), resolved: 0 },
    limitations: refs.length > 0 ? [NO_CARD_DATA] : [],
  }),
}

function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`
}

/** Joins distinct limitation sentences, bounded to the get_card limitation length. */
function joinLimitations(parts: (string | null)[]): string | null {
  const distinct = [...new Set(parts.filter((p): p is string => p !== null && p.length > 0))]
  return distinct.length === 0 ? null : clip(distinct.join(' '), MAX_LIMITATION_CHARS)
}

function hasKey(query: CardAnswer['query']): query is { name: string; setCode: string; number: string } {
  return query.setCode !== null && query.number !== null && query.setCode.trim() !== '' && query.number.trim() !== ''
}

function bounded(answer: CardAnswer, query: CardAnswer['query'], limitation: string | null): CardAnswer {
  return { status: answer.status, query, cards: answer.cards.slice(0, MAX_CARDS), limitation }
}

/** By key when set code and number are given, else by name; a key miss falls back to the name and keeps both limitations. */
export function answerCard(source: CardKnowledgeSource, query: CardAnswer['query']): CardAnswer {
  if (hasKey(query)) {
    const byKey = source.byKey(query.setCode, query.number)
    if (byKey.status !== 'missing') return bounded(byKey, query, joinLimitations([byKey.limitation]))
    const byName = source.byName(query.name)
    return bounded(byName, query, joinLimitations([byKey.limitation, byName.limitation]))
  }
  const byName = source.byName(query.name)
  return bounded(byName, query, joinLimitations([byName.limitation]))
}

function normalizeName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’`]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Deck list entries first (by key, else name), then card names from events in order; unique by normalized name; at most MAX_PRELOADED_CARDS. */
export function preloadCards(source: CardKnowledgeSource, game: ReviewGameInput): CardAnswer[] {
  const queries: CardAnswer['query'][] = [
    ...game.deckList.map(entry => ({ name: entry.name, setCode: entry.setCode, number: entry.number })),
    ...game.events.flatMap(event => event.cards.map(name => ({ name, setCode: null, number: null }))),
  ]
  const seen = new Set<string>()
  const answers: CardAnswer[] = []
  for (const query of queries) {
    if (answers.length >= MAX_PRELOADED_CARDS) break
    const key = normalizeName(query.name)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    answers.push(answerCard(source, query))
  }
  return answers
}

/** The get_card tool result: provenance from the card data version, coverage found of 1. */
export function cardToolResult(answer: CardAnswer, source: CardKnowledgeSource, now: string): ToolResult {
  const limitation = answer.limitation === null ? null : clip(answer.limitation, MAX_LIMITATION_CHARS)
  return {
    ok: true,
    tool: 'get_card',
    data: { status: answer.status, cards: answer.cards.slice(0, MAX_CARDS), limitation },
    provenance: {
      source: 'card_knowledge',
      asOf: now,
      description: `TCGdex card data ${source.dataVersion}`,
      methodology: 'lgs-card-knowledge/1',
    },
    coverage: {
      numerator: answer.status === 'found' ? 1 : 0,
      denominator: 1,
      unit: 'card',
      provisional: false,
      exclusions: {},
      note: limitation,
    },
    truncated: false,
  }
}
