import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { toast } from 'sonner'
import type { LogEvent } from '../../../shared/ai/gameInput.ts'
import type { AiStatus } from '../../../shared/ai/protocol.ts'
import { defaultRunDeps, LOCAL_PREVIEW_STATUS } from '@/ai/client/defaultDeps'
import { giveConsent, hasCurrentConsent } from '@/ai/client/consent'
import { describeRunFailure, previewReview, ReviewRunError, runGameReview, saveUnsavedReview, type ReviewPreview, type RunDeps, type RunFailure, type RunProgress, type UnsavedReview } from '@/ai/client/runReview'
import { useAiStatus, type AiAvailability } from '@/ai/client/useAiStatus'
import { deleteReview, feedbackFor, isStale, restoreReview, setFindingFeedback } from '@/ai/reviews/reviewRepo'
import { useGameReviews } from '@/ai/reviews/useReviews'
import type { AiReview, ReviewTier } from '@/ai/types'
import { AVAILABILITY_HELP, AVAILABILITY_TEXT, CANCELLED_AFTER_PAID_TEXT, failedBeforeAnyStep, OUTCOME_LABEL, failureText, PAUSED_TEXT, RETRY_REASONS, SETTINGS_REASONS, SIGN_IN_REASONS, toolLabel } from '@/components/ai/copy'
import { ConsentSheet } from '@/components/ai/ConsentSheet'
import { FindingTile, type EventsStatus } from '@/components/ai/FindingTile'
import { ToolCallList } from '@/components/ai/ToolCallList'
import { BentoGrid, BentoTile } from '@/components/bento'
import { Button } from '@/components/ui/button'
import { AI_REVIEW_PAUSED } from '@/constants/features'
import { db } from '@/db/database'
import { signIn } from '@/hooks/useCloudSync'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import type { MatchLog } from '@/types'

// The route helper is part of this page's contract (the integration task imports it from here).
// eslint-disable-next-line react-refresh/only-export-components
export function gameReviewHref(gameId: string): string {
  return `/history/${gameId}/review`
}

const NO_EVENTS: Map<string, LogEvent> = new Map()
const SEVERITY_ORDER = { major: 0, moderate: 1, minor: 2 } as const
const RESULT_TEXT: Record<MatchLog['result'], string> = { win: 'Win', loss: 'Loss', tie: 'Tie' }
// The paid note is pinned by the copy test next to the consent text.
export const PAID_NOTE = 'This starts a paid review. It costs money on the provider account. The app never repeats it on its own, but the server may send a failed step again once. A review that is cancelled or fails can still be charged for the steps already made.'
const LINK_CLASS = 'inline-flex min-h-10 items-center text-sm font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

function dayText(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : iso
}

type RunState =
  | { phase: 'idle' }
  | { phase: 'running'; stage: RunProgress['phase']; turn: number; maxTurns: number; requests: string[] }

interface Failure {
  reason: RunFailure
  retryable: boolean
  unsaved: UnsavedReview | null
  earlierTurnsPaid: boolean
  tier: ReviewTier
  at: string
}

const IDLE: RunState = { phase: 'idle' }

interface ReviewViewProps {
  review: AiReview
  events: Map<string, LogEvent>
  eventsStatus: EventsStatus
  /** The game changed since this review was written. */
  stale: boolean
  readOnly?: boolean
  /** Move focus to the summary heading when this review appears right after a run. */
  focusOnMount?: boolean
}

