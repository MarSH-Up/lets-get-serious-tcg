import { useEffect, useMemo, useState, type JSX, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { CalendarDays, Camera, FileInput, Grid3x3, RefreshCw, Scale, SlidersHorizontal, TrendingUp, Trophy } from 'lucide-react'
import { BentoGrid, BentoTile, StatTile } from '@/components/bento'
import { ArchetypeShareList } from '@/components/meta/ArchetypeShareList'
import { CoveragePanel } from '@/components/meta/CoveragePanel'
import { DownloadPrompt } from '@/components/meta/DownloadPrompt'
import { EmptyResultNotice } from '@/components/meta/EmptyResultNotice'
import { FilterBar } from '@/components/meta/FilterBar'
import { FilterSheet } from '@/components/meta/FilterSheet'
import { MetaSheet } from '@/components/meta/MetaSheet'
import { OfficialImportDialog } from '@/components/meta/OfficialImportDialog'
import { PeriodsSheet } from '@/components/meta/PeriodsSheet'
import { SaveSnapshotSheet } from '@/components/meta/SaveSnapshotSheet'
import { basedOn, clockTime, countdown, filterSummary, plural } from '@/components/meta/format'
import { Button } from '@/components/ui/button'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { useMetaDataset } from '@/meta/dataset'
import { useMetaFilters, type MetaFilters } from '@/meta/filters'
import {
  autoConsentAnswered,
  defaultDownloadSpecs,
  discoveryDays,
  inAutoScope,
  outsideDefaultView,
  useFilteredMeta,
  useMetaTournaments,
  useNow,
  useQueuedJobIds,
  useSyncJobIds,
  utcToday,
  type FilteredMeta,
} from '@/meta/hooks'
import { MIN_REQUEST_SPACING_MS } from '@/meta/limits'
import { META_PATHS, snapshotHref } from '@/meta/paths'
import { useCompetitivePeriods } from '@/meta/periods'
import { etaMs, formatEta } from '@/meta/sync/budget'
import { jobId, type JobSpec } from '@/meta/sync/jobs'
import { organizerOptions } from '@/meta/organizers'
import { holds } from '@/meta/sync/planner'
import {
  getAutoConsent,
  requestDownload,
  setAutoConsent,
  startDiscovery,
  useMetaSyncStatus,
  type MetaSyncStatus,
} from '@/meta/sync/useMetaSync'
import { formatPct } from '@/utils/wilson'

type Sheet = 'filters' | 'coverage' | 'periods' | 'import' | 'archetypes' | 'snapshot'

const DAY_MS = 86_400_000
const TOP_ARCHETYPES = 6

function syncLine(status: MetaSyncStatus | undefined, now: number): string {
  if (!status) return 'Loading…'
  const { budget, summary, paused } = status
  const left = summary.pendingRequests
  if (budget.pausedUntil !== null && budget.pausedUntil > now) {
    return `Paused by the rate limit until ${clockTime(budget.pausedUntil, now)}`
  }
  if (paused) return `Downloads paused${left > 0 ? ` · ${plural(left, 'request')} left` : ''}`
  if (left > 0) return `Downloading · ${plural(left, 'request')} left · ${formatEta(etaMs(left, budget, now))}`
  const last = budget.lastSuccessAt ? `last success ${clockTime(Date.parse(budget.lastSuccessAt), now)}` : 'nothing downloaded yet'
  return `Up to date · ${last}`
}

/** Failed downloads never retry on their own, so the Sync tile says where the reason and the retry are. */
function failedLine(status: MetaSyncStatus | undefined): ReactNode {
  const failed = status?.summary.failed ?? 0
  if (failed === 0) return null
  return <span className="mt-1 truncate text-xs font-medium whitespace-nowrap text-destructive">{`${failed} failed · see why and retry`}</span>
}

type ActionTileProps = {
  title: string
  sub: string
  icon: ReactNode
  size?: '1x1' | '2x1'
  extra?: ReactNode
} & ({ to: string; onClick?: never } | { onClick: () => void; to?: never })

/**
 * One Meta action, shaped like the Home action tiles: an icon chip, a title and a muted subtitle that each
 * stay on one line (the full subtitle is its tooltip), equal widths in the grid.
 */
function ActionTile({ title, sub, icon, size = '1x1', extra, ...action }: ActionTileProps) {
  return (
    <BentoTile size={size} icon={icon} label={title} className="hover:border-foreground/20 hover:shadow-(--lgs-shadow2)" {...action}>
      <span className="truncate text-sm font-semibold tracking-tight whitespace-nowrap">{title}</span>
      <span className="mt-0.5 truncate text-xs whitespace-nowrap text-muted-foreground" title={sub}>
        {sub}
      </span>
      {extra}
    </BentoTile>
  )
}

function coverageLine(meta: FilteredMeta): string {
  const total = meta.deduped.length + meta.result.awaitingDetails.length
  const withData = meta.share.tournamentsWithData
  const pending = total - withData
  return `${basedOn(withData, total)}${pending > 0 ? ` · ${pending} pending` : ''}`
}

/** Downloaded endpoints of the matching Limitless Play tournaments; null when nothing is missing. */
function progressLine(meta: FilteredMeta): string | null {
  const ts = [...meta.deduped, ...meta.result.awaitingDetails].filter(t => t.provider === 'limitless-play')
  const counts = (['standings', 'details', 'pairings'] as const).map(e => ts.filter(t => holds(t, e)).length)
  if (counts.every(n => n === ts.length)) return null
  const [standings, details, pairings] = counts
  return `Standings ${standings} of ${ts.length} · details ${details} of ${ts.length} · pairings ${pairings} of ${ts.length}`
}

/**
 * While downloads run but the request budget (or a rate-limit pause) holds the next request back, a live
 * countdown: a spent window otherwise looks frozen for minutes.
 */
function RequestLimitWait({ status }: { status: MetaSyncStatus | undefined }) {
  const running = status?.running ?? false
  const now = useNow(1000, running)
  if (!status || !running) return null
  const left = status.budget.nextFreeAt - now
  if (left <= MIN_REQUEST_SPACING_MS) return null
  return <span className="text-xs text-muted-foreground tabular-nums">{`Waiting for the request limit · resumes in ${countdown(left)}`}</span>
}

function isProvisional(meta: FilteredMeta): boolean {
  return meta.share.provisional || meta.result.awaitingDetails.length > 0
}

/**
 * Why the first-download estimate is not ready: it counts only discovered tournaments, so it waits for the
 * latest discovery run to finish. Null once it has finished without an error. While paused nothing can run,
 * so resuming comes before a retry.
 */
function discoveryWait(status: MetaSyncStatus | undefined): 'finding' | 'paused' | 'failed' | null {
  if (!status) return 'finding'
  const run = status.lastDiscovery
  const finished = run !== null && run.finishedAt !== null
  if (finished && !run.error) return null
  if (status.paused) return 'paused'
  return finished ? 'failed' : 'finding'
}

function tournamentCount(specs: JobSpec[]): number {
  return new Set(specs.map(s => s.tournamentId)).size
}

/**
 * Runs discovery on every visit (cheap list requests); forced when the window is wider than the last run's.
 * Also retried when the last run finishes or downloads are resumed, so a widening refused because a run
 * was live (or the queue paused) is discovered in the same visit.
 */
function useDiscovery(meta: FilteredMeta | undefined, status: MetaSyncStatus | undefined, now: number): void {
  const days = meta ? discoveryDays(meta.window, utcToday(now)) : null
  const neededFrom = days === null ? null : new Date(now - days * DAY_MS).toISOString().slice(0, 10)
  const lastFrom = status?.lastDiscovery?.windowFrom ?? null
  const widened = neededFrom !== null && lastFrom !== null && lastFrom > neededFrom
  const lastRunId = status?.lastDiscovery?.id ?? null
  const lastFinishedAt = status?.lastDiscovery?.finishedAt ?? null
  const paused = status?.paused ?? false
  useEffect(() => {
    if (days === null || paused) return
    startDiscovery(days, new Date(), { force: widened }).catch(() => undefined)
  }, [days, widened, lastRunId, lastFinishedAt, paused])
}

/**
 * The save sheet, mounted only while open: the matrix the snapshot needs is computed here, not on every
 * Overview render. Opens the saved snapshot's page.
 */
function SaveSnapshotHost({ filters, onClose }: { filters: MetaFilters; onClose: () => void }): JSX.Element | null {
  const navigate = useNavigate()
  const dataset = useMetaDataset(filters)
  if (!dataset) return null
  return (
    <SaveSnapshotSheet
      open
      onOpenChange={open => {
        if (!open) onClose()
      }}
      dataset={dataset}
      onSaved={id => navigate(snapshotHref(id))}
    />
  )
}

interface Consent {
  answered: boolean
  granted: boolean
}

export function MetaOverview(): JSX.Element {
  const isDesktop = useIsDesktop()
  const { filters, setFilters, reset } = useMetaFilters()
  const meta = useFilteredMeta(filters)
  const tournaments = useMetaTournaments()
  const status = useMetaSyncStatus()
  const jobIds = useSyncJobIds()
  const queued = useQueuedJobIds()
  const { periods, overrides } = useCompetitivePeriods()
  const now = useNow(30_000)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [consent, setConsent] = useState<Consent>(() => ({ answered: autoConsentAnswered(), granted: getAutoConsent() }))
  const [dismissed, setDismissed] = useState<string | null>(null)
  useDiscovery(meta, status, now)

  const byId = useMemo(() => new Map((tournaments ?? []).map(t => [t.id, t])), [tournaments])
  const defaultSpecs = useMemo(
    () => (tournaments && jobIds ? defaultDownloadSpecs(tournaments, jobIds, new Date(now)) : []),
    [tournaments, jobIds, now],
  )
  const notCounted = useMemo(
    () => (tournaments ? outsideDefaultView(defaultSpecs, tournaments, periods, overrides, new Date(now)) : 0),
    [defaultSpecs, tournaments, periods, overrides, now],
  )
  const extraSpecs = useMemo(() => {
    if (!meta || !queued) return []
    const autoCovers = !consent.answered || consent.granted
    return meta.missingSpecs.filter(s => {
      if (queued.has(jobId(s))) return false
      const t = s.tournamentId ? byId.get(s.tournamentId) : undefined
      return !(autoCovers && t && inAutoScope(t, new Date(now)))
    })
  }, [meta, queued, consent, byId, now])
  const extraKey = extraSpecs.map(s => jobId(s)).sort().join('|')

  const organizers = useMemo(() => organizerOptions(tournaments ?? []), [tournaments])
  const countries = useMemo(() => [...new Set((tournaments ?? []).flatMap(t => (t.country ? [t.country] : [])))].sort(), [tournaments])
  const officialMissing =
    filters.source === 'official' && tournaments !== undefined && !tournaments.some(t => t.classification.official === 'yes')

  function startDefault() {
    setAutoConsent(true)
    setConsent({ answered: true, granted: true })
    requestDownload(defaultSpecs).catch(() => toast.error('Could not queue the download'))
  }
  function retryDiscovery() {
    if (!meta) return
    startDiscovery(discoveryDays(meta.window, utcToday(Date.now())), new Date(), { force: true }).catch(() =>
      toast.error('Could not start discovery'),
    )
  }
  function declineDefault() {
    setAutoConsent(false)
    setConsent({ answered: true, granted: false })
  }
  const close = (open: boolean) => {
    if (!open) setSheet(null)
  }

  if (!meta) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>

  const wait = discoveryWait(status)
  const consentWaiting =
    wait === 'finding' ? (
      <p>Finding tournaments… The estimate appears once the list is in.</p>
    ) : wait === 'paused' ? (
      <p>Downloads are paused. Resume them in Coverage to find tournaments.</p>
    ) : wait === 'failed' ? (
      <>
        <p>{`Could not find tournaments: ${status?.lastDiscovery?.error ?? 'unknown error'}`}</p>
        <Button variant="outline" className="min-h-10" onClick={retryDiscovery}>
          Retry
        </Button>
      </>
    ) : undefined
  const consentPrompt = !consent.answered && (
    <DownloadPrompt
      specs={defaultSpecs}
      title="Download the default meta?"
      description={`Play, last 30 days, ≥64 players, whatever the filters show. New tournaments in this scope then download on their own while the app is open.${
        notCounted > 0
          ? ` Includes ${plural(notCounted, 'tournament')} the meta figures do not count yet (still live, or outside the current period or the 30-day window).`
          : ''
      }`}
      confirmLabel="Start"
      waiting={consentWaiting}
      onConfirm={startDefault}
      onCancel={declineDefault}
    />
  )
  // One prompt at a time: the filter prompt waits until the first-download question is answered.
  const extraPrompt = consent.answered && extraSpecs.length > 0 && dismissed !== extraKey && (
    <DownloadPrompt
      specs={extraSpecs}
      title={`${plural(tournamentCount(extraSpecs), 'matching tournament')} not downloaded`}
      description="Your filters reach beyond what is downloaded. Nothing downloads until you confirm."
      onConfirm={() => {
        requestDownload(extraSpecs).catch(() => toast.error('Could not queue the download'))
      }}
      onCancel={() => setDismissed(extraKey)}
    />
  )
  const notConfigured = (
    <>
      <p className="text-sm">Official events are not downloaded automatically. Import a dataset to see them.</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Limitless Labs has no public API, and official events are a separate category: no data here does not mean there
        were no official events. The Limitless Play data downloaded so far is one tap away.
      </p>
      <div className="mt-auto flex flex-wrap gap-2 pt-3">
        <Button className="min-h-11" onClick={() => setSheet('import')}>
          Import official dataset
        </Button>
        <Button variant="outline" className="min-h-11" onClick={() => setFilters({ source: 'play' })}>
          Show Limitless Play data
        </Button>
      </div>
    </>
  )
  const topArchetypes = (variant: 'list' | 'table') => (
    <>
      {isProvisional(meta) && <span className="mb-1 text-xs font-medium text-muted-foreground">Provisional</span>}
      <ArchetypeShareList share={meta.share} limit={TOP_ARCHETYPES} variant={variant} />
      <EmptyResultNotice meta={meta} onReset={reset} />
      {meta.share.classifiedEntries > 0 && (
        <>
          <p className="mt-2 text-xs text-muted-foreground">
            Share of classified entries · {coverageLine(meta)}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="outline" className="min-h-10" onClick={() => setSheet('archetypes')}>
              All archetypes
            </Button>
            <Button variant="outline" className="min-h-10" onClick={() => setSheet('snapshot')}>
              <Camera aria-hidden />
              Save snapshot
            </Button>
          </div>
        </>
      )}
    </>
  )
  const progress = progressLine(meta)
  const coverageBody = (
    <>
      <span className="text-sm">{coverageLine(meta)}</span>
      {progress && <span className="text-xs tabular-nums">{progress}</span>}
      <RequestLimitWait status={status} />
      {isProvisional(meta) && <span className="text-xs text-muted-foreground">Provisional</span>}
    </>
  )
  const entriesSub =
    meta.share.coverage === null
      ? 'No data'
      : `classified ${formatPct(meta.share.coverage)}`
  const matchingCount = meta.deduped.length + meta.result.awaitingDetails.length
  const tournamentsSub =
    meta.result.awaitingDetails.length > 0 ? `${meta.result.awaitingDetails.length} awaiting details` : 'matching filters'

  const sheets = (
    <>
      <FilterSheet
        open={sheet === 'filters'}
        onOpenChange={close}
        filters={filters}
        onChange={setFilters}
        onReset={reset}
        window={meta.window}
        periods={periods}
        organizers={organizers}
        countries={countries}
      />
      <CoveragePanel open={sheet === 'coverage'} onOpenChange={close} meta={meta} />
      <PeriodsSheet open={sheet === 'periods'} onOpenChange={close} />
      <OfficialImportDialog open={sheet === 'import'} onOpenChange={close} />
      <MetaSheet open={sheet === 'archetypes'} onOpenChange={close} title="All archetypes" description={coverageLine(meta)}>
        <ArchetypeShareList share={meta.share} variant={isDesktop ? 'table' : 'list'} />
      </MetaSheet>
      {sheet === 'snapshot' && <SaveSnapshotHost filters={filters} onClose={() => setSheet(null)} />}
    </>
  )
  const summary = filterSummary(filters, meta.window)
  const syncTile = (size: '1x1' | '2x1') => (
    <ActionTile
      title="Sync"
      sub={syncLine(status, now)}
      icon={<RefreshCw />}
      size={size}
      extra={failedLine(status)}
      onClick={() => setSheet('coverage')}
    />
  )
  const tournamentsTile = <ActionTile title="Tournaments" sub="Browse and download" icon={<Trophy />} to={META_PATHS.tournaments} />
  const entryTiles = (
    <>
      <ActionTile title="Matchups" sub="Valid pairing record" icon={<Grid3x3 />} to={META_PATHS.matchups} />
      <ActionTile title="Trends" sub="Share by week" icon={<TrendingUp />} to={META_PATHS.trends} />
      <ActionTile title="You vs the field" sub="Benchmark" icon={<Scale />} to={META_PATHS.benchmark} />
      <ActionTile title="Snapshots" sub="Frozen meta" icon={<Camera />} to={META_PATHS.snapshots} />
    </>
  )
  const importTile = (
    <ActionTile title="Import official data" sub="Official datasets" icon={<FileInput />} onClick={() => setSheet('import')} />
  )
  const periodsTile = (
    <ActionTile
      title="Periods"
      sub={meta.currentPeriod?.name ?? 'No current period'}
      icon={<CalendarDays />}
      onClick={() => setSheet('periods')}
    />
  )

  if (isDesktop) {
    return (
      <div className="mx-auto flex max-w-6xl flex-col gap-6 p-8">
        <header className="grid content-start gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Meta</h1>
          <p className="text-sm text-muted-foreground">{summary}</p>
        </header>
        <FilterBar filters={filters} onChange={setFilters} onReset={reset} window={meta.window} onOpenSheet={() => setSheet('filters')} />
        {(consentPrompt || extraPrompt) && (
          <div className="grid gap-3 md:grid-cols-2">
            {consentPrompt && <Card>{consentPrompt}</Card>}
            {extraPrompt && <Card>{extraPrompt}</Card>}
          </div>
        )}
        {officialMissing ? (
          <BentoTile size="2x2" title="Source not configured" className="max-w-xl">
            {notConfigured}
          </BentoTile>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-3">
              <BentoTile size="2x1" title="Coverage" onClick={() => setSheet('coverage')}>
                {coverageBody}
              </BentoTile>
              <StatTile label="Tournaments" value={matchingCount} sub={tournamentsSub} />
              <StatTile label="Entries" value={meta.share.totalEntries} sub={entriesSub} />
            </div>
            <BentoTile size="2x1" title="Top archetypes">
              {topArchetypes('table')}
            </BentoTile>
          </>
        )}
        <div className="grid grid-cols-4 gap-3">
          {syncTile('1x1')}
          {tournamentsTile}
          {entryTiles}
          {importTile}
          {periodsTile}
        </div>
        {sheets}
      </div>
    )
  }

  return (
    <div className="grid min-w-0 gap-4 px-4 pt-5 pb-6">
      <header className="grid min-w-0 gap-0.5">
        <h1 className="text-2xl font-semibold tracking-tight">Meta</h1>
        <p className="text-sm break-words text-muted-foreground">{summary}</p>
      </header>
      <BentoGrid>
        {consentPrompt && <BentoTile size="2x1">{consentPrompt}</BentoTile>}
        {officialMissing ? (
          <BentoTile size="2x2" title="Source not configured">
            {notConfigured}
          </BentoTile>
        ) : (
          <>
            <BentoTile size="2x2" title="Top archetypes">
              {topArchetypes('list')}
            </BentoTile>
            <BentoTile size="2x1" title="Coverage" onClick={() => setSheet('coverage')}>
              {coverageBody}
            </BentoTile>
            {extraPrompt && <BentoTile size="2x1">{extraPrompt}</BentoTile>}
            <StatTile label="Tournaments" value={matchingCount} sub={tournamentsSub} />
            <StatTile label="Entries" value={meta.share.totalEntries} sub={entriesSub} />
          </>
        )}
        {syncTile('2x1')}
        <ActionTile title="Filters" sub="Source, date, size" icon={<SlidersHorizontal />} onClick={() => setSheet('filters')} />
        {tournamentsTile}
        {entryTiles}
        {importTile}
        {periodsTile}
      </BentoGrid>
      {sheets}
    </div>
  )
}

function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-border bg-card p-4 shadow-(--lgs-shadow1)">{children}</div>
}
