import type { CardBrief } from '../../../shared/ai/tools.ts'
import type { CardAnswer, CardKnowledgeSource, DeckCardCoverage } from '../cardKnowledge.ts'

/**
 * A small hand-built card source with fictional cards, for tests only.
 * It does not import src/cards: it mimics the M5a contract (exact keys,
 * exact normalized names, never fuzzy) closely enough for the M6 server tests.
 */

const testmonBasic: CardBrief = {
  key: 'TST|1',
  name: 'Testmon',
  supertype: 'Pokemon',
  subtypes: ['Basic'],
  stage: 'Basic',
  evolvesFrom: null,
  hp: 70,
  types: ['Colorless'],
  attacks: [{ name: 'Tackle', cost: ['Colorless'], damage: '20', text: null }],
  abilities: [],
  rulesText: null,
  weaknesses: [{ type: 'Fighting', value: 'x2' }],
  resistances: [],
  retreatCost: 1,
  regulationMark: 'H',
  standardLegality: 'legal',
  gaps: [],
}

const testmonAlt: CardBrief = {
  ...testmonBasic,
  key: 'TSU|4',
  hp: 80,
  attacks: [
    {
      name: 'Probe Strike',
      cost: ['Colorless', 'Colorless'],
      damage: '30+',
      text: 'Flip a coin. If heads, this attack does 30 more damage.',
    },
  ],
  regulationMark: 'G',
  standardLegality: 'not_legal',
}

const probeEnergy: CardBrief = {
  key: 'TST|9',
  name: 'Probe Energy',
  supertype: 'Energy',
  subtypes: ['Special'],
  stage: null,
  evolvesFrom: null,
  hp: null,
  types: [],
  attacks: [],
  abilities: [],
  rulesText: 'As long as this card is attached to a Pokemon, it provides 1 Colorless Energy.',
  weaknesses: [],
  resistances: [],
  retreatCost: null,
  regulationMark: 'H',
  standardLegality: 'legal',
  gaps: [],
}

export const FIXTURE_CARDS: readonly CardBrief[] = [testmonBasic, testmonAlt, probeEnergy]

function fixtureKey(setCode: string, number: string): string {
  return `${setCode.trim().toUpperCase()}|${number.trim().toUpperCase().replace(/^0+(?=\d)/, '')}`
}

function fixtureName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ')
}

function byKey(setCode: string, number: string): CardAnswer {
  const query = { name: '', setCode, number }
  const key = fixtureKey(setCode, number)
  const card = FIXTURE_CARDS.find(c => c.key === key)
  if (card) return { status: 'found', query, cards: [card], limitation: null }
  return { status: 'missing', query, cards: [], limitation: `The card ${key} is not in the card data.` }
}

function byName(name: string): CardAnswer {
  const query = { name, setCode: null, number: null }
  const matches = FIXTURE_CARDS.filter(c => fixtureName(c.name) === fixtureName(name))
  if (matches.length === 1) return { status: 'found', query, cards: matches, limitation: null }
  if (matches.length > 1) {
    return {
      status: 'ambiguous',
      query,
      cards: matches.slice(0, 3),
      limitation: `The name ${matches[0].name} matches ${matches.length} cards with different text.`,
    }
  }
  return { status: 'missing', query, cards: [], limitation: 'No card with this name is in the card data.' }
}

function deckCoverage(refs: { count: number; set: string; number: string; name: string }[]): DeckCardCoverage {
  const resolved = refs.filter(r => byKey(r.set, r.number).status === 'found')
  const limitations = refs
    .filter(r => !resolved.includes(r))
    .map(r => `The card ${fixtureKey(r.set, r.number)} is not in the card data.`)
  return {
    lines: { total: refs.length, resolved: resolved.length },
    cards: { total: refs.reduce((s, r) => s + r.count, 0), resolved: resolved.reduce((s, r) => s + r.count, 0) },
    limitations: limitations.slice(0, 20),
  }
}

export function fixtureCardSource(): CardKnowledgeSource {
  return {
    dataVersion: 'fixture-1',
    artifactNotes: ['Rule-box text, such as prize rules, is not in the card data.'],
    byKey,
    byName,
    deckCoverage,
  }
}
