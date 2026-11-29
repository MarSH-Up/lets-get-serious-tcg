import { useId, useState } from 'react'
import { toast } from 'sonner'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { cn } from '@/lib/utils'
import { sessionBestOf, startPlanSession, type PlanSessionIssue } from '@/pages/testing/planSession'
import type { Session, TestingPlan } from '@/types'

export interface StartPlanSessionSheetProps {
  plan: TestingPlan
  /** Why the active session cannot take this match. */
  issue: PlanSessionIssue
  activeSession: Session | null
  /** "Deck version" of the active session, for the explanation. */
  activeLabel?: string
  /** Format of the action that opened the sheet; a mixed plan lets the user change it. */
  bestOf: 1 | 3
  /** Location of the last session, so it does not have to be typed again. */
  defaultLocation: string
  onClose: () => void
  /** Called once the session exists and is active, with the format it logs. */
  onStarted: (bestOf: 1 | 3) => void
}

const MOBILE_SHEET = 'top-auto bottom-0 left-0 right-0 mx-auto translate-x-0 translate-y-0 max-w-[430px] sm:max-w-[430px] rounded-b-none max-h-[90dvh] overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))]'
const BUTTON = 'flex-1 rounded-xl px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50'

function explain(props: Pick<StartPlanSessionSheetProps, 'plan' | 'issue' | 'activeSession' | 'activeLabel' | 'bestOf'>): string {
  const { plan, issue, activeSession, activeLabel, bestOf } = props
  const tested = `${plan.deckName} ${plan.versionLabel}`
  switch (issue) {
    case 'no_session':
      return 'No session is active.'
    case 'version_mismatch':
      return `The active session uses ${activeLabel ?? 'another version'}; this plan tests ${tested}.`
    case 'unknown_version':
      return `The active session has no known deck version; this plan tests ${tested}.`
    case 'format_mismatch':
      return `The active session is BO${activeSession ? sessionBestOf(activeSession) : 1}; this match needs BO${bestOf}.`
    case 'plan_not_active':
      return `This plan is ${plan.status}.`
  }
}

/**
 * Spec 13.1: when no session can take a Testing Lab match, offer a testing
 * session for the plan (its version and format, today, the plan as default).
 * An active session is ended first. There is no way to edit a session here.
 */
export function StartPlanSessionSheet(props: StartPlanSessionSheetProps) {
  const { plan, activeSession, defaultLocation, onClose, onStarted } = props
  const isDesktop = useIsDesktop()
  const locationId = useId()
  const [location, setLocation] = useState<string | null>(null)
  const [bestOf, setBestOf] = useState<1 | 3>(props.bestOf)
  const [busy, setBusy] = useState(false)
  const place = location ?? defaultLocation
  const format = plan.format === 'mixed' ? null : plan.format === 'bo3' ? 'BO3' : 'BO1'

  async function start() {
    setBusy(true)
    try {
      await startPlanSession(plan, place, bestOf)
      onStarted(bestOf)
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Could not start the session')
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className={cn(!isDesktop && MOBILE_SHEET)}>
        <DialogHeader>
          <DialogTitle>Start a testing session for this plan</DialogTitle>
          <DialogDescription>
            {explain(props)}
            {activeSession ? ' Starting ends the current session.' : ''}
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Deck</dt>
          <dd>{`${plan.deckName} ${plan.versionLabel}`}</dd>
          <dt className="text-muted-foreground">Type</dt>
          <dd>Testing, today</dd>
          <dt className="text-muted-foreground">Plan</dt>
          <dd className="min-w-0 truncate">{`${plan.name} (default for new matches)`}</dd>
          {format && (
            <>
              <dt className="text-muted-foreground">Format</dt>
              <dd>{format}</dd>
            </>
          )}
        </dl>

        {!format && (
          <div role="radiogroup" aria-label="Format" className="grid grid-cols-2 gap-2">
            {([1, 3] as const).map(n => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={bestOf === n}
                onClick={() => setBestOf(n)}
                className={cn(
                  'rounded-xl border font-mono text-sm font-bold',
                  bestOf === n ? 'border-foreground bg-muted text-foreground' : 'border-border text-muted-foreground',
                )}
                style={{ minHeight: 44 }}
              >
                {`BO${n}`}
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label htmlFor={locationId} className="text-sm font-medium text-muted-foreground">Location</label>
          <Input id={locationId} value={place} onChange={e => setLocation(e.target.value)} placeholder="Location" className="py-3" />
        </div>

        <DialogFooter className="flex-row">
          <button type="button" onClick={onClose} className={cn(BUTTON, 'border border-border bg-card text-foreground')} style={{ minHeight: 44 }}>
            Cancel
          </button>
          <button
            type="button"
            onClick={start}
            disabled={busy || place.trim() === ''}
            className={cn(BUTTON, 'bg-primary text-primary-foreground')}
            style={{ minHeight: 44 }}
          >
            {activeSession ? 'End current session and start' : 'Start session'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
