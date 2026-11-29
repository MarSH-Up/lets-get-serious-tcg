import { describe, it, expect } from 'vitest'
import { PlanTemplate, PlanTemplateError, draftPlanImport, exportPlanTemplate } from './planJson'
import type { Archetype, Deck, DeckVersion, TestingPlan } from '../types'

const DECK: Deck = { id: 'd1', name: 'Dragapult Dusknoir', archetype: 'Dragapult', createdAt: '2026-08-01T00:00:00.000Z' }
const V1: DeckVersion = { id: 'v1', deckId: 'd1', versionLabel: 'v1.0.0', createdAt: '2026-08-01T00:00:00.000Z' }
const V2: DeckVersion = { id: 'v2', deckId: 'd1', versionLabel: 'v1.1.0', createdAt: '2026-08-05T00:00:00.000Z' }

const ARCHETYPES: Archetype[] = [
  { id: 'gardevoir-ex', name: 'Gardevoir ex', icons: [], source: 'seed', updatedAt: '2026-08-01T00:00:00.000Z' },
  { id: 'charizard-ex', name: 'Charizard ex', icons: [], source: 'seed', updatedAt: '2026-08-01T00:00:00.000Z' },
]

const PLAN: TestingPlan = {
  id: 'plan-1',
  name: 'Gardevoir tech test',
  deckId: 'd1',
  deckVersionId: 'v2',
  deckName: 'Dragapult Dusknoir',
  versionLabel: 'v1.1.0',
  baselineVersionId: 'v1',
  baselineVersionLabel: 'v1.0.0',
  hypothesis: 'The new tech beats Gardevoir ex',
  format: 'bo3',
  targets: [
    { archetypeId: 'gardevoir-ex', archetypeName: 'Gardevoir ex', targetMatches: 5, targetWinRate: 60 },
    { archetypeId: 'charizard-ex', archetypeName: 'Charizard ex', targetMatches: 3 },
  ],
  skillObjectives: [],
  origin: { kind: 'manual' },
  revisions: [{ at: '2026-08-06T00:00:00.000Z', field: 'hypothesis', previous: 'old' }],
  status: 'completed',
  verdict: 'confirmed',
  verdictNotes: 'private',
  notes: 'Bring sleeves',
  conclusions: 'private conclusions',
  createdAt: '2026-08-05T00:00:00.000Z',
  updatedAt: '2026-08-06T00:00:00.000Z',
  completedAt: '2026-08-07T00:00:00.000Z',
}

function template(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'lgs-testing-plan',
    version: 1,
    name: 'Gardevoir tech test',
    deck: { name: 'Dragapult Dusknoir', versionLabel: 'v1.1.0' },
    hypothesis: 'The new tech beats Gardevoir ex',
    format: 'bo3',
    targets: [{ archetypeId: 'gardevoir-ex', archetypeName: 'Gardevoir ex', targetMatches: 5 }],
    ...overrides,
  }
}

const draft = (value: unknown, versions = [V1, V2], decks = [DECK]) =>
  draftPlanImport(JSON.stringify(value), versions, decks, ARCHETYPES)

describe('PlanTemplate', () => {
  it('accepts a well-formed template', () => {
    expect(PlanTemplate.safeParse(template()).success).toBe(true)
  })

  it('template with duplicate targets is rejected', () => {
    const sameId = template({
      targets: [
        { archetypeId: 'gardevoir-ex', archetypeName: 'Gardevoir ex', targetMatches: 2 },
        { archetypeId: 'gardevoir-ex', archetypeName: 'Gardevoir', targetMatches: 3 },
      ],
    })
    const sameName = template({
      targets: [
        { archetypeName: 'Gardevoir ex', targetMatches: 2 },
        { archetypeName: ' gardevoir EX ', targetMatches: 3 },
      ],
    })
    expect(PlanTemplate.safeParse(sameId).success).toBe(false)
    expect(PlanTemplate.safeParse(sameName).success).toBe(false)
  })

  it('template with fractional targetMatches is rejected', () => {
    const fractional = template({ targets: [{ archetypeName: 'Gardevoir ex', targetMatches: 2.5 }] })
    const zero = template({ targets: [{ archetypeName: 'Gardevoir ex', targetMatches: 0 }] })
    expect(PlanTemplate.safeParse(fractional).success).toBe(false)
    expect(PlanTemplate.safeParse(zero).success).toBe(false)
  })

  it('rejects other kinds and versions', () => {
    expect(PlanTemplate.safeParse(template({ kind: 'something-else' })).success).toBe(false)
    expect(PlanTemplate.safeParse(template({ version: 2 })).success).toBe(false)
  })
})

