import { useMemo, useState, type JSX, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { SlidersHorizontal } from 'lucide-react'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { BentoGrid, BentoTile, StatTile } from '@/components/bento'
import { DecklistCards } from '@/components/meta/DecklistCards'
import { FilterBar } from '@/components/meta/FilterBar'
import { FilterSheet } from '@/components/meta/FilterSheet'
import { basedOn, filterSummary, formatShare, plural, rateText, recordText } from '@/components/meta/format'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useArchetypes } from '@/hooks/useArchetypes'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { cn } from '@/lib/utils'
import { useArchetypeDecklists, type ArchetypeListRow } from '@/meta/archetypeDecklists'
import { useMetaDataset, type MetaDataset } from '@/meta/dataset'
import { useMetaFilters } from '@/meta/filters'
import { useMetaTournaments } from '@/meta/hooks'
import { archetypeOverall, cellStat, findCell } from '@/meta/matrix'
import { archetypeHref, matchupsHref, META_PATHS } from '@/meta/paths'
import { useCompetitivePeriods } from '@/meta/periods'
import { shareTrend } from '@/meta/trends'
import type { MetaTournament } from '@/meta/types'
import { formatPct, winRate } from '@/utils/wilson'

const TREND_WEEKS = 4
const PAGE_SIZE = 20
const RATE_TITLE = 'Win rate (valid pairing record)'
const TOURNAMENTS_PATH = '/meta/tournaments'
const MIRRORS_KEY = 'lgs.meta.matrix.mirrors'

function readMirrors(): boolean {
  try {
    return localStorage.getItem(MIRRORS_KEY) === 'true'
  } catch {
    return false
  }
}

function writeMirrors(on: boolean): void {
  try {
    localStorage.setItem(MIRRORS_KEY, String(on))
  } catch {
    return
  }
}

