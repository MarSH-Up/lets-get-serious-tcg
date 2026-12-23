import { useState, type JSX } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { metaDb } from '@/meta/db'
import { clearDownloadedData, discoveryDays, useNow, utcToday, type FilteredMeta } from '@/meta/hooks'
import { etaMs, formatEta } from '@/meta/sync/budget'
import { retryFailed, setQueuePaused } from '@/meta/sync/jobs'
import { startDiscovery, useMetaSyncStatus, type MetaSyncStatus } from '@/meta/sync/useMetaSync'
import type { DiscoveryRun, MetaTournament, SyncJob } from '@/meta/types'
import { clockTime, failureReason, plural } from './format'
import { MetaSheet } from './MetaSheet'

/** Ticks while the panel is open so countdowns and the ETA stay current between DB changes. */
const TICK_MS = 1000

function ofTotal(ts: MetaTournament[], has: (t: MetaTournament) => boolean): string {
  return `${ts.filter(has).length} of ${ts.length}`
}

function discoveryLine(run: DiscoveryRun | null, window: { from: string }): string {
  if (!run) return 'Not run yet'
  if (run.finishedAt === null) return `In progress · ${plural(run.pages, 'page')} so far`
  if (run.error) return `Incomplete · ${run.error}`
  if (!run.reachedWindowStart || run.windowFrom > window.from) return 'Incomplete'
  return 'Reached the window start'
}

function rateLimitLine(status: MetaSyncStatus, now: number): string {
  const { used, limit, windowMs, pausedUntil } = status.budget
  const base = `${used} / ${limit} per ${Math.round(windowMs / 60_000)} min`
  if (pausedUntil === null || pausedUntil <= now) return base
  return `${base} · paused until ${clockTime(pausedUntil, now)} (${formatEta(pausedUntil - now)} left)`
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 border-b border-border py-2 last:border-b-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right text-sm font-medium tabular-nums break-words">{value}</dd>
    </div>
  )
}

function FailedJobs({ jobs }: { jobs: SyncJob[] }) {
  const ids = jobs.flatMap(j => (j.tournamentId ? [j.tournamentId] : []))
  const key = ids.join('\n')
  const rows = useLiveQuery(() => metaDb.tournaments.bulkGet(key ? key.split('\n') : []), [key])
  const names = new Map((rows ?? []).flatMap(t => (t ? [[t.id, t.name] as const] : [])))
  return (
    <ul aria-label="Failed downloads" className="grid gap-1.5">
      {jobs.map(j => (
        <li key={j.id} className="rounded-lg border border-border p-2 text-sm break-words">
          <span className="font-medium">{j.tournamentId ? (names.get(j.tournamentId) ?? j.tournamentId) : 'Tournament list'}</span>
          {` · ${j.endpoint === 'discovery' ? `page ${j.page}` : j.endpoint}`}
          <span className="block">{failureReason(j.lastError)}</span>
          {j.lastError && <span className="block text-xs text-muted-foreground">{j.lastError}</span>}
        </li>
      ))}
    </ul>
  )
}

