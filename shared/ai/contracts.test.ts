import { describe, it, expect } from 'vitest'
import { MAX_LOG_EVENTS, MAX_TOOL_CALLS_PER_REVIEW } from './limits.ts'
import { GAME_FORMATS, HIDDEN_INFORMATION, PLAYER_DIAGNOSIS_FIELDS, ReviewGameInputSchema, SESSION_TYPES } from './gameInput.ts'
import type { LogEvent, ReviewGameInput } from './gameInput.ts'
import { clampReviewText, FINDING_ID_RE, FindingSchema, OUTPUT_TEXT_LIMITS, ReviewOutputSchema } from './reviewOutput.ts'
import type { ReviewOutput } from './reviewOutput.ts'
import {
  CARD_ROLES,
  clampRate,
  CoverageSchema,
  HYPOTHESIS_VERDICTS,
  MAX_ROWS_WITH_DECKLISTS,
  PLAN_FORMATS,
  PLAN_ORIGIN_KINDS,
  PLAN_STATUSES,
  OFFICIAL_VALUES,
  SERIES_END_REASONS,
  TOOL_CALL_CAPS,
  TOURNAMENT_SETTINGS,
  TOOL_DATA_SCHEMAS,
  TOOL_DESCRIPTIONS,
  TOOL_INPUT_SCHEMAS,
  TOOL_NAMES,
  toolResultSchema,
  validateToolInput,
} from './tools.ts'
import { ACCESS_REASONS, AI_ERROR_CODES, ErrorResponseSchema, ReviewRequestSchema, ReviewResponseSchema, StatusResponseSchema } from './protocol.ts'

function event(i: number): LogEvent {
  return {
    id: `e${i}`,
    parentId: null,
    turn: 1,
    turnPlayer: 'me',
    actor: 'me',
    type: 'draw',
    cards: ['Testmon'],
    count: 1,
    text: 'Player drew Testmon.',
    certainty: 'observed',
    inferredFrom: null,
  }
}

const unknownFact = { value: null, certainty: 'unknown', rule: null } as const

function game(events: LogEvent[] = [event(1)]): ReviewGameInput {
  return {
    parserVersion: 2,
    context: {
      gameId: 'g1',
      seriesId: 's1',
      gameNumber: 1,
      bestOf: 3,
      sessionType: 'league',
      date: '2026-11-29',
      format: 'standard',
      myDeck: { deckId: 'd1', deckVersionId: 'dv1', archetypeId: 'testmon-ex', name: 'Testmon ex', versionLabel: 'v1.0.0' },
      opponent: { archetypeId: null, name: 'Other ex', confidence: 'likely' },
      testingPlanId: null,
      recorded: { result: 'win', firstOrSecond: 'first' },
    },
    deckList: [{ name: 'Testmon', setCode: 'TST', number: '1', quantity: 4 }],
    events,
    facts: {
      firstOrSecond: { value: 'first', certainty: 'observed', rule: 'decided_to_go' },
      result: { value: 'win', certainty: 'observed', rule: null },
      endReason: unknownFact,
      turnCount: { value: 7, certainty: 'observed', rule: null },
      prizesTakenMe: unknownFact,
      prizesTakenOpponent: unknownFact,
      openingHand: { value: ['Testmon'], certainty: 'observed', rule: null },
      mulligansMe: unknownFact,
      mulligansOpponent: unknownFact,
    },
    hiddenInformation: ['opponent_hand', 'deck_order'],
    stats: { lines: 10, observed: 9, inferred: 1, unknown: 0, removed: 0, truncated: false },
  }
}

function startBody(g: unknown = game()) {
  return { kind: 'start', tier: 'quick', game: g, client: { appVersion: '1.10.0', consentVersion: 1 } }
}

