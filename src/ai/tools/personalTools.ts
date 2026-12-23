import {
  CARD_ROLES,
  HYPOTHESIS_VERDICTS,
  PLAN_FORMATS,
  PLAN_ORIGIN_KINDS,
  PLAN_STATUSES,
  SERIES_END_REASONS,
  TOOL_INPUT_SCHEMAS,
  clampRate,
} from '../../../shared/ai/tools.ts'
import type { ClientToolName, Coverage, ToolErrorCode, ToolName, ToolResult } from '../../../shared/ai/tools.ts'
import { matchRecord, matchWinRate, tieRate } from '../../stats/matchStats'
import type { MatchRecord } from '../../stats/matchStats'
import { planAnalysis, planProgress } from '../../stats/planStats'
import { diffDeckCards } from '../../utils/exportBundle'
import { parseDeckList } from '../../utils/parseDeckList'
import type { MatchSeries } from '../../utils/series'
import type { WinRateEstimate } from '../../utils/wilson'
import type { DeckCard, DeckVersion } from '../../types'
import { clip, fitToBytes, label } from './context'
import type { ToolContext } from './context'
import { loadArchetypeNames, loadDeckVersion, loadDeckVersions, loadPlanBundle, loadSeries, readScopeLabels } from './personalQueries'
import type { ArchetypeName } from './personalQueries'
import type { ToolHandler } from './registry'

/**
 * The four personal data tools. Read-only: they call the existing stats
 * functions and the read helpers of personalQueries, nothing else. Player
 * diagnosis fields, locations, free notes, raw logs and session names are never
 * read into a result; free text that remains goes through ctx.scrub and is cut
 * to the limits of the shared result schemas.
 */

const METHODOLOGY = 'lgs-stats-6.3'
const MAX_ID = 80
const NAME_MAX = 80
const LABEL_MAX = 40
const DATE_MAX = 30
const MAX_PLAN_TARGETS = 30
const MAX_DIFF_LINES = 30
const MAX_VERSIONS = 20
const MAX_CARDS = 60
const SMALL_SAMPLE = 10

function failure(tool: ToolName, error: ToolErrorCode, message: string): ToolResult {
  return { ok: false, tool, error, message }
}

function success(
  tool: ToolName,
  ctx: ToolContext,
  data: unknown,
  description: string,
  coverage: Coverage,
): ToolResult {
  return {
    ok: true,
    tool,
    data,
    provenance: { source: 'personal_db', asOf: ctx.now.toISOString(), description: clip(description, 240), methodology: METHODOLOGY },
    coverage,
    truncated: false,
  }
}

interface MatchesInput {
  deckVersionId: string | null
  planId: string | null
  opponentArchetypeId: string | null
  includeGames: boolean
  limit: number
}

/** Validates with the shared schema, which is the contract; the cast only gives the checked value its type. */
function checked<T>(tool: ClientToolName, input: unknown): T | null {
  const parsed = TOOL_INPUT_SCHEMAS[tool].safeParse(input)
  return parsed.success ? (parsed.data as T) : null
}

const invalid = (tool: ToolName): ToolResult => failure(tool, 'invalid_input', 'The arguments do not match this tool')
const id = (value: string): string => value.slice(0, MAX_ID)

/** Fixed sentences for the coverage note, collected while a result is built. */
type Notes = Set<string>

/**
 * A stored value outside a closed list of the contract is reported as null, never replaced by a
 * plausible one; the note says which field was not recognized. A missing value is simply null.
 */
function oneOf<T extends string>(list: readonly T[], value: string | undefined, notes: Notes, unrecognized: string): T | null {
  if (value === undefined) return null
  if ((list as readonly string[]).includes(value)) return value as T
  notes.add(unrecognized)
  return null
}

