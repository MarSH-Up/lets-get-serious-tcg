import type { TestingPlan } from '@/types'

export interface PlanAnalysisProps {
  /** The plan to analyse. The component reads its own series and baseline data. */
  plan: TestingPlan
}

/** The plan's Analysis tab. Placeholder until the analysis task replaces this body; keep the props. */
export function PlanAnalysis({ plan }: PlanAnalysisProps) {
  return (
    <p data-plan-id={plan.id} className="rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground">
      Analysis coming in this release
    </p>
  )
}