describe('review request', () => {
  it('start request accepts a minimal valid game', () => {
    expect(ReviewGameInputSchema.safeParse(game()).success).toBe(true)
    expect(ReviewRequestSchema.safeParse(startBody()).success).toBe(true)
  })

  it('rejects unknown keys: model, instructions, systemPrompt, maxOutputTokens, tools', () => {
    for (const key of ['model', 'instructions', 'systemPrompt', 'maxOutputTokens', 'tools']) {
      expect(ReviewRequestSchema.safeParse({ ...startBody(), [key]: 'x' }).success).toBe(false)
    }
    const cont = { kind: 'continue', state: 'opaque', toolResults: [] }
    expect(ReviewRequestSchema.safeParse(cont).success).toBe(true)
    expect(ReviewRequestSchema.safeParse({ ...cont, model: 'x' }).success).toBe(false)
  })

  it('rejects a game carrying primaryCause or notes', () => {
    const g = game()
    expect(ReviewRequestSchema.safeParse(startBody({ ...g, primaryCause: 'misplay' })).success).toBe(false)
    expect(ReviewRequestSchema.safeParse(startBody({ ...g, context: { ...g.context, notes: 'tilted' } })).success).toBe(false)
    expect(PLAYER_DIAGNOSIS_FIELDS).toContain('primaryCause')
    expect(PLAYER_DIAGNOSIS_FIELDS).toContain('notes')
  })

  it('rejects two games', () => {
    expect(ReviewRequestSchema.safeParse(startBody([game(), game()])).success).toBe(false)
  })

  it('rejects 1501 events', () => {
    const at = (count: number) => Array.from({ length: count }, (_, i) => event(i + 1))
    expect(ReviewGameInputSchema.safeParse(game(at(MAX_LOG_EVENTS))).success).toBe(true)
    expect(ReviewGameInputSchema.safeParse(game(at(MAX_LOG_EVENTS + 1))).success).toBe(false)
  })
})

describe('tools', () => {
  it('every TOOL_NAMES entry has an input schema, a data schema, a cap and a description', () => {
    expect(TOOL_NAMES).toHaveLength(8)
    for (const name of TOOL_NAMES) {
      expect(TOOL_INPUT_SCHEMAS[name]).toBeDefined()
      expect(TOOL_DATA_SCHEMAS[name]).toBeDefined()
      expect(TOOL_CALL_CAPS[name]).toBeGreaterThan(0)
      expect(TOOL_DESCRIPTIONS[name].length).toBeGreaterThan(20)
    }
  })

  it('get_my_matches says a plan scope with another deck version counts under otherVersion', () => {
    expect(TOOL_DESCRIPTIONS.get_my_matches).toContain('another version')
    expect(TOOL_DESCRIPTIONS.get_my_matches).toContain('otherVersion')
  })

  it('caps sum allows at most MAX_TOOL_CALLS_PER_REVIEW through the total cap', () => {
    expect(TOOL_CALL_CAPS.get_card).toBe(8)
    expect(MAX_TOOL_CALLS_PER_REVIEW).toBe(12)
    const sum = Object.values(TOOL_CALL_CAPS).reduce((a, b) => a + b, 0)
    expect(sum).toBeGreaterThan(MAX_TOOL_CALLS_PER_REVIEW)
    expect(Math.min(sum, MAX_TOOL_CALLS_PER_REVIEW)).toBe(12)
  })

  it('get_my_matches with all three ids null is invalid_input', () => {
    const base = { deckVersionId: null, planId: null, opponentArchetypeId: null, includeGames: false, limit: 5 }
    expect(validateToolInput('get_my_matches', base).ok).toBe(false)
    expect(validateToolInput('get_my_matches', { ...base, planId: 'p1' }).ok).toBe(true)
    expect(validateToolInput('get_my_matches', { ...base, planId: 'p1', limit: 21 }).ok).toBe(false)
    expect(validateToolInput('get_my_matches', { ...base, planId: 'p1', sql: 'x' }).ok).toBe(false)
  })

  it('get_archetype_results data rejects a player that is not player-NN', () => {
    const data = (player: string) => ({
      filter: { window: '30d', from: '2026-10-30', to: '2026-11-29', source: 'all', minPlayers: 0, periodId: null },
      archetype: { id: 'testmon-ex', name: 'Testmon ex' },
      rows: [
        {
          tournament: { id: 't1', name: 'Fictional Cup', date: '2026-11-20', players: 64, setting: 'online', official: 'no' },
          placing: 1,
          player,
          record: { wins: 6, losses: 1, ties: 0, n: 7 },
          decklist: null,
        },
      ],
    })
    expect(TOOL_DATA_SCHEMAS.get_archetype_results.safeParse(data('player-07')).success).toBe(true)
    expect(TOOL_DATA_SCHEMAS.get_archetype_results.safeParse(data('Some Name')).success).toBe(false)
    expect(TOOL_DATA_SCHEMAS.get_archetype_results.safeParse(data('player-7')).success).toBe(false)
  })

  it('tool result ok shape requires provenance and coverage', () => {
    const schema = toolResultSchema('get_card')
    const ok = {
      ok: true,
      tool: 'get_card',
      data: { status: 'missing', cards: [], limitation: 'not in the artifact' },
      provenance: { source: 'card_knowledge', asOf: '2026-11-29', description: 'Card knowledge artifact', methodology: 'tcgdex-v1' },
      coverage: { numerator: 0, denominator: 1, unit: 'cards', provisional: false, exclusions: {}, note: null },
      truncated: false,
    }
    expect(schema.safeParse(ok).success).toBe(true)
    const without = (key: string) => Object.fromEntries(Object.entries(ok).filter(([k]) => k !== key))
    expect(schema.safeParse(without('provenance')).success).toBe(false)
    expect(schema.safeParse(without('coverage')).success).toBe(false)
    expect(schema.safeParse({ ...ok, tool: 'get_deck_list' }).success).toBe(false)
    expect(schema.safeParse({ ok: false, tool: 'get_card', error: 'not_found', message: 'No such card.' }).success).toBe(true)
    expect(schema.safeParse({ ok: false, tool: 'get_card', error: 'boom', message: 'x' }).success).toBe(false)
  })
})

