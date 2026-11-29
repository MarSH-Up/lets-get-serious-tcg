import type { JSX } from 'react'
import { Button } from '@/components/ui/button'
import { useNow } from '@/meta/hooks'
import { formatEta } from '@/meta/sync/budget'
import type { JobSpec } from '@/meta/sync/jobs'
import { downloadEstimate } from '@/meta/sync/planner'
import { useMetaSyncStatus } from '@/meta/sync/useMetaSync'
import { plural } from './format'

/**
 * Asks before a download: tournaments, requests and the ETA under the current
 * budget. It never enqueues anything itself; the caller does on confirm.
 */
export function DownloadPrompt(props: {
  specs: JobSpec[]
  title: string
  onConfirm: () => void
  onCancel?: () => void
  description?: string
  confirmLabel?: string
}): JSX.Element {
  const { specs, title, onConfirm, onCancel, description, confirmLabel = 'Download' } = props
  const status = useMetaSyncStatus()
  const now = useNow(30_000)
  const estimate = status ? downloadEstimate(specs, status.budget, now) : null

  return (
    <section aria-label={title} className="grid min-w-0 gap-2">
      <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
      <p className="text-sm tabular-nums">
        {estimate
          ? `${plural(estimate.tournaments, 'tournament')} · ${plural(estimate.requests, 'request')} · ETA ${formatEta(estimate.etaMs)}`
          : 'Estimating…'}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-10" onClick={onConfirm} disabled={!estimate}>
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
