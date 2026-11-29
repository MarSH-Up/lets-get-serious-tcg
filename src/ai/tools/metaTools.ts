import { TOOL_INPUT_SCHEMAS } from '../../../shared/ai/tools.ts'
import type { ClientToolName, Coverage, ToolErrorCode, ToolName, ToolResult } from '../../../shared/ai/tools.ts'
import { buildMatrix, cellStat, findCell } from '../../meta/matrix'
import { metaShare } from '../../meta/metaStats'
import { METHODOLOGY_VERSIONS } from '../../meta/methodology'
import { tournamentStatus } from '../../meta/status'
import type { MetaStanding, MetaTournament } from '../../meta/types'
import { clip, fitToBytes, label } from './context'
import type { ToolContext } from './context'
import { loadDecklists, loadPairings, loadStandings, selectMeta } from './metaQueries'
import type { MetaSelection, MetaToolFilter } from './metaQueries'
import type { ToolHandler } from './registry'

/**
 * The three meta data tools. Read-only and local: they read the lgs-meta cache and the personal
 * archetype catalog through metaQueries and call the one implementation of each statistic
 * (metaShare, buildMatrix). Nothing is downloaded or written; missing data is reported through
 * coverage. Player names never leave: every player becomes ctx.alias(...), and the display name
 * and country of a standing are never read into a result. Official records (standings) and valid
 * pairing records (pairings) stay separate and are labeled as what they are.
 */

const METHODOLOGY = METHODOLOGY_VERSIONS.statsDefinitions
const MAX_ID = 80
const NAME_MAX = 80
const TOURNAMENT_NAME_MAX = 120
const DATE_MAX = 30
const SETTING_MAX = 30
const SET_MAX = 20
const NOTE_MAX = 200
const DESCRIPTION_MAX = 240
const MAX_DECKLIST_LINES = 40
const MAX_ROWS_WITH_DECKLISTS = 5
const MAX_CARD_COUNT = 60
const SMALL_SAMPLE_NOTE = 'Rates under 10 matches are small samples'

const NO_DATA_MESSAGE = 'No downloaded tournaments match this filter'

function failure(tool: ToolName, error: ToolErrorCode, message: string): ToolResult {
  return { ok: false, tool, error, message }
}

const invalid = (tool: ToolName): ToolResult => failure(tool, 'invalid_input', 'The arguments do not match this tool')
const noData = (tool: ToolName): ToolResult => failure(tool, 'no_data', NO_DATA_MESSAGE)
const id = (value: string): string => value.slice(0, MAX_ID)
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** Validates with the shared schema, which is the contract; the cast only gives the checked value its type. */
function checked<T>(tool: ClientToolName, input: unknown): T | null {
  const parsed = TOOL_INPUT_SCHEMAS[tool].safeParse(input)
  return parsed.success ? (parsed.data as T) : null
}

interface SharesInput extends MetaToolFilter {
  limit: number
}

interface MatchupInput extends MetaToolFilter {
  archetypeId: string
  opponentArchetypeId: string | null
  limit: number
}

interface ResultsInput extends MetaToolFilter {
  archetypeId: string
  includeDecklists: boolean
  limit: number
}

function sourceText(source: MetaToolFilter['source']): string {
  if (source === 'play') return 'Limitless Play cache'
  if (source === 'official') return 'Official events'
  return 'Limitless Play cache and official imports'
}

function windowText(sel: MetaSelection): string {
  const { window, from } = sel.filterOut
  return window === 'season' ? `season since ${from}` : `last ${window.slice(0, -1)} days`
}

/** The filter in words, then how many of the matching tournaments hold the data the tool needs. */
function describe(sel: MetaSelection, withData: number, what: string): string {
  const { source, minPlayers, periodId } = sel.filterOut
  const parts = [
    sourceText(source),
    windowText(sel),
    minPlayers > 0 ? `${minPlayers}+ players` : 'any size',
    'completed',
    periodId === null ? 'no period filter' : 'current period',
  ]
  return clip(`${parts.join(', ')}: ${withData} of ${sel.tournaments.length} matching tournaments have ${what}`, DESCRIPTION_MAX)
}

function success(tool: ToolName, sel: MetaSelection, data: unknown, description: string, coverage: Coverage): ToolResult {
  return {
    ok: true,
    tool,
    data,
    provenance: { source: sel.sourceKind, asOf: clip(sel.asOf, DATE_MAX), description, methodology: METHODOLOGY },
    coverage: { ...coverage, note: coverage.note === null ? null : clip(coverage.note, NOTE_MAX) },
    truncated: false,
  }
}

function filterOut(sel: MetaSelection) {
  return { ...sel.filterOut, from: clip(sel.filterOut.from, DATE_MAX), to: clip(sel.filterOut.to, DATE_MAX) }
}

const archetypeName = (ctx: ToolContext, sel: MetaSelection, archetypeId: string): string =>
  label(ctx, sel.names.get(archetypeId) ?? archetypeId, NAME_MAX)

// get_meta_shares