describe('responses', () => {
  it('StatusResponseSchema rejects extra keys', () => {
    const status = {
      protocol: 1,
      enabled: true,
      configured: true,
      devMock: false,
      access: 'allowed',
      accessReason: null,
      promptVersion: 'p1',
      cardDataVersion: 'none',
      tiers: { quick: 'model-a', deep: null },
      limits: { maxInputBytes: 300000, maxToolRounds: 4, maxToolCalls: 12, maxFindings: 8 },
    }
    expect(StatusResponseSchema.safeParse(status).success).toBe(true)
    expect(StatusResponseSchema.safeParse({ ...status, allowedUsers: ['player-01'] }).success).toBe(false)
  })

  it('a completed response carries a review and its meta', () => {
    const review: ReviewOutput = { summary: 'Fine game.', outcomeAssessment: 'mixed', findings: [], limitations: [] }
    const meta = {
      reviewId: 'r1',
      tier: 'quick',
      model: 'model-a',
      promptVersion: 'p1',
      cardDataVersion: 'none',
      usage: { inputTokens: 10, outputTokens: 5, rounds: 1 },
      toolCalls: [],
      droppedFindings: 0,
      clampedFindings: 0,
    }
    expect(ReviewResponseSchema.safeParse({ status: 'completed', review, meta }).success).toBe(true)
    expect(ReviewOutputSchema.safeParse(review).success).toBe(true)
  })
})

describe('clampReviewText', () => {
  it('clampReviewText cuts a 2000 char claim to 300', () => {
    const output: ReviewOutput = {
      summary: 'Short.',
      outcomeAssessment: 'decided_by_play',
      findings: [
        {
          id: 'f1',
          turn: 3,
          kind: 'mistake',
          category: 'sequencing',
          severity: 'moderate',
          claim: 'x'.repeat(2000),
          reasoning: 'Because.',
          suggestion: null,
          basis: 'observed',
          confidence: 'medium',
          evidence: [{ kind: 'log_event', ref: 'e1', quote: null }],
        },
      ],
      limitations: [],
    }
    const clamped = clampReviewText(output)
    expect(clamped.findings[0].claim).toHaveLength(OUTPUT_TEXT_LIMITS.claim)
    expect(clamped.findings[0].claim.endsWith('…')).toBe(true)
    expect(clamped.summary).toBe('Short.')
    expect(output.findings[0].claim).toHaveLength(2000)
  })
})

