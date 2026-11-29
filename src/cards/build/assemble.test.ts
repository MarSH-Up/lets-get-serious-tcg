import { describe, expect, it } from 'vitest'
import spinarak from '../__fixtures__/tcgdex/card-me03-001.json'
import set30th from '../__fixtures__/tcgdex/set-30th.json'
import set30thC from '../__fixtures__/tcgdex/set-30th-c.json'
import setMe03 from '../__fixtures__/tcgdex/set-me03.json'
import { parseCardKnowledgeText } from '../schema.ts'
import type { CardRecord, CardScope, CardSet } from '../types.ts'
import { assembleArtifact, serializeArtifact, TCGDEX_SOURCE } from './assemble.ts'
import type { AssembleInput } from './assemble.ts'
import { mapTcgdexCard, mapTcgdexSet } from './mapTcgdex.ts'
import { TcgdexCard, TcgdexSet } from './tcgdexSchemas.ts'

const scope: CardScope = { source: 'tcgdex', series: ['me'], excludedSets: [] }

function setOf(raw: unknown): CardSet {
  const mapped = mapTcgdexSet(TcgdexSet.parse(raw))
  if (!mapped) throw new Error('fixture set has no code')
  return mapped
}

function cardIn(set: CardSet, localId: string, retrievedAt: string, overrides: Record<string, unknown> = {}): CardRecord {
  const raw = TcgdexCard.parse({ ...spinarak, id: `${set.sourceId}-${localId}`, localId, ...overrides })
  return mapTcgdexCard(raw, set, retrievedAt)
}

const por = setOf(setMe03)
const thirtieth = setOf(set30th)
const thirtiethC = setOf(set30thC)

function baseInput(): AssembleInput {
  return {
    scope,
    sets: [por, thirtieth, thirtiethC],
    cards: [
      cardIn(por, '002', '2026-11-29T10:00:00.000Z'),
      cardIn(por, '001', '2026-11-29T10:05:00.000Z'),
      cardIn(thirtiethC, '001', '2026-11-29T10:01:00.000Z'),
      cardIn(thirtieth, '001', '2026-11-29T10:02:00.000Z'),
    ],
    failures: [],
  }
}