const NOTE_MAX = 200
/** The result's own note first, then what was found while reading, cut to the schema limit. */
function joinNotes(own: string | null, notes: Notes): string | null {
  const all = [...(own === null ? [] : [own]), ...notes]
  return all.length === 0 ? null : clip(all.join('; '), NOTE_MAX)
}

function recordOut(r: MatchRecord): { wins: number; losses: number; ties: number; n: number } {
  return { wins: r.wins, losses: r.losses, ties: r.ties, n: r.n }
}

function nullableRate(value: number | null): number | null {
  return value === null ? null : clampRate(value)
}

/** Null when there is no sample (n = 0): never a 0 or a 50% invented from nothing. */
function rateOut(estimate: WinRateEstimate | null): { rate: number; low: number; high: number } | null {
  if (estimate === null) return null
  return { rate: clampRate(estimate.rate), low: clampRate(estimate.low), high: clampRate(estimate.high) }
}

function summaryOut(summary: { record: MatchRecord; winRate: WinRateEstimate | null }) {
  return { record: recordOut(summary.record), winRate: rateOut(summary.winRate) }
}

const ID_REMOVED = '[removed]'

/**
 * Catalog ids pass as they are; `custom-<slug of a typed name>` can carry the name. It is scrubbed
 * as text and with its separators read as spaces (a hyphen-joined two-word name); any change
 * removes the whole id.
 */
function archetypeId(ctx: ToolContext, value: string, notes: Notes): string {
  if (!value.startsWith('custom-')) return id(value)
  const spaced = value.replace(/[-_]+/g, ' ')
  if (label(ctx, value, MAX_ID) === value && ctx.scrub(spaced) === spaced) return value
  notes.add('an archetype id with a masked name cannot be used as input')
  return ID_REMOVED
}

/**
 * A catalog archetype is named by the catalog, never by what the user typed. A user-typed (custom)
 * archetype, or none at all, falls back to the typed text, scrubbed and cut.
 */
function archetypeLabel(
  ctx: ToolContext,
  known: Map<string, ArchetypeName>,
  archetype: string | undefined,
  typed: string,
  max: number,
): string {
  const row = archetype === undefined ? undefined : known.get(archetype)
  if (row !== undefined && !row.custom) return clip(row.name, max)
  return label(ctx, row?.name ?? typed, max)
}

// get_my_matches

function seriesOut(s: MatchSeries, includeGames: boolean, ctx: ToolContext, known: Map<string, ArchetypeName>, notes: Notes) {
  return {
    seriesId: id(s.seriesId),
    date: clip(s.context.sessionDate, DATE_MAX),
    bestOf: s.row?.bestOf ?? s.lead?.bestOf ?? null,
    result: s.result,
    gamesWon: s.wins,
    gamesLost: s.losses,
    end: oneOf(SERIES_END_REASONS, s.end, notes, 'a match end was not recognized'),
    status: s.status === 'verified' ? ('verified' as const) : ('legacy_assumed_finalized' as const),
    opponentArchetypeId: s.context.opponentArchetypeId === undefined ? null : archetypeId(ctx, s.context.opponentArchetypeId, notes),
    opponentName: archetypeLabel(ctx, known, s.context.opponentArchetypeId, s.context.opponentDeck, NAME_MAX),
    games: includeGames
      ? s.games.slice(0, 3).map(g => ({
          gameNumber: g.gameNumber ?? null,
          result: g.result,
          firstOrSecond: g.firstOrSecond,
          turnCount: g.turnCount ?? null,
          prizesTaken: g.prizesTaken ?? null,
          opponentPrizesTaken: g.opponentPrizesTaken ?? null,
        }))
      : null,
  }
}

