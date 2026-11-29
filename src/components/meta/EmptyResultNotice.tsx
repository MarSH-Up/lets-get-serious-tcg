import { useState, type JSX } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { metaDb } from '@/meta/db'
import { LIVE_JOB_STATUSES, useNow, type FilteredMeta } from '@/meta/hooks'
import { etaMs, formatEta } from '@/meta/sync/budget'
import { byLeaseOrder, jobId, type JobSpec } from '@/meta/sync/jobs'
import { requestDownload, useMetaSyncStatus, type MetaSyncStatus } from '@/meta/sync/useMetaSync'
import type { MetaTournament, SyncJob } from '@/meta/types'
import { DownloadPrompt } from './DownloadPrompt'
import { plural } from './format'

function detailsSpec(t: MetaTournament): JobSpec {
  return { provider: t.provider, endpoint: 'details', tournamentId: t.id, page: null, reason: 'manual' }
}

/** Requests that run before the last of `ids` in the queue, that one included; 0 when none is queued. */
function requestsUntil(live: SyncJob[], ids: Set<string>): number {
  const order = [...live].sort(byLeaseOrder)
  let last = -1
  order.forEach((j, i) => {
    if (ids.has(j.id)) last = i
  })
  return last + 1
}

function queueLine(queued: number, total: number, requests: number, status: MetaSyncStatus | undefined, now: number): string {
  if (queued === 0) return 'Not queued yet.'
  const head = `${queued} of ${total} queued`
  if (!status) return head
  if (status.paused) return `${head} · downloads are paused`
  return `${head} · details in ${formatEta(etaMs(requests, status.budget, now))}`
}

/**
 * Why the meta is empty or partial: tournaments waiting for the details a filter
 * needs (with where they are in the queue, a download that puts them first and a
 * reset), or filters that match nothing at all.
 */
export function EmptyResultNotice(props: { meta: FilteredMeta; onReset: () => void }): JSX.Element | null {
  const { meta, onReset } = props
  const awaiting = meta.result.awaitingDetails
  const status = useMetaSyncStatus()
  const now = useNow(30_000)
  const [confirming, setConfirming] = useState(false)
  const live = useLiveQuery(
    () => (awaiting.length === 0 ? [] : metaDb.syncJobs.where('status').anyOf(LIVE_JOB_STATUSES).toArray()),
    [awaiting.length],
  )

  const specs = awaiting.filter(t => t.provider === 'limitless-play').map(detailsSpec)
  const matching = meta.result.matching.length

  if (awaiting.length === 0) {
    if (matching > 0) return null
    return (
      <div className="mt-2 grid justify-items-start gap-2">
        <p className="text-sm">No tournaments match these filters.</p>
        <Button variant="outline" className="min-h-10" onClick={onReset}>
          Reset filters
        </Button>
      </div>
    )
  }

  const ids = new Set(specs.map(s => jobId(s)))
  const queuedIds = new Set((live ?? []).filter(j => ids.has(j.id)).map(j => j.id))
  const requests = requestsUntil(live ?? [], ids)

  function confirm() {
    requestDownload(specs)
      .then(() => setConfirming(false))
      .catch(() => toast.error('Could not queue the download'))
  }

  return (
    <div className="mt-2 grid min-w-0 gap-2 text-sm">
      <p className="font-medium">{`${plural(awaiting.length, 'tournament')} waiting for details`}</p>
      <p className="text-muted-foreground">
        Setting, best of and phase come with each tournament's details, which download after the standings. Until
        then these filters cannot place them.
      </p>
      {live && <p className="tabular-nums">{queueLine(queuedIds.size, awaiting.length, requests, status, now)}</p>}
      {confirming ? (
        <DownloadPrompt
          specs={specs}
          title={`Download details for ${plural(awaiting.length, 'tournament')}?`}
          description="They go to the front of the queue."
          onConfirm={confirm}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          {specs.length > 0 && (
            <Button className="min-h-10" onClick={() => setConfirming(true)}>
              Download details now
            </Button>
          )}
          <Button variant="outline" className="min-h-10" onClick={onReset}>
            Reset filters
          </Button>
        </div>
      )}
    </div>
  )
}