describe('assembleArtifact', () => {
  it('shared set code produces key_collision limitation', () => {
    const artifact = assembleArtifact(baseInput())
    expect(artifact.limitations).toContainEqual({
      kind: 'key_collision',
      key: '30C|1',
      sourceIds: ['30th-001', '30th-c-001'],
    })
    expect(artifact.cards.filter((c) => c.key === '30C|1')).toHaveLength(2)
    expect(artifact.limitations.filter((l) => l.kind === 'key_collision')).toHaveLength(1)
  })

  it('two records of one set with the same normalized number are a key_collision', () => {
    const artifact = assembleArtifact({
      ...baseInput(),
      cards: [cardIn(por, 'A1', '2026-11-29T10:00:00.000Z'), cardIn(por, 'a1', '2026-11-29T10:00:00.000Z')],
    })
    expect(artifact.limitations).toContainEqual({
      kind: 'key_collision',
      key: 'POR|A1',
      sourceIds: ['me03-A1', 'me03-a1'],
    })
  })

  it('source failures become limitations', () => {
    const artifact = assembleArtifact({
      ...baseInput(),
      failures: [
        { sourceId: 'me06-045', key: 'DLR|45', reason: 'not_found' },
        { sourceId: 'abc', key: null, reason: 'no_set_code' },
      ],
    })
    expect(artifact.limitations).toContainEqual({
      kind: 'source_failure',
      sourceId: 'me06-045',
      key: 'DLR|45',
      reason: 'not_found',
    })
    const failureIds = artifact.limitations.flatMap((l) => (l.kind === 'source_failure' ? [l.sourceId] : []))
    expect(failureIds).toEqual(['abc', 'me06-045'])
  })

  it('ruleBoxText limitation is always present', () => {
    const artifact = assembleArtifact({ scope, sets: [], cards: [], failures: [] })
    expect(artifact.limitations).toEqual([
      {
        kind: 'field_not_in_source',
        field: 'ruleBoxText',
        note: 'TCGdex does not provide rule box text (Pokémon ex, Mega Evolution ex, Tera, ACE SPEC); rulesText holds only the card effect text.',
      },
    ])
    expect(parseCardKnowledgeText(serializeArtifact(artifact))).toEqual(artifact)
  })

  it('sorts cards by key then sourceId and sets by release date then sourceId', () => {
    const artifact = assembleArtifact(baseInput())
    expect(artifact.cards.map((c) => c.sourceId)).toEqual([
      '30th-001',
      '30th-c-001',
      'me03-001',
      'me03-002',
    ])
    expect(artifact.sets.map((s) => s.sourceId)).toEqual(['me03', '30th', '30th-c'])
    expect(artifact.generatedAt).toBe('2026-11-29T10:05:00.000Z')
  })

  it('carries the source constant and scope', () => {
    const artifact = assembleArtifact(baseInput())
    expect(artifact.source).toEqual(TCGDEX_SOURCE)
    expect(artifact.source.licenseNotice).toContain('Copyright (c) 2021 TCGdex')
    expect(artifact.scope).toEqual(scope)
    expect(artifact.format).toBe('lgs-card-knowledge')
    expect(artifact.schemaVersion).toBe(1)
    expect(artifact.dataVersion).toMatch(/^tcgdex-[0-9a-f]{16}$/)
  })

  it('equal input gives byte-identical output and dataVersion', () => {
    const a = assembleArtifact(baseInput())
    const reordered = baseInput()
    reordered.cards.reverse()
    reordered.sets.reverse()
    const b = assembleArtifact(reordered)
    expect(serializeArtifact(b)).toBe(serializeArtifact(a))
    expect(b.dataVersion).toBe(a.dataVersion)
  })

  it('dataVersion ignores retrievedAt', () => {
    const a = assembleArtifact(baseInput())
    const later = baseInput()
    later.cards = later.cards.map((c) => ({ ...c, retrievedAt: '2027-01-01T00:00:00.000Z' }))
    const b = assembleArtifact(later)
    expect(b.generatedAt).not.toBe(a.generatedAt)
    expect(b.dataVersion).toBe(a.dataVersion)
  })

  it('changing sourceUpdatedAt changes dataVersion', () => {
    const a = assembleArtifact(baseInput())
    const changed = baseInput()
    changed.cards = changed.cards.map((c) => ({ ...c, sourceUpdatedAt: '2027-01-01T00:00:00+00:00' }))
    expect(assembleArtifact(changed).dataVersion).not.toBe(a.dataVersion)
  })

  it('changing one attack text changes dataVersion', () => {
    const a = assembleArtifact(baseInput())
    const changed = baseInput()
    const first = changed.cards[0]
    if (!first) throw new Error('fixture missing')
    changed.cards[0] = {
      ...first,
      attacks: first.attacks.map((atk) => ({ ...atk, text: 'Changed text.' })),
    }
    expect(assembleArtifact(changed).dataVersion).not.toBe(a.dataVersion)
  })
})

describe('serializeArtifact', () => {
  it('serialized cards are one per line and parse back', () => {
    const a = assembleArtifact({
      ...baseInput(),
      failures: [{ sourceId: 'me06-045', key: 'DLR|45', reason: 'not_found' }],
    })
    const text = serializeArtifact(a)
    expect(parseCardKnowledgeText(text)).toEqual(a)
    expect(text.endsWith('\n')).toBe(true)

    const empty = serializeArtifact({ ...a, sets: [], cards: [], limitations: [] })
    const records = a.cards.length + a.sets.length + a.limitations.length
    // Each of the three arrays goes from one line ("[]") to open + records + close.
    expect(text.split('\n').length).toBe(empty.split('\n').length + 3 + records)

    for (const line of text.split('\n')) {
      expect(line.split('"key":').length - 1).toBeLessThanOrEqual(1)
    }
    const recordLines = text.split('\n').filter((line) => /^ {4}\{.*\},?$/.test(line))
    expect(recordLines).toHaveLength(records)
  })

  it('writes top-level keys in contract order', () => {
    const text = serializeArtifact(assembleArtifact(baseInput()))
    const order = Object.keys(JSON.parse(text) as Record<string, unknown>)
    expect(order).toEqual([
      'format',
      'schemaVersion',
      'dataVersion',
      'generatedAt',
      'source',
      'scope',
      'sets',
      'cards',
      'limitations',
    ])
  })
})