function matchesDescription(
  ctx: ToolContext,
  scope: { opponentArchetypeId: string | null; deckVersionId: string | null; planId: string | null },
  labels: { versionLabel: string | null; planName: string | null },
): string {
  const parts = ['Finalized matches']
  if (labels.versionLabel !== null) parts.push(`of deck version ${label(ctx, labels.versionLabel, LABEL_MAX)}`)
  if (labels.planName !== null) parts.push(`in plan ${label(ctx, labels.planName, NAME_MAX)}`)
  if (scope.opponentArchetypeId !== null) parts.push('against one archetype')
  if (scope.deckVersionId === null && scope.planId === null) parts.push('across all decks')
  return parts.join(' ')
}

export const getMyMatches: ToolHandler = async (input, ctx) => {
  const args = checked<MatchesInput>('get_my_matches', input)
  if (args === null) return invalid('get_my_matches')
  const { deckVersionId, planId, opponentArchetypeId, includeGames, limit } = args
  const scope = { deckVersionId, planId, opponentArchetypeId }

  const labels = await readScopeLabels(scope)
  if (!labels.planFound) return failure('get_my_matches', 'not_found', 'No testing plan has this id')
  const { series, unknownVersion, otherVersion } = await loadSeries(scope)
  const nothing = series.length === 0 && unknownVersion === 0 && otherVersion === 0
  if (!labels.versionFound && nothing) return failure('get_my_matches', 'not_found', 'No deck version has this id')
  if (!labels.opponentFound && nothing) return failure('get_my_matches', 'not_found', 'No archetype has this id')

  const record = matchRecord(series)
  const estimate = matchWinRate(record)
  const finalized = series.filter(s => s.finalized).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const shown = finalized.slice(0, limit)
  const known = await loadArchetypeNames(shown.map(s => s.context.opponentArchetypeId))
  const notes: Notes = new Set()
  const rows = shown.map(s => seriesOut(s, includeGames, ctx, known, notes))

  const result = success(
    'get_my_matches',
    ctx,
    {
      record: { ...recordOut(record), notFinalized: record.notFinalized, inconsistent: record.inconsistent, legacyAssumed: record.legacyAssumed },
      winRate: rateOut(estimate),
      tieRate: nullableRate(tieRate(record)),
      series: rows,
    },
    matchesDescription(ctx, scope, labels),
    {
      numerator: rows.length,
      denominator: record.n,
      unit: 'matches',
      provisional: false,
      exclusions: { unknownVersion, otherVersion, notFinalized: record.notFinalized, inconsistent: record.inconsistent },
      note: joinNotes(estimate?.small ? `Small sample: fewer than ${SMALL_SAMPLE} matches` : null, notes),
    },
  )
  return fitToBytes(result, 'series', ctx.maxBytes)
}

// get_plan_progress