export const getMetaShares: ToolHandler = async (input, ctx) => {
  const args = checked<SharesInput>('get_meta_shares', input)
  if (args === null) return invalid('get_meta_shares')

  const sel = await selectMeta(args, ctx.now)
  if (sel.tournaments.length === 0) return noData('get_meta_shares')

  const rows = await loadStandings(sel.tournaments.map(t => t.id))
  const share = metaShare({ tournaments: sel.tournaments, ...rows, resolve: sel.resolve, now: ctx.now })

  const data = {
    filter: filterOut(sel),
    tournaments: share.tournaments,
    tournamentsWithData: share.tournamentsWithData,
    totalEntries: share.totalEntries,
    classifiedEntries: share.classifiedEntries,
    rows: share.rows.slice(0, args.limit).map(row => ({
      archetypeId: id(row.archetypeId),
      name: archetypeName(ctx, sel, row.archetypeId),
      entries: row.entries,
      share: share.classifiedEntries === 0 ? null : clamp01(row.entries / share.classifiedEntries),
      officialRecord: {
        wins: row.officialRecord.wins,
        losses: row.officialRecord.losses,
        ties: row.officialRecord.ties,
        n: row.officialRecord.wins + row.officialRecord.losses + row.officialRecord.ties,
      },
      officialRecordEntries: row.officialRecordEntries,
      topCut: row.topCut.entries,
    })),
  }
  const left = share.rows.length - data.rows.length
  const coverage: Coverage = {
    numerator: share.classifiedEntries,
    denominator: share.totalEntries,
    unit: 'entries',
    provisional: share.provisional,
    exclusions: {
      unclassified: share.exclusions.unclassified,
      multideckEntries: share.exclusions.multideck.entries,
      multideckTournaments: share.exclusions.multideck.tournaments,
      tournamentsWithoutData: share.tournaments - share.tournamentsWithData,
      awaitingDetails: sel.awaitingDetails,
    },
    note:
      `Entries, not unique players. The official record is the organizer-recorded W-L-T from standings.` +
      (left > 0 ? ` ${left} more archetypes not shown.` : ''),
  }
  const result = success('get_meta_shares', sel, data, describe(sel, share.tournamentsWithData, 'standings'), coverage)
  return fitToBytes(result, 'rows', ctx.maxBytes)
}

// get_meta_matchup

export const getMetaMatchup: ToolHandler = async (input, ctx) => {
  const args = checked<MatchupInput>('get_meta_matchup', input)
  if (args === null) return invalid('get_meta_matchup')

  const sel = await selectMeta(args, ctx.now)
  if (sel.tournaments.length === 0) return noData('get_meta_matchup')
  const { archetypeId, opponentArchetypeId } = args
  if (!sel.names.has(archetypeId) || (opponentArchetypeId !== null && !sel.names.has(opponentArchetypeId))) {
    return failure('get_meta_matchup', 'not_found', 'No archetype has this id')
  }

  const ids = sel.tournaments.map(t => t.id)
  const [{ standings }, { pairings, aggregateMatchups }] = await Promise.all([loadStandings(ids), loadPairings(ids)])
  const matrix = buildMatrix({
    tournaments: sel.tournaments,
    pairings,
    standings,
    aggregateMatchups,
    resolve: sel.resolve,
    phase: 'all',
    now: ctx.now,
  })

  const cells =
    opponentArchetypeId === null
      ? matrix.cells
          .filter(c => c.a === archetypeId)
          .sort((x, y) => y.n - x.n || (x.b < y.b ? -1 : x.b > y.b ? 1 : 0))
          .slice(0, args.limit)
      : [findCell(matrix.cells, archetypeId, opponentArchetypeId)]

  const data = {
    filter: filterOut(sel),
    archetype: { id: id(archetypeId), name: archetypeName(ctx, sel, archetypeId) },
    cells: cells.map(cell => {
      const stat = cellStat(cell, { coverage: matrix.coverage, provisional: matrix.provisional })
      return {
        opponentArchetypeId: id(cell.b),
        opponentName: archetypeName(ctx, sel, cell.b),
        mirror: stat.mirror,
        wins: cell.W,
        losses: cell.L,
        ties: cell.T,
        n: stat.sampleSize,
        winRate: stat.rate === null ? null : clamp01(stat.rate),
        tieRate: stat.tieRate === null ? null : clamp01(stat.tieRate),
        small: stat.small,
      }
    }),
  }
  const coverage: Coverage = {
    numerator: matrix.validPairings + matrix.aggregateMatches,
    denominator: matrix.totalPairings + matrix.aggregateMatches,
    unit: 'pairings',
    provisional: matrix.provisional,
    exclusions: { ...matrix.exclusions, tournamentsWithoutData: matrix.tournaments - matrix.tournamentsWithData },
    note: `Valid pairing record from this archetype's side, never the official record; ties count as non-wins; a mirror's n is its match count. ${SMALL_SAMPLE_NOTE}.`,
  }
  const result = success(
    'get_meta_matchup',
    sel,
    data,
    describe(sel, matrix.tournamentsWithData, 'pairings'),
    coverage,
  )
  return fitToBytes(result, 'cells', ctx.maxBytes)
}