// Fix round 1 -----------------------------------------------------------------

const FILTER = { window: '30d', from: '2026-10-30', to: '2026-11-29', source: 'all', minPlayers: 0, periodId: null }

function standing(i: number, decklist: boolean, players: number | null = 64) {
  return {
    tournament: { id: `t${i}`, name: 'Fictional Cup', date: '2026-11-20', players, setting: 'online', official: 'no' },
    placing: i,
    player: `player-${String(i).padStart(2, '0')}`,
    record: { wins: 6, losses: 1, ties: 0, n: 7 },
    decklist: decklist ? [{ section: 'pokemon', count: 4, name: 'Testmon', set: 'TST', number: '1' }] : null,
  }
}

function archetypeResults(rows: unknown[]) {
  return { filter: FILTER, archetype: { id: 'testmon-ex', name: 'Testmon ex' }, rows }
}

const RECORD = { wins: 1, losses: 0, ties: 0, n: 1 }

function planProgress(plan: Record<string, unknown> = {}) {
  return {
    plan: {
      id: 'p1',
      name: 'Fictional gauntlet',
      hypothesis: 'Two copies fix the late game.',
      format: 'bo3',
      status: 'active',
      verdict: null,
      originKind: 'manual',
      deckVersionId: 'dv1',
      versionLabel: 'v1.0.0',
      baselineVersionLabel: null,
      ...plan,
    },
    progress: { ratio: 0.1, countedTotal: 1, targetTotal: 10, retroactive: 0, notFinalized: 0, targets: [], offPlan: RECORD },
    analysis: {
      overall: { record: RECORD, winRate: { rate: 1, low: 0.2, high: 1 }, tieRate: 0 },
      onTargets: { record: RECORD, winRate: null },
      firstSecond: { first: { wins: 1, games: 1 }, second: { wins: 0, games: 0 } },
      baseline: null,
    },
  }
}

function series(end: unknown) {
  return {
    seriesId: 's1',
    date: '2026-11-20',
    bestOf: 3,
    result: 'win',
    gamesWon: 2,
    gamesLost: 0,
    end,
    status: 'verified',
    opponentArchetypeId: null,
    opponentName: 'Other ex',
    games: null,
  }
}

function myMatches(end: unknown) {
  return {
    record: { ...RECORD, notFinalized: 0, inconsistent: 0, legacyAssumed: 0 },
    winRate: null,
    tieRate: null,
    series: [series(end)],
  }
}

function deckList(role: unknown) {
  return {
    deckVersionId: 'dv1',
    label: 'v1.0.0',
    cardCount: 4,
    cards: [{ name: 'Testmon', setCode: 'TST', number: '1', quantity: 4, cardType: 'pokemon', role, isCritical: false }],
  }
}

function finding(id: string, ref = 'e1') {
  return {
    id,
    turn: null,
    kind: 'observation',
    category: 'other',
    severity: 'minor',
    claim: 'c',
    reasoning: 'r',
    suggestion: null,
    basis: 'observed',
    confidence: 'low',
    evidence: [{ kind: 'log_event', ref, quote: null }],
  }
}