export const getPlanProgress: ToolHandler = async (input, ctx) => {
  const args = checked<{ planId: string }>('get_plan_progress', input)
  if (args === null) return invalid('get_plan_progress')
  const bundle = await loadPlanBundle(args.planId)
  if (bundle === null) return failure('get_plan_progress', 'not_found', 'No testing plan has this id')

  const { plan, planSeries, baselineSeries } = bundle
  const progress = planProgress(plan, planSeries)
  const analysis = planAnalysis(plan, planSeries, baselineSeries)
  const baseline = analysis.baseline
  const known = await loadArchetypeNames(plan.targets.map(t => t.archetypeId))
  const notes: Notes = new Set()

  // Deliberately absent: analysis.assessments (setup, bricks) and analysis.lossCauses: player diagnosis.
  const data = {
    plan: {
      id: id(plan.id),
      name: label(ctx, plan.name, NAME_MAX),
      hypothesis: label(ctx, plan.hypothesis, 500),
      format: oneOf(PLAN_FORMATS, plan.format, notes, 'plan format not recognized'),
      status: oneOf(PLAN_STATUSES, plan.status, notes, 'plan status not recognized'),
      verdict: oneOf(HYPOTHESIS_VERDICTS, plan.verdict, notes, 'plan verdict not recognized'),
      originKind: oneOf(PLAN_ORIGIN_KINDS, plan.origin?.kind ?? 'missing', notes, 'plan origin not recognized'),
      deckVersionId: id(plan.deckVersionId),
      versionLabel: label(ctx, plan.versionLabel, LABEL_MAX),
      baselineVersionLabel: plan.baselineVersionLabel === undefined ? null : label(ctx, plan.baselineVersionLabel, LABEL_MAX),
    },
    progress: {
      ratio: clampRate(progress.ratio),
      countedTotal: progress.countedTotal,
      targetTotal: progress.targetTotal,
      retroactive: progress.retroactive,
      notFinalized: progress.notFinalized,
      targets: progress.targets.slice(0, MAX_PLAN_TARGETS).map(t => ({
        archetypeId: archetypeId(ctx, t.target.archetypeId, notes),
        archetypeName: archetypeLabel(ctx, known, t.target.archetypeId, t.target.archetypeName, NAME_MAX),
        targetMatches: t.target.targetMatches,
        completed: t.completed,
        counted: t.counted,
        record: recordOut(t.record),
        winRate: rateOut(t.winRate),
      })),
      offPlan: recordOut(progress.offPlan),
    },
    analysis: {
      overall: {
        record: recordOut(analysis.overall.record),
        winRate: rateOut(analysis.overall.winRate),
        tieRate: nullableRate(analysis.overall.tieRate),
      },
      onTargets: summaryOut(analysis.onTargets),
      firstSecond: analysis.firstSecond,
      baseline: baseline === null ? null : {
        overallOnTargets: summaryOut(baseline.overallOnTargets),
        perTarget: baseline.perTarget.slice(0, MAX_PLAN_TARGETS).map(t => ({
          archetypeId: archetypeId(ctx, t.archetypeId, notes),
          record: recordOut(t.record),
          winRate: rateOut(t.winRate),
        })),
        adjusted: {
          coveredWeight: clampRate(baseline.adjusted.coveredWeight),
          plan: nullableRate(baseline.adjusted.plan),
          baseline: nullableRate(baseline.adjusted.baseline),
          missing: baseline.adjusted.missing.length,
        },
      },
    },
  }

  return success(
    'get_plan_progress',
    ctx,
    data,
    'Progress and analysis of one testing plan, with its baseline version when set',
    {
      numerator: progress.countedTotal,
      denominator: progress.targetTotal,
      unit: 'matches',
      provisional: progress.countedTotal < progress.targetTotal,
      exclusions: { notFinalized: progress.notFinalized, inconsistent: progress.overall.inconsistent },
      note: joinNotes(progress.targets.length > MAX_PLAN_TARGETS ? `Only the first ${MAX_PLAN_TARGETS} targets are listed` : null, notes),
    },
  )
}

// Deck lists

/** Structured cards when the version has them, otherwise the parsed text list, otherwise unknown. */
function cardsOf(version: DeckVersion, ctx: ToolContext): DeckCard[] | null {
  if (version.deckCards !== undefined && version.deckCards.length > 0) return version.deckCards
  if (version.cardList === undefined || version.cardList.trim() === '') return null
  const parsed = parseDeckList(version.cardList)
  if (parsed.length === 0) return null
  // A pasted list is user text: its names are scrubbed (a structured list comes from the card catalog).
  return parsed.map(c => ({ pokewalletId: '', name: label(ctx, c.name, NAME_MAX), setCode: c.setCode, setName: '', cardNumber: c.cardNumber, quantity: c.quantity }))
}

const totalCards = (cards: DeckCard[] | null): number => (cards ?? []).reduce((sum, c) => sum + c.quantity, 0)

function diffOut(previous: DeckCard[] | null, next: DeckCard[] | null) {
  if (previous === null || next === null) return null
  const diff = diffDeckCards(previous, next)
  const lines = (deltas: { name: string; from: number; to: number }[]) =>
    deltas.slice(0, MAX_DIFF_LINES).map(d => ({ name: clip(d.name, NAME_MAX), from: d.from, to: d.to }))
  return { added: lines(diff.added), removed: lines(diff.removed), changed: lines(diff.changed) }
}

