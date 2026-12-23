import { useMemo, type JSX, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { BentoGrid, BentoTile } from '@/components/bento'
import { Chip, ChipGroup } from '@/components/meta/Chip'
import { basedOn, filterSummary, plural, rateText, recordText } from '@/components/meta/format'
import { Badge } from '@/components/ui/badge'
import { useArchetypes } from '@/hooks/useArchetypes'
import { useDecks } from '@/hooks/useDecks'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { useMatches } from '@/hooks/useMatches'
import { useSeriesRows } from '@/hooks/useSeriesRows'
import { useMetaDataset } from '@/meta/dataset'
import { DEFAULT_FILTERS, useMetaFilters, type MetaFilters } from '@/meta/filters'
import { snapshotCellContext } from '@/meta/matrix'
import { META_PATHS, archetypeHref, snapshotHref } from '@/meta/paths'
import { useMetaSnapshot, useMetaSnapshots } from '@/meta/snapshotQueries'
import { isReadableSnapshot } from '@/meta/snapshotShape'
import { UnreadableSnapshotLink } from '@/components/meta/UnreadableSnapshot'
import { benchmark, effectiveArchetypeId, playedCounts, type Benchmark, type BenchmarkRow } from '@/stats/benchmark'
import { needsAttentionText } from '@/stats/matchStats'
import type { MatchupCell } from '@/types'
import { groupIntoSeries } from '@/utils/series'

type Format = 'bo1' | 'bo3'

interface Label {
  name: string
  icons: string[]
  /** Named from the personal catalog because the snapshot never saw this archetype. */
  notInSnapshot?: boolean
}

/** What the field side of the comparison reads from: the live matrix or one frozen snapshot. */
interface Source {
  title: string
  /** True for the live matrix: filters can be changed and data downloaded on the Meta pages. */
  live: boolean
  /** What the field is, for the comparison note: every active filter, or the snapshot and its frozen range. */
  basis: string
  coverageLine: string
  cells: MatchupCell[]
  ctx: { coverage: number | null; provisional: boolean }
  /** Frozen names first (snapshot), then the personal catalog, then the id. */
  labelOf: (id: string) => Label
}

function pointsText(mine: number, field: number): string {
  const points = Math.round((mine - field) * 100)
  return `${points > 0 ? '+' : ''}${points} points`
}

type Difference = { kind: 'points'; text: string } | { kind: 'small' } | null

/** Descriptive gap in points; none for a mirror, with a side that has no data, or with a small sample (n < 10). */
function difference(row: BenchmarkRow): Difference {
  if (row.global.mirror || row.mineRate === null || row.global.rate === null) return null
  if (row.mineRate.small || row.global.small) return { kind: 'small' }
  return { kind: 'points', text: pointsText(row.mineRate.rate, row.global.rate) }
}

const NO_DIFFERENCE = 'Small sample, no difference shown'

function NameText({ label }: { label: Label }): JSX.Element {
  return (
    <>
      {label.name}
      {label.notInSnapshot && <span className="text-muted-foreground">{' (not in this snapshot)'}</span>}
    </>
  )
}

const DAY_STATUS: Record<MetaFilters['statuses'][number], string> = { live: 'Live', completed: 'Completed', unknown: 'Unknown' }

/** Every active meta filter in words: the shared summary plus status, period, organizer and country when set. */
function fieldFilterText(f: MetaFilters, window: { from: string; to: string }): string {
  const parts = [filterSummary(f, window)]
  if (f.statuses.join() !== DEFAULT_FILTERS.statuses.join()) {
    parts.push(`Status: ${f.statuses.length === 0 ? 'any' : f.statuses.map(s => DAY_STATUS[s]).join(' / ')}`)
  }
  if (f.period === 'any') parts.push('Any period')
  else if (f.period !== DEFAULT_FILTERS.period) parts.push(`Period ${f.period}`)
  if (f.organizerId) parts.push(`Organizer ${f.organizerId}`)
  if (f.country) parts.push(`Country ${f.country}`)
  return parts.join(' · ')
}

function mineText(row: BenchmarkRow): string {
  if (row.mineRate === null) return 'No data'
  return `${rateText(row.mineRate.rate)} · ${recordText(row.mine)} · n = ${row.mine.n}`
}

function fieldText(row: BenchmarkRow): string {
  const { cell, global } = row
  if (global.rate === null) return 'No data'
  return `${rateText(global.rate)} · ${recordText({ wins: cell.W, losses: cell.L, ties: cell.T })} · n = ${cell.n}`
}

const SMALL = <span className="font-medium">Small sample</span>

function RowTile({ row, label, linked }: { row: BenchmarkRow; label: Label; linked: boolean }): JSX.Element {
  const { global, cell } = row
  const diff = difference(row)
  return (
    <BentoTile size="2x1" className="gap-1">
      <div className="flex min-w-0 items-center gap-3">
        <ArchetypeSprite icons={label.icons} name={label.name} size={28} />
        {global.mirror || !linked ? (
          <h3 className="min-w-0 truncate text-sm font-semibold">
            <NameText label={label} />
          </h3>
        ) : (
          <h3 className="min-w-0 text-sm font-semibold">
            <Link to={archetypeHref(row.opponentId)} className="inline-flex min-h-10 items-center underline underline-offset-4">
              <NameText label={label} />
            </Link>
          </h3>
        )}
      </div>
      <p className="flex flex-wrap gap-x-2 text-sm tabular-nums">
        <span>{`You: ${mineText(row)}`}</span>
        {row.mine.n > 0 && row.mine.n < 10 && SMALL}
      </p>
      {global.mirror ? (
        <p className="flex flex-wrap gap-x-2 text-sm tabular-nums">
          <span>{cell.n > 0 ? `Field mirror · ${cell.n} matches` : 'Field mirror · No data'}</span>
          {global.small && cell.n > 0 && SMALL}
        </p>
      ) : (
        <p className="flex flex-wrap gap-x-2 text-sm tabular-nums">
          <span>{`Field: ${fieldText(row)}`}</span>
          {global.small && cell.n > 0 && SMALL}
        </p>
      )}
      {diff && (
        <p className="text-sm text-muted-foreground tabular-nums">
          {diff.kind === 'points' ? `Difference: ${diff.text} (descriptive)` : NO_DIFFERENCE}
        </p>
      )}
    </BentoTile>
  )
}

function BenchmarkTable({ rows, labelOf, linked }: { rows: BenchmarkRow[]; labelOf: (id: string) => Label; linked: boolean }): JSX.Element {
  const head = 'px-2 py-2 text-left text-xs font-medium text-muted-foreground'
  const cellClass = 'px-2 py-2 align-top tabular-nums'
  return (
    <div role="region" aria-label="Benchmark table" className="min-w-0 overflow-x-auto">
      <table className="w-full min-w-[40rem] border-collapse text-sm">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className={head}>Opponent</th>
            <th scope="col" className={head}>You</th>
            <th scope="col" className={head}>Your record</th>
            <th scope="col" className={head}>Your n</th>
            <th scope="col" className={head}>Field</th>
            <th scope="col" className={head}>Field record</th>
            <th scope="col" className={head}>Field n</th>
            <th scope="col" className={head}>Difference</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => {
            const label = labelOf(row.opponentId)
            const { global, cell } = row
            const diff = difference(row)
            return (
              <tr key={row.opponentId} className="border-b border-border last:border-b-0">
                <th scope="row" className={`${cellClass} text-left font-medium`}>
                  <span className="flex items-center gap-2">
                    <ArchetypeSprite icons={label.icons} name={label.name} size={24} />
                    {global.mirror || !linked ? (
                      <NameText label={label} />
                    ) : (
                      <Link to={archetypeHref(row.opponentId)} className="underline underline-offset-4">
                        <NameText label={label} />
                      </Link>
                    )}
                  </span>
                </th>
                <td className={cellClass}>{rateText(row.mineRate?.rate ?? null)}</td>
                <td className={cellClass}>{row.mine.n > 0 ? recordText(row.mine) : ''}</td>
                <td className={cellClass}>
                  {row.mine.n}
                  {row.mine.n > 0 && row.mine.n < 10 && <span className="ml-1 text-xs font-medium">Small sample</span>}
                </td>
                {global.mirror ? (
                  <td colSpan={3} className={cellClass}>
                    {cell.n > 0 ? `Field mirror · ${cell.n} matches` : 'Field mirror · No data'}
                    {global.small && cell.n > 0 && <span className="ml-1 text-xs font-medium">Small sample</span>}
                  </td>
                ) : (
                  <>
                    <td className={cellClass}>{rateText(global.rate)}</td>
                    <td className={cellClass}>{cell.n > 0 ? recordText({ wins: cell.W, losses: cell.L, ties: cell.T }) : ''}</td>
                    <td className={cellClass}>
                      {cell.n}
                      {global.small && cell.n > 0 && <span className="ml-1 text-xs font-medium">Small sample</span>}
                    </td>
                  </>
                )}
                <td className={cellClass}>{diff === null ? '' : diff.kind === 'points' ? `${diff.text} (descriptive)` : NO_DIFFERENCE}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function exclusionNotes(result: Pick<Benchmark, 'excluded' | 'missingVersion'>): string[] {
  const { excluded, missingVersion } = result
  const parts: Array<[number, string]> = [
    [excluded.unknownVersion, 'without a deck version'],
    [excluded.unmappedVersion - missingVersion, 'of a deck version with no competitive archetype'],
    [missingVersion, 'of a deck version that no longer exists on this device'],
    [excluded.otherArchetype, 'of another competitive archetype'],
    [excluded.opponentUnclassified, 'without an opponent archetype'],
  ]
  return parts.filter(([n]) => n > 0).map(([n, text]) => `${plural(n, 'match', 'matches')} ${text}`)
}

function PageHeader({ sub, snapshotId = null }: { sub: ReactNode; snapshotId?: string | null }): JSX.Element {
  return (
    <header className="grid min-w-0 content-start gap-0.5">
      <h1 className="text-2xl font-semibold tracking-tight">Benchmark</h1>
      <p className="text-sm break-words text-muted-foreground">{sub}</p>
      {snapshotId !== null && (
        <Link to={snapshotHref(snapshotId)} className="inline-flex min-h-10 items-center self-start text-sm font-medium underline underline-offset-4">
          Back to the snapshot
        </Link>
      )}
    </header>
  )
}

function useBenchmarkParams(): { archetype: string | null; version: string | null; format: Format | null; set: (patch: Record<string, string | null>) => void } {
  const [params, setParams] = useSearchParams()
  const format = params.get('format')
  return {
    archetype: params.get('archetype'),
    version: params.get('version'),
    format: format === 'bo1' || format === 'bo3' ? format : null,
    set: patch =>
      setParams(
        prev => {
          const next = new URLSearchParams(prev)
          for (const [key, value] of Object.entries(patch)) {
            if (value === null) next.delete(key)
            else next.set(key, value)
          }
          return next
        },
        { replace: true },
      ),
  }
}

/** A name with the "(not in this snapshot)" mark when the snapshot never saw that archetype. */
function markedName(label: Label): string {
  return label.notInSnapshot ? `${label.name} (not in this snapshot)` : label.name
}

function noFieldMatchesText(label: Label, live: boolean): string {
  if (label.notInSnapshot) return `The field has no matches for ${label.name}: it is not in this snapshot`
  return `The field has no matches for ${label.name} ${live ? 'with these filters' : 'in this snapshot'}`
}

/** The comparison itself: picks, filters, then one row per opponent archetype. */
function BenchmarkBody({ source, snapshotId }: { source: Source; snapshotId: string | null }): JSX.Element {
  const isDesktop = useIsDesktop()
  const params = useBenchmarkParams()
  const { decks, versions, loading: decksLoading } = useDecks()
  const { matches } = useMatches()
  const seriesRows = useSeriesRows()
  const snapshots = (useMetaSnapshots() ?? []).filter(isReadableSnapshot)
  const loading = decksLoading || seriesRows === undefined

  const series = useMemo(() => groupIntoSeries(matches, seriesRows ?? []), [matches, seriesRows])

  const mapped = useMemo(() => {
    const ids = new Set<string>()
    for (const d of decks) if (d.archetypeId !== undefined) ids.add(d.archetypeId)
    for (const v of versions) if (v.archetypeId !== undefined) ids.add(v.archetypeId)
    return [...ids].sort((a, b) => source.labelOf(a).name.localeCompare(source.labelOf(b).name) || a.localeCompare(b))
  }, [decks, versions, source])

  // Until a choice is made: the mapped archetype with the most finalized matches, ties by name (mapped is name-sorted).
  const played = useMemo(() => playedCounts(series, decks, versions), [series, decks, versions])
  const mostPlayed = mapped.reduce<string | null>((best, id) => (best === null || (played.get(id) ?? 0) > (played.get(best) ?? 0) ? id : best), null)
  const archetypeId = params.archetype !== null && mapped.includes(params.archetype) ? params.archetype : mostPlayed
  const versionOptions = useMemo(
    () =>
      versions
        .filter(v => effectiveArchetypeId(v, decks) === archetypeId)
        .map(v => ({ id: v.id, text: `${decks.find(d => d.id === v.deckId)?.name ?? 'Deck'} ${v.versionLabel}` })),
    [versions, decks, archetypeId],
  )
  const versionId = versionOptions.find(v => v.id === params.version)?.id
  const format = params.format ?? undefined

  const result = useMemo(
    () =>
      archetypeId === null || loading
        ? null
        : benchmark(series, decks, versions, source.cells, source.ctx, { archetypeId, versionId, format }),
    [archetypeId, loading, series, decks, versions, source, versionId, format],
  )

  if (loading) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>

  const sourceTile = (
    <BentoTile size="2x1" title={source.title}>
      <span className="text-sm">{source.coverageLine}</span>
      {source.ctx.provisional && (
        <Badge variant="secondary" className="mt-1.5 self-start">
          Provisional
        </Badge>
      )}
      {source.live && (
        <Link to={META_PATHS.meta} className="inline-flex min-h-10 items-center self-start text-sm font-medium underline underline-offset-4">
          Change meta filters
        </Link>
      )}
      <div className="mt-1">
        <ChipGroup label="Source" hideLabel>
          <Chip pressed={snapshotId === null} onClick={() => params.set({ snapshot: null })}>
            Current meta
          </Chip>
          {snapshots.map(s => (
            <Chip key={s.id} pressed={snapshotId === s.id} onClick={() => params.set({ snapshot: s.id })}>
              {s.name}
            </Chip>
          ))}
        </ChipGroup>
      </div>
    </BentoTile>
  )

  if (archetypeId === null || result === null) {
    return (
      <Frame isDesktop={isDesktop} header={<PageHeader sub="Your results against the field" snapshotId={snapshotId} />}>
        <BentoGrid>
          {sourceTile}
          <BentoTile size="2x2" to="/decks" title="Map a deck to a competitive archetype">
            <span className="text-sm text-muted-foreground">Open Decks, then set the competitive archetype of a deck or of one version.</span>
          </BentoTile>
        </BentoGrid>
      </Frame>
    )
  }

  const deckTile = (
    <BentoTile size="2x1" title="My deck">
      <ChipGroup label="My deck" hideLabel>
        {mapped.map(id => {
          const label = source.labelOf(id)
          return (
            <Chip
              key={id}
              pressed={id === archetypeId}
              onClick={() => params.set({ archetype: id, version: null })}
              className="inline-flex items-center gap-1.5 text-left"
            >
              <ArchetypeSprite icons={label.icons} name={label.name} size={18} />
              <NameText label={label} />
            </Chip>
          )
        })}
      </ChipGroup>
      <span className="mt-1 text-xs text-muted-foreground tabular-nums">
        {result.mine.n === 0 ? 'Your matches: No data' : `Your matches: ${plural(result.mine.n, 'match', 'matches')} · ${recordText(result.mine)}`}
      </span>
    </BentoTile>
  )

  const filterTile = (
    <BentoTile size="2x1" title="Filters">
      <div className="grid min-w-0 gap-2">
        {versionOptions.length > 0 && (
          <ChipGroup label="Version">
            <Chip pressed={versionId === undefined} onClick={() => params.set({ version: null })}>
              All versions
            </Chip>
            {versionOptions.map(v => (
              <Chip key={v.id} pressed={versionId === v.id} onClick={() => params.set({ version: v.id })}>
                {v.text}
              </Chip>
            ))}
          </ChipGroup>
        )}
        <ChipGroup label="Format">
          <Chip pressed={format === 'bo1'} onClick={() => params.set({ format: 'bo1' })}>
            BO1
          </Chip>
          <Chip pressed={format === 'bo3'} onClick={() => params.set({ format: 'bo3' })}>
            BO3
          </Chip>
          <Chip pressed={format === undefined} onClick={() => params.set({ format: null })}>
            All
          </Chip>
        </ChipGroup>
      </div>
    </BentoTile>
  )

  const notes = [
    ...exclusionNotes(result),
    ...(result.mine.notFinalized > 0 ? [`${plural(result.mine.notFinalized, 'match', 'matches')} not finished`] : []),
  ]
  const attention = needsAttentionText(result.mine)
  const footer = (
    <footer className="grid min-w-0 gap-1 text-xs text-muted-foreground">
      {notes.length > 0 && <p>{`Left out of your figures: ${notes.join('; ')}.`}</p>}
      {attention && <p>{attention}</p>}
      {result.mine.legacyAssumed > 0 && (
        <p>{`${plural(result.mine.legacyAssumed, 'match', 'matches')} counted on a legacy assumption, never verified.`}</p>
      )}
      <p>Your matches use match win rate W/(W+L+T); the field uses the valid pairing record.</p>
    </footer>
  )

  const labelFor = (id: string): Label => source.labelOf(id)
  const fieldHasArchetype = source.cells.some(c => c.a === archetypeId && c.n > 0)
  const noFieldData = source.live && (source.ctx.coverage === null || source.ctx.coverage === 0 || source.cells.length === 0)
  const rowNotes = (
    <div className="col-span-2 grid min-w-0 gap-1.5 text-sm">
      <p data-testid="comparison-basis" className="text-muted-foreground">
        {`Your matches: every finalized match of these versions, any date. The field: ${source.basis}. BO1/BO3 applies to your matches only.`}
      </p>
      {!fieldHasArchetype && <p>{noFieldMatchesText(labelFor(archetypeId), source.live)}</p>}
      {noFieldData && (
        <p data-testid="field-data-notice">
          {'There is no matchup data yet for these filters. Download it from '}
          <Link to={META_PATHS.tournaments} className="inline-flex min-h-10 items-center font-medium underline underline-offset-4">
            Tournaments
          </Link>
          {' or '}
          <Link to={META_PATHS.meta} className="inline-flex min-h-10 items-center font-medium underline underline-offset-4">
            Meta
          </Link>
          .
        </p>
      )}
    </div>
  )
  const emptyRows = <p className="text-sm text-muted-foreground">No data</p>

  if (isDesktop) {
    return (
      <Frame isDesktop header={<PageHeader sub="Your results against the field" snapshotId={snapshotId} />}>
        <div className="grid grid-cols-[22rem_minmax(0,1fr)] items-start gap-4">
          <div className="flex min-w-0 flex-col gap-3">
            {sourceTile}
            {deckTile}
            {filterTile}
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            {rowNotes}
            <BentoTile size="2x2" title={`${markedName(labelFor(archetypeId))} against the field`}>
              {result.rows.length === 0 ? emptyRows : <BenchmarkTable rows={result.rows} labelOf={labelFor} linked={source.live} />}
            </BentoTile>
            {footer}
          </div>
        </div>
      </Frame>
    )
  }

  return (
    <Frame isDesktop={false} header={<PageHeader sub="Your results against the field" snapshotId={snapshotId} />}>
      <BentoGrid>
        {sourceTile}
        {deckTile}
        {filterTile}
        {rowNotes}
        {result.rows.length === 0 ? (
          <BentoTile size="2x1" title="Matchups">
            {emptyRows}
          </BentoTile>
        ) : (
          result.rows.map(row => <RowTile key={row.opponentId} row={row} label={labelFor(row.opponentId)} linked={source.live} />)
        )}
      </BentoGrid>
      {footer}
    </Frame>
  )
}

function Frame(props: { isDesktop: boolean; header: ReactNode; children: ReactNode }): JSX.Element {
  const { isDesktop, header, children } = props
  return isDesktop ? (
    <div className="mx-auto flex max-w-7xl flex-col gap-6 p-8">
      {header}
      {children}
    </div>
  ) : (
    <div className="grid min-w-0 gap-4 px-4 pt-5 pb-6">
      {header}
      {children}
    </div>
  )
}

function LiveBenchmark(): JSX.Element {
  const { filters } = useMetaFilters()
  const dataset = useMetaDataset(filters)
  const { getArchetype } = useArchetypes()
  const source = useMemo<Source | null>(() => {
    if (!dataset) return null
    const { matrix, meta } = dataset
    return {
      title: `Current meta · ${fieldFilterText(filters, meta.window)}`,
      live: true,
      basis: fieldFilterText(filters, meta.window),
      coverageLine: basedOn(matrix.tournamentsWithData, matrix.tournaments),
      cells: matrix.cells,
      ctx: { coverage: matrix.coverage, provisional: matrix.provisional },
      labelOf: id => {
        const a = getArchetype(id)
        return { name: a?.name ?? id, icons: a?.icons ?? [] }
      },
    }
  }, [dataset, filters, getArchetype])
  if (!source) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>
  return <BenchmarkBody source={source} snapshotId={null} />
}

function SnapshotBenchmark({ id }: { id: string }): JSX.Element {
  const stored = useMetaSnapshot(id)
  const readable = stored ? isReadableSnapshot(stored) : false
  const snapshot = stored && !readable ? null : stored
  const { getArchetype } = useArchetypes()
  const source = useMemo<Source | null>(() => {
    if (!snapshot) return null
    const frozen = new Map(snapshot.archetypes.map(a => [a.archetypeId, { name: a.nameAtTime, icons: a.iconsAtTime }]))
    const { coverage, provisional } = snapshotCellContext(snapshot)
    return {
      title: `Snapshot · ${snapshot.name}`,
      live: false,
      basis: `snapshot "${snapshot.name}", frozen data from ${snapshot.dataRange.from} to ${snapshot.dataRange.to}`,
      coverageLine: basedOn(snapshot.coverage.pairingTournamentsWithData, snapshot.coverage.tournaments),
      cells: snapshot.matchupCells,
      ctx: { coverage, provisional },
      // The field side is frozen. An id the snapshot never saw (one of my own decks, or an opponent) is named from my
      // catalog and marked, so the live fallback is visible as such.
      labelOf: archetypeId => {
        const saved = frozen.get(archetypeId)
        if (saved) return saved
        const a = getArchetype(archetypeId)
        return { name: a?.name ?? archetypeId, icons: a?.icons ?? [], notInSnapshot: true }
      },
    }
  }, [snapshot, getArchetype])

  if (snapshot === undefined) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>
  if (stored && !readable) {
    return (
      <div className="grid gap-3 px-4 pt-5 pb-6 md:p-8">
        <PageHeader sub="Snapshot" />
        <UnreadableSnapshotLink id={id} />
      </div>
    )
  }
  if (snapshot === null || !source) {
    return (
      <div className="grid gap-3 px-4 pt-5 pb-6 md:p-8">
        <PageHeader sub="Snapshot not found" />
        <Link to={META_PATHS.snapshots} className="inline-flex min-h-10 items-center text-sm font-medium underline underline-offset-4">
          Back to snapshots
        </Link>
      </div>
    )
  }
  return <BenchmarkBody source={source} snapshotId={id} />
}

/**
 * Personal benchmarking (route /meta/benchmark): my matches of a competitive archetype, per opponent
 * archetype, next to the field's matchup cell. `?snapshot=<id>` compares with that saved snapshot's frozen
 * cells and names; `?archetype=`, `?version=` and `?format=bo1|bo3` pick the filters. Reads only.
 */
export function Benchmark(): JSX.Element {
  const [params] = useSearchParams()
  const snapshotId = params.get('snapshot')
  return snapshotId === null ? <LiveBenchmark /> : <SnapshotBenchmark id={snapshotId} />
}