describe('fix round 1: tool data', () => {
  it('get_archetype_results accepts a tournament without a player count', () => {
    expect(TOOL_DATA_SCHEMAS.get_archetype_results.safeParse(archetypeResults([standing(1, false, null)])).success).toBe(true)
  })

  it(`get_archetype_results allows at most MAX_ROWS_WITH_DECKLISTS rows with decklists`, () => {
    expect(MAX_ROWS_WITH_DECKLISTS).toBe(5)
    const rows = (withLists: number) => Array.from({ length: 10 }, (_, i) => standing(i + 1, i < withLists))
    expect(TOOL_DATA_SCHEMAS.get_archetype_results.safeParse(archetypeResults(rows(5))).success).toBe(true)
    expect(TOOL_DATA_SCHEMAS.get_archetype_results.safeParse(archetypeResults(rows(6))).success).toBe(false)
  })

  it('tournament setting is the closed app list', () => {
    expect(TOURNAMENT_SETTINGS).toEqual(['online', 'in_person', 'unknown'])
    const row = (setting: string) => ({ ...standing(1, false), tournament: { ...standing(1, false).tournament, setting } })
    expect(TOOL_DATA_SCHEMAS.get_archetype_results.safeParse(archetypeResults([row('in_person')])).success).toBe(true)
    expect(TOOL_DATA_SCHEMAS.get_archetype_results.safeParse(archetypeResults([row('Hall B')])).success).toBe(false)
  })

  it('plan status, verdict, format and origin kind are the closed app lists', () => {
    expect(PLAN_STATUSES).toEqual(['active', 'completed', 'archived'])
    expect(HYPOTHESIS_VERDICTS).toEqual(['confirmed', 'rejected', 'inconclusive'])
    expect(PLAN_FORMATS).toEqual(['bo1', 'bo3', 'mixed'])
    expect(PLAN_ORIGIN_KINDS).toEqual(['manual', 'meta'])
    const schema = TOOL_DATA_SCHEMAS.get_plan_progress
    expect(schema.safeParse(planProgress()).success).toBe(true)
    expect(schema.safeParse(planProgress({ status: 'completed', verdict: 'confirmed', format: 'mixed', originKind: 'meta' })).success).toBe(true)
    for (const bad of [{ status: 'paused' }, { verdict: 'maybe' }, { format: 'bo5' }, { originKind: 'import' }]) {
      expect(schema.safeParse(planProgress(bad)).success).toBe(false)
    }
  })

  it('series end reason is the closed app list', () => {
    expect(SERIES_END_REASONS).toEqual(['decided', 'time', 'concession', 'administrative', 'intentional_draw', 'abandoned'])
    expect(TOOL_DATA_SCHEMAS.get_my_matches.safeParse(myMatches('time')).success).toBe(true)
    expect(TOOL_DATA_SCHEMAS.get_my_matches.safeParse(myMatches(null)).success).toBe(true)
    expect(TOOL_DATA_SCHEMAS.get_my_matches.safeParse(myMatches('ran out of time')).success).toBe(false)
  })

  it('card role is the closed app list', () => {
    expect(CARD_ROLES).toHaveLength(12)
    expect(TOOL_DATA_SCHEMAS.get_deck_list.safeParse(deckList('draw_search')).success).toBe(true)
    expect(TOOL_DATA_SCHEMAS.get_deck_list.safeParse(deckList(null)).success).toBe(true)
    expect(TOOL_DATA_SCHEMAS.get_deck_list.safeParse(deckList('my favourite')).success).toBe(false)
  })

  it('coverage exclusion keys are identifiers, at most 20', () => {
    const coverage = (exclusions: Record<string, number>) => ({
      numerator: 1,
      denominator: 2,
      unit: 'entries',
      provisional: false,
      exclusions,
      note: null,
    })
    expect(CoverageSchema.safeParse(coverage({ unclassified: 1, 'pairing.bye': 2, 'aggregate.unknownOutcome': 0, under_score: 1 })).success).toBe(true)
    for (const key of ['', '1abc', 'has space', 'someone@example.com', 'x'.repeat(41), 'a-b']) {
      expect(CoverageSchema.safeParse(coverage({ [key]: 1 })).success, key).toBe(false)
    }
    const many = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, 1]))
    expect(CoverageSchema.safeParse(coverage(many(20))).success).toBe(true)
    expect(CoverageSchema.safeParse(coverage(many(21))).success).toBe(false)
  })

  it('card brief gaps are bounded', () => {
    const data = (gaps: string[]) => ({
      status: 'found',
      cards: [
        {
          key: 'TST|1',
          name: 'Testmon',
          supertype: 'Pokemon',
          subtypes: ['Basic'],
          stage: 'Basic',
          evolvesFrom: null,
          hp: 70,
          types: ['Colorless'],
          attacks: [],
          abilities: [],
          rulesText: null,
          weaknesses: [],
          resistances: [],
          retreatCost: 1,
          regulationMark: 'H',
          standardLegality: 'legal',
          gaps,
        },
      ],
      limitation: null,
    })
    expect(TOOL_DATA_SCHEMAS.get_card.safeParse(data(['text', 'hp'])).success).toBe(true)
    expect(TOOL_DATA_SCHEMAS.get_card.safeParse(data(Array.from({ length: 11 }, () => 'text'))).success).toBe(false)
    expect(TOOL_DATA_SCHEMAS.get_card.safeParse(data(['x'.repeat(31)])).success).toBe(false)
  })
})