export const listDeckVersions: ToolHandler = async (input, ctx) => {
  const args = checked<{ deckId: string }>('list_deck_versions', input)
  if (args === null) return invalid('list_deck_versions')
  const bundle = await loadDeckVersions(args.deckId)
  if (bundle === null) return failure('list_deck_versions', 'not_found', 'No deck has this id')

  const { deck, versions, seriesByVersion } = bundle
  const known = await loadArchetypeNames([deck.archetypeId])
  const cards = versions.map(v => cardsOf(v, ctx))
  const notes: Notes = new Set()
  const entries = versions.map((v, i) => {
    const record = matchRecord(seriesByVersion.get(v.id) ?? [])
    const hypothesis = v.hypothesis?.trim() ?? ''
    return {
      id: id(v.id),
      label: label(ctx, v.versionLabel, LABEL_MAX),
      createdAt: clip(v.createdAt, DATE_MAX),
      cardCount: totalCards(cards[i]),
      hypothesis: hypothesis === '' ? null : label(ctx, hypothesis, 300),
      hypothesisVerdict: oneOf(HYPOTHESIS_VERDICTS, v.hypothesisVerdict, notes, 'a version verdict was not recognized'),
      diffFromPrevious: i === 0 ? null : diffOut(cards[i - 1], cards[i]),
      record: recordOut(record),
      winRate: rateOut(matchWinRate(record)),
    }
  })
  const newestFirst = entries.reverse().slice(0, MAX_VERSIONS)

  const result = success(
    'list_deck_versions',
    ctx,
    { deck: { id: id(deck.id), name: archetypeLabel(ctx, known, deck.archetypeId, deck.name, NAME_MAX) }, versions: newestFirst },
    'Versions of one deck with the change from the previous list and the finalized match record of each',
    {
      numerator: newestFirst.length,
      denominator: versions.length,
      unit: 'versions',
      provisional: false,
      exclusions: { versionsWithoutList: cards.filter(c => c === null).length },
      note: joinNotes(null, notes),
    },
  )
  return fitToBytes(result, 'versions', ctx.maxBytes)
}

export const getDeckList: ToolHandler = async (input, ctx) => {
  const args = checked<{ deckVersionId: string }>('get_deck_list', input)
  if (args === null) return invalid('get_deck_list')
  const version = await loadDeckVersion(args.deckVersionId)
  if (version === null) return failure('get_deck_list', 'not_found', 'No deck version has this id')
  const cards = cardsOf(version, ctx)
  if (cards === null) return failure('get_deck_list', 'no_data', 'This version has no card list')

  const listed = cards.filter(c => c.quantity >= 1).slice(0, MAX_CARDS)
  const text = (value: string | undefined, max: number): string | null => {
    const trimmed = value?.trim() ?? ''
    return trimmed === '' ? null : clip(trimmed, max)
  }
  const notes: Notes = new Set()
  const rows = listed.map(c => ({
    name: clip(c.name, NAME_MAX),
    setCode: text(c.setCode, 20),
    number: text(c.cardNumber, 20),
    quantity: Math.min(c.quantity, 60),
    cardType: text(c.cardType, 30),
    role: oneOf(CARD_ROLES, c.role, notes, 'a card role was not recognized'),
    isCritical: c.isCritical ?? false,
  }))

  return success(
    'get_deck_list',
    ctx,
    { deckVersionId: id(version.id), label: label(ctx, version.versionLabel, LABEL_MAX), cardCount: totalCards(listed), cards: rows },
    'The card list of one deck version',
    {
      numerator: rows.filter(r => r.setCode !== null && r.number !== null).length,
      denominator: rows.length,
      unit: 'cards',
      provisional: false,
      exclusions: {},
      note: joinNotes(null, notes),
    },
  )
}
