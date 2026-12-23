import type { JSX, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useNow } from '@/meta/hooks'
import { formatEta } from '@/meta/sync/budget'
import type { JobSpec } from '@/meta/sync/jobs'
import { downloadEstimate } from '@/meta/sync/planner'
import { useMetaSyncStatus } from '@/meta/sync/useMetaSync'
import { plural } from './format'

/**
 * Asks before a download: tournaments, requests and the ETA under the current
 * budget. It never enqueues anything itself; the caller does on confirm. While
 * `waiting` is set it is shown instead of the estimate and confirm is disabled.
 */
export function DownloadPrompt(props: {
  specs: JobSpec[]
  title: string
  onConfirm: () => void
  onCancel?: () => void
  description?: string
  confirmLabel?: string
  waiting?: ReactNode
}): JSX.Element {
  const { specs, title, onConfirm, onCancel, description, confirmLabel = 'Download', waiting } = props
  const status = useMetaSyncStatus()
  const now = useNow(30_000)
  const estimate = status ? downloadEstimate(specs, status.budget, now) : null

  return (
    <section aria-label={title} className="grid min-w-0 gap-2">
      <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
      {waiting ? (
        <div className="grid justify-items-start gap-2 text-sm">{waiting}</div>
      ) : (
        <p className="text-sm tabular-nums">
          {estimate
            ? `${plural(estimate.tournaments, 'tournament')} · ${plural(estimate.requests, 'request')} · ETA ${formatEta(estimate.etaMs)}`
            : 'Estimating…'}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-10" onClick={onConfirm} disabled={!estimate || Boolean(waiting)}>
          {confirmLabel}
        </Button>
        {onCancel && (
          <Button variant="outline" className="min-h-10" onClick={onCancel}>
            Not now
          </Button>
        )}
      </div>
    </section>
  )
}
