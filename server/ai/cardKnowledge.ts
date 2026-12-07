import { readFile as readFileFs } from 'node:fs/promises'
import path from 'node:path'
import { MAX_PRELOADED_CARDS } from '../../shared/ai/limits.ts'
import type { CardBrief, ToolResult } from '../../shared/ai/tools.ts'
import type { ReviewGameInput } from '../../shared/ai/gameInput.ts'
import {
  CARD_KNOWLEDGE_FILE,
  coverageFor,
  createCardIndex,
  describeLimitation,
  lookupByKey,
  lookupByName,
  parseCardKnowledgeText,
} from '../../src/cards/index.ts'
import type { CardIndex, CardRecord, KeyLookup, NameLookup } from '../../src/cards/index.ts'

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

/**
 * By key when set code and number are given, else by name. The exact print
 * asked by key is the only clean "found": a key whose card has another name,
 * or a key miss answered through the name, is "ambiguous" with a limitation
 * saying so (the card shown may be a different print), never coverage 1 of 1.
 */
export function answerCard(source: CardKnowledgeSource, query: CardAnswer['query']): CardAnswer {
  if (hasKey(query)) {
    const byKey = source.byKey(query.setCode, query.number)
    const askedName = normalizeName(query.name)
    if (byKey.status === 'found' && askedName !== '' && byKey.cards.some((c) => normalizeName(c.name) !== askedName)) {
      const found = byKey.cards[0]
      const note = `The card at ${keyText(query)} is named ${found.name} in the card data, not ${query.name}.`
      return bounded({ ...byKey, status: 'ambiguous' }, query, joinLimitations([note, byKey.limitation]))
    }
    if (byKey.status !== 'missing') return bounded(byKey, query, joinLimitations([byKey.limitation]))
    const byName = source.byName(query.name)
    if (byName.status === 'found') {
      const note = `${keyText(query)} is not in the card data; the card shown matches the name only and may be a different print.`
      return bounded({ ...byName, status: 'ambiguous' }, query, joinLimitations([byKey.limitation, note, byName.limitation]))
    }
    return bounded(byName, query, joinLimitations([byKey.limitation, byName.limitation]))
  }
  const byName = source.byName(query.name)
  return bounded(byName, query, joinLimitations([byName.limitation]))
}

