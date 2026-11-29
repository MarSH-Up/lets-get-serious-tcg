import { useMemo, useState, type JSX, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { SlidersHorizontal } from 'lucide-react'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { BentoGrid, BentoTile } from '@/components/bento'
import { CellSheet } from '@/components/meta/CellSheet'
import { Chip, ChipGroup } from '@/components/meta/Chip'
import { FilterBar } from '@/components/meta/FilterBar'
import { FilterSheet } from '@/components/meta/FilterSheet'
import { MatrixGrid, type MatrixLabel } from '@/components/meta/MatrixGrid'
import { MetaSheet } from '@/components/meta/MetaSheet'
import { basedOn, filterSummary, plural, rateText, recordText } from '@/components/meta/format'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useArchetypes } from '@/hooks/useArchetypes'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { useMetaFilters } from '@/meta/filters'
import { useMetaTournaments } from '@/meta/hooks'
import { archetypeOverall, cellStat, findCell, snapshotCellContext } from '@/meta/matrix'
import { useMetaDataset } from '@/meta/dataset'
import { useCompetitivePeriods } from '@/meta/periods'
import { META_PATHS, archetypeHref } from '@/meta/paths'
import { matrixExclusionsFromSnapshot } from '@/meta/snapshotExclusions'
import { useMetaSnapshot } from '@/meta/snapshotQueries'
import type { MetaTournament } from '@/meta/types'
import type { MatchupCell } from '@/types'
import { cn } from '@/lib/utils'
import { formatPct } from '@/utils/wilson'

export const MATRIX_TOPN_KEY = 'lgs.meta.matrix.topN'
export const MATRIX_MIRRORS_KEY = 'lgs.meta.matrix.mirrors'

type TopN = '8' | '12' | 'all'
const TOP_N: Array<[TopN, string]> = [['8', '8'], ['12', '12'], ['all', 'All']]

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return allowed.find(v => v === value) ?? fallback
  } catch {
    return fallback
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    return
  }
}

const EXCLUSION_LABELS: Array<[string, string]> = [
  ['bye', 'Byes'],
  ['doubleLoss', 'Double losses'],
  ['unknownOutcome', 'Unknown outcome'],
  ['unclassified', 'Unclassified archetype'],
  ['multideck', 'Multi-deck events'],
  ['phaseFiltered', 'Other phase'],
  ['aggregateMirror', 'Aggregate mirrors'],
  ['aggregateUnmapped', 'Aggregate unmapped'],
  ['aggregateDuplicate', 'Duplicate aggregate rows'],
  ['aggregatePhaseUnknown', 'Aggregate rows without phase'],
]

interface MatrixView {
  ids: string[]
  labels: Map<string, MatrixLabel>
  cells: MatchupCell[]
  ctx: { coverage: number | null; provisional: boolean }
  coverageLine: string
  validPairings: number
  totalPairings: number
  /** Undefined when a snapshot did not store it: the line is hidden. */
  aggregateMatches: number | undefined
  exclusions: Record<string, number>
}

/* ---------- the tiles, shared by the live view and a snapshot ---------- */

function ValidRecordBody({ view }: { view: MatrixView }): JSX.Element {
  return (
    <>
      <span className="text-sm">{view.coverageLine}</span>
      <span className="text-sm tabular-nums">{`${view.validPairings} valid of ${view.totalPairings} pairings`}</span>
      {view.aggregateMatches !== undefined && view.aggregateMatches > 0 && <span className="text-xs text-muted-foreground tabular-nums">{`+ ${view.aggregateMatches} aggregate matches`}</span>}
      {view.ctx.provisional && (
        <Badge variant="secondary" className="mt-1.5 self-start">
          Provisional
        </Badge>
      )}
    </>
  )
}

function ExclusionsSheet(props: { open: boolean; onOpenChange: (open: boolean) => void; view: MatrixView }): JSX.Element {
  const { open, onOpenChange, view } = props
  return (
    <MetaSheet open={open} onOpenChange={onOpenChange} title="Valid pairing record" description={view.coverageLine}>
      <div className="grid min-w-0 gap-3">
        <p className="text-sm">{`${view.validPairings} valid of ${view.totalPairings} pairings counted`}</p>
        <p className="text-xs text-muted-foreground">
          A pairing is valid with two players, both with a classified archetype, and a known outcome. These are the pairings left out.
        </p>
        <ul className="grid">
          {EXCLUSION_LABELS.map(([key, label]) => (
            <li key={key} className="flex items-baseline justify-between gap-3 border-b border-border py-2 text-sm last:border-b-0">
              <span>{label}</span>
              <span className="font-mono font-semibold tabular-nums">{view.exclusions[key] ?? 0}</span>
            </li>
          ))}
        </ul>
      </div>
    </MetaSheet>
  )
}

