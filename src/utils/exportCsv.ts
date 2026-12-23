import type { MatchLog, SeriesRow } from '../types'

const HEADERS = [
  'id', 'series_id', 'series_end', 'series_result_override', 'session_id', 'session_date', 'session_type', 'location',
  'my_deck', 'my_deck_version', 'my_deck_version_id', 'best_of',
  'opponent_deck', 'opponent_archetype_id', 'opponent_deck_confidence',
  'format', 'round_number', 'game_number',
  'result', 'first_or_second',
  'setup_quality', 'brick_level', 'primary_cause', 'secondary_cause',
  'avoidable_loss', 'pilot_score', 'matchup_familiarity',
  'prize_impact_level', 'prize_issue_type', 'prize_playaround_quality', 'key_prized_cards',
  'turning_point', 'key_decision', 'dead_card', 'standout_card',
  'notes', 'created_at',
]

function escape(value: string | number | boolean | undefined | null): string {
  if (value === undefined || value === null) return ''
  const str = String(value)
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function matchToRow(m: MatchLog, rowsById: Map<string, SeriesRow>): string {
  const row = m.seriesId ? rowsById.get(m.seriesId) : undefined
  return [
    m.id,
    m.seriesId ?? '',
    row?.end ?? '',
    row?.resultOverride ?? '',
    m.sessionId,
    m.sessionDate,
    m.sessionType,
    m.location,
    m.myDeck,
    m.myDeckVersion,
    m.myDeckVersionId ?? '',
    m.bestOf ?? '',
    m.opponentDeck,
    m.opponentArchetypeId ?? '',
    m.opponentDeckConfidence,
    m.format ?? '',
    m.roundNumber ?? '',
    m.gameNumber ?? '',
    m.result,
    m.firstOrSecond,
    m.setupQuality,
    m.brickLevel,
    m.primaryCause,
    m.secondaryCause ?? '',
    m.avoidableLoss,
    m.pilotScore ?? '',
    m.matchupFamiliarity ?? '',
    m.prizeImpactLevel ?? '',
    m.prizeIssueType ?? '',
    m.prizePlayaroundQuality ?? '',
    m.keyPrizedCards ?? '',
    m.turningPoint ?? '',
    m.keyDecision ?? '',
    m.deadCard ?? '',
    m.standoutCard ?? '',
    m.notes ?? '',
    m.createdAt,
  ].map(escape).join(',')
}

/** One row per game. A series with zero games has no game to put in a row. */
export function buildCsv(matches: MatchLog[], seriesRows: SeriesRow[] = []): string {
  const rowsById = new Map(seriesRows.map(r => [r.id, r]))
  return [HEADERS.join(','), ...matches.map(m => matchToRow(m, rowsById))].join('\n')
}

export function exportToCsv(matches: MatchLog[], filename = 'pokemon-matches.csv', seriesRows: SeriesRow[] = []) {
  const content = buildCsv(matches, seriesRows)
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
