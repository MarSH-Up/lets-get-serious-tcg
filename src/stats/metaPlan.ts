import { cellStat, findCell, snapshotCellContext, type CellStat } from '../meta/matrix'
import type { MetaPlanParams, MetaSnapshot, PlanTarget } from '../types'
import { allocate, type AllocationInput, type AllocationResult } from './allocate'

export type MetaPlanStrategy =
  | { kind: 'share'; budget: number; topN: number | null; minShare: number; minPerTarget: number }
  | {
      kind: 'matchup_risk'
      budget: number
      topN: number | null
      minShare: number
      minPerTarget: number
      deckArchetypeId: string
      minCellMatches: number
      unknownCells: 'minimum' | 'exclude'
    }

export const STRATEGY_DEFAULTS = {
  budget: 30,
  topN: 8,
  minShare: 0.02,
  minPerTarget: 1,
  minCellMatches: 10,
  unknownCells: 'minimum',
} as const

export type CandidateStatus = 'weighted' | 'unknown_matchup' | 'below_threshold'

export interface Candidate {
  archetypeId: string
  name: string
  entries: number
  classifiedEntries: number
  cell: CellStat | null
  status: CandidateStatus
  weight: number
  allocated: number
}

export interface MetaTargetsDraft {
  strategy: MetaPlanStrategy
  candidates: Candidate[]
  result: AllocationResult
  targets: PlanTarget[]
  notes: string[]
}

function compareCandidates(a: { entries: number; archetypeId: string }, b: { entries: number; archetypeId: string }): number {
  if (a.entries !== b.entries) return b.entries - a.entries
  if (a.archetypeId < b.archetypeId) return -1
  return a.archetypeId > b.archetypeId ? 1 : 0
}

function buildCandidates(snapshot: MetaSnapshot, strategy: MetaPlanStrategy): Candidate[] {
  const classified = snapshot.coverage.classifiedEntries
  const context = snapshotCellContext(snapshot)
  return snapshot.archetypes
    .filter(a => a.entries > 0)
    .sort(compareCandidates)
    .map((archetype, index): Candidate => {
      const base = { archetypeId: archetype.archetypeId, name: archetype.nameAtTime, entries: archetype.entries, classifiedEntries: classified, allocated: 0 }
      const share = classified > 0 ? archetype.entries / classified : 0
      const outside = share < strategy.minShare || (strategy.topN !== null && index >= strategy.topN)
      if (strategy.kind === 'share') {
        return outside
          ? { ...base, cell: null, status: 'below_threshold', weight: 0 }
          : { ...base, cell: null, status: 'weighted', weight: archetype.entries }
      }
      const cell = findCell(snapshot.matchupCells, strategy.deckArchetypeId, archetype.archetypeId)
      const stat = cellStat(cell, context)
      if (outside) return { ...base, cell: stat, status: 'below_threshold', weight: 0 }
      if (cell.n < strategy.minCellMatches || cell.W + cell.L + cell.T === 0) return { ...base, cell: stat, status: 'unknown_matchup', weight: 0 }
      const weight = (archetype.entries * (cell.L + cell.T)) / (cell.W + cell.L + cell.T)
      return { ...base, cell: stat, status: 'weighted', weight }
    })
}

function toInputs(candidates: Candidate[], strategy: MetaPlanStrategy): AllocationInput[] {
  const inputs: AllocationInput[] = []
  for (const c of candidates) {
    if (c.status === 'weighted') inputs.push({ archetypeId: c.archetypeId, weight: c.weight, min: strategy.minPerTarget })
    if (c.status === 'unknown_matchup' && strategy.kind === 'matchup_risk' && strategy.unknownCells === 'minimum') {
      inputs.push({ archetypeId: c.archetypeId, weight: 0, min: strategy.minPerTarget })
    }
  }
  return inputs
}

function buildNotes(snapshot: MetaSnapshot, strategy: MetaPlanStrategy, candidates: Candidate[], feasible: boolean): string[] {
  const notes: string[] = []
  const unclassified = snapshot.coverage.totalEntries - snapshot.coverage.classifiedEntries
  if (unclassified > 0) notes.push(`Unclassified entries (${unclassified} of ${snapshot.coverage.totalEntries}) are never allocated.`)
  if (strategy.kind === 'matchup_risk' && feasible) {
    const unknown = candidates.filter(c => c.status === 'unknown_matchup').length
    if (unknown > 0) {
      const outcome = strategy.unknownCells === 'minimum' ? 'got only the minimum' : unknown === 1 ? 'was left out' : 'were left out'
      notes.push(`${unknown} ${unknown === 1 ? 'archetype' : 'archetypes'} without enough matchup data ${outcome}.`)
    }
  }
  return notes
}

/** Drafts plan targets from a saved snapshot. Pure: an unknown matchup is never treated as 50%. */
export function metaTargets(snapshot: MetaSnapshot, strategy: MetaPlanStrategy): MetaTargetsDraft {
  const candidates = buildCandidates(snapshot, strategy)
  const result = allocate(strategy.budget, toInputs(candidates, strategy))
  const names = new Map(candidates.map(c => [c.archetypeId, c.name]))
  const allocations = result.ok ? result.allocations : []
  const matches = new Map(allocations.map(a => [a.archetypeId, a.matches]))
  return {
    strategy,
    candidates: candidates.map(c => ({ ...c, allocated: matches.get(c.archetypeId) ?? 0 })),
    result,
    targets: allocations.map(a => ({ archetypeId: a.archetypeId, archetypeName: names.get(a.archetypeId) ?? a.archetypeId, targetMatches: a.matches })),
    notes: buildNotes(snapshot, strategy, candidates, result.ok),
  }
}

/** The strategy fields plus the allocation (empty when infeasible), as stored in a plan origin. */
export function originParams(draft: MetaTargetsDraft): MetaPlanParams {
  const { strategy } = draft
  const allocation = draft.result.ok ? draft.result.allocations.map(a => ({ archetypeId: a.archetypeId, matches: a.matches })) : []
  const base = { budget: strategy.budget, topN: strategy.topN, minShare: strategy.minShare, minPerTarget: strategy.minPerTarget }
  if (strategy.kind === 'share') return { ...base, allocation }
  return {
    ...base,
    deckArchetypeId: strategy.deckArchetypeId,
    minCellMatches: strategy.minCellMatches,
    unknownCells: strategy.unknownCells,
    allocation,
  }
}