function RowPicker(props: { view: MatrixView; value: string; onChange: (id: string) => void; wrap?: boolean }): JSX.Element {
  const { view, value, onChange, wrap = false } = props
  return (
    <div
      role="group"
      aria-label="Archetype"
      className={cn('flex min-w-0 gap-2', wrap ? 'flex-wrap' : 'overflow-x-auto pb-1')}
    >
      {view.ids.map(id => {
        const label = view.labels.get(id)
        return (
          <Chip key={id} pressed={id === value} onClick={() => onChange(id)} className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
            <ArchetypeSprite icons={label?.icons ?? []} name={label?.name ?? id} size={18} />
            {label?.name ?? id}
          </Chip>
        )
      })}
    </div>
  )
}

function MatchupsList({ view, rowId }: { view: MatrixView; rowId: string }): JSX.Element {
  const withData = view.ids.filter(id => findCell(view.cells, rowId, id).n > 0)
  const opponents = [...withData, ...view.ids.filter(id => !withData.includes(id))]
  if (opponents.length === 0) return <p className="text-sm text-muted-foreground">No data</p>
  return (
    <ul className="grid min-w-0 gap-1">
      {opponents.map(id => {
        const label = view.labels.get(id) ?? { id, name: id, icons: [] }
        const cell = findCell(view.cells, rowId, id)
        const stat = cellStat(cell, view.ctx)
        const mirror = id === rowId
        return (
          <li key={id} className="flex min-w-0 items-center gap-3 border-b border-border py-1.5 last:border-b-0">
            <ArchetypeSprite icons={label.icons} name={label.name} size={28} />
            <div className="grid min-w-0 flex-1">
              {mirror ? (
                <span className="text-sm font-medium">{cell.n === 0 ? 'Mirror · No data' : `Mirror · ${cell.n} matches · no interval`}</span>
              ) : (
                <Link to={archetypeHref(id)} className="inline-flex min-h-10 items-center truncate text-sm font-medium underline-offset-4 hover:underline">
                  {label.name}
                </Link>
              )}
              {!mirror && cell.n > 0 && (
                <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground tabular-nums">
                  <span>{recordText({ wins: cell.W, losses: cell.L, ties: cell.T })}</span>
                  <span>{`n = ${cell.n}`}</span>
                  {stat.tieRate !== null && <span>{`Tie rate ${formatPct(stat.tieRate)}`}</span>}
                  {stat.small && <span className="font-medium">Small sample</span>}
                </span>
              )}
              {mirror && cell.n > 0 && stat.small && <span className="text-xs font-medium text-muted-foreground">Small sample</span>}
            </div>
            <span className="font-mono text-base font-semibold tabular-nums">{rateText(stat.rate)}</span>
          </li>
        )
      })}
    </ul>
  )
}

