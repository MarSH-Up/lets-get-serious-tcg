import type { Deck, DeckVersion, MatchupCell } from '@/types'
import { cellStat, findCell, type CellStat } from '@/meta/matrix'
import type { MatchSeries } from '@/utils/series'
import type { WinRateEstimate } from '@/utils/wilson'
import { matchRecord, matchWinRate, type MatchRecord } from './matchStats'

/**
 * Personal benchmarking (spec 6.10): my matches of one competitive archetype, per opponent archetype,
 * next to the field's cell (A, B) of the matchup matrix. The field side is always the cell, never the
 * opponent's overall rate. Descriptive only: no claim that a difference is significant.
 */

/** The archetype a version plays: its own override, else its deck's, else none. */
export function effectiveArchetypeId(
  version: Pick<DeckVersion, 'archetypeId' | 'deckId'>,
  decks: Pick<Deck, 'id' | 'archetypeId'>[],
): string | null {
  return version.archetypeId ?? decks.find(d => d.id === version.deckId)?.archetypeId ?? null
}

export interface BenchmarkFilter {
  archetypeId: string
  versionId?: string
  format?: 'bo1' | 'bo3'
}

export interface BenchmarkRow {
  opponentId: string
  mine: MatchRecord
  mineRate: WinRateEstimate | null
  global: CellStat
  cell: MatchupCell
}

export interface Benchmark {
  archetypeId: string
  rows: BenchmarkRow[]
  mine: MatchRecord
  /**
   * Finalized series left out, by reason: no version id, a version of another archetype, a version with no
   * archetype (or no longer on this device), no opponent archetype. Not-finalized series are never counted here
   * (the record reports them) and the format filter applies before counting.
   */
  excluded: { unknownVersion: number; otherArchetype: number; unmappedVersion: number; opponentUnclassified: number }
  /** Of `excluded.unmappedVersion`, those whose version row does not exist on this device (deleted, or not synced yet). */
  missingVersion: number
}

function versionOf(s: MatchSeries): string | undefined {
  return s.row?.myDeckVersionId ?? s.lead?.myDeckVersionId
}

function byOpponent(series: MatchSeries[]): Map<string, MatchSeries[]> {
  const groups = new Map<string, MatchSeries[]>()
  for (const s of series) {
    const opponent = s.context.opponentArchetypeId
    if (opponent === undefined) continue
    const group = groups.get(opponent)
    if (group) group.push(s)
    else groups.set(opponent, [s])
  }
  return groups
}

function compareIds(x: string, y: string): number {
  if (x < y) return -1
  if (x > y) return 1
  return 0
}

export function benchmark(
  series: MatchSeries[],
  decks: Deck[],
  versions: DeckVersion[],
  cells: MatchupCell[],
  ctx: { coverage: number | null; provisional: boolean },
  f: BenchmarkFilter,
): Benchmark {
  const excluded = { unknownVersion: 0, otherArchetype: 0, unmappedVersion: 0, opponentUnclassified: 0 }
  let missingVersion = 0
  const versionsById = new Map(versions.map(v => [v.id, v]))
  const kept: MatchSeries[] = []

  for (const s of series) {
    if (f.format !== undefined && s.isBO3 !== (f.format === 'bo3')) continue
    // Only finalized series are matches; the others reach the record through `kept` or stay out of every count.
    const count = (key: keyof Benchmark['excluded']) => {
      if (s.finalized) excluded[key] += 1
    }
    const versionId = versionOf(s)
    if (versionId === undefined) {
      count('unknownVersion')
      continue
    }
    const version = versionsById.get(versionId)
    const archetypeId = version ? effectiveArchetypeId(version, decks) : null
    if (archetypeId === null) {
      count('unmappedVersion')
      if (!version && s.finalized) missingVersion += 1
      continue
    }
    if (archetypeId !== f.archetypeId) {
      count('otherArchetype')
      continue
    }
    if (f.versionId !== undefined && versionId !== f.versionId) continue
    if (s.context.opponentArchetypeId === undefined) {
      count('opponentUnclassified')
      continue
    }
    kept.push(s)
  }

  const mineByOpponent = byOpponent(kept)
  const opponents = new Set(mineByOpponent.keys())
  for (const c of cells) if (c.a === f.archetypeId && c.n > 0) opponents.add(c.b)

  const rows = [...opponents].map((opponentId): BenchmarkRow => {
    const mine = matchRecord(mineByOpponent.get(opponentId) ?? [])
    const cell = findCell(cells, f.archetypeId, opponentId)
    return { opponentId, mine, mineRate: matchWinRate(mine), global: cellStat(cell, ctx), cell }
  })
  rows.sort(
    (x, y) => y.mine.n - x.mine.n || y.global.sampleSize - x.global.sampleSize || compareIds(x.opponentId, y.opponentId),
  )

  return { archetypeId: f.archetypeId, rows, mine: matchRecord(kept), excluded, missingVersion }
}

/** Finalized series per effective archetype (any opponent, any format), in first-seen order. Used to pick a default. */
export function playedCounts(series: MatchSeries[], decks: Deck[], versions: DeckVersion[]): Map<string, number> {
  const versionsById = new Map(versions.map(v => [v.id, v]))
  const counts = new Map<string, number>()
  for (const s of series) {
    if (!s.finalized) continue
    const versionId = versionOf(s)
    const version = versionId === undefined ? undefined : versionsById.get(versionId)
    const archetypeId = version ? effectiveArchetypeId(version, decks) : null
    if (archetypeId !== null) counts.set(archetypeId, (counts.get(archetypeId) ?? 0) + 1)
  }
  return counts
}