describe('exportPlanTemplate', () => {
  it('template excludes internal ids except archetype ids', () => {
    const exported = exportPlanTemplate(PLAN)
    const text = JSON.stringify(exported)

    expect(exported.kind).toBe('lgs-testing-plan')
    expect(exported.version).toBe(1)
    expect(exported.deck).toEqual({ name: 'Dragapult Dusknoir', versionLabel: 'v1.1.0' })
    expect(exported.baselineVersionLabel).toBe('v1.0.0')
    expect(exported.targets.map(t => t.archetypeId)).toEqual(['gardevoir-ex', 'charizard-ex'])
    for (const internal of ['plan-1', '"d1"', '"v1"', '"v2"', 'private', 'revisions', 'status', 'verdict', 'createdAt', 'deckId']) {
      expect(text).not.toContain(internal)
    }
    expect(PlanTemplate.safeParse(exported).success).toBe(true)
  })
})

describe('draftPlanImport', () => {
  it('round trip export → draft resolves everything for the same data', () => {
    const result = draftPlanImport(JSON.stringify(exportPlanTemplate(PLAN)), [V1, V2], [DECK], ARCHETYPES)

    expect(result.versionCandidates).toEqual([V2])
    expect(result.targets.map(t => t.resolved?.id)).toEqual(['gardevoir-ex', 'charizard-ex'])
    expect(result.template.name).toBe(PLAN.name)
  })

  it('ambiguous version yields no preselection', () => {
    const twin: Deck = { ...DECK, id: 'd2' }
    const twinVersion: DeckVersion = { ...V2, id: 'v9', deckId: 'd2' }
    const result = draft(template(), [V1, V2, twinVersion], [DECK, twin])
    expect(result.versionCandidates.map(v => v.id).sort()).toEqual(['v2', 'v9'])
  })

  it('offers no candidate version when the deck or label does not match', () => {
    expect(draft(template({ deck: { name: 'Charizard', versionLabel: 'v1.1.0' } })).versionCandidates).toEqual([])
    expect(draft(template({ deck: { name: 'Dragapult Dusknoir', versionLabel: 'v7' } })).versionCandidates).toEqual([])
  })

  it('resolves a target by name when it has no id', () => {
    const result = draft(template({ targets: [{ archetypeName: ' charizard EX ', targetMatches: 2 }] }))
    expect(result.targets[0].resolved?.id).toBe('charizard-ex')
  })

  it('prefers the id over a different name', () => {
    const result = draft(template({ targets: [{ archetypeId: 'gardevoir-ex', archetypeName: 'Charizard ex', targetMatches: 2 }] }))
    expect(result.targets[0].resolved?.id).toBe('gardevoir-ex')
  })

  it('unknown archetype requires a pick', () => {
    const result = draft(template({ targets: [{ archetypeId: 'nope', archetypeName: 'Mystery deck', targetMatches: 2 }] }))
    expect(result.targets[0].resolved).toBeUndefined()
    expect(result.targets[0].input.archetypeName).toBe('Mystery deck')
  })

  it('does not guess between archetypes that share a name', () => {
    const clone: Archetype = { ...ARCHETYPES[0], id: 'gardevoir-clone' }
    const result = draftPlanImport(
      JSON.stringify(template({ targets: [{ archetypeName: 'Gardevoir ex', targetMatches: 2 }] })),
      [V2], [DECK], [...ARCHETYPES, clone],
    )
    expect(result.targets[0].resolved).toBeUndefined()
    expect(result.targets[0].candidates.map(a => a.id).sort()).toEqual(['gardevoir-clone', 'gardevoir-ex'])
  })

  it('invalid template rejected with a readable error', () => {
    expect(() => draftPlanImport('not json', [V1], [DECK], ARCHETYPES)).toThrow(PlanTemplateError)
    expect(() => draftPlanImport('not json', [V1], [DECK], ARCHETYPES)).toThrow('not valid JSON')
    expect(() => draft({ kind: 'lets-get-serious-export' })).toThrow('not a testing plan template')
    expect(() => draft(template({ targets: [] }))).toThrow(/target/i)
    expect(() => draft(template({ targets: [{ archetypeName: 'Gardevoir ex', targetMatches: 1.5 }] })))
      .toThrow(/targets\.0\.targetMatches/)
    try {
      draft(template({ hypothesis: '' }))
    } catch (e) {
      expect((e as Error).message).not.toContain('ZodError')
    }
  })

  it('never writes or mutates its inputs', () => {
    const versions = [V1, V2]
    const archetypes = [...ARCHETYPES]
    draftPlanImport(JSON.stringify(template()), versions, [DECK], archetypes)
    expect(versions).toEqual([V1, V2])
    expect(archetypes).toEqual(ARCHETYPES)
  })
})
