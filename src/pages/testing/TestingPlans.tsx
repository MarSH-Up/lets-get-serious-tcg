import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BarChart3, FlaskConical, Plus, Upload } from 'lucide-react'
import { BentoGrid, BentoTile } from '@/components/bento'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { PlanImportDialog } from '@/components/testing/PlanImportDialog'
import { SegmentedResultBar } from '@/components/testing/SegmentedResultBar'
import { useArchetypes } from '@/hooks/useArchetypes'
import { META_PATHS } from '@/meta/paths'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { usePlanSeries, useTestingPlans } from '@/hooks/useTestingPlans'
import { planProgress, type PlanProgress } from '@/stats/planStats'
import { matchWinRate } from '@/stats/matchStats'
import { formatWinRate } from '@/utils/wilson'
import { cn } from '@/lib/utils'
import type { Archetype, PlanStatus, TestingPlan } from '@/types'

const SECTIONS: Array<{ status: PlanStatus; title: string }> = [
  { status: 'active', title: 'Active' },
  { status: 'completed', title: 'Completed' },
  { status: 'archived', title: 'Archived' },
]

type GetArchetype = (id: string | undefined) => Archetype | undefined

function percent(ratio: number): number {
  return Math.round(ratio * 100)
}

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      <span className="font-mono text-sm font-semibold tabular-nums">{children}</span>
    </span>
  )
}

function TargetRow({ progress, getArchetype }: { progress: PlanProgress['targets'][number]; getArchetype: GetArchetype }) {
  const { target, record, counted, completed } = progress
  const archetype = getArchetype(target.archetypeId)
  // The live catalog name, as on the plan detail; the stored name only when the archetype is gone.
  const name = archetype?.name ?? target.archetypeName
  return (
    <span className="flex flex-col gap-1">
      <span className="flex items-center gap-2 text-xs">
        <ArchetypeSprite icons={archetype?.icons ?? []} name={name} size={18} />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <span className="font-mono tabular-nums text-muted-foreground">{counted} of {target.targetMatches}</span>
      </span>
      <SegmentedResultBar
        wins={record.wins}
        losses={record.losses}
        ties={record.ties}
        total={target.targetMatches}
        label={`${name}: ${completed} of ${target.targetMatches} matches`}
      />
    </span>
  )
}

/** Inline-only markup, so it is valid inside a link. */
function PlanCardBody({ plan, getArchetype, hero }: { plan: TestingPlan; getArchetype: GetArchetype; hero: boolean }) {
  const { series } = usePlanSeries(plan.id)
  const progress = planProgress(plan, series)
  const { overall } = progress
  const rate = matchWinRate(overall)
  const pct = percent(progress.ratio)

  return (
    <span className="flex min-w-0 flex-1 flex-col gap-3">
      <span className="flex flex-col gap-0.5">
        <span className="truncate text-xs font-medium text-muted-foreground">{`${plan.deckName} · ${plan.versionLabel}`}</span>
        <span className={cn('line-clamp-2 text-sm text-foreground', hero && 'text-base')}>{plan.hypothesis}</span>
      </span>

      <span className="flex flex-col gap-1.5">
        <span className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-2xl font-semibold leading-none tabular-nums">{progress.countedTotal}/{progress.targetTotal}</span>
          <span className="font-mono text-sm tabular-nums text-muted-foreground">{pct}%</span>
        </span>
        <span
          role="progressbar"
          aria-label="Plan progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <span className="block h-full bg-primary" style={{ width: `${pct}%` }} />
        </span>
        <span className="text-xs text-muted-foreground">
          {progress.targetTotal > 0 && progress.pending === 0 ? 'Target reached' : `${progress.pending} pending`}
        </span>
      </span>

      <span className="grid grid-cols-2 gap-2">
        <Figure label="W-L-T">{`${overall.wins}-${overall.losses}-${overall.ties}`}</Figure>
        <Figure label="Win rate">{rate ? formatWinRate(rate) : 'No data'}</Figure>
      </span>

      {progress.targets.length > 0 && (
        <span className="flex flex-col gap-2">
          {progress.targets.map(t => <TargetRow key={t.target.archetypeId} progress={t} getArchetype={getArchetype} />)}
        </span>
      )}
    </span>
  )
}

function MobilePlanTile({ plan, hero, getArchetype }: { plan: TestingPlan; hero: boolean; getArchetype: GetArchetype }) {
  return (
    <BentoTile
      size={hero ? '2x2' : '2x1'}
      to={`/testing/${plan.id}`}
      title={plan.name}
      tone={plan.status === 'archived' ? 'muted' : 'default'}
    >
      <PlanCardBody plan={plan} getArchetype={getArchetype} hero={hero} />
    </BentoTile>
  )
}