// get_archetype_results

function byPlacingThenSize(
  x: { standing: MetaStanding; tournament: MetaTournament },
  y: { standing: MetaStanding; tournament: MetaTournament },
): number {
  const placing = (x.standing.placing ?? Number.MAX_SAFE_INTEGER) - (y.standing.placing ?? Number.MAX_SAFE_INTEGER)
  if (placing !== 0) return placing
  const size = (y.tournament.players ?? -1) - (x.tournament.players ?? -1)
  if (size !== 0) return size
  return x.standing.id < y.standing.id ? -1 : x.standing.id > y.standing.id ? 1 : 0
}

function decklistLines(cards: { section: 'pokemon' | 'trainer' | 'energy'; count: number; set: string; number: string; name: string }[]) {
  return cards
    .filter(card => Number.isInteger(card.count) && card.count >= 1 && card.count <= MAX_CARD_COUNT)
    .slice(0, MAX_DECKLIST_LINES)
    .map(card => ({
      section: card.section,
      count: card.count,
      name: clip(card.name, NAME_MAX),
      set: clip(card.set, SET_MAX),
      number: clip(card.number, SET_MAX),
    }))
}

export const getArchetypeResults: ToolHandler = async (input, ctx) => {
  const args = checked<ResultsInput>('get_archetype_results', input)
  if (args === null) return invalid('get_archetype_results')

  const sel = await selectMeta(args, ctx.now)
  if (sel.tournaments.length === 0) return noData('get_archetype_results')
  const { archetypeId, includeDecklists } = args
  if (!sel.names.has(archetypeId)) return failure('get_archetype_results', 'not_found', 'No archetype has this id')

  const { standings } = await loadStandings(sel.tournaments.map(t => t.id))
  const withStandings = new Set(standings.map(s => s.tournamentId))
  const multideck = sel.tournaments.filter(t => t.multideck === true && withStandings.has(t.id))
  const usable = new Map(sel.tournaments.filter(t => t.multideck !== true).map(t => [t.id, t]))

  const matching = standings.flatMap(standing => {
    const tournament = usable.get(standing.tournamentId)
    if (tournament === undefined || standing.archetype === null) return []
    const resolved = sel.resolve(standing.archetype.provider, standing.archetype.externalId)
    return resolved === archetypeId ? [{ standing, tournament }] : []
  })
  matching.sort(byPlacingThenSize)

  const limit = includeDecklists ? Math.min(args.limit, MAX_ROWS_WITH_DECKLISTS) : args.limit
  const shown = matching.slice(0, limit)

  const decklists = includeDecklists ? await loadDecklists([...new Set(matching.map(m => m.tournament.id))]) : []
  const decklistOf = new Map(decklists.map(d => [`${d.tournamentId}\u0000${d.player}`, d]))
  const key = (m: { standing: MetaStanding }): string => `${m.standing.tournamentId}\u0000${m.standing.player}`
  const withoutDecklist = includeDecklists ? matching.filter(m => !decklistOf.has(key(m))).length : 0

  const rows = shown.map(m => {
    const { standing, tournament } = m
    const record = standing.record
    const stored = includeDecklists ? decklistOf.get(key(m)) : undefined
    return {
      tournament: {
        id: id(tournament.id),
        name: label(ctx, tournament.name, TOURNAMENT_NAME_MAX),
        date: clip(tournament.date, DATE_MAX),
        players: tournament.players ?? 0,
        setting: clip(tournament.classification.setting, SETTING_MAX),
        official: tournament.classification.official === 'yes',
      },
      placing: standing.placing !== null && Number.isInteger(standing.placing) && standing.placing >= 1 ? standing.placing : null,
      player: ctx.alias(standing.player),
      record: { wins: record.wins, losses: record.losses, ties: record.ties, n: record.wins + record.losses + record.ties },
      decklist: includeDecklists ? (stored === undefined ? null : decklistLines(stored.cards)) : null,
    }
  })

  const tournamentsWithoutStandings = sel.tournaments.length - withStandings.size
  const provisional =
    tournamentsWithoutStandings > 0 || sel.tournaments.some(t => tournamentStatus(t, ctx.now) !== 'completed')
  const coverage: Coverage = {
    numerator: rows.length,
    denominator: matching.length,
    unit: 'standings',
    provisional,
    exclusions: {
      ...(includeDecklists ? { withoutDecklist } : {}),
      tournamentsWithoutStandings,
      ...(multideck.length > 0 ? { multideckTournaments: multideck.length } : {}),
    },
    note:
      `Official records from standings, best placing first; players are per-review aliases.` +
      (includeDecklists ? '' : ' Decklists were not requested.'),
  }
  const data = {
    filter: filterOut(sel),
    archetype: { id: id(archetypeId), name: archetypeName(ctx, sel, archetypeId) },
    rows,
  }
  const result = success(
    'get_archetype_results',
    sel,
    data,
    describe(sel, withStandings.size, 'standings'),
    coverage,
  )
  return fitToBytes(result, 'rows', ctx.maxBytes)
}
