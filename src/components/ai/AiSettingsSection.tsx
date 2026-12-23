import { useEffect, useState, type JSX } from 'react'
import { toast } from 'sonner'
import { getConsent, giveConsent, hasCurrentConsent, withdrawConsent } from '@/ai/client/consent'
import { useAiStatus } from '@/ai/client/useAiStatus'
import { Button } from '@/components/ui/button'
import { AI_REVIEW_PAUSED } from '@/constants/features'
import { cn } from '@/lib/utils'
import { AVAILABILITY_HELP, AVAILABILITY_TEXT, PAUSED_TEXT } from './copy'
import { ConsentSheet } from './ConsentSheet'

const CARD_SHADOW = { boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }

function dayText(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : iso
}

interface AiSettingsSectionProps {
  statusDeps?: { fetch?: typeof fetch }
}

/** While AI review is paused the section is one line and nothing is asked of the server. */
export function AiSettingsSection(props: AiSettingsSectionProps): JSX.Element {
  if (AI_REVIEW_PAUSED) return <p className="text-sm text-muted-foreground">{PAUSED_TEXT}</p>
  return <AiReviewSettings {...props} />
}

/**
 * Read-only "AI review" section of Settings: whether the server offers it, which models it uses, and this
 * device's consent. There is no input for a key, a model or a limit: those live on the server.
 */
function AiReviewSettings({ statusDeps }: AiSettingsSectionProps): JSX.Element {
  const [refreshKey, setRefreshKey] = useState(0)
  const onCheckAgain = (): void => setRefreshKey(key => key + 1)
  const availability = useAiStatus({ fetch: statusDeps?.fetch, refreshKey })
  const [on, setOn] = useState(() => hasCurrentConsent())
  const [sheetOpen, setSheetOpen] = useState(false)
  const since = on ? getConsent()?.acceptedAt : undefined

  // A change made in another tab shows here when this one is used again.
  useEffect(() => {
    const reread = (): void => setOn(hasCurrentConsent())
    window.addEventListener('storage', reread)
    window.addEventListener('focus', reread)
    document.addEventListener('visibilitychange', reread)
    return () => {
      window.removeEventListener('storage', reread)
      window.removeEventListener('focus', reread)
      document.removeEventListener('visibilitychange', reread)
    }
  }, [])

  function toggle(): void {
    if (on) {
      withdrawConsent()
      setOn(hasCurrentConsent())
      return
    }
    setSheetOpen(true)
  }

  function accept(): void {
    giveConsent(new Date().toISOString())
    const stored = hasCurrentConsent()
    setOn(stored)
    setSheetOpen(false)
    if (!stored) toast.error('Could not save your choice on this device')
  }

  return (
    <section aria-labelledby="ai-review-heading" className="flex flex-col gap-2">
      <h2 id="ai-review-heading" className="px-0 pt-0 pb-1 text-xs font-medium uppercase tracking-widest text-muted-foreground">
        AI review
      </h2>
      <div className="overflow-hidden rounded-2xl bg-card" style={CARD_SHADOW}>
        <div className="flex flex-col gap-3 px-4 py-3.5">
          <p role="status" className="text-sm font-medium text-foreground">
            {AVAILABILITY_TEXT[availability.state]}
          </p>
          {AVAILABILITY_HELP[availability.state] !== undefined && (
            <p className="text-xs text-muted-foreground">{AVAILABILITY_HELP[availability.state]}</p>
          )}
          {(availability.state === 'access_unchecked' || availability.state === 'unavailable') && (
            <Button variant="outline" className="h-auto min-h-10 self-start" onClick={onCheckAgain}>
              Check again
            </Button>
          )}
          {availability.state === 'ready' && (
            <p className="text-xs text-muted-foreground">
              {`Quick: ${availability.status.tiers.quick ?? 'not available'} · Deep: ${availability.status.tiers.deep ?? 'not available'}`}
            </p>
          )}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p id="ai-consent-label" className="text-sm font-medium text-foreground">
                Allow AI review on this device
              </p>
              <p className="text-xs text-muted-foreground">
                {on ? `Turned on${since ? ` on ${dayText(since)}` : ''}` : 'Turned off'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-labelledby="ai-consent-label"
              onClick={toggle}
              className={cn(
                'relative inline-flex h-11 w-14 shrink-0 cursor-pointer items-center rounded-full border border-border transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                on ? 'bg-primary' : 'bg-muted',
              )}
            >
              <span
                aria-hidden
                className={cn('inline-block size-7 rounded-full bg-background shadow transition-transform', on ? 'translate-x-[26px]' : 'translate-x-1')}
              />
            </button>
          </div>
          <p className="text-xs text-muted-foreground">The model provider key is configured on the server and cannot be entered here.</p>
        </div>
      </div>
      <ConsentSheet open={sheetOpen} onAccept={accept} onClose={() => setSheetOpen(false)} />
    </section>
  )
}