function ClearData() {
  const [confirming, setConfirming] = useState(false)
  const [cleared, setCleared] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  async function clear() {
    setBusy(true)
    try {
      setCleared(await clearDownloadedData())
      setConfirming(false)
    } catch {
      toast.error('Could not clear downloaded data')
    } finally {
      setBusy(false)
    }
  }

  if (!confirming) {
    return (
      <div className="grid gap-1.5">
        <Button variant="outline" className="min-h-11 text-destructive" onClick={() => setConfirming(true)}>
          Clear downloaded data
        </Button>
        {cleared !== null && (
          <p className="text-sm text-muted-foreground">
            Cleared {plural(cleared, 'tournament')}. Downloads stay paused until you resume them.
          </p>
        )}
      </div>
    )
  }
  return (
    <div role="alert" className="grid gap-2 rounded-lg border border-destructive/40 p-3 text-sm">
      <p>
        This pauses downloads first, then removes the downloaded Limitless Play tournaments, standings, pairings,
        decklists and the download queue. Imported official datasets, tournament links and your personal data
        (matches, decks, archetypes, periods) are kept. The request budget is kept too.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="destructive" className="min-h-11 flex-1" onClick={clear} disabled={busy}>
          Clear
        </Button>
        <Button variant="outline" className="min-h-11 flex-1" onClick={() => setConfirming(false)} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

function CoverageBody({ meta }: { meta: FilteredMeta }) {
  const status = useMetaSyncStatus()
  const now = useNow(TICK_MS)
  const discovered = useLiveQuery(() => metaDb.tournaments.where('provider').equals('limitless-play').count(), [])
  const [discoveryRefused, setDiscoveryRefused] = useState(false)

  if (!status || discovered === undefined) return <p className="text-sm text-muted-foreground">Loading…</p>

  const ts = meta.deduped
  const { summary, budget, lastDiscovery, paused } = status
  const lastSuccess = budget.lastSuccessAt ? clockTime(Date.parse(budget.lastSuccessAt), now) : 'Never'
  const discoveryFailed = lastDiscovery !== null && lastDiscovery.finishedAt !== null && lastDiscovery.error !== null

  function retryDiscovery() {
    const days = discoveryDays(meta.window, utcToday(Date.now()))
    startDiscovery(days, new Date(), { force: true })
      .then(started => setDiscoveryRefused(!started))
      .catch(() => toast.error('Could not start discovery'))
  }
  function retryFailedDownloads() {
    retryFailed(Date.now()).catch(() => toast.error('Could not retry the failed downloads'))
  }
  function togglePaused() {
    setQueuePaused(!paused).catch(() => toast.error(paused ? 'Could not resume downloads' : 'Could not pause downloads'))
  }

  return (
    <div className="grid min-w-0 gap-4">
      {summary.failedJobs.length > 0 && (
        <div className="grid gap-2">
          <h3 className="text-sm font-semibold">{plural(summary.failedJobs.length, 'failed download')}</h3>
          <FailedJobs jobs={summary.failedJobs} />
          <Button variant="outline" className="min-h-11" onClick={retryFailedDownloads}>
            Retry failed downloads
          </Button>
        </div>
      )}

      <dl className="min-w-0">
        <Figure label="Discovered" value={String(discovered)} />
        <Figure label="Matching filters" value={String(ts.length)} />
        <Figure label="Awaiting details" value={String(meta.result.awaitingDetails.length)} />
        <Figure label="Standings downloaded" value={ofTotal(ts, t => t.granularity.includes('standings'))} />
        <Figure label="Details downloaded" value={ofTotal(ts, t => t.phases !== null)} />
        <Figure label="Pairings downloaded" value={ofTotal(ts, t => t.granularity.includes('individualPairings'))} />
        <Figure label="Decklists available" value={ofTotal(ts, t => t.granularity.includes('decklists'))} />
        <Figure label="Pending requests" value={String(summary.pendingRequests)} />
        <Figure label="Rate limit" value={rateLimitLine(status, now)} />
        <Figure label="ETA" value={formatEta(etaMs(summary.pendingRequests, budget, now))} />
        <Figure label="Last success" value={lastSuccess} />
        <Figure label="Discovery" value={discoveryLine(lastDiscovery, meta.window)} />
      </dl>

      {discoveryFailed && (
        <div className="grid gap-1.5">
          <Button variant="outline" className="min-h-11" onClick={retryDiscovery}>
            Retry discovery
          </Button>
          {discoveryRefused && (
            <p className="text-sm text-muted-foreground">Discovery could not start: resume downloads, or wait for the current run.</p>
          )}
        </div>
      )}

      <Button className="min-h-11" onClick={togglePaused}>
        {paused ? 'Resume downloads' : 'Pause downloads'}
      </Button>
      <ClearData />
    </div>
  )
}

/** Everything behind the coverage figures: what is downloaded, queued, failed and limited. */
export function CoveragePanel(props: { open: boolean; onOpenChange: (open: boolean) => void; meta: FilteredMeta }): JSX.Element {
  const { open, onOpenChange, meta } = props
  return (
    <MetaSheet open={open} onOpenChange={onOpenChange} title="Coverage" description="What the meta figures are based on right now.">
      <CoverageBody meta={meta} />
    </MetaSheet>
  )
}
