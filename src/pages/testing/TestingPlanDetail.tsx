import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db/database'
import { useArchetypes } from '@/hooks/useArchetypes'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { usePlanSeries } from '@/hooks/useTestingPlans'
import { useActiveSession } from '@/store/useActiveSession'
import { planProgress } from '@/stats/planStats'
import { matchWinRate } from '@/stats/matchStats'
import { formatPct } from '@/utils/wilson'
import { cn } from '@/lib/utils'
import { BentoGrid, BentoTile, StatTile } from '@/components/bento'
import { MatchupProgressRow } from '@/components/testing/MatchupProgressRow'
import { StartPlanSessionSheet } from '@/components/testing/StartPlanSessionSheet'
import { PlanAnalysis } from '@/components/testing/PlanAnalysis'
import { PlanOriginCard } from '@/components/testing/PlanOriginCard'
import { planLogUrl, planSessionIssue, type PlanSessionIssue } from './planSession'
import type { MatchResult, TestingPlan } from '@/types'

type Tab = 'testing' | 'analysis'

interface PendingLog {
  archetypeId: string
  result: MatchResult | null
  bestOf: 1 | 3
  issue: PlanSessionIssue
}

const FORMAT_LABEL: Record<TestingPlan['format'], string> = { bo1: 'BO1', bo3: 'BO3', mixed: 'BO1 or BO3' }
const DELETED_VERSION = 'This version was deleted; logging is closed for this plan'

function AppBar({ title, planId }: { title: string; planId?: string }) {
  const navigate = useNavigate()
  return (
    <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-background px-4 pt-2.5 pb-3">
      <button
        type="button"
        aria-label="Back to Testing Lab"
        onClick={() => navigate('/testing')}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground"
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="m15 18-6-6 6-6" /></svg>
      </button>
      <h1 className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight text-foreground">{title}</h1>
      {planId && (
        <Link to={`/testing/${planId}/edit`} className="flex min-h-10 items-center rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground no-underline">
          Edit
        </Link>
      )}
    </header>
  )
}

