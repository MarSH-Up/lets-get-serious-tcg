import { describe, expect, it } from 'vitest'
import type { DecklistEntry } from '../providers/types.ts'
import { smallArtifact } from './__fixtures__/artifact.ts'
import { coverageFor } from './coverage.ts'
import { createCardIndex } from './lookup.ts'

const index = createCardIndex(smallArtifact)

function entry(count: number, set: string, number: string, name: string): DecklistEntry {
  return { section: 'pokemon', count, set, number, name }
}

const base = [
  entry(4, 'TST', '1', 'Testmon'),
  entry(2, 'TST', '2', 'Probe Ball'),
  entry(6, 'TST', '3', 'Probe Energy'),
]

describe('coverageFor', () => {
  it('reports a resolved list as complete', () => {
    const report = coverageFor(index, base)
    expect(report.lines).toEqual({ total: 3, resolved: 3 })
    expect(report.cards).toEqual({ total: 12, resolved: 12 })
    expect(report.complete).toBe(true)
    expect(report.limitations).toEqual([])
    expect(report.dataVersion).toBe(smallArtifact.dataVersion)
    expect(report.entries.map((e) => e.status)).toEqual(['resolved', 'resolved', 'resolved'])
    expect(report.entries[0].card?.key).toBe('TST|1')
  })

  it('keeps an unknown set in the denominator as its own limitation', () => {
    const report = coverageFor(index, [...base, entry(2, 'ZZZ', '12', 'Newmon')])
    expect(report.lines).toEqual({ total: 4, resolved: 3 })
    expect(report.cards).toEqual({ total: 14, resolved: 12 })
    expect(report.complete).toBe(false)
    expect(report.limitations).toContainEqual({ kind: 'unknown_set', setCode: 'ZZZ', lines: 1 })
    expect(report.entries[3]).toMatchObject({ status: 'unknown_set', key: 'ZZZ|12', card: null })
  })

  it('resolves records with gaps but reports them', () => {
    const report = coverageFor(index, [entry(1, 'TSU', '9', 'Gapmon')])
    expect(report.entries[0].status).toBe('resolved_with_gaps')
    expect(report.entries[0].gaps).toEqual(['regulationMark', 'legality'])
    expect(report.lines).toEqual({ total: 1, resolved: 1 })
    expect(report.complete).toBe(false)
    expect(report.limitations).toEqual([
      { kind: 'incomplete_record', key: 'TSU|9', gaps: ['regulationMark', 'legality'] },
    ])
  })

  it('flags a name mismatch instead of accepting it', () => {
    const report = coverageFor(index, [entry(1, 'TST', '1', 'Othermon'), entry(1, 'TST', '3', 'Basic Probe Energy')])
    expect(report.entries[0].status).toBe('name_mismatch')
    expect(report.entries[0].card).toBeNull()
    expect(report.entries[1].status).toBe('resolved')
    expect(report.lines).toEqual({ total: 2, resolved: 1 })
    expect(report.limitations).toEqual([
      { kind: 'name_mismatch', key: 'TST|1', referenced: 'Othermon', found: 'Testmon' },
    ])
  })

  it('treats a collision line as unresolved', () => {
    const report = coverageFor(index, [entry(1, 'TCC', '1', 'Alphamon')])
    expect(report.entries[0].status).toBe('collision')
    expect(report.lines.resolved).toBe(0)
    expect(report.limitations).toEqual([
      { kind: 'key_collision', key: 'TCC|1', sourceIds: ['tcc-001', 'tcc-c-001'] },
    ])
  })

  it('reports an unknown card in a known set, with the source failure flag', () => {
    const report = coverageFor(index, [entry(1, 'TST', '99', 'Ghostmon'), entry(1, 'TSU', '10', 'Lostmon')])
    expect(report.entries.map((e) => e.status)).toEqual(['unknown_card', 'unknown_card'])
    expect(report.limitations).toEqual([
      { kind: 'unknown_card', key: 'TST|99', sourceFailure: false },
      { kind: 'unknown_card', key: 'TSU|10', sourceFailure: true },
    ])
  })

  it('deduplicates and orders limitations', () => {
    const report = coverageFor(index, [
      entry(1, 'TSU', '9', 'Gapmon'),
      entry(1, 'TST', '1', 'Othermon'),
      entry(1, 'TCC', '1', 'Alphamon'),
      entry(1, 'TST', '99', 'Ghostmon'),
      entry(1, 'ZZZ', '12', 'Newmon'),
      entry(3, 'zzz', '13', 'Newmon Two'),
      entry(1, 'TSU', '009', 'Gapmon'),
    ])
    expect(report.limitations.map((l) => l.kind)).toEqual([
      'unknown_set',
      'unknown_card',
      'key_collision',
      'name_mismatch',
      'incomplete_record',
    ])
    expect(report.limitations[0]).toEqual({ kind: 'unknown_set', setCode: 'ZZZ', lines: 2 })
  })

  it('handles an empty list', () => {
    const report = coverageFor(index, [])
    expect(report.lines).toEqual({ total: 0, resolved: 0 })
    expect(report.cards).toEqual({ total: 0, resolved: 0 })
    expect(report.complete).toBe(true)
    expect(report.entries).toEqual([])
  })
})