function DesktopPlanCard({ plan, getArchetype }: { plan: TestingPlan; getArchetype: GetArchetype }) {
  return (
    <Link
      to={`/testing/${plan.id}`}
      aria-label={plan.name}
      className={cn(
        'flex min-w-0 flex-col gap-3 rounded-xl border border-border p-4 no-underline text-card-foreground shadow-(--lgs-shadow1) transition-colors hover:bg-muted/50',
        plan.status === 'archived' ? 'bg-muted' : 'bg-card',
      )}
    >
      <span className="text-sm font-semibold tracking-tight">{plan.name}</span>
      <PlanCardBody plan={plan} getArchetype={getArchetype} hero={false} />
    </Link>
  )
}

function Section({ title, plans, desktop, heroId, getArchetype }: {
  title: string
  plans: TestingPlan[]
  desktop: boolean
  heroId: string | undefined
  getArchetype: GetArchetype
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="px-1 text-sm font-semibold text-muted-foreground">
        {title} <span className="font-mono text-xs">{plans.length}</span>
      </h2>
      {desktop ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {plans.map(p => <DesktopPlanCard key={p.id} plan={p} getArchetype={getArchetype} />)}
        </div>
      ) : (
        <BentoGrid>
          {plans.map(p => <MobilePlanTile key={p.id} plan={p} hero={p.id === heroId} getArchetype={getArchetype} />)}
        </BentoGrid>
      )}
    </section>
  )
}

function EmptyState({ desktop }: { desktop: boolean }) {
  const copy = 'Define a hypothesis for a deck version, set how many matches you want against each archetype, and track the results here.'
  if (desktop) {
    return (
      <div className="flex max-w-md flex-col items-start gap-3 rounded-xl border border-border bg-card p-6">
        <h2 className="text-base font-semibold">No testing plans yet</h2>
        <p className="text-sm text-muted-foreground">{copy}</p>
        <Link to="/testing/new" className="inline-flex h-11 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground no-underline">
          Create your first plan
        </Link>
      </div>
    )
  }
  return (
    <BentoGrid>
      <BentoTile size="2x2" icon={<FlaskConical />} title="No testing plans yet">
        <p className="mt-1 text-sm text-muted-foreground">{copy}</p>
      </BentoTile>
      <BentoTile size="2x1" to="/testing/new" tone="ink" icon={<Plus />} title="Create your first plan" />
    </BentoGrid>
  )
}

export default function TestingPlans() {
  const desktop = useIsDesktop()
  const { plans, loading } = useTestingPlans()
  const { getArchetype } = useArchetypes()
  const heroId = plans.find(p => p.status === 'active')?.id
  const [importOpen, setImportOpen] = useState(false)

  return (
    <div className={cn('min-h-svh bg-background', desktop ? 'mx-auto max-w-6xl px-8 py-6' : 'px-4 pb-6')}>
      <header className={cn('flex flex-wrap items-center justify-between gap-3', desktop ? 'pb-5' : 'pt-2.5 pb-3')}>
        <h1 className="text-xl font-semibold tracking-tight">Testing Lab</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex h-11 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm font-medium"
          >
            <Upload aria-hidden className="size-4" />
            Import template
          </button>
          <Link
            to={META_PATHS.metaPlan}
            className="inline-flex h-11 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground no-underline"
          >
            <BarChart3 aria-hidden className="size-4" />
            From meta
          </Link>
          <Link
            to="/testing/new"
            className="inline-flex h-11 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground no-underline"
          >
            <Plus aria-hidden className="size-4" />
            New plan
          </Link>
        </div>
      </header>
      <PlanImportDialog open={importOpen} onOpenChange={setImportOpen} />

      {loading ? (
        <p className="py-8 text-center text-sm text-muted-foreground" aria-label="Loading plans">Loading...</p>
      ) : plans.length === 0 ? (
        <EmptyState desktop={desktop} />
      ) : (
        <div className="flex flex-col gap-5">
          {SECTIONS.map(({ status, title }) => {
            const inSection = plans.filter(p => p.status === status)
            if (inSection.length === 0) return null
            return <Section key={status} title={title} plans={inSection} desktop={desktop} heroId={heroId} getArchetype={getArchetype} />
          })}
        </div>
      )}
    </div>
  )
}