function ReviewView(props: ReviewViewProps): JSX.Element {
  const { review, events, eventsStatus, stale, readOnly = false, focusOnMount = false } = props
  const [confirming, setConfirming] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focusOnMount) heading.current?.focus()
  }, [focusOnMount])
  const findings = [...review.output.findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
  const { droppedFindings } = review

  async function sendFeedback(findingId: string, verdict: 'agree' | 'disagree' | 'unsure' | null): Promise<void> {
    try {
      await setFindingFeedback(review.id, findingId, verdict === null ? null : { verdict })
    } catch {
      toast.error('Could not save your feedback')
    }
  }

  async function remove(): Promise<void> {
    try {
      const removed = await deleteReview(review.id)
      setConfirming(false)
      if (removed === null) return
      toast.success('Review deleted', {
        duration: 10000,
        action: {
          label: 'Undo',
          onClick: () => {
            restoreReview(removed).catch(() => toast.error('Could not restore the review'))
          },
        },
      })
    } catch {
      toast.error('Could not delete the review')
    }
  }

  return (
    <>
      <BentoTile size="2x2" tone="ink">
        <h2 ref={heading} tabIndex={-1} className="mb-1 text-sm font-semibold tracking-tight outline-none">
          Summary
        </h2>
        {stale && <p className="mb-1 text-xs opacity-80">Written for an earlier version of this game</p>}
        <p className="text-2xl font-semibold tracking-tight">{OUTCOME_LABEL[review.output.outcomeAssessment]}</p>
        <p className="mt-2 text-sm break-words">{review.output.summary}</p>
      </BentoTile>
      {droppedFindings > 0 && (
        <BentoTile size="2x1" tone="muted">
          <p role="status" className="text-sm">
            {droppedFindings === 1
              ? '1 finding was removed because its evidence could not be verified'
              : `${droppedFindings} findings were removed because their evidence could not be verified`}
          </p>
        </BentoTile>
      )}
      {findings.map(finding => (
        <FindingTile
          key={finding.id}
          finding={finding}
          events={events}
          toolCalls={review.toolCalls}
          feedback={feedbackFor(review, finding.id)}
          readOnly={readOnly}
          eventsStatus={eventsStatus}
          onFeedback={verdict => void sendFeedback(finding.id, verdict)}
        />
      ))}
      <BentoTile size="2x1" title="Limitations">
        {review.output.limitations.length === 0 ? (
          <p className="text-sm text-muted-foreground">The reviewer listed no limitations.</p>
        ) : (
          <ul className="grid gap-1 text-sm">
            {review.output.limitations.map((limitation, index) => (
              <li key={index} className="break-words">
                {limitation}
              </li>
            ))}
          </ul>
        )}
      </BentoTile>
      <BentoTile size="2x1" title="Data the reviewer used">
        <ToolCallList calls={review.toolCalls} />
      </BentoTile>
      <BentoTile size="2x1" tone="muted">
        <p className="text-xs text-muted-foreground break-words">
          {`${review.tier === 'deep' ? 'Deep' : 'Quick'} review · ${review.model} · prompt ${review.promptVersion} · ${review.usage.inputTokens} tokens in, ${review.usage.outputTokens} tokens out · ${dayText(review.createdAt)}`}
        </p>
        {!readOnly &&
          (confirming ? (
            <div role="group" aria-label="Confirm delete" className="mt-2 grid gap-2">
              <p className="text-sm">Delete this review? You can undo it right after.</p>
              <div className="flex gap-2">
                <Button variant="outline" className="h-auto min-h-10 flex-1" onClick={() => setConfirming(false)}>
                  Keep review
                </Button>
                <Button variant="destructive" className="h-auto min-h-10 flex-1" onClick={() => void remove()}>
                  Delete
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="destructive" className="mt-2 h-auto min-h-10 self-start" onClick={() => setConfirming(true)}>
              Delete review
            </Button>
          ))}
      </BentoTile>
    </>
  )
}

function SignInButton(): JSX.Element {
  async function handle(): Promise<void> {
    try {
      await signIn()
    } catch {
      toast.error('Could not sign in')
    }
  }
  return (
    <Button className="mt-2 h-auto min-h-11 self-start" onClick={() => void handle()}>
      Sign in
    </Button>
  )
}

interface GameReviewProps {
  runDeps?: (status: AiStatus) => RunDeps
  statusDeps?: { fetch?: typeof fetch }
}

/** Keyed by the game, so another game never inherits a run or a notice. */
export function GameReview(props?: GameReviewProps): JSX.Element {
  const { id = '' } = useParams<{ id: string }>()
  if (AI_REVIEW_PAUSED) return <GameReviewScreen key={id} {...props} availability={null} />
  return <LiveGameReview key={id} {...props} />
}