function Tabs({ tab, onChange }: { tab: Tab; onChange: (tab: Tab) => void }) {
  const tabs: { id: Tab; label: string }[] = [{ id: 'testing', label: 'Testing' }, { id: 'analysis', label: 'Analysis' }]
  return (
    <div role="tablist" aria-label="Plan views" className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
      {tabs.map(t => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            'rounded-lg text-sm font-medium',
            tab === t.id ? 'bg-card text-foreground shadow-(--lgs-shadow1)' : 'text-muted-foreground',
          )}
          style={{ minHeight: 40 }}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

/** Reason the plan takes no logs at all, whatever the session; null when it does. */
function closedReason(plan: TestingPlan, versionExists: boolean): string | null {
  if (!versionExists) return DELETED_VERSION
  if (plan.status !== 'active') return `This plan is ${plan.status}; logging is closed for this plan`
  return null
}

function TestingView({ plan, versionExists, isDesktop }: { plan: TestingPlan; versionExists: boolean; isDesktop: boolean }) {
  const navigate = useNavigate()
  const { series } = usePlanSeries(plan.id)
  const { getArchetype } = useArchetypes()
  const { activeSession, activeDeck, activeVersion } = useActiveSession()
  const gameCount = useLiveQuery(
    () => (activeSession ? db.matchLogs.where('sessionId').equals(activeSession.id).count() : 0),
    [activeSession?.id],
  ) ?? 0
  const lastLocation = useLiveQuery(async () => (await db.sessions.orderBy('createdAt').last())?.location ?? '', []) ?? ''
  const [pending, setPending] = useState<PendingLog | null>(null)

  const progress = planProgress(plan, series)
  const overallRate = matchWinRate(progress.overall)
  const closed = closedReason(plan, versionExists)
  const bo1 = plan.format !== 'bo3'
  const bo3 = plan.format !== 'bo1'

  function log(archetypeId: string, result: MatchResult | null, bestOf: 1 | 3) {
    const issue = planSessionIssue(plan, activeSession, gameCount, bestOf)
    if (issue === null) {
      navigate(planLogUrl(plan.id, archetypeId, result, bestOf))
      return
    }
    setPending({ archetypeId, result, bestOf, issue })
  }

  const { wins, losses, ties } = progress.overall
  return (
    <>
      <BentoGrid label="Plan progress" className={cn(isDesktop && 'grid-cols-4')}>
        <StatTile
          size="2x2"
          label="Overall progress"
          value={formatPct(progress.ratio)}
          sub={`${progress.countedTotal}/${progress.targetTotal} target matches · ${wins}-${losses}-${ties}`
            + (overallRate ? ` · ${formatPct(overallRate.rate)} win rate` : '')}
        />
        <BentoTile size="2x1">
          <div className="text-xs font-medium text-muted-foreground">{`${plan.deckName} · ${plan.versionLabel}`}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">{FORMAT_LABEL[plan.format]}</div>
          <p className="mt-2 text-sm leading-snug">{plan.hypothesis}</p>
        </BentoTile>
        <PlanOriginCard plan={plan} />
        {closed && (
          <BentoTile size="2x1" tone="muted" className="min-h-0">
            <p className="text-sm">{closed}</p>
          </BentoTile>
        )}
        {progress.targets.map(t => {
          const archetype = getArchetype(t.target.archetypeId)
          return (
            <MatchupProgressRow
              key={t.target.archetypeId}
              name={archetype?.name ?? t.target.archetypeName}
              icons={archetype?.icons ?? []}
              record={t.record}
              winRate={t.winRate}
              target={t.target.targetMatches}
              bo1={bo1}
              bo3={bo3}
              disabled={closed !== null}
              onLog={(result, bestOf) => log(t.target.archetypeId, result, bestOf)}
            />
          )
        })}
        {progress.offPlan.n + progress.offPlan.notFinalized > 0 && (
          <MatchupProgressRow name="Off-plan" icons={[]} record={progress.offPlan} winRate={matchWinRate(progress.offPlan)} />
        )}
      </BentoGrid>

      {pending && (
        <StartPlanSessionSheet
          plan={plan}
          issue={pending.issue}
          activeSession={activeSession}
          activeLabel={activeDeck && activeVersion ? `${activeDeck.name} ${activeVersion.versionLabel}` : undefined}
          bestOf={pending.bestOf}
          defaultLocation={lastLocation}
          onClose={() => setPending(null)}
          onStarted={bestOf => navigate(planLogUrl(plan.id, pending.archetypeId, pending.result, bestOf))}
        />
      )}
    </>
  )
}

/**
 * One testing plan: the Testing view (progress and quick logging per matchup)
 * and the Analysis view. Everything is derived live from the plan's series.
 */
export default function TestingPlanDetail() {
  const { planId } = useParams<{ planId: string }>()
  const isDesktop = useIsDesktop()
  const [tab, setTab] = useState<Tab>('testing')
  const data = useLiveQuery(async () => {
    const plan = planId ? await db.testingPlans.get(planId) : undefined
    if (!plan) return { plan: null, versionExists: false }
    const version = await db.deckVersions.get(plan.deckVersionId)
    return { plan, versionExists: version !== undefined }
  }, [planId])

  if (data === undefined) {
    return <div className="min-h-svh bg-background" aria-busy="true" aria-label="Loading plan" />
  }

  if (data.plan === null) {
    return (
      <div className="min-h-svh bg-background">
        <AppBar title="Testing plan" />
        <p className="px-4 py-6 text-sm text-muted-foreground">Plan not found</p>
      </div>
    )
  }

  const { plan, versionExists } = data
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <AppBar title={plan.name} planId={plan.id} />
      <main className={cn('flex flex-1 flex-col gap-3 px-4 py-4', isDesktop && 'mx-auto w-full max-w-5xl')}>
        <Tabs tab={tab} onChange={setTab} />
        {tab === 'testing'
          ? <TestingView plan={plan} versionExists={versionExists} isDesktop={isDesktop} />
          : <PlanAnalysis plan={plan} />}
      </main>
    </div>
  )
}
