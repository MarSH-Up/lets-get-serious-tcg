import type { MatchLog, MatchResult, SeriesContext, SeriesEnd, SeriesRow } from '../types'

export interface SeriesRecord {
  wins: number
  losses: number
  ties: number
  result: MatchResult
}

export type SeriesStatus = 'verified' | 'legacy_assumed_finalized' | 'not_finalized'
export type Suspicion =
  | 'bo3_undecided'
  | 'game_number_gap'
  | 'game_number_duplicate'
  | 'mixed_context'
  | 'row_games_mismatch'

export interface MatchSeries extends SeriesRecord {
  seriesId: string
  games: MatchLog[]
  /** First game in play order. Undefined for a series with zero games. */
  lead?: MatchLog
  /** Shared facts: from the series row when one exists, otherwise from the lead game. */
  context: SeriesContext
  isBO3: boolean
  createdAt: string
  row?: SeriesRow
  end?: SeriesEnd
  status: SeriesStatus
  /** False when abandoned, or while the row and the games disagree (row_games_mismatch). */
  finalized: boolean
  suspicious: Suspicion[]
}

const SUSPICION_REASONS: Record<Suspicion, string> = {
  bo3_undecided: 'Best of 3 without a winner',
  game_number_gap: 'A game number is missing',
  game_number_duplicate: 'Two games share a number',
  mixed_context: 'Games disagree on session, opponent or deck version',
  row_games_mismatch: 'The games do not match how this match ended, so it is left out of your stats. Delete it if it should not be here',
}

/** Why a series is flagged, one sentence per reason, shown as visible text on every layout. */
export function suspicionReasons(series: Pick<MatchSeries, 'suspicious'>): string {
  return series.suspicious.map(k => `${SUSPICION_REASONS[k]}.`).join(' ')
}

/** A series is won when it took more games than it dropped, regardless of BO1 or BO3. */
export function seriesRecord(games: MatchLog[]): SeriesRecord {
  const wins = games.filter(g => g.result === 'win').length
  const losses = games.filter(g => g.result === 'loss').length
  const ties = games.filter(g => g.result === 'tie').length
  const result: MatchResult = wins > losses ? 'win' : losses > wins ? 'loss' : 'tie'
  return { wins, losses, ties, result }
}

/** Game number first, then creation time for games logged without one. */
export function inPlayOrder(a: MatchLog, b: MatchLog): number {
  const ga = a.gameNumber ?? 0
  const gb = b.gameNumber ?? 0
  if (ga !== gb) return ga - gb
  return a.createdAt.localeCompare(b.createdAt)
}

const OVERRIDE_ENDS: SeriesEnd[] = ['concession', 'administrative', 'intentional_draw']

/** Ends whose result is recorded explicitly instead of coming from the games. */
export function endTakesOverride(end: SeriesEnd | null | undefined): boolean {
  return end != null && OVERRIDE_ENDS.includes(end)
}

/**
 * Whether the games alone finish a match: a BO3 when someone has two wins,
 * a BO1 by exactly one game whatever its result (a BO1 tie is decided).
 */
export function gamesDecideMatch(bestOf: number, results: MatchResult[]): boolean {
  const wins = results.filter(r => r === 'win').length
  const losses = results.filter(r => r === 'loss').length
  return bestOf === 3 ? wins >= 2 || losses >= 2 : results.length === 1
}

/** Games decide the result, except for ends where the row carries an explicit override. */
export function resolveSeriesResult(games: MatchLog[], row?: SeriesRow): SeriesRecord {
  const record = seriesRecord(games)
  if (row?.resultOverride && row.end && OVERRIDE_ENDS.includes(row.end)) {
    return { ...record, result: row.resultOverride }
  }
  return record
}

/** Series-level facts as recorded on one game; used when no series row exists. */
export function contextFromGame(g: MatchLog): SeriesContext {
  return {
    sessionId: g.sessionId,
    sessionDate: g.sessionDate,
    sessionType: g.sessionType,
    location: g.location,
    myDeck: g.myDeck,
    myDeckVersion: g.myDeckVersion,
    bestOf: g.bestOf,
    opponentDeck: g.opponentDeck,
    opponentArchetypeId: g.opponentArchetypeId,
    opponentDeckConfidence: g.opponentDeckConfidence,
    roundNumber: g.roundNumber,
    primaryCause: g.primaryCause,
    avoidableLoss: g.avoidableLoss,
    format: g.format,
    secondaryCause: g.secondaryCause,
    matchupFamiliarity: g.matchupFamiliarity,
  }
}

function seriesStatus(row?: SeriesRow): SeriesStatus {
  if (row?.verification !== 'verified') return 'legacy_assumed_finalized'
  return row.end === 'abandoned' ? 'not_finalized' : 'verified'
}

