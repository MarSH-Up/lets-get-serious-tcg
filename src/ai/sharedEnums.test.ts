import { describe, expect, expectTypeOf, it } from 'vitest'
import { GAME_FORMATS, SESSION_TYPES } from '../../shared/ai/gameInput.ts'
import {
  CARD_ROLES,
  HYPOTHESIS_VERDICTS,
  OFFICIAL_VALUES,
  PLAN_FORMATS,
  PLAN_ORIGIN_KINDS,
  PLAN_STATUSES,
  SERIES_END_REASONS,
  TOURNAMENT_SETTINGS,
} from '../../shared/ai/tools.ts'
import type { TournamentClassification } from '../providers/types'
import type {
  CardRole,
  GameFormat,
  HypothesisVerdict,
  PlanFormat,
  PlanOrigin,
  PlanStatus,
  SeriesEnd,
  SessionType,
} from '../types'

/**
 * Drift guard: the closed value lists of shared/ai must equal the app's own unions. The type assertions
 * fail `tsc -b` (and so `yarn build`) when either side gains or loses a value; the runtime checks catch
 * a repeated value, which a union cannot show.
 */
describe('shared AI enum lists match the app unions', () => {
  it('equal the app unions, value for value', () => {
    expectTypeOf<(typeof SESSION_TYPES)[number]>().toEqualTypeOf<SessionType>()
    expectTypeOf<(typeof GAME_FORMATS)[number]>().toEqualTypeOf<GameFormat>()
    expectTypeOf<(typeof SERIES_END_REASONS)[number]>().toEqualTypeOf<SeriesEnd>()
    expectTypeOf<(typeof PLAN_FORMATS)[number]>().toEqualTypeOf<PlanFormat>()
    expectTypeOf<(typeof PLAN_STATUSES)[number]>().toEqualTypeOf<PlanStatus>()
    expectTypeOf<(typeof HYPOTHESIS_VERDICTS)[number]>().toEqualTypeOf<HypothesisVerdict>()
    expectTypeOf<(typeof PLAN_ORIGIN_KINDS)[number]>().toEqualTypeOf<PlanOrigin['kind']>()
    expectTypeOf<(typeof CARD_ROLES)[number]>().toEqualTypeOf<CardRole>()
    expectTypeOf<(typeof TOURNAMENT_SETTINGS)[number]>().toEqualTypeOf<TournamentClassification['setting']>()
    expectTypeOf<(typeof OFFICIAL_VALUES)[number]>().toEqualTypeOf<TournamentClassification['official']>()
  })

  it('list every value once', () => {
    const lists = [
      SESSION_TYPES, GAME_FORMATS, SERIES_END_REASONS, PLAN_FORMATS, PLAN_STATUSES, HYPOTHESIS_VERDICTS,
      PLAN_ORIGIN_KINDS, CARD_ROLES, TOURNAMENT_SETTINGS, OFFICIAL_VALUES,
    ]
    for (const list of lists) expect(new Set(list).size, list.join(',')).toBe(list.length)
  })
})