function keyText(query: { setCode: string; number: string }): string {
  return `${query.setCode.trim().toUpperCase()} ${query.number.trim().toUpperCase()}`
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

/** True when the card data knows this name (found or ambiguous). Only such names may whitelist a possessive. */
export function isKnownCardName(source: CardKnowledgeSource, name: string): boolean {
  return normalizeName(name) !== '' && source.byName(name).status !== 'missing'
}

/** True when the card at this key is found and carries this name. */
export function isKnownCardAt(source: CardKnowledgeSource, name: string, setCode: string, number: string): boolean {
  if (setCode.trim() === '' || number.trim() === '') return false
  const answer = source.byKey(setCode, number)
  return answer.status === 'found' && answer.cards.some((card) => normalizeName(card.name) === normalizeName(name))
}

function deckKey(entry: { setCode: string | null; number: string | null }): string | null {
  if (entry.setCode === null || entry.number === null || entry.setCode.trim() === '' || entry.number.trim() === '') return null
  return `${entry.setCode.trim().toUpperCase()}|${entry.number.trim().toUpperCase().replace(/^0+(?=\d)/, '')}`
}

/**
 * Deck list entries first: every distinct print by key (an entry without set
 * and number by name), so two prints of one name with different text are both
 * preloaded. Then names from events in order of appearance, through the name
 * lookup (ambiguous when the prints differ), skipping a name that is exactly
 * one keyed deck entry (already preloaded). Unique, at most MAX_PRELOADED_CARDS.
 */
export function preloadCards(source: CardKnowledgeSource, game: ReviewGameInput): CardAnswer[] {
  const answers: CardAnswer[] = []
  const seenKeys = new Set<string>()
  const seenNames = new Set<string>()
  const keyedPrints = new Map<string, Set<string>>()

  for (const entry of game.deckList) {
    if (answers.length >= MAX_PRELOADED_CARDS) return answers
    const name = normalizeName(entry.name)
    const key = deckKey(entry)
    if (key !== null) {
      const prints = keyedPrints.get(name) ?? new Set<string>()
      prints.add(key)
      keyedPrints.set(name, prints)
      if (seenKeys.has(key)) continue
      seenKeys.add(key)
      answers.push(answerCard(source, { name: entry.name, setCode: entry.setCode, number: entry.number }))
      continue
    }
    if (name === '' || seenNames.has(name)) continue
    seenNames.add(name)
    answers.push(answerCard(source, { name: entry.name, setCode: null, number: null }))
  }

  for (const cardName of game.events.flatMap((event) => event.cards)) {
    if (answers.length >= MAX_PRELOADED_CARDS) break
    const name = normalizeName(cardName)
    if (name === '' || seenNames.has(name)) continue
    seenNames.add(name)
    if (keyedPrints.get(name)?.size === 1) continue
    answers.push(answerCard(source, { name: cardName, setCode: null, number: null }))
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

// Binding to M5a's card knowledge ("Contract for M6" of the M5a plan). This is
// the only server code that imports src/cards.

const MAX_DECK_LIMITATIONS = 20
/** CardBriefSchema bounds: text beyond them is cut and the card gets a 'text' gap. */
const BRIEF = { key: 40, name: 80, subtype: 40, subtypes: 10, stage: 30, type: 30, types: 5, attacks: 6, cost: 10, damage: 20, text: 1000, abilities: 4, abilityType: 40, rulesText: 2000, typeValues: 5, value: 20, mark: 5 } as const

function toBrief(card: CardRecord): CardBrief {
  let cut = false
  const fit = (text: string, limit: number): string => {
    if (text.length <= limit) return text
    cut = true
    return clip(text, limit)
  }
  const fitNullable = (text: string | null, limit: number): string | null => (text === null ? null : fit(text, limit))
  const first = <T>(items: T[], limit: number): T[] => {
    if (items.length > limit) cut = true
    return items.slice(0, limit)
  }
  const typeValue = (tv: { type: string; value: string | null }) => ({ type: fit(tv.type, BRIEF.type), value: fitNullable(tv.value, BRIEF.value) })

  const brief: CardBrief = {
    key: fit(card.key, BRIEF.key),
    name: fit(card.name, BRIEF.name),
    supertype: card.supertype,
    subtypes: first(card.subtypes, BRIEF.subtypes).map((s) => fit(s, BRIEF.subtype)),
    stage: fitNullable(card.stage, BRIEF.stage),
    evolvesFrom: fitNullable(card.evolvesFrom, BRIEF.name),
    hp: card.hp !== null && Number.isInteger(card.hp) && card.hp >= 0 ? card.hp : null,
    types: first(card.types, BRIEF.types).map((t) => fit(t, BRIEF.type)),
    attacks: first(card.attacks, BRIEF.attacks).map((a) => ({
      name: fit(a.name, BRIEF.name),
      cost: first(a.cost, BRIEF.cost).map((c) => fit(c, BRIEF.type)),
      damage: fitNullable(a.damage, BRIEF.damage),
      text: fitNullable(a.text, BRIEF.text),
    })),
    abilities: first(card.abilities, BRIEF.abilities).map((a) => ({
      name: fit(a.name, BRIEF.name),
      type: fit(a.type, BRIEF.abilityType),
      text: fit(a.text, BRIEF.text),
    })),
    rulesText: fitNullable(card.rulesText, BRIEF.rulesText),
    weaknesses: first(card.weaknesses, BRIEF.typeValues).map(typeValue),
    resistances: first(card.resistances, BRIEF.typeValues).map(typeValue),
    retreatCost: card.retreatCost !== null && Number.isInteger(card.retreatCost) && card.retreatCost >= 0 ? card.retreatCost : null,
    regulationMark: card.regulationMark !== null && card.regulationMark.length <= BRIEF.mark ? card.regulationMark : null,
    standardLegality: card.legality.standard,
    gaps: [...card.gaps],
  }
  if (cut && !brief.gaps.includes('text')) brief.gaps.push('text')
  return brief
}

function gapsLimitation(card: CardRecord): string | null {
  return card.gaps.length === 0 ? null : describeLimitation({ kind: 'incomplete_record', key: card.key, gaps: card.gaps })
}

function fromKeyLookup(result: KeyLookup, query: CardAnswer['query']): CardAnswer {
  switch (result.status) {
    case 'found':
      return { status: 'found', query, cards: [toBrief(result.card)], limitation: gapsLimitation(result.card) }
    case 'collision':
      return {
        status: 'ambiguous',
        query,
        cards: result.candidates.slice(0, MAX_CARDS).map(toBrief),
        limitation: describeLimitation({ kind: 'key_collision', key: result.key, sourceIds: result.candidates.map((c) => c.sourceId) }),
      }
    case 'unknown_set':
      return { status: 'missing', query, cards: [], limitation: describeLimitation({ kind: 'unknown_set', setCode: result.setCode, lines: 1 }) }
    case 'unknown_card':
      return {
        status: 'missing',
        query,
        cards: [],
        limitation: describeLimitation({ kind: 'unknown_card', key: result.key, sourceFailure: result.sourceFailure }),
      }
  }
}

function fromNameLookup(result: NameLookup, query: CardAnswer['query']): CardAnswer {
  switch (result.status) {
    case 'unique': {
      const card = result.variants[0].representative
      return { status: 'found', query, cards: [toBrief(card)], limitation: gapsLimitation(card) }
    }
    case 'ambiguous':
      return {
        status: 'ambiguous',
        query,
        cards: result.variants.slice(0, MAX_CARDS).map((v) => toBrief(v.representative)),
        limitation: describeLimitation({ kind: 'ambiguous_name', name: result.query, variants: result.variants.length }),
      }
    case 'not_found':
      return { status: 'missing', query, cards: [], limitation: describeLimitation({ kind: 'name_not_found', name: result.query }) }
  }
}

/** A CardKnowledgeSource over an M5a index. Lookups never guess: collisions and ambiguous names stay ambiguous. */
export function createM5aCardSource(index: CardIndex): CardKnowledgeSource {
  return {
    dataVersion: index.artifact.dataVersion,
    artifactNotes: index.artifact.limitations.filter((l) => l.kind === 'field_not_in_source').map((l) => describeLimitation(l)),
    byKey: (setCode, number) => fromKeyLookup(lookupByKey(index, setCode, number), { name: '', setCode, number }),
    byName: (name) => fromNameLookup(lookupByName(index, name), { name, setCode: null, number: null }),
    deckCoverage: (refs) => {
      const report = coverageFor(index, refs)
      return {
        lines: report.lines,
        cards: report.cards,
        limitations: report.limitations.slice(0, MAX_DECK_LIMITATIONS).map((l) => describeLimitation(l)),
      }
    },
  }
}

type ReadText = (path: string) => Promise<string>

const readUtf8: ReadText = (file) => readFileFs(file, 'utf8')

/** One load per reader and path for the life of the instance (the artifact is a few MB). */
const loaded = new WeakMap<ReadText, Map<string, Promise<CardKnowledgeSource>>>()

/** Errors that mean the file is not there, as opposed to a read that may succeed later. */
const ABSENT_CODES = new Set(['ENOENT', 'ENOTDIR'])

function isAbsent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && ABSENT_CODES.has(String(error.code))
}

/** `cache` is false only for a read error that may be transient, so the next call reads again. */
async function readSource(readFile: ReadText, file: string): Promise<{ source: CardKnowledgeSource; cache: boolean }> {
  let text: string
  try {
    text = await readFile(file)
  } catch (error) {
    return { source: EMPTY_CARD_SOURCE, cache: isAbsent(error) }
  }
  try {
    return { source: createM5aCardSource(createCardIndex(parseCardKnowledgeText(text))), cache: true }
  } catch {
    // Invalid JSON or another schema version: review without card data, stated as a limitation.
    return { source: EMPTY_CARD_SOURCE, cache: true }
  }
}

/**
 * Reads CARD_KNOWLEDGE_FILE under cwd; never throws (falls back to EMPTY_CARD_SOURCE).
 * A successful load, a missing file or a bad file is kept for the instance; a transient read error is not.
 */
export function loadCardSource(deps?: { readFile?: ReadText; cwd?: string }): Promise<CardKnowledgeSource> {
  const readFile = deps?.readFile ?? readUtf8
  const file = path.join(deps?.cwd ?? process.cwd(), CARD_KNOWLEDGE_FILE)
  let byPath = loaded.get(readFile)
  if (byPath === undefined) {
    byPath = new Map()
    loaded.set(readFile, byPath)
  }
  const cached = byPath.get(file)
  if (cached !== undefined) return cached
  const cache = byPath
  const pending = readSource(readFile, file).then(({ source, cache: keep }) => {
    if (!keep) cache.delete(file)
    return source
  })
  byPath.set(file, pending)
  return pending
}
