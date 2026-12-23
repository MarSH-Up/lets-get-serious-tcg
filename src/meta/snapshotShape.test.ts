import { describe, expect, it } from 'vitest'
import { sampleSnapshot } from './__fixtures__/snapshot'
import { isReadableSnapshot } from './snapshotShape'

/** A copy of the sample snapshot with one path replaced (or removed with `undefined`). */
function withPath(path: string[], value: unknown): unknown {
  const copy = JSON.parse(JSON.stringify(sampleSnapshot())) as Record<string, unknown>
  let node = copy
  for (const key of path.slice(0, -1)) node = node[key] as Record<string, unknown>
  const last = path[path.length - 1]
  if (value === undefined) delete node[last]
  else node[last] = value
  return copy
}

describe('isReadableSnapshot', () => {
  it('accepts a saved snapshot, with or without aggregateMatches, and unknown keys', () => {
    expect(isReadableSnapshot(sampleSnapshot())).toBe(true)
    expect(isReadableSnapshot(withPath(['coverage', 'aggregateMatches'], undefined))).toBe(true)
    expect(isReadableSnapshot({ ...sampleSnapshot(), futureField: 1 })).toBe(true)
    expect(isReadableSnapshot(withPath(['period'], null))).toBe(true)
  })

  it.each<[string, string[], unknown]>([
    ['no coverage', ['coverage'], undefined],
    ['no dataRange', ['dataRange'], undefined],
    ['archetypes [1]', ['archetypes'], [1]],
    ['matchupCells [null]', ['matchupCells'], [null]],
    ['no filters', ['filters'], undefined],
    ['filters without settings', ['filters', 'settings'], undefined],
    ['sources not an array', ['sources'], {}],
    ['a source without a name', ['sources', '0', 'name'], undefined],
    ['no frozenMappings', ['frozenMappings'], undefined],
    ['a period that is a string', ['period'], 'current'],
    ['coverage.tournaments as text', ['coverage', 'tournaments'], '4'],
    ['no coverage.classifiedEntries', ['coverage', 'classifiedEntries'], undefined],
    ['no coverage.pairingTournamentsWithData', ['coverage', 'pairingTournamentsWithData'], undefined],
    ['coverage.provisional as text', ['coverage', 'provisional'], 'yes'],
    ['coverage.exclusions with text counts', ['coverage', 'exclusions'], { 'pairing.bye': 'two' }],
    ['no dataRange.from', ['dataRange', 'from'], undefined],
    ['dataRange.to as a number', ['dataRange', 'to'], 20261129],
    ['no methodology', ['methodology'], undefined],
    ['methodology without statsDefinitions', ['methodology', 'statsDefinitions'], undefined],
    ['an archetype without archetypeId', ['archetypes', '0', 'archetypeId'], undefined],
    ['an archetype with text entries', ['archetypes', '0', 'entries'], '40'],
    ['an archetype without its record', ['archetypes', '0', 'record'], undefined],
    ['a cell with a text n', ['matchupCells', '0', 'n'], '8'],
    ['a cell without b', ['matchupCells', '0', 'b'], undefined],
    ['a name that is not text', ['name'], 3],
  ])('refuses %s', (_label, path, value) => {
    expect(isReadableSnapshot(withPath(path, value))).toBe(false)
  })

  it('refuses things that are not objects', () => {
    for (const value of [null, undefined, 1, 'snap', []]) expect(isReadableSnapshot(value)).toBe(false)
  })
})
