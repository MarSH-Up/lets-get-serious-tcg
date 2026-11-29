import { describe, it, expect } from 'vitest'
import { MAX_LOG_EVENTS, MAX_TOOL_CALLS_PER_REVIEW } from './limits.ts'
import { PLAYER_DIAGNOSIS_FIELDS, ReviewGameInputSchema } from './gameInput.ts'
import type { LogEvent, ReviewGameInput } from './gameInput.ts'
import { clampReviewText, OUTPUT_TEXT_LIMITS, ReviewOutputSchema } from './reviewOutput.ts'
import type { ReviewOutput } from './reviewOutput.ts'
import {
  TOOL_CALL_CAPS,
  TOOL_DATA_SCHEMAS,
  TOOL_DESCRIPTIONS,
  TOOL_INPUT_SCHEMAS,
  TOOL_NAMES,
  toolResultSchema,
  validateToolInput,
} from './tools.ts'
import { ReviewRequestSchema, ReviewResponseSchema, StatusResponseSchema } from './protocol.ts'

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
          tournament: { id: 't1', name: 'Fictional Cup', date: '2026-11-20', players: 64, setting: 'online', official: false },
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