describe('fix round 1: tool inputs', () => {
  it('ids and get_card name reject the empty string', () => {
    expect(validateToolInput('get_plan_progress', { planId: '' }).ok).toBe(false)
    expect(validateToolInput('get_deck_list', { deckVersionId: '' }).ok).toBe(false)
    expect(validateToolInput('get_card', { name: '', setCode: null, number: null }).ok).toBe(false)
    expect(validateToolInput('get_card', { name: 'Testmon', setCode: null, number: null }).ok).toBe(true)
  })
})

describe('fix round 1: rates', () => {
  it('clampRate rounds to 4 decimals and clamps to [0, 1]', () => {
    expect(clampRate(1.0000000000000002)).toBe(1)
    expect(clampRate(-0.00001)).toBe(0)
    expect(clampRate(1.2)).toBe(1)
    expect(clampRate(0.123456)).toBe(0.1235)
    expect(clampRate(0)).toBe(0)
  })

  it('clampRate throws on a non-finite input', () => {
    expect(() => clampRate(Number.NaN)).toThrow()
    expect(() => clampRate(Number.POSITIVE_INFINITY)).toThrow()
  })

  it('a covered weight that sums to 1.0000000000000002 is valid once clamped', () => {
    const coveredWeight = [3, 12, 10, 1].reduce((sum, n) => sum + n / 26, 0)
    const data = (weight: number) => {
      const p = planProgress()
      return {
        ...p,
        analysis: {
          ...p.analysis,
          baseline: {
            overallOnTargets: { record: RECORD, winRate: null },
            perTarget: [],
            adjusted: { coveredWeight: weight, plan: null, baseline: null, missing: 0 },
          },
        },
      }
    }
    expect(TOOL_DATA_SCHEMAS.get_plan_progress.safeParse(data(clampRate(coveredWeight))).success).toBe(true)
  })
})

describe('fix round 1: game input', () => {
  it('session type and game format are the closed app lists', () => {
    expect(SESSION_TYPES).toHaveLength(10)
    expect(GAME_FORMATS).toEqual(['standard', 'expanded', 'unlimited'])
    const g = game()
    const withContext = (patch: Record<string, unknown>) => ({ ...g, context: { ...g.context, ...patch } })
    expect(ReviewGameInputSchema.safeParse(withContext({ sessionType: 'league_cup', format: null })).success).toBe(true)
    expect(ReviewGameInputSchema.safeParse(withContext({ sessionType: 'Cup, Hall B, Madrid' })).success).toBe(false)
    expect(ReviewGameInputSchema.safeParse(withContext({ format: 'glc' })).success).toBe(false)
  })

  it('parentId is an event id and hiddenInformation is bounded', () => {
    expect(ReviewGameInputSchema.safeParse(game([event(1), { ...event(2), parentId: 'e1' }])).success).toBe(true)
    expect(ReviewGameInputSchema.safeParse(game([event(1), { ...event(2), parentId: 'free text' }])).success).toBe(false)
    const g = game()
    expect(ReviewGameInputSchema.safeParse({ ...g, hiddenInformation: [...HIDDEN_INFORMATION] }).success).toBe(true)
    expect(ReviewGameInputSchema.safeParse({ ...g, hiddenInformation: [...HIDDEN_INFORMATION, 'deck_order'] }).success).toBe(false)
  })
})

