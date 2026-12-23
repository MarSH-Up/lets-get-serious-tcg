import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { smallArtifact } from '../../src/cards/__fixtures__/artifact.ts'
import { CARD_KNOWLEDGE_FILE, createCardIndex } from '../../src/cards/index.ts'
import type { CardKnowledgeArtifact } from '../../src/cards/index.ts'
import { CardBriefSchema, toolResultSchema } from '../../shared/ai/tools.ts'
import {
  answerCard,
  cardToolResult,
  createM5aCardSource,
  EMPTY_CARD_SOURCE,
  isKnownCardAt,
  isKnownCardName,
  loadCardSource,
  preloadCards,
} from './cardKnowledge.ts'

const NOW = '2026-11-29T10:00:00.000Z'

function source(artifact: CardKnowledgeArtifact = smallArtifact) {
  return createM5aCardSource(createCardIndex(artifact))
}

describe('createM5aCardSource', () => {
  it('found, ambiguous name, key collision, unknown set and unknown card map as specified', () => {
    const cards = source()

    const found = cards.byKey('TST', '2')
    expect(found.status).toBe('found')
    expect(found.cards.map((c) => c.key)).toEqual(['TST|2'])
    expect(found.cards[0].rulesText).toBe('Search your deck for a Basic Pokemon and put it into your hand.')
    expect(found.limitation).toBeNull()

    const unique = cards.byName('Probe Ball')
    expect(unique.status).toBe('found')
    expect(unique.cards.map((c) => c.key)).toEqual(['TST|2'])

    const ambiguous = cards.byName('Testmon')
    expect(ambiguous.status).toBe('ambiguous')
    expect(ambiguous.cards.map((c) => c.key)).toEqual(['TST|1', 'TSU|8'])
    expect(ambiguous.limitation).toContain('2 different card texts')

    const collision = cards.byKey('TCC', '1')
    expect(collision.status).toBe('ambiguous')
    expect(collision.cards.map((c) => c.name).sort()).toEqual(['Alphamon', 'Betamon'])
    expect(collision.limitation).toContain('2 different cards')

    const unknownSet = cards.byKey('ZZZ', '1')
    expect(unknownSet.status).toBe('missing')
    expect(unknownSet.cards).toEqual([])
    expect(unknownSet.limitation).toContain('Set ZZZ is not in the card data')

    const unknownCard = cards.byKey('TST', '99')
    expect(unknownCard.status).toBe('missing')
    expect(unknownCard.limitation).toContain('Card TST|99 is not in the card data')

    const sourceFailure = cards.byKey('TSU', '10')
    expect(sourceFailure.status).toBe('missing')
    expect(sourceFailure.limitation).toContain('could not be fetched')

    const notFound = cards.byName('Nobodymon')
    expect(notFound.status).toBe('missing')
    expect(notFound.limitation).toContain('is not in the card data')

    for (const answer of [found, unique, ambiguous, collision]) {
      for (const card of answer.cards) expect(CardBriefSchema.safeParse(card).success).toBe(true)
    }
  })

  it('a basic Energy written as decklists write it resolves at its key to the Basic Energy card as found', () => {
    const cards = source()
    const answer = answerCard(cards, { name: 'Probe Energy', setCode: 'TST', number: '3' })
    expect(answer.status).toBe('found')
    expect(answer.cards.map((c) => c.name)).toEqual(['Basic Probe Energy'])
    expect(isKnownCardAt(cards, 'Probe Energy', 'TST', '3')).toBe(true)
    expect(isKnownCardName(cards, 'Probe Energy')).toBe(true)
  })

  it('a lowercase set code and a zero-padded number resolve to the same key', () => {
    const cards = source()
    const answer = answerCard(cards, { name: 'Probe Ball', setCode: 'tst', number: '002' })
    expect(answer.status).toBe('found')
    expect(answer.cards.map((c) => c.key)).toEqual(['TST|2'])
    expect(isKnownCardAt(cards, 'Probe Ball', ' tst ', '02')).toBe(true)
  })

  it('preload dedupes deck lines by the library key and event names by the library name', () => {
    const cards = source()
    const game = {
      deckList: [
        { name: 'Probe Energy', setCode: 'TST', number: '3', quantity: 4 },
        { name: 'Basic Probe Energy', setCode: 'tst', number: '003', quantity: 2 },
      ],
      events: [{ cards: ['basic probe energy', 'Probe Energy'] }],
    } as unknown as Parameters<typeof preloadCards>[1]
    const answers = preloadCards(cards, game)
    expect(answers).toHaveLength(1)
    expect(answers[0].status).toBe('found')
  })

  it('dataVersion and artifact notes come from the artifact', () => {
    const cards = source()
    expect(cards.dataVersion).toBe('tcgdex-0123456789abcdef')
    expect(cards.artifactNotes).toEqual(['The card source does not provide rule-box text.'])
  })

  it('deckCoverage reports resolved lines and one sentence per limitation', () => {
    const coverage = source().deckCoverage([
      { count: 4, set: 'TST', number: '1', name: 'Testmon' },
      { count: 2, set: 'TSU', number: '9', name: 'Gapmon' },
      { count: 1, set: 'ZZZ', number: '5', name: 'Futuremon' },
      { count: 3, set: 'TCC', number: '1', name: 'Alphamon' },
    ])
    expect(coverage.lines).toEqual({ total: 4, resolved: 2 })
    expect(coverage.cards).toEqual({ total: 10, resolved: 6 })
    expect(coverage.limitations).toHaveLength(3)
    expect(coverage.limitations[0]).toContain('Set ZZZ')
    expect(coverage.limitations.some((l) => l.includes('TCC|1'))).toBe(true)
    expect(coverage.limitations.some((l) => l.includes('TSU|9') && l.includes('regulationMark'))).toBe(true)
  })

  it('a card with gaps is found and carries its gaps', () => {
    const answer = source().byKey('TSU', '9')
    expect(answer.status).toBe('found')
    expect(answer.cards[0].gaps).toEqual(['regulationMark', 'legality'])
    expect(answer.cards[0].standardLegality).toBe('unknown')
    expect(answer.limitation).toContain('missing regulationMark, legality')
  })

  it('long card text is cut to the CardBrief limits and flagged as a text gap', () => {
    const long = 'x'.repeat(5000)
    const base = smallArtifact.cards[3]
    const artifact: CardKnowledgeArtifact = {
      ...smallArtifact,
      cards: [
        ...smallArtifact.cards.filter((c) => c.key !== base.key),
        {
          ...base,
          rulesText: long,
          attacks: Array.from({ length: 8 }, (_, i) => ({ name: `A${i}`, cost: [], damage: null, text: long })),
        },
      ],
    }
    const cards = source(artifact)
    const answer = answerCard(cards, { name: 'Probe Ball', setCode: 'TST', number: '2' })
    const brief = answer.cards[0]
    expect(CardBriefSchema.safeParse(brief).success).toBe(true)
    expect(brief.rulesText?.length).toBe(2000)
    expect(brief.attacks).toHaveLength(6)
    expect(brief.gaps).toContain('text')
    expect(toolResultSchema('get_card').safeParse(cardToolResult(answer, cards, NOW)).success).toBe(true)
  })
})