function legacySuspicions(games: MatchLog[], isBO3: boolean, record: SeriesRecord): Suspicion[] {
  const found: Suspicion[] = []
  if (isBO3 && record.wins < 2 && record.losses < 2) found.push('bo3_undecided')

  const numbers = games.map(g => g.gameNumber).filter((n): n is number => n != null)
  const unique = new Set(numbers)
  if (unique.size < numbers.length) found.push('game_number_duplicate')
  if (unique.size > 0 && Math.max(...unique) > unique.size) found.push('game_number_gap')

  const contexts = new Set(games.map(g => `${g.sessionId}|${g.opponentDeck.trim().toLowerCase()}|${g.myDeckVersion}`))
  if (contexts.size > 1) found.push('mixed_context')
  return found
}

function rowMismatch(row: SeriesRow, games: MatchLog[]): boolean {
  if (row.bestOf === 1 && games.length > 1) return true
  if (row.bestOf === 3 && games.length > 3) return true
  if (row.verification !== 'verified') return false
  const needsGames = row.end === 'decided' || row.end === 'time'
  if (needsGames && games.length === 0) return true
  return row.end === 'decided' && !gamesDecideMatch(row.bestOf ?? 1, games.map(g => g.result))
}

/**
 * Collapses game rows into the series they belong to, newest series first.
 * Rows logged before seriesId existed and never backfilled stand alone,
 * which keeps them visible rather than silently merged into a wrong series.
 * Series rows add the explicit end, result overrides and zero-game series.
 * Callers must pass rows scoped like the games: a row without games here
 * becomes a zero-game series, so another session's rows would leak in.
 */
export function groupIntoSeries(matches: MatchLog[], rows: SeriesRow[] = []): MatchSeries[] {
  const rowsById = new Map(rows.map(r => [r.id, r]))
  const groups = new Map<string, MatchLog[]>()
  for (const m of matches) {
    const key = m.seriesId ?? m.id
    const arr = groups.get(key) ?? []
    arr.push(m)
    groups.set(key, arr)
  }
  for (const id of rowsById.keys()) {
    if (!groups.has(id)) groups.set(id, [])
  }

  return Array.from(groups.entries())
    .map(([seriesId, members]): MatchSeries => {
      const row = rowsById.get(seriesId)
      const games = [...members].sort(inPlayOrder)
      const lead = games[0]
      const context = row?.context ?? contextFromGame(lead)
      const isBO3 = (row?.bestOf ?? lead?.bestOf) === 3
      const record = resolveSeriesResult(games, row)
      const status = seriesStatus(row)
      const suspicious: Suspicion[] = []
      if (!row || row.verification === 'legacy_assumed') {
        suspicious.push(...legacySuspicions(games, isBO3, seriesRecord(games)))
      }
      const mismatch = row !== undefined && rowMismatch(row, games)
      if (mismatch) suspicious.push('row_games_mismatch')

      return {
        seriesId,
        games,
        lead,
        context,
        isBO3,
        createdAt: row?.createdAt ?? games.reduce((min, g) => (g.createdAt < min ? g.createdAt : min), games[0].createdAt),
        ...record,
        row,
        end: row?.end,
        status,
        // Spec 6.15: a series whose row and games disagree waits until they agree again.
        finalized: status !== 'not_finalized' && !mismatch,
        suspicious,
      }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/**
 * Infers series for logs written before seriesId existed. BO3 games are grouped
 * by session, round and opponent; within a group a new series starts whenever the
 * game number restarts or three games are already collected, so back-to-back
 * series against the same opponent in an unnumbered session stay separate.
 * Rows that already carry a seriesId are left alone.
 */
export function backfillSeriesIds(matches: MatchLog[]): { id: string; seriesId: string }[] {
  const pending = matches.filter(m => !m.seriesId)
  const groups = new Map<string, MatchLog[]>()

  for (const m of pending) {
    const key = m.bestOf === 3
      ? `${m.sessionId}|${m.roundNumber ?? 'noround'}|${m.opponentDeck.trim().toLowerCase()}`
      : `solo|${m.id}`
    const arr = groups.get(key) ?? []
    arr.push(m)
    groups.set(key, arr)
  }

  const assignments: { id: string; seriesId: string }[] = []
  for (const [key, rows] of groups) {
    const ordered = [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    let chunk = 0
    let lastGameNumber = 0
    let sizeInChunk = 0

    for (const m of ordered) {
      const gn = m.gameNumber ?? 0
      const restarts = sizeInChunk > 0 && gn <= lastGameNumber
      if (restarts || sizeInChunk === 3) {
        chunk += 1
        sizeInChunk = 0
      }
      assignments.push({ id: m.id, seriesId: `legacy-${key}-${chunk}` })
      lastGameNumber = gn
      sizeInChunk += 1
    }
  }

  return assignments
}