/** Asks the server whether a review can run. Never mounted while AI review is paused. */
function LiveGameReview(props: GameReviewProps): JSX.Element {
  const [refreshKey, setRefreshKey] = useState(0)
  const availability = useAiStatus({ fetch: props.statusDeps?.fetch, refreshKey })
  return <GameReviewScreen {...props} availability={availability} onRecheck={() => setRefreshKey(key => key + 1)} />
}

interface GameReviewScreenProps extends GameReviewProps {
  /** Null while AI review is paused: stored reviews are shown and nothing can be started. */
  availability: AiAvailability | null
  onRecheck?: () => void
}

function GameReviewScreen(props: GameReviewScreenProps): JSX.Element {
  const { id = '' } = useParams<{ id: string }>()
  const isDesktop = useIsDesktop()
  const { availability, onRecheck } = props
  const paused = availability === null
  const status = availability?.state === 'ready' ? availability.status : null
  const makeDeps = props.runDeps ?? defaultRunDeps
  const deps = useMemo(() => (status === null ? null : makeDeps(status)), [status, makeDeps])
  // Without a ready status the preview still reads the game (for staleness and evidence), with a placeholder status.
  const previewDeps = useMemo(() => deps ?? makeDeps(LOCAL_PREVIEW_STATUS), [deps, makeDeps])

  const game = useLiveQuery(async () => (await db.matchLogs.get(id)) ?? null, [id])
  const reviews = useGameReviews(id)

  const [consented, setConsented] = useState(() => hasCurrentConsent())
  const [sheetOpen, setSheetOpen] = useState(false)
  const [tier, setTier] = useState<ReviewTier>('quick')
  const [savedAfterCancel, setSavedAfterCancel] = useState(false)
  const [cancelledAfterPaid, setCancelledAfterPaid] = useState(false)
  const [finishedId, setFinishedId] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [loadedPreview, setPreview] = useState<{ gameId: string; tier: ReviewTier; deps: RunDeps; result: ReviewPreview } | null>(null)
  const [run, setRun] = useState<RunState>(IDLE)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [showOlder, setShowOlder] = useState(false)
  const runningRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)

  const hasLog = game !== undefined && game !== null && Boolean(game.gameLog)
  const activeTier: ReviewTier = tier === 'deep' && status?.tiers.deep ? 'deep' : 'quick'
  // Staleness and evidence only need the game, so the last preview of this game serves them while another depth loads.
  const preview: ReviewPreview | null = hasLog && loadedPreview?.gameId === id ? loadedPreview.result : null
  // The panel and the "already reviewed" check need the key of the chosen depth.
  // Tied to the status it was built with: after a status change the old key must not show "Nothing to pay" wrongly.
  const tierPreview: ReviewPreview | null = loadedPreview?.tier === activeTier && loadedPreview.deps === previewDeps ? preview : null
  const events = useMemo(() => (preview !== null && preview.ok ? new Map(preview.events.map(event => [event.id, event])) : NO_EVENTS), [preview])
  const hasUnsaved = failure?.unsaved != null
  // The local read of the game gives a stored review its evidence and staleness. It sends nothing.
  // While paused there is nothing else to read it for.
  const needsPreview = hasLog && (!paused || (reviews?.length ?? 0) > 0)

  useEffect(() => {
    if (!needsPreview) return
    let current = true
    void previewReview({ gameId: id, tier: activeTier }, previewDeps).then(result => {
      if (current) setPreview({ gameId: id, tier: activeTier, deps: previewDeps, result })
    })
    return () => {
      current = false
    }
  }, [id, game, previewDeps, activeTier, needsPreview])

  // Leaving the screen cancels a review that is still running, as the tile says.
  useEffect(
    () => () => {
      abortRef.current?.abort()
    },
    [],
  )

  // A withdrawal in another tab shows here when this one is used again.
  useEffect(() => {
    const reread = (): void => setConsented(hasCurrentConsent())
    window.addEventListener('storage', reread)
    window.addEventListener('focus', reread)
    document.addEventListener('visibilitychange', reread)
    return () => {
      window.removeEventListener('storage', reread)
      window.removeEventListener('focus', reread)
      document.removeEventListener('visibilitychange', reread)
    }
  }, [])

  // A paid review that is not saved yet is lost when the tab closes.
  useEffect(() => {
    if (!hasUnsaved) return
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasUnsaved])

  const contentKey = preview !== null && preview.ok ? preview.contentKey : null
  const list = reviews ?? []
  // The runner's own key, looked up in the live list; meaningless without a ready status (placeholder keys).
  const existing = status !== null && tierPreview !== null && tierPreview.ok ? list.find(review => review.inputHash === tierPreview.inputKey) : undefined
  // The review that matches the current input comes first, then the newest.
  const primary = existing ?? list[0]
  const primaryStale = primary !== undefined && contentKey !== null && isStale(primary, contentKey)

  function staleFor(review: AiReview): boolean {
    return contentKey !== null && isStale(review, contentKey)
  }

  function eventsStatusFor(review: AiReview): EventsStatus {
    if (!hasLog) return 'unreadable'
    if (preview === null) return 'loading'
    if (!preview.ok) return 'unreadable'
    return isStale(review, preview.contentKey) ? 'stale' : 'ready'
  }

  function eventsFor(review: AiReview): Map<string, LogEvent> {
    return eventsStatusFor(review) === 'ready' ? events : NO_EVENTS
  }

  async function startRun(chosen: ReviewTier): Promise<void> {
    if (deps === null || runningRef.current) return
    runningRef.current = true
    const controller = new AbortController()
    abortRef.current = controller
    setFailure(null)
    setSavedAfterCancel(false)
    setCancelledAfterPaid(false)
    setFinishedId(null)
    setAnnouncement('The review has started.')
    setRun({ phase: 'running', stage: 'preparing', turn: 0, maxTurns: 0, requests: [] })
    const onProgress = (progress: RunProgress): void =>
      setRun(prev => {
        if (prev.phase !== 'running') return prev
        if (progress.phase === 'waiting') return { ...prev, stage: 'waiting', turn: prev.turn + 1, maxTurns: progress.maxRounds + 1 }
        if (progress.phase === 'tools') return { ...prev, stage: 'tools', requests: [...prev.requests, ...progress.names.map(toolLabel)] }
        return { ...prev, stage: progress.phase }
      })
    try {
      const outcome = await runGameReview({ gameId: id, tier: chosen, signal: controller.signal, onProgress }, deps)
      setFinishedId(outcome.review.id)
      setAnnouncement(outcome.reused ? 'A review of this exact game was already saved and is shown.' : 'The review is ready.')
      if (outcome.savedAfterCancel) setSavedAfterCancel(true)
      if (outcome.statusMismatch) onRecheck?.()
    } catch (error) {
      const reason: RunFailure = error instanceof ReviewRunError ? error.reason : 'unavailable'
      if (reason === 'cancelled') {
        setAnnouncement('The review was cancelled.')
        // A cancel after a paid step is not an error, but the user is told plainly that those steps were charged.
        if (error instanceof ReviewRunError && error.earlierTurnsPaid) setCancelledAfterPaid(true)
      } else {
        if (reason === 'no_consent') setConsented(false)
        setAnnouncement('The review did not finish.')
        setFailure({
          reason,
          retryable: error instanceof ReviewRunError && error.retryable,
          unsaved: error instanceof ReviewRunError ? error.unsaved : null,
          earlierTurnsPaid: error instanceof ReviewRunError && error.earlierTurnsPaid,
          tier: chosen,
          at: new Date().toISOString(),
        })
      }
    } finally {
      runningRef.current = false
      abortRef.current = null
      setRun(IDLE)
    }
  }

  async function saveAgain(unsaved: UnsavedReview): Promise<void> {
    try {
      const outcome = await saveUnsavedReview(unsaved)
      setFailure(null)
      setFinishedId(outcome.review.id)
      setAnnouncement('The review was saved.')
      if (outcome.statusMismatch) onRecheck?.()
    } catch {
      toast.error('Could not save the review')
    }
  }

  function accept(): void {
    giveConsent(new Date().toISOString())
    const stored = hasCurrentConsent()
    setConsented(stored)
    setSheetOpen(false)
    if (!stored) toast.error('Could not save your choice on this device')
  }

  const header = (
    <header className="grid min-w-0 gap-0.5">
      <Link to="/history" className="flex min-h-10 items-center text-sm text-muted-foreground underline-offset-4 hover:underline">
        History
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight break-words">
        {game ? `${game.myDeck} vs ${game.opponentDeck}` : 'Review a game'}
      </h1>
      {game && (
        <p className="text-sm text-muted-foreground">
          {`${dayText(game.sessionDate)}${game.gameNumber ? ` · Game ${game.gameNumber}` : ''} · Recorded result: ${RESULT_TEXT[game.result]}`}
        </p>
      )}
    </header>
  )

  if (game === undefined) {
    return <div className="mx-auto grid max-w-[430px] gap-4 p-4 md:max-w-6xl md:p-8">{header}<p className="text-sm text-muted-foreground">Loading…</p></div>
  }
  if (game === null) {
    return (
      <div className="mx-auto grid max-w-[430px] gap-4 p-4 md:max-w-6xl md:p-8">
        {header}
        <BentoGrid>
          <BentoTile size="2x1" title="Game not found">
            <p className="text-sm">This game is not on this device. It may have been deleted.</p>
            <Link to="/history" className={LINK_CLASS}>
              Back to History
            </Link>
          </BentoTile>
        </BentoGrid>
      </div>
    )
  }

  const controls: JSX.Element[] = []
  const running = run.phase === 'running'
  // Try again needs a ready status: without one, startRun would do nothing.
  const retryOffered = deps !== null && failure !== null && failure.unsaved === null && (failure.retryable || RETRY_REASONS.has(failure.reason))

  if (savedAfterCancel) {
    controls.push(
      <BentoTile key="saved-after-cancel" size="2x1" tone="muted">
        <p role="status" className="text-sm">
          The review had already finished when you cancelled, so it was saved. It was charged.
        </p>
      </BentoTile>,
    )
  }

  if (cancelledAfterPaid && !running) {
    controls.push(
      <BentoTile key="cancelled-paid" size="2x1" tone="muted">
        <p role="status" className="text-sm">{CANCELLED_AFTER_PAID_TEXT}</p>
      </BentoTile>,
    )
  }

  if (availability === null) {
    controls.push(
      <BentoTile key="paused" size="2x1" title="AI review">
        <p role="status" className="text-sm">
          {PAUSED_TEXT}
        </p>
      </BentoTile>,
    )
  } else if (!hasLog) {
    controls.push(
      <BentoTile key="nolog" size="2x1" title="No imported log">
        <p className="text-sm">This game has no imported log. Reviews need a PTCG Live log.</p>
        <Link to="/import-log" className={LINK_CLASS}>
          Import game log
        </Link>
      </BentoTile>,
    )
  } else if (running) {
    // First, whatever the availability says now: a run in flight must always show its progress and Cancel.
    controls.push(
      <BentoTile key="progress" size="2x2" title="Reviewing this game">
        <p role="status" aria-live="polite" className="text-lg font-semibold tabular-nums">
          {run.turn === 0 ? 'Preparing the game' : run.stage === 'saving' ? 'Saving the review' : `Turn ${run.turn} of ${run.maxTurns}`}
        </p>
        {run.requests.length > 0 && (
          <ul aria-label="Data requests" className="mt-2 grid gap-1 text-sm">
            {run.requests.map((label, index) => (
              <li key={index} className="break-words">
                {label}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          Leaving this screen cancels the review. Nothing is saved unless it finishes, but steps already made may be charged.
        </p>
        <Button variant="outline" className="mt-auto h-auto min-h-11 w-full" onClick={() => abortRef.current?.abort()}>
          Cancel
        </Button>
      </BentoTile>,
    )
  } else {
    if (failure !== null) {
      const title = failure.unsaved
        ? 'The review finished but was not saved'
        : failedBeforeAnyStep(failure.reason, failure.earlierTurnsPaid)
          ? 'The review did not start'
          : 'The review did not finish'
      controls.push(
        <BentoTile key="failure" size="2x1" tone="loss" title={title}>
          <p role="alert" className="text-sm">{failureText(failure.reason, failure.earlierTurnsPaid)}</p>
          {failure.unsaved !== null ? (
            <>
              <p className="mt-1 text-xs text-muted-foreground">
                Saving again sends nothing and costs nothing. Leaving this screen loses this review.
              </p>
              <Button className="mt-2 h-auto min-h-11 self-start" onClick={() => void saveAgain(failure.unsaved as UnsavedReview)}>
                Save again
              </Button>
            </>
          ) : (
            <>
              {SIGN_IN_REASONS.has(failure.reason) && <SignInButton />}
              {SETTINGS_REASONS.has(failure.reason) && (
                <Link to="/settings" className={LINK_CLASS}>
                  Open Settings
                </Link>
              )}
              {retryOffered && (
                <>
                  <p id="retry-note" className="mt-1 text-xs text-muted-foreground">Trying again starts a new paid review.</p>
                  <Button aria-describedby="retry-note" className="mt-1 h-auto min-h-11 self-start" onClick={() => void startRun(failure.tier)}>
                    Try again
                  </Button>
                </>
              )}
              <Button variant="outline" className="mt-2 h-auto min-h-10 self-start" onClick={() => setFailure(null)}>
                Dismiss
              </Button>
            </>
          )}
        </BentoTile>,
      )
    }
    if (availability.state !== 'ready') {
      controls.push(
        <BentoTile key="availability" size="2x1" title="AI review">
          <p role="status" className="text-sm">
            {AVAILABILITY_TEXT[availability.state]}
          </p>
          {AVAILABILITY_HELP[availability.state] !== undefined && (
            <p className="mt-1 text-xs text-muted-foreground">{AVAILABILITY_HELP[availability.state]}</p>
          )}
          {availability.state === 'sign_in_required' && <SignInButton />}
          {(availability.state === 'access_unchecked' || availability.state === 'unavailable') && (
            <Button variant="outline" className="mt-2 h-auto min-h-10 self-start" onClick={onRecheck}>
              Check again
            </Button>
          )}
        </BentoTile>,
      )
    } else if (!consented) {
      controls.push(
        <BentoTile key="consent" size="2x1" title="Turn on AI review" onClick={() => setSheetOpen(true)}>
          <span className="text-sm text-muted-foreground">See what is sent and agree. No game data is sent until you start a review.</span>
        </BentoTile>,
      )
    } else if (failure === null) {
      if (tierPreview === null) {
        controls.push(
          <BentoTile key="reading" size="2x1" title="What will be sent">
            <p className="text-sm text-muted-foreground">Reading the log…</p>
          </BentoTile>,
        )
      } else if (!tierPreview.ok) {
        controls.push(
          <BentoTile key="blocked" size="2x1" title="What will be sent">
            {/* A preview sends nothing, so no charge sentence can apply. */}
            <p className="text-sm">{describeRunFailure(tierPreview.reason)}</p>
            {SETTINGS_REASONS.has(tierPreview.reason) && (
              <Link to="/settings" className={LINK_CLASS}>
                Open Settings
              </Link>
            )}
          </BentoTile>,
        )
      } else {
        const { stats } = tierPreview
        const again = list.length > 0
        controls.push(
          <BentoTile key="panel" size="2x2" title="What will be sent">
            <p className="text-sm">
              {`${plural(stats.lines, 'log line', 'log lines')}, ${stats.inferred} read as inferred, ${stats.unknown} unread (sent as placeholders), ${stats.removed} removed to protect names`}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              The anonymized log, your deck list and the game's own facts go to the reviewer. The reviewer may also ask for your match records, testing plans, deck versions and meta data.
            </p>
            <div role="group" aria-label="Review depth" className="mt-3 flex gap-2">
              <button
                type="button"
                aria-pressed={activeTier === 'quick'}
                onClick={() => setTier('quick')}
                className={`min-h-10 flex-1 rounded-lg border px-2 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${activeTier === 'quick' ? 'border-transparent bg-primary text-primary-foreground' : 'border-border bg-background'}`}
              >
                Quick
              </button>
              {status?.tiers.deep && (
                <button
                  type="button"
                  aria-pressed={activeTier === 'deep'}
                  onClick={() => setTier('deep')}
                  className={`min-h-10 flex-1 rounded-lg border px-2 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${activeTier === 'deep' ? 'border-transparent bg-primary text-primary-foreground' : 'border-border bg-background'}`}
                >
                  Deep
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{activeTier === 'deep' ? 'Slower and more thorough.' : 'Faster and cheaper.'}</p>
            {existing !== undefined ? (
              <p className="mt-3 text-sm font-medium">You already have this review, shown below. Nothing to pay.</p>
            ) : (
              <>
                <p className="mt-3 text-xs text-muted-foreground">{PAID_NOTE}</p>
                <Button className="mt-2 h-auto min-h-12 w-full flex-col gap-0 py-2 text-base" onClick={() => void startRun(activeTier)}>
                  <span>{again ? 'Review again' : 'Review this game'}</span>
                  <span className="text-xs font-normal opacity-80">Starts a paid review</span>
                </Button>
              </>
            )}
          </BentoTile>,
        )
      }
    }
  }

  if (hasLog && primaryStale) {
    controls.unshift(
      <BentoTile key="stale" size="2x1" tone="muted" title="This game changed after the review">
        <p className="text-sm text-muted-foreground">The review below was written for an earlier version of this game. Its evidence may no longer match.</p>
      </BentoTile>,
    )
  }

  const reviewTiles: JSX.Element[] = []
  if (primary !== undefined) {
    reviewTiles.push(
      <ReviewView
        key={primary.id}
        review={primary}
        events={eventsFor(primary)}
        eventsStatus={eventsStatusFor(primary)}
        stale={staleFor(primary)}
        focusOnMount={finishedId === primary.id}
      />,
    )
  }
  if (failure?.unsaved) {
    const draft: AiReview = { ...failure.unsaved.draft, id: 'unsaved', feedback: {}, createdAt: failure.at, updatedAt: failure.at }
    reviewTiles.unshift(
      <ReviewView key="unsaved" review={draft} events={eventsFor(draft)} eventsStatus={eventsStatusFor(draft)} stale={staleFor(draft)} readOnly />,
    )
  }
  const older = list.filter(review => review !== primary)
  if (older.length > 0) {
    reviewTiles.push(
      <BentoTile key="older" size="2x1" title="Older reviews">
        <Button variant="outline" className="h-auto min-h-10 self-start" aria-expanded={showOlder} onClick={() => setShowOlder(open => !open)}>
          {showOlder ? 'Hide older reviews' : `Show older reviews (${older.length})`}
        </Button>
      </BentoTile>,
    )
    if (showOlder) {
      for (const review of older) {
        reviewTiles.push(
          <BentoTile key={`${review.id}-head`} size="2x1" tone="muted">
            <p className="text-sm font-medium">{`Review from ${dayText(review.createdAt)}`}</p>
          </BentoTile>,
          <ReviewView
            key={review.id}
            review={review}
            events={eventsFor(review)}
            eventsStatus={eventsStatusFor(review)}
            stale={staleFor(review)}
          />,
        )
      }
    }
  }

  return (
    <div className="mx-auto grid max-w-[430px] gap-4 p-4 md:max-w-6xl md:gap-6 md:p-8">
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {header}
      {isDesktop ? (
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start gap-6">
          <BentoGrid label="Review controls">{controls}</BentoGrid>
          <BentoGrid label="Review">{reviewTiles}</BentoGrid>
        </div>
      ) : (
        <BentoGrid label="Review">
          {controls}
          {reviewTiles}
        </BentoGrid>
      )}
      <ConsentSheet open={sheetOpen} onAccept={accept} onClose={() => setSheetOpen(false)} />
    </div>
  )
}