describe('loadCardSource', () => {
  it('missing artifact file or a wrong schemaVersion falls back to EMPTY_CARD_SOURCE', async () => {
    const missing = vi.fn(async () => {
      throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' })
    })
    expect(await loadCardSource({ readFile: missing, cwd: '/fixture-a' })).toBe(EMPTY_CARD_SOURCE)

    const wrongVersion = vi.fn(async () => JSON.stringify({ ...smallArtifact, schemaVersion: 2 }))
    expect(await loadCardSource({ readFile: wrongVersion, cwd: '/fixture-b' })).toBe(EMPTY_CARD_SOURCE)

    const notJson = vi.fn(async () => 'not json')
    expect(await loadCardSource({ readFile: notJson, cwd: '/fixture-c' })).toBe(EMPTY_CARD_SOURCE)
  })

  it('the file is read once for two calls', async () => {
    const readFile = vi.fn(async () => JSON.stringify(smallArtifact))
    const first = await loadCardSource({ readFile, cwd: '/fixture-d' })
    const second = await loadCardSource({ readFile, cwd: '/fixture-d' })
    expect(readFile).toHaveBeenCalledTimes(1)
    expect(second).toBe(first)
    expect(first.dataVersion).toBe('tcgdex-0123456789abcdef')
  })

  it('a transient read error is not cached; a missing file and a bad file are', async () => {
    let calls = 0
    const flaky = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })
      return JSON.stringify(smallArtifact)
    })
    // A transient failure is a retryable service error, never an empty source that would read as "no card data".
    await expect(loadCardSource({ readFile: flaky, cwd: '/fixture-f' })).rejects.toMatchObject({ code: 'upstream_unavailable' })
    expect((await loadCardSource({ readFile: flaky, cwd: '/fixture-f' })).dataVersion).toBe('tcgdex-0123456789abcdef')
    await loadCardSource({ readFile: flaky, cwd: '/fixture-f' })
    expect(flaky).toHaveBeenCalledTimes(2)

    const absent = vi.fn(async () => {
      throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' })
    })
    await loadCardSource({ readFile: absent, cwd: '/fixture-g' })
    await loadCardSource({ readFile: absent, cwd: '/fixture-g' })
    expect(absent).toHaveBeenCalledTimes(1)

    const bad = vi.fn(async () => 'not json')
    await loadCardSource({ readFile: bad, cwd: '/fixture-h' })
    await loadCardSource({ readFile: bad, cwd: '/fixture-h' })
    expect(bad).toHaveBeenCalledTimes(1)
  })

  it('isKnownCardName and isKnownCardAt only vouch for names the card data has', () => {
    const cards = source()
    expect(isKnownCardName(cards, 'Probe Ball')).toBe(true)
    expect(isKnownCardName(cards, 'Testmon')).toBe(true)
    expect(isKnownCardName(cards, "Rivalcat's Othermon")).toBe(false)
    expect(isKnownCardName(EMPTY_CARD_SOURCE, 'Probe Ball')).toBe(false)
    expect(isKnownCardAt(cards, 'probe ball', 'TST', '2')).toBe(true)
    expect(isKnownCardAt(cards, "Rivalcat's Ball", 'TST', '2')).toBe(false)
    expect(isKnownCardAt(cards, 'Probe Ball', 'TST', '99')).toBe(false)
  })

  it('the path is CARD_KNOWLEDGE_FILE under cwd', async () => {
    const readFile = vi.fn(async () => JSON.stringify(smallArtifact))
    await loadCardSource({ readFile, cwd: '/fixture-e' })
    expect(readFile).toHaveBeenCalledWith(path.join('/fixture-e', CARD_KNOWLEDGE_FILE))
  })
})