describe('fix round 1: review output ids', () => {
  it('FINDING_ID_RE accepts plain ids and rejects prototype keys, punctuation and long ids', () => {
    for (const id of ['f1', 'constructor', 'finding_2-b', 'x'.repeat(40)]) {
      expect(FINDING_ID_RE.test(id), id).toBe(true)
      expect(FindingSchema.safeParse(finding(id)).success, id).toBe(true)
    }
    for (const id of ['__proto__', '', 'a.b', '-x', 'x'.repeat(41)]) {
      expect(FINDING_ID_RE.test(id), id).toBe(false)
      expect(FindingSchema.safeParse(finding(id)).success, id).toBe(false)
    }
  })

  it('finding ids are unique within one review', () => {
    const review = (ids: string[]) => ({ summary: 's', outcomeAssessment: 'mixed', findings: ids.map(id => finding(id)), limitations: [] })
    expect(ReviewOutputSchema.safeParse(review(['f1', 'f2'])).success).toBe(true)
    expect(ReviewOutputSchema.safeParse(review(['f1', 'f1'])).success).toBe(false)
  })

  it('evidence ref is at most 80 characters', () => {
    expect(FindingSchema.safeParse(finding('f1', 'x'.repeat(80))).success).toBe(true)
    expect(FindingSchema.safeParse(finding('f1', 'x'.repeat(81))).success).toBe(false)
  })
})

// Fix round 2 -----------------------------------------------------------------

describe('fix round 2', () => {
  it('status accepts a denied access with verification_pending', () => {
    expect(ACCESS_REASONS).toEqual(['invalid_token', 'expired', 'not_allowlisted', 'auth_unavailable', 'verification_pending'])
    const status = {
      protocol: 1,
      enabled: true,
      configured: true,
      devMock: false,
      access: 'denied',
      accessReason: 'verification_pending',
      promptVersion: 'p1',
      cardDataVersion: 'none',
      tiers: { quick: 'model-a', deep: null },
      limits: { maxInputBytes: 300000, maxToolRounds: 4, maxToolCalls: 12, maxFindings: 8 },
    }
    expect(StatusResponseSchema.safeParse(status).success).toBe(true)
    expect(StatusResponseSchema.safeParse({ ...status, accessReason: 'pending' }).success).toBe(false)
  })

  it('tournament official is yes, no or unknown, never a boolean', () => {
    expect(OFFICIAL_VALUES).toEqual(['yes', 'no', 'unknown'])
    const row = (official: unknown) => ({ ...standing(1, false), tournament: { ...standing(1, false).tournament, official } })
    for (const value of OFFICIAL_VALUES) {
      expect(TOOL_DATA_SCHEMAS.get_archetype_results.safeParse(archetypeResults([row(value)])).success, value).toBe(true)
    }
    for (const value of [true, false, null, 'maybe']) {
      expect(TOOL_DATA_SCHEMAS.get_archetype_results.safeParse(archetypeResults([row(value)])).success, String(value)).toBe(false)
    }
  })
})

// Fix round 3 -----------------------------------------------------------------

describe('fix round 3', () => {
  it('plan status, format and origin kind accept their values and null, and reject other strings', () => {
    const schema = TOOL_DATA_SCHEMAS.get_plan_progress
    const cases = [
      { field: 'status', values: PLAN_STATUSES },
      { field: 'format', values: PLAN_FORMATS },
      { field: 'originKind', values: PLAN_ORIGIN_KINDS },
    ] as const
    for (const { field, values } of cases) {
      for (const value of [...values, null]) {
        expect(schema.safeParse(planProgress({ [field]: value })).success, `${field}=${String(value)}`).toBe(true)
      }
      for (const value of ['other', '', 'Active']) {
        expect(schema.safeParse(planProgress({ [field]: value })).success, `${field}=${value}`).toBe(false)
      }
    }
  })

  it('the error response accepts auth_unavailable, distinct from unauthorized', () => {
    expect(AI_ERROR_CODES).toContain('auth_unavailable')
    expect(AI_ERROR_CODES).toContain('unauthorized')
    const body = (code: string) => ({
      error: { code, message: 'Sign-in could not be checked right now. Try again later.', retryable: false },
    })
    expect(ErrorResponseSchema.safeParse(body('auth_unavailable')).success).toBe(true)
    expect(ErrorResponseSchema.safeParse(body('auth_down')).success).toBe(false)
  })
})
