import { Link } from 'react-router-dom'
import { BentoTile } from '@/components/bento'
import { useMetaSnapshot } from '@/meta/snapshotQueries'
import { snapshotHref } from '@/meta/paths'
import { isReadableSnapshot } from '@/meta/snapshotShape'
import type { MetaPlanStrategyKind, MethodologyVersion, TestingPlan } from '@/types'

const STRATEGY_LABEL: Record<MetaPlanStrategyKind, string> = {
  share: 'By meta share',
  matchup_risk: 'By matchup difficulty',
}

const METHODOLOGY_ROWS: Array<{ key: Exclude<keyof MethodologyVersion, 'period'>; label: string }> = [
  { key: 'statsDefinitions', label: 'Statistics' },
  { key: 'aggregationRules', label: 'Aggregation' },
  { key: 'exclusionRules', label: 'Exclusions' },
  { key: 'allocationAlgorithm', label: 'Allocation' },
  { key: 'mappingSet', label: 'Mapping set' },
]

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

/** True when the plan's targets no longer match the allocation the builder proposed (order does not matter). */
function targetsEdited(plan: TestingPlan, allocation: Array<{ archetypeId: string; matches: number }>): boolean {
  if (plan.targets.length !== allocation.length) return true
  const proposed = new Map(allocation.map(a => [a.archetypeId, a.matches]))
  return plan.targets.some(t => proposed.get(t.archetypeId) !== t.targetMatches)
}

/** Where a plan's targets came from; nothing for a manual plan. Everything shown but the snapshot's name and date is stored on the plan. */
export function PlanOriginCard({ plan }: { plan: TestingPlan }) {
  const { origin } = plan
  const stored = useMetaSnapshot(origin.kind === 'meta' ? origin.snapshotId : undefined)
  // A stored row that cannot be read is shown as missing: nothing on it can be trusted.
  const snapshot = stored && !isReadableSnapshot(stored) ? null : stored
  if (origin.kind !== 'meta') return null

  const { params, methodology } = origin
  const deckArchetype = snapshot?.archetypes.find(a => a.archetypeId === params.deckArchetypeId)

  return (
    <BentoTile size="2x1" title="Where these targets came from">
      <div className="mt-1 flex flex-col gap-2 text-sm">
        {snapshot === undefined && <p className="text-muted-foreground">Loading snapshot...</p>}
        {snapshot === null && <p className="font-medium">Snapshot missing (deleted, or not synced to this device yet)</p>}
        {snapshot && (
          <Link
            to={snapshotHref(snapshot.id)}
            className="flex min-h-10 items-center font-medium text-foreground underline underline-offset-2"
          >
            {`From snapshot ${snapshot.name} · saved ${formatDate(snapshot.createdAt)}`}
          </Link>
        )}
        <p className="text-muted-foreground">
          {`${STRATEGY_LABEL[origin.strategy]} · budget ${params.budget} matches`}
          {deckArchetype ? ` · for ${deckArchetype.nameAtTime}` : ''}
        </p>
        {targetsEdited(plan, params.allocation) && <p className="font-medium">Targets edited after allocation</p>}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          {METHODOLOGY_ROWS.map(row => (
            <div key={row.key} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="font-mono tabular-nums">{methodology[row.key]}</dd>
            </div>
          ))}
        </dl>
      </div>
    </BentoTile>
  )
}