function OverallBody(props: { view: MatrixView; rowId: string; includeMirrors: boolean; onToggle: () => void }): JSX.Element {
  const { view, rowId, includeMirrors, onToggle } = props
  const overall = archetypeOverall(view.cells, rowId, includeMirrors)
  const { nonMirror, interval } = overall
  const withMirror = includeMirrors ? overall.mirror : null
  return (
    <>
      <span className="text-xs font-medium text-muted-foreground">{view.labels.get(rowId)?.name ?? rowId}</span>
      <span className="mt-1 font-mono text-[26px] leading-none font-semibold tracking-tight tabular-nums">{rateText(overall.rate)}</span>
      <span className="mt-1.5 text-xs text-muted-foreground tabular-nums">
        {`${recordText({ wins: nonMirror.W, losses: nonMirror.L, ties: nonMirror.T })}${withMirror ? ' non-mirror' : ''} · n = ${nonMirror.n + (withMirror?.n ?? 0)}`}
      </span>
      {interval && (
        <span className="text-xs text-muted-foreground tabular-nums">
          {`95% Wilson interval ${formatPct(interval.low)} to ${formatPct(interval.high)}, descriptive, assumes independent matches`}
        </span>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={includeMirrors}
        onClick={onToggle}
        className="mt-2 flex min-h-10 items-center justify-between gap-3 rounded-lg text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span>Include mirrors</span>
        <span aria-hidden className={cn('inline-flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors', includeMirrors ? 'bg-primary' : 'bg-muted')}>
          <span className={cn('size-5 rounded-full bg-background shadow transition-transform', includeMirrors && 'translate-x-4')} />
        </span>
      </button>
      {overall.mirror && (
        <span className="text-xs text-muted-foreground">
          {includeMirrors
            ? `Includes ${plural(overall.mirror.n, 'mirror match', 'mirror matches')}; the interval uses non-mirror matches only`
            : `${plural(overall.mirror.n, 'mirror match', 'mirror matches')} not counted`}
        </span>
      )}
    </>
  )
}

function NoData({ view, notice }: { view: MatrixView; notice?: ReactNode }): JSX.Element {
  return (
    <>
      <p className="text-sm text-muted-foreground">No data</p>
      {notice}
      <span className="sr-only">{view.coverageLine}</span>
    </>
  )
}

/* ---------- the page body ---------- */

interface LayoutProps {
  view: MatrixView
  header: ReactNode
  /** Desktop filter bar and extra sheets (live view only). */
  desktopBar?: ReactNode
  /** Mobile filter button (live view only). */
  mobileTools?: ReactNode
  notice?: ReactNode
  sheets?: ReactNode
}

function MatrixLayout({ view, header, desktopBar, mobileTools, notice, sheets }: LayoutProps): JSX.Element {
  const isDesktop = useIsDesktop()
  const [picked, setPicked] = useState<string | null>(null)
  const [topN, setTopN] = useState<TopN>(() => readStored<TopN>(MATRIX_TOPN_KEY, ['8', '12', 'all'], '8'))
  const [includeMirrors, setIncludeMirrors] = useState(() => readStored(MATRIX_MIRRORS_KEY, ['true', 'false'], 'false') === 'true')
  const [cell, setCell] = useState<{ a: string; b: string } | null>(null)
  const [exclusions, setExclusions] = useState(false)

  const rowId = picked !== null && view.ids.includes(picked) ? picked : view.ids[0]
  const gridIds = useMemo(() => (topN === 'all' ? view.ids : view.ids.slice(0, Number(topN))), [topN, view.ids])
  const empty = view.cells.length === 0

  function chooseTopN(next: TopN) {
    setTopN(next)
    writeStored(MATRIX_TOPN_KEY, next)
  }
  function toggleMirrors() {
    writeStored(MATRIX_MIRRORS_KEY, String(!includeMirrors))
    setIncludeMirrors(!includeMirrors)
  }
  const label = (id: string): MatrixLabel => view.labels.get(id) ?? { id, name: id, icons: [] }

  const validTile = (
    <BentoTile size="2x1" title="Valid pairing record" onClick={() => setExclusions(true)}>
      <ValidRecordBody view={view} />
    </BentoTile>
  )
  const grid = empty ? (
    <NoData view={view} />
  ) : (
    <>
      <div className="mb-2">
        <ChipGroup label="Archetypes in grid" hideLabel>
          {TOP_N.map(([value, text]) => (
            <Chip key={value} pressed={topN === value} onClick={() => chooseTopN(value)}>
              {text}
            </Chip>
          ))}
        </ChipGroup>
      </div>
      <MatrixGrid ids={gridIds} labels={view.labels} cells={view.cells} ctx={view.ctx} onCell={(a, b) => setCell({ a, b })} />
    </>
  )
  const rowTiles =
    rowId === undefined ? null : (
      <>
        <BentoTile size="2x2" title={`Matchups of ${label(rowId).name}`}>
          <MatchupsList view={view} rowId={rowId} />
        </BentoTile>
        <BentoTile size="2x1" title="Overall">
          <OverallBody view={view} rowId={rowId} includeMirrors={includeMirrors} onToggle={toggleMirrors} />
        </BentoTile>
      </>
    )
  const dialogs = (
    <>
      <ExclusionsSheet open={exclusions} onOpenChange={setExclusions} view={view} />
      {cell && (
        <CellSheet
          open
          onOpenChange={open => {
            if (!open) setCell(null)
          }}
          a={label(cell.a)}
          b={label(cell.b)}
          cells={view.cells}
          ctx={view.ctx}
          coverageLine={view.coverageLine}
        />
      )}
      {sheets}
    </>
  )

  if (isDesktop) {
    return (
      <div className="mx-auto flex max-w-7xl flex-col gap-6 p-8">
        {header}
        {desktopBar}
        {notice}
        <div className="grid grid-cols-[minmax(0,1fr)_22rem] items-start gap-4">
          <div className="flex min-w-0 flex-col gap-3">
            {validTile}
            <BentoTile size="2x2" title="Matchup grid">
              {grid}
            </BentoTile>
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            {rowId !== undefined && (
              <BentoTile size="2x1" title="Row archetype">
                <RowPicker view={view} value={rowId} onChange={setPicked} wrap />
              </BentoTile>
            )}
            {rowTiles}
          </div>
        </div>
        {dialogs}
      </div>
    )
  }

  return (
    <div className="grid min-w-0 gap-4 px-4 pt-5 pb-6">
      <div className="flex min-w-0 items-start justify-between gap-3">
        {header}
        {mobileTools}
      </div>
      {notice}
      <BentoGrid>
        {validTile}
        {rowId !== undefined && (
          <BentoTile size="2x1" title="Row archetype">
            <RowPicker view={view} value={rowId} onChange={setPicked} />
          </BentoTile>
        )}
        {rowTiles}
        <BentoTile size="2x2" title="Matchup grid">
          {grid}
        </BentoTile>
      </BentoGrid>
      {dialogs}
    </div>
  )
}

/* ---------- live data ---------- */

/** Organizers of the stored tournaments, named ones first, for the filter sheet. */
function organizerOptions(ts: MetaTournament[]): Array<{ id: string; name: string }> {
  const names = new Map<string, string | null>()
  for (const t of ts) {
    if (t.organizerId === null) continue
    if (t.organizerName || !names.has(t.organizerId)) names.set(t.organizerId, t.organizerName || null)
  }
  const named = [...names].flatMap(([id, name]) => (name ? [{ id, name }] : []))
  const unnamed = [...names].flatMap(([id, name]) => (name ? [] : [{ id, name: `Organizer ${id}` }]))
  return [
    ...named.sort((a, b) => a.name.localeCompare(b.name)),
    ...unnamed.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
  ]
}

function PageHeader({ sub }: { sub: ReactNode }): JSX.Element {
  return (
    <header className="grid min-w-0 content-start gap-0.5">
      <h1 className="text-2xl font-semibold tracking-tight">Matchups</h1>
      <p className="text-sm break-words text-muted-foreground">{sub}</p>
    </header>
  )
}

function MissingDataNotice({ text }: { text: string }): JSX.Element {
  return (
    <p className="text-sm">
      {`${text} Download it from `}
      <Link to="/meta/tournaments" className="inline-flex min-h-10 items-center font-medium underline underline-offset-4">
        Tournaments
      </Link>
      {' or '}
      <Link to="/meta" className="inline-flex min-h-10 items-center font-medium underline underline-offset-4">
        Meta
      </Link>
      .
    </p>
  )
}

function LiveMatchups(): JSX.Element {
  const { filters, setFilters, reset } = useMetaFilters()
  const dataset = useMetaDataset(filters)
  const { getArchetype } = useArchetypes()
  const tournaments = useMetaTournaments()
  const { periods } = useCompetitivePeriods()
  const [filtersOpen, setFiltersOpen] = useState(false)
  const organizers = useMemo(() => organizerOptions(tournaments ?? []), [tournaments])
  const countries = useMemo(() => [...new Set((tournaments ?? []).flatMap(t => (t.country ? [t.country] : [])))].sort(), [tournaments])

  const view = useMemo<MatrixView | null>(() => {
    if (!dataset) return null
    const { matrix } = dataset
    const labels = new Map<string, MatrixLabel>()
    for (const id of matrix.archetypeIds) {
      const archetype = getArchetype(id)
      labels.set(id, { id, name: archetype?.name ?? id, icons: archetype?.icons ?? [] })
    }
    return {
      ids: matrix.archetypeIds,
      labels,
      cells: matrix.cells,
      ctx: { coverage: matrix.coverage, provisional: matrix.provisional },
      coverageLine: basedOn(matrix.tournamentsWithData, matrix.tournaments),
      validPairings: matrix.validPairings,
      totalPairings: matrix.totalPairings,
      aggregateMatches: matrix.aggregateMatches,
      exclusions: matrix.exclusions,
    }
  }, [dataset, getArchetype])

  if (!dataset || !view) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>
  const { matrix, meta } = dataset
  const missing = matrix.tournaments - matrix.tournamentsWithData
  const noPairingData = missing > 0 || matrix.tournaments === 0
  const allExcluded = !noPairingData && matrix.cells.length === 0
  const onlyUnclassified = matrix.exclusions.unclassified === matrix.totalPairings && matrix.totalPairings > 0
  const notice = noPairingData ? (
    <MissingDataNotice
      text={
        matrix.tournaments === 0
          ? 'There is no pairing data yet for these filters.'
          : `${missing} of ${matrix.tournaments} matching tournaments have no pairing data yet.`
      }
    />
  ) : allExcluded ? (
    <p className="text-sm">
      {onlyUnclassified
        ? `Every pairing was left out: all ${matrix.totalPairings} have players who are not classified. Open a tournament in `
        : 'Every pairing was left out (byes, unclassified players, unknown outcomes or the filters). The Valid pairing record tile lists each reason.'}
      {onlyUnclassified && (
        <>
          <Link to="/meta/tournaments" className="inline-flex min-h-10 items-center font-medium underline underline-offset-4">
            Tournaments
          </Link>
          {' to map their archetypes.'}
        </>
      )}
    </p>
  ) : undefined

  return (
    <MatrixLayout
      view={view}
      header={<PageHeader sub={filterSummary(filters, meta.window)} />}
      desktopBar={
        <FilterBar filters={filters} onChange={setFilters} onReset={reset} window={meta.window} onOpenSheet={() => setFiltersOpen(true)} />
      }
      mobileTools={
        <Button variant="outline" className="min-h-10 shrink-0" onClick={() => setFiltersOpen(true)}>
          <SlidersHorizontal />
          Filters
        </Button>
      }
      notice={notice}
      sheets={
        <FilterSheet
          open={filtersOpen}
          onOpenChange={setFiltersOpen}
          filters={filters}
          onChange={setFilters}
          onReset={reset}
          window={meta.window}
          periods={periods}
          organizers={organizers}
          countries={countries}
        />
      }
    />
  )
}

/* ---------- a saved snapshot ---------- */

function SnapshotMatchups({ id }: { id: string }): JSX.Element {
  const snapshot = useMetaSnapshot(id)
  const view = useMemo<MatrixView | null>(() => {
    if (!snapshot) return null
    const labels = new Map<string, MatrixLabel>(
      snapshot.archetypes.map(a => [a.archetypeId, { id: a.archetypeId, name: a.nameAtTime, icons: a.iconsAtTime }]),
    )
    const known = new Set(labels.keys())
    const extra = [...new Set(snapshot.matchupCells.map(c => c.a))].filter(a => !known.has(a)).sort()
    const { coverage } = snapshot
    return {
      ids: [...snapshot.archetypes.map(a => a.archetypeId), ...extra],
      labels,
      cells: snapshot.matchupCells,
      ctx: (({ coverage: c, provisional }) => ({ coverage: c, provisional }))(snapshotCellContext(snapshot)),
      coverageLine: basedOn(coverage.pairingTournamentsWithData, coverage.tournaments),
      validPairings: coverage.validPairings,
      totalPairings: coverage.totalPairings,
      aggregateMatches: coverage.aggregateMatches,
      exclusions: matrixExclusionsFromSnapshot(coverage.exclusions),
    }
  }, [snapshot])

  if (snapshot === undefined) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>
  if (snapshot === null || !view) {
    return (
      <div className="grid gap-3 px-4 pt-5 pb-6 md:p-8">
        <PageHeader sub="Snapshot not found" />
        <Link to={META_PATHS.snapshots} className="inline-flex min-h-10 items-center text-sm font-medium underline underline-offset-4">
          Back to snapshots
        </Link>
      </div>
    )
  }
  const sub = (
    <>
      <span className="block">{`Snapshot · ${snapshot.name} · saved ${snapshot.createdAt.slice(0, 10)}`}</span>
      <span className="block">{filterSummary({ ...snapshot.filters, datePreset: 'custom' }, snapshot.dataRange)}</span>
      {snapshot.dataRange.firstEvent && snapshot.dataRange.lastEvent && (
        <span className="block">{`First event ${snapshot.dataRange.firstEvent.slice(0, 10)} · last event ${snapshot.dataRange.lastEvent.slice(0, 10)}`}</span>
      )}
    </>
  )
  return <MatrixLayout view={view} header={<PageHeader sub={sub} />} />
}

/**
 * The matchup matrix (route /meta/matchups): row archetype against column archetype from valid pairings,
 * with coverage and every exclusion count. `?snapshot=<id>` renders that saved snapshot's frozen cells and
 * names and never reads the live meta data. Reads only: it never queues a download.
 */
export function MatchupMatrix(): JSX.Element {
  const [params] = useSearchParams()
  const snapshotId = params.get('snapshot')
  return snapshotId === null ? <LiveMatchups /> : <SnapshotMatchups id={snapshotId} />
}