function dayLabel(day: string): string {
  return new Date(`${day.slice(0, 10)}T00:00:00.000Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/** 1st, 2nd, 3rd, 4th, 11th, 21st; unplaced reads "Unplaced". */
function placingText(placing: number | null): string {
  if (placing === null) return 'Unplaced'
  const lastTwo = placing % 100
  if (lastTwo >= 11 && lastTwo <= 13) return `${placing}th`
  const suffix = { 1: 'st', 2: 'nd', 3: 'rd' }[placing % 10] ?? 'th'
  return `${placing}${suffix}`
}

/**
 * Organizers of the stored tournaments for the filter sheet: named ones first, then the id fallbacks
 * (the list endpoint carries only the id; the name arrives with details).
 */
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

const linkButton =
  'inline-flex min-h-10 items-center self-start rounded-md border border-border px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

/* ---------- blocks ---------- */

function HeroBody(props: {
  icons: string[]
  name: string
  share: { numerator: number; denominator: number } | null
  coverage: string
  provisional: boolean
  onFilters?: () => void
}): JSX.Element {
  const { icons, name, share, coverage, provisional, onFilters } = props
  return (
    <>
      <div className="mt-1 flex min-w-0 items-center gap-3">
        <ArchetypeSprite icons={icons} name={name} size={44} />
        <div className="grid min-w-0">
          <span className="text-xs font-medium text-muted-foreground">Meta share</span>
          {share ? (
            <span className="font-mono text-4xl leading-none font-semibold tracking-tight tabular-nums">{formatShare(share.numerator, share.denominator)}</span>
          ) : (
            <span className="text-2xl font-semibold">No data</span>
          )}
        </div>
      </div>
      {share && <span className="mt-1.5 text-sm tabular-nums">{`${share.numerator} of ${share.denominator} entries`}</span>}
      <span className="mt-1 text-xs text-muted-foreground">{coverage}</span>
      {provisional && (
        <Badge variant="secondary" className="mt-1.5 self-start">
          Provisional
        </Badge>
      )}
      {onFilters && (
        <Button variant="outline" className="mt-auto min-h-10 self-start" onClick={onFilters}>
          <SlidersHorizontal aria-hidden />
          Filters
        </Button>
      )}
    </>
  )
}

function RateBody(props: { data: MetaDataset; archetypeId: string; includeMirrors: boolean; onToggle: () => void }): JSX.Element {
  const { data, archetypeId, includeMirrors, onToggle } = props
  const { matrix } = data
  const overall = archetypeOverall(matrix.cells, archetypeId, includeMirrors)
  const { nonMirror, mirror, interval } = overall
  // The sample is matches: the non-mirror matches plus, when mirrors are on, the mirror cell's match count.
  // The mirror cell's own W-L-T are player observations (two per match) and never form a record or a sample.
  const mirrorCounted = includeMirrors && mirror !== null
  const n = nonMirror.n + (mirrorCounted ? mirror.n : 0)
  const hasRate = overall.rate !== null
  return (
    <>
      <span className="font-mono text-[26px] leading-none font-semibold tracking-tight tabular-nums">{rateText(overall.rate)}</span>
      {hasRate && (
        <span className="mt-1.5 text-xs text-muted-foreground tabular-nums">
          {`${recordText({ wins: nonMirror.W, losses: nonMirror.L, ties: nonMirror.T })}${mirrorCounted ? ' non-mirror' : ''} · n=${n}`}
        </span>
      )}
      {hasRate && winRate(nonMirror.W, n).small && <span className="text-xs font-medium text-muted-foreground">Small sample</span>}
      {interval && (
        <span className="text-xs text-muted-foreground tabular-nums">
          {`95% Wilson interval ${formatPct(interval.low)} to ${formatPct(interval.high)}, descriptive, assumes independent matches`}
        </span>
      )}
      <span className="mt-1 text-xs text-muted-foreground">{basedOn(matrix.tournamentsWithData, matrix.tournaments)}</span>
      {matrix.provisional && (
        <Badge variant="secondary" className="mt-1 self-start">
          Provisional
        </Badge>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={includeMirrors}
        onClick={onToggle}
        className="mt-2 flex min-h-10 items-center justify-between gap-3 rounded-lg text-left text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span>Include mirrors</span>
        <span aria-hidden className={cn('inline-flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors', includeMirrors ? 'bg-primary' : 'bg-muted')}>
          <span className={cn('size-5 rounded-full bg-background shadow transition-transform', includeMirrors && 'translate-x-4')} />
        </span>
      </button>
      {mirror && (
        <span className="text-xs text-muted-foreground">
          {includeMirrors
            ? `Includes ${plural(mirror.n, 'mirror match', 'mirror matches')}; the interval uses non-mirror matches only`
            : `${plural(mirror.n, 'mirror match', 'mirror matches')} not counted`}
        </span>
      )}
    </>
  )
}

function MatchupsBody(props: { data: MetaDataset; archetypeId: string; describe: (id: string) => { name: string; icons: string[] } }): JSX.Element {
  const { data, archetypeId, describe } = props
  const { matrix } = data
  const opponents = matrix.archetypeIds.filter(id => findCell(matrix.cells, archetypeId, id).n > 0)
  const ctx = { coverage: matrix.coverage, provisional: matrix.provisional, exclusions: { ...matrix.exclusions } }
  return (
    <>
      {opponents.length === 0 ? (
        <p className="text-sm text-muted-foreground">No data</p>
      ) : (
        <ul className="grid min-w-0 gap-1">
          {opponents.map(id => {
            const label = describe(id)
            const cell = findCell(matrix.cells, archetypeId, id)
            const stat = cellStat(cell, ctx)
            const mirror = id === archetypeId
            return (
              <li key={id} className="flex min-w-0 items-center gap-3 border-b border-border py-1.5 last:border-b-0">
                <ArchetypeSprite icons={label.icons} name={label.name} size={28} />
                <div className="grid min-w-0 flex-1">
                  {mirror ? (
                    <span className="text-sm font-medium">{`Mirror · ${plural(stat.sampleSize, 'match', 'matches')} · no interval`}</span>
                  ) : (
                    <Link to={archetypeHref(id)} className="inline-flex min-h-10 items-center truncate text-sm font-medium underline-offset-4 hover:underline">
                      {label.name}
                    </Link>
                  )}
                  {!mirror && (
                    <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground tabular-nums">
                      <span>{recordText({ wins: cell.W, losses: cell.L, ties: cell.T })}</span>
                      <span>{`n = ${stat.sampleSize}`}</span>
                      {stat.tieRate !== null && <span>{`Tie rate ${formatPct(stat.tieRate)}`}</span>}
                      {stat.small && <span className="font-medium">Small sample</span>}
                    </span>
                  )}
                  {mirror && stat.small && <span className="text-xs font-medium text-muted-foreground">Small sample</span>}
                </div>
                <span className="font-mono text-base font-semibold tabular-nums">{rateText(stat.rate)}</span>
              </li>
            )
          })}
        </ul>
      )}
      <Link to={matchupsHref()} className={cn(linkButton, 'mt-3')}>
        Open matrix
      </Link>
    </>
  )
}

/** `hasEntries` false (the archetype has no entry in the selection at all) reads "No data" for every week. */
function TrendBody({ data, archetypeId, hasEntries }: { data: MetaDataset; archetypeId: string; hasEntries: boolean }): JSX.Element {
  const points = useMemo(
    () =>
      shareTrend({
        tournaments: data.meta.deduped,
        standings: data.standings,
        aggregates: data.meta.rows.aggregates,
        resolve: data.resolve,
        now: data.now,
        window: data.meta.window,
      }).slice(-TREND_WEEKS),
    [data],
  )
  return (
    <>
      <ul className="grid min-w-0 gap-2">
        {points.map(({ bucket, share }) => {
          const denominator = hasEntries ? share.classifiedEntries : 0
          const numerator = share.rows.find(r => r.archetypeId === archetypeId)?.share.numerator ?? 0
          return (
            <li key={bucket.key} className="flex min-w-0 items-baseline justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-sm font-medium">{`Week of ${dayLabel(bucket.key)}`}</span>
                {denominator > 0 && <span className="block text-xs text-muted-foreground tabular-nums">{`${numerator} of ${denominator} entries`}</span>}
              </span>
              <span className="font-mono text-base font-semibold tabular-nums">{denominator === 0 ? 'No data' : formatShare(numerator, denominator)}</span>
            </li>
          )
        })}
      </ul>
      <Link to={META_PATHS.trends} className={cn(linkButton, 'mt-3')}>
        See trends
      </Link>
    </>
  )
}

function DecklistRow({ row, open, onToggle }: { row: ArchetypeListRow; open: boolean; onToggle: () => void }): JSX.Element {
  const { tournament, standing, decklist } = row
  const title = `${tournament.name} · ${dayLabel(tournament.date)}`
  return (
    <li className="grid rounded-xl border border-border bg-card">
      <button type="button" aria-expanded={open} onClick={onToggle} className="grid min-h-10 min-w-0 px-3 py-2 text-left text-sm">
        <span className="font-medium break-words">{title}</span>
        <span className="text-xs break-words text-muted-foreground tabular-nums">
          {`${placingText(standing.placing)} · Official record ${recordText(standing.record)} · ${standing.displayName}`}
        </span>
      </button>
      {open && <DecklistCards d={decklist} />}
    </li>
  )
}

function DecklistsBody(props: { rows: ArchetypeListRow[]; notDownloaded: number; withoutStanding: number }): JSX.Element {
  const { rows, notDownloaded, withoutStanding } = props
  const [open, setOpen] = useState<string | null>(null)
  const [shown, setShown] = useState(PAGE_SIZE)
  return (
    <>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No data</p>
      ) : (
        <ul className="grid min-w-0 gap-2">
          {rows.slice(0, shown).map(row => (
            <DecklistRow key={row.decklist.id} row={row} open={open === row.decklist.id} onToggle={() => setOpen(open === row.decklist.id ? null : row.decklist.id)} />
          ))}
        </ul>
      )}
      {rows.length > shown && (
        <Button variant="outline" className="mt-2 min-h-10 self-start" onClick={() => setShown(n => n + PAGE_SIZE)}>
          Show more
        </Button>
      )}
      {withoutStanding > 0 && (
        <span className="mt-3 text-sm text-muted-foreground">
          {withoutStanding === 1 ? '1 cached list has no standing and is not shown' : `${withoutStanding} cached lists have no standing and are not shown`}
        </span>
      )}
      {notDownloaded > 0 && (
        <div className="mt-3 grid gap-2">
          <span className="text-sm text-muted-foreground">{`Decklists not downloaded for ${plural(notDownloaded, 'tournament')}`}</span>
          <Link to={TOURNAMENTS_PATH} className={linkButton}>
            Open tournaments
          </Link>
        </div>
      )}
    </>
  )
}

function PageShell({ summary, children }: { summary?: string; children: ReactNode }): JSX.Element {
  return (
    <header className="grid min-w-0 gap-0.5">
      <h1 className="text-2xl font-semibold tracking-tight">Archetype</h1>
      {summary && <p className="text-sm break-words text-muted-foreground">{summary}</p>}
      {children}
    </header>
  )
}

/**
 * One archetype over the current filters: meta share, official record, top cut, valid pairing win rate,
 * matchups, weekly trend and its cached decklists. Reads the local cache only; it never downloads
 * anything and never enqueues a download. Route `/meta/archetypes/:id`.
 */
export function ArchetypeDetail(): JSX.Element {
  const { id = '' } = useParams()
  const isDesktop = useIsDesktop()
  const { filters, setFilters, reset } = useMetaFilters()
  const data = useMetaDataset(filters)
  const tournaments = useMetaTournaments()
  const { periods } = useCompetitivePeriods()
  const { getArchetype, loading: catalogLoading } = useArchetypes()
  const decklistData = useArchetypeDecklists(id, data)
  const [includeMirrors, setIncludeMirrors] = useState(readMirrors)
  const [filtersOpen, setFiltersOpen] = useState(false)

  const organizers = useMemo(() => organizerOptions(tournaments ?? []), [tournaments])
  const countries = useMemo(() => [...new Set((tournaments ?? []).flatMap(t => (t.country ? [t.country] : [])))].sort(), [tournaments])

  if (!data || !decklistData || catalogLoading) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>

  const { rows, withoutStanding } = decklistData
  const { meta, matrix } = data
  const catalog = getArchetype(id)
  const shareRow = meta.share.rows.find(r => r.archetypeId === id)
  const inMatrix = matrix.cells.some(c => c.a === id)
  const hasData = shareRow !== undefined || inMatrix || rows.length > 0
  const describe = (archetypeId: string) => {
    const a = getArchetype(archetypeId)
    return { name: a?.name ?? archetypeId, icons: a?.icons ?? [] }
  }

  if (!catalog && !hasData) {
    return (
      <div className={cn('grid min-w-0 content-start gap-4', isDesktop ? 'mx-auto max-w-6xl p-8' : 'px-4 pt-5 pb-6')}>
        <PageShell>
          <p className="mt-2 text-sm">Archetype not found</p>
          <p className="text-xs text-muted-foreground">Nothing in the local data or the archetype list has this id.</p>
          <Link to="/meta" className={cn(linkButton, 'mt-3')}>
            Open Meta
          </Link>
        </PageShell>
      </div>
    )
  }

  const { name, icons } = describe(id)
  const total = meta.deduped.length + meta.result.awaitingDetails.length
  const pending = total - meta.share.tournamentsWithData
  const coverage = `${basedOn(meta.share.tournamentsWithData, total)}${pending > 0 ? ` · ${pending} pending` : ''}`
  const provisional = meta.share.provisional || meta.result.awaitingDetails.length > 0
  const summary = filterSummary(filters, meta.window)
  const appearsIn = new Set(data.standings.filter(s => s.archetype && data.resolve(s.archetype.provider, s.archetype.externalId) === id).map(s => s.tournamentId))
  const notDownloaded = meta.deduped.filter(t => appearsIn.has(t.id) && !t.granularity.includes('decklists') && t.hasDecklists !== false).length
  const cut = shareRow?.topCut
  const record = shareRow && shareRow.officialRecordEntries > 0 ? shareRow : null

  const hero = (
    <BentoTile size="2x2" title={name}>
      <HeroBody
        icons={icons}
        name={name}
        share={shareRow ? { numerator: shareRow.entries, denominator: meta.share.classifiedEntries } : null}
        coverage={coverage}
        provisional={provisional}
        onFilters={isDesktop ? undefined : () => setFiltersOpen(true)}
      />
    </BentoTile>
  )
  const officialRecord = (
    <StatTile
      label="Official record"
      value={record ? recordText(record.officialRecord) : 'No data'}
      valueClassName="text-2xl"
      sub={record ? plural(record.officialRecordEntries, 'entry', 'entries') : undefined}
    />
  )
  const topCut = (
    <StatTile
      label="Top cut"
      value={cut && cut.eligibleEntries > 0 ? String(cut.entries) : 'No data'}
      valueClassName="text-2xl"
      sub={cut && cut.eligibleEntries > 0 ? `of ${cut.eligibleEntries} eligible entries` : undefined}
    />
  )
  const rate = (
    <BentoTile size="2x1" title={RATE_TITLE}>
      <RateBody data={data} archetypeId={id} includeMirrors={includeMirrors} onToggle={() => {
        writeMirrors(!includeMirrors)
        setIncludeMirrors(!includeMirrors)
      }} />
    </BentoTile>
  )
  const matchups = (
    <BentoTile size="2x2" title="Matchups">
      <MatchupsBody data={data} archetypeId={id} describe={describe} />
    </BentoTile>
  )
  const trend = (
    <BentoTile size="2x1" title="Meta share trend">
      <TrendBody data={data} archetypeId={id} hasEntries={shareRow !== undefined} />
    </BentoTile>
  )
  const decklists = (
    <BentoTile size="2x2" title={`Decklists (${rows.length})`}>
      <DecklistsBody key={id} rows={rows} notDownloaded={notDownloaded} withoutStanding={withoutStanding} />
    </BentoTile>
  )
  const sheet = (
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
  )

  if (isDesktop) {
    return (
      <div className="mx-auto flex max-w-6xl flex-col gap-6 p-8">
        <PageShell summary={summary}>{null}</PageShell>
        <FilterBar filters={filters} onChange={setFilters} onReset={reset} window={meta.window} onOpenSheet={() => setFiltersOpen(true)} />
        <div className="grid grid-cols-2 items-start gap-6">
          <BentoGrid label="Archetype figures">
            {hero}
            {officialRecord}
            {topCut}
            {rate}
            {trend}
          </BentoGrid>
          <BentoGrid label="Matchups and decklists">
            {matchups}
            {decklists}
          </BentoGrid>
        </div>
        {sheet}
      </div>
    )
  }

  return (
    <div className="grid min-w-0 gap-4 px-4 pt-5 pb-6">
      <PageShell summary={summary}>{null}</PageShell>
      <BentoGrid>
        {hero}
        {officialRecord}
        {topCut}
        {rate}
        {matchups}
        {trend}
        {decklists}
      </BentoGrid>
      {sheet}
    </div>
  )
}
