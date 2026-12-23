import { useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { toast } from 'sonner'
import { PRIMARY_CAUSES } from '@/constants/enums'
import { db } from '@/db/database'
import { updatePlan } from '@/db/testingPlanRepo'
import { useArchetypes } from '@/hooks/useArchetypes'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { usePlanSeries } from '@/hooks/useTestingPlans'
import { planAnalysis, planProgress, type BaselineFilter, type PlanAnalysis as Analysis } from '@/stats/planStats'
import { matchWinRate, needsAttentionText, tieRate, type MatchRecord } from '@/stats/matchStats'
import { groupIntoSeries, type MatchSeries } from '@/utils/series'
import { formatPct, formatWinRate, type WinRateEstimate } from '@/utils/wilson'
import { cn } from '@/lib/utils'
import { BentoGrid, BentoTile, type BentoSize } from '@/components/bento'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { HypothesisVerdict } from '@/components/HypothesisVerdict'
import { Textarea } from '@/components/ui/textarea'
import type { HypothesisVerdict as Verdict, TestingPlan } from '@/types'

export interface PlanAnalysisProps {
  /** The plan to analyse. The component reads its own series and baseline data. */
  plan: TestingPlan
}

/** Same threshold as `small` in winRate: below ten matches a rate is a headline, not a finding. */
const SMALL_SAMPLE = 10
const TOP_CAUSES = 3
/** The log form's labels for the loss causes it offers; anything else was typed and is shown as is. */
const CAUSE_LABEL = new Map<string, string>(PRIMARY_CAUSES.map(c => [c.value, c.label]))
const TOUCH = { minHeight: 40 }
const FORMATS: { value: BaselineFilter['format']; label: string }[] = [
  { value: undefined, label: 'All' },
  { value: 'bo1', label: 'BO1' },
  { value: 'bo3', label: 'BO3' },
]

function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`
}

function matches(n: number): string {
  return plural(n, 'match', 'matches')
}

function recordLine(r: MatchRecord): string {
  return `${r.wins}-${r.losses}-${r.ties} · ${matches(r.n)}`
}

/** Matches left out of a record's figures, or counted on an assumption; only the non-zero ones. */
function exclusionNotes(r: MatchRecord): string[] {
  return [
    r.notFinalized > 0 && `${matches(r.notFinalized)} not finalized, excluded`,
    r.legacyAssumed > 0 && `${matches(r.legacyAssumed)} counted on a legacy assumption, never verified`,
    needsAttentionText(r),
  ].filter((f): f is string => typeof f === 'string' && f !== '')
}

function versionOf(s: MatchSeries): string | undefined {
  return s.row?.myDeckVersionId ?? s.lead?.myDeckVersionId
}

/**
 * Live series of one deck version (any plan or none), grouped like History.
 * Null when there is no version to read; undefined while loading.
 */
function useVersionSeries(versionId: string | undefined): MatchSeries[] | null | undefined {
  return useLiveQuery(async () => {
    if (!versionId) return null
    const [rows, versionGames] = await Promise.all([
      db.series.where('myDeckVersionId').equals(versionId).toArray(),
      db.matchLogs.where('myDeckVersionId').equals(versionId).toArray(),
    ])
    const seriesIds = Array.from(new Set([...rows.map(r => r.id), ...versionGames.flatMap(g => (g.seriesId ? [g.seriesId] : []))]))
    const [games, allRows] = await Promise.all([
      db.matchLogs.where('seriesId').anyOf(seriesIds).toArray(),
      db.series.bulkGet(seriesIds),
    ])
    // A legacy log never given a seriesId is keyed by its own id.
    const unlinked = versionGames.filter(g => g.seriesId === undefined)
    const known = allRows.filter((r): r is NonNullable<typeof r> => r !== undefined)
    return groupIntoSeries([...games, ...unlinked], known).filter(s => versionOf(s) === versionId)
  }, [versionId])
}

function SmallBadge({ estimate }: { estimate: WinRateEstimate | null }) {
  if (!estimate?.small) return null
  return (
    <span className="inline-flex shrink-0 items-center rounded-full bg-lgs-tie/15 px-2 py-0.5 text-[11px] font-semibold text-lgs-tie">
      small sample
    </span>
  )
}

function RateLine({ estimate }: { estimate: WinRateEstimate | null }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-mono tabular-nums">{estimate ? formatWinRate(estimate) : 'No data'}</span>
      <SmallBadge estimate={estimate} />
    </span>
  )
}

function TieLine({ record }: { record: MatchRecord }) {
  const rate = tieRate(record)
  if (rate === null || record.ties === 0) return null
  return <span>{`Tie rate ${formatPct(rate)} · ${record.ties} of ${matches(record.n)}`}</span>
}

/** One bento tile holding one figure; the inner group names it for screen readers. */
function Figure({ size, label, title, children }: { size: BentoSize; label: string; title?: string; children: ReactNode }) {
  return (
    <BentoTile size={size} className="min-h-0">
      <div role="group" aria-label={label} className="flex min-w-0 flex-1 flex-col gap-1.5 break-words">
        {title && <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>}
        {children}
      </div>
    </BentoTile>
  )
}

function OverallTile({ overall }: { overall: Analysis['overall'] }) {
  return (
    <BentoTile size="2x2">
      <div role="group" aria-label="Overall" className="flex min-w-0 flex-1 flex-col gap-1.5">
        <h3 className="text-sm font-medium text-muted-foreground">Overall match win rate</h3>
        <div className="mt-auto pt-2 font-mono text-5xl font-semibold leading-none tracking-tight tabular-nums">
          {overall.winRate ? formatPct(overall.winRate.rate) : 'No data'}
        </div>
        <div className="flex flex-col gap-1 text-sm text-muted-foreground">
          <span className="font-mono tabular-nums text-foreground">{recordLine(overall.record)}</span>
          {overall.winRate && <RateLine estimate={overall.winRate} />}
          <TieLine record={overall.record} />
        </div>
      </div>
    </BentoTile>
  )
}

function MatchupTile({ name, icons, record, estimate, target }: {
  name: string
  icons: string[]
  record: MatchRecord
  estimate: WinRateEstimate | null
  target?: number
}) {
  return (
    <Figure size="2x1" label={`${name} matchup`}>
      <div className="flex min-w-0 items-center gap-2.5">
        <ArchetypeSprite icons={icons} name={name} size={28} />
        <span className="min-w-0 flex-1 break-words text-sm font-semibold tracking-tight">{name}</span>
        <span className="shrink-0 font-mono text-sm font-semibold tabular-nums">
          {target !== undefined ? `${record.n}/${target}` : matches(record.n)}
        </span>
      </div>
      <div className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
        <span className="font-mono tabular-nums text-foreground">{`${record.wins}-${record.losses}-${record.ties}`}</span>
        <RateLine estimate={estimate} />
        <TieLine record={record} />
      </div>
    </Figure>
  )
}

function SideTile({ label, side }: { label: string; side: { wins: number; games: number } }) {
  return (
    <Figure size="1x1" label={label} title={label}>
      <span className="mt-auto text-base font-semibold leading-snug">
        {side.games === 0 ? 'No data' : `${plural(side.wins, 'win')} of ${plural(side.games, 'game')}`}
      </span>
      <span className="text-xs text-muted-foreground">Per game</span>
    </Figure>
  )
}

function SetupTile({ assessments }: { assessments: Analysis['assessments'] }) {
  return (
    <Figure size="2x1" label="Setup and bricks" title="Setup and bricks">
      {assessments.length === 0 && <span className="text-sm">No data</span>}
      {assessments.map(a => {
        const units = (n: number) => (a.unit === 'series' ? `${n} series` : plural(n, 'game'))
        const bricked = Math.round((a.brickRate ?? 0) * a.n)
        return (
          <div key={a.unit} className="flex flex-col text-sm">
            <span>{`Average setup ${(a.avgSetup ?? 0).toFixed(1)} of 5 · ${units(a.n)}`}</span>
            <span>{`Brick rate ${formatPct(a.brickRate ?? 0)} · ${bricked} of ${units(a.n)}`}</span>
          </div>
        )
      })}
    </Figure>
  )
}

function LossCausesTile({ causes, record }: { causes: Analysis['lossCauses']; record: MatchRecord }) {
  const notWon = record.losses + record.ties
  return (
    <Figure size="2x1" label="Top loss causes" title="Top loss causes">
      {notWon === 0 ? (
        <span className="text-sm">No data</span>
      ) : (
        <>
          <span className="text-xs text-muted-foreground">{`Per match · ${matches(notWon)} not won`}</span>
          {causes.length === 0 && <span className="text-sm">No causes recorded</span>}
          <ul className="flex flex-col gap-1 text-sm">
            {causes.slice(0, TOP_CAUSES).map(c => (
              <li key={c.cause} className="flex min-w-0 justify-between gap-3">
                <span className="min-w-0 break-words">{CAUSE_LABEL.get(c.cause) ?? c.cause}</span>
                <span className="shrink-0 font-mono tabular-nums">{`${c.count} of ${notWon}`}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Figure>
  )
}

function BaselineFilters({ filter, onChange }: { filter: BaselineFilter; onChange: (f: BaselineFilter) => void }) {
  const dateInput = 'w-full min-w-0 rounded-xl border border-border bg-background px-3 text-sm text-foreground'
  return (
    <div className="flex flex-col gap-2">
      <div role="radiogroup" aria-label="Baseline format" className="grid grid-cols-3 gap-2">
        {FORMATS.map(f => (
          <button
            key={f.label}
            type="button"
            role="radio"
            aria-checked={filter.format === f.value}
            onClick={() => onChange({ ...filter, format: f.value })}
            className={cn(
              'rounded-xl border font-mono text-sm font-bold',
              filter.format === f.value ? 'border-foreground bg-muted text-foreground' : 'border-border text-muted-foreground',
            )}
            style={TOUCH}
          >
            {f.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(['from', 'to'] as const).map(key => (
          <label key={key} className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
            {key === 'from' ? 'From' : 'To'}
            <input
              type="date"
              value={filter[key] ?? ''}
              onChange={e => onChange({ ...filter, [key]: e.target.value || undefined })}
              className={dateInput}
              style={TOUCH}
            />
          </label>
        ))}
      </div>
    </div>
  )
}

function BaselineRow({ label, title, record, estimate }: { label: string; title: string; record: MatchRecord; estimate: WinRateEstimate | null }) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-col text-sm">
      <span className="font-medium">{title}</span>
      <span className="font-mono text-xs tabular-nums text-muted-foreground">{recordLine(record)}</span>
      <span className="text-xs text-muted-foreground"><RateLine estimate={estimate} /></span>
    </div>
  )
}

function BaselineTile({ plan, analysis, filter, onFilter, nameOf }: {
  plan: TestingPlan
  analysis: Analysis
  filter: BaselineFilter
  onFilter: (f: BaselineFilter) => void
  nameOf: (archetypeId: string) => string
}) {
  const { baseline } = analysis
  if (!plan.baselineVersionId || baseline === null) {
    return (
      <Figure size="2x1" label="Baseline" title="Baseline">
        <span className="text-sm">No baseline set</span>
      </Figure>
    )
  }
  return (
    <Figure size="2x1" label="Baseline" title={`Baseline · ${plan.baselineVersionLabel ?? 'previous version'}`}>
      <BaselineFilters filter={filter} onChange={onFilter} />
      {baseline.overallAll.record.n === 0 && <span className="text-sm">No baseline data</span>}
      {exclusionNotes(baseline.overallAll.record).map(note => (
        <span key={note} className="text-xs text-muted-foreground">{`Baseline: ${note}`}</span>
      ))}
      <BaselineRow label="This version on targets" title="This version on the plan's targets"
        record={analysis.onTargets.record} estimate={analysis.onTargets.winRate} />
      <BaselineRow label="Baseline on targets" title="Baseline on the plan's targets"
        record={baseline.overallOnTargets.record} estimate={baseline.overallOnTargets.winRate} />
      <BaselineRow label="Baseline all matchups" title="Baseline, all matchups"
        record={baseline.overallAll.record} estimate={baseline.overallAll.winRate} />
      <ul role="group" aria-label="Baseline per matchup" className="flex flex-col gap-2 text-xs text-muted-foreground">
        {baseline.perTarget.map(t => {
          const here = analysis.matchups.find(m => m.target.archetypeId === t.archetypeId)
          return (
            <li key={t.archetypeId} className="flex min-w-0 flex-col">
              <span className="text-sm font-medium text-foreground">{nameOf(t.archetypeId)}</span>
              <span>Baseline {`${t.record.wins}-${t.record.losses}-${t.record.ties}`} · <RateInline estimate={t.winRate} /></span>
              {here && (
                <span>This version {`${here.record.wins}-${here.record.losses}-${here.record.ties}`} · <RateInline estimate={here.winRate} /></span>
              )}
            </li>
          )
        })}
      </ul>
    </Figure>
  )
}

function RateInline({ estimate }: { estimate: WinRateEstimate | null }) {
  return <span className="font-mono tabular-nums">{estimate ? formatWinRate(estimate) : 'No data'}</span>
}

function AdjustedTile({ adjusted, nameOf }: { adjusted: NonNullable<Analysis['baseline']>['adjusted']; nameOf: (id: string) => string }) {
  // planStats leaves both rates null below 50% covered weight.
  return (
    <Figure size="2x1" label="Matchup-adjusted comparison" title="Matchup-adjusted comparison">
      {adjusted.plan !== null && adjusted.baseline !== null ? (
        <>
          <span className="text-sm font-semibold">{`This version ${formatPct(adjusted.plan)} · baseline ${formatPct(adjusted.baseline)}`}</span>
          <span className="text-xs text-muted-foreground">{`Covers ${formatPct(adjusted.coveredWeight)} of the plan, weighted by its targets`}</span>
        </>
      ) : (
        <span className="text-sm">
          {`Shown when matchups with at least 3 matches on both sides cover 50% of the plan (now ${formatPct(adjusted.coveredWeight)})`}
        </span>
      )}
      <span className="text-xs text-muted-foreground">Descriptive (historical, not causal), no interval</span>
      {adjusted.missing.length > 0 && (
        <span className="text-xs text-muted-foreground">
          {`Without enough data: ${adjusted.missing.map(m => `${nameOf(m.archetypeId)} (${m.planN} here, ${m.baselineN} baseline)`).join(', ')}`}
        </span>
      )}
    </Figure>
  )
}

/** Free-text verdict notes and conclusions, saved together on the plan. */
function VerdictNotes({ plan }: { plan: TestingPlan }) {
  const [notes, setNotes] = useState(plan.verdictNotes ?? '')
  const [conclusions, setConclusions] = useState(plan.conclusions ?? '')
  const [saving, setSaving] = useState(false)
  const dirty = notes.trim() !== (plan.verdictNotes ?? '') || conclusions.trim() !== (plan.conclusions ?? '')

  async function save() {
    setSaving(true)
    try {
      await updatePlan(plan.id, { verdictNotes: notes.trim() || undefined, conclusions: conclusions.trim() || undefined })
      toast.success('Plan notes saved')
    } catch {
      toast.error('Could not save the plan notes')
    } finally {
      setSaving(false)
    }
  }

  const field = 'flex min-w-0 flex-col gap-1 text-xs font-medium text-muted-foreground'
  return (
    <div className="mt-3 flex min-w-0 flex-col gap-2">
      <label className={field}>
        Verdict notes
        <Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Why this verdict" className="bg-card text-foreground" />
      </label>
      <label className={field}>
        Conclusions
        <Textarea rows={2} value={conclusions} onChange={e => setConclusions(e.target.value)} placeholder="What to keep or change next" className="bg-card text-foreground" />
      </label>
      <button
        type="button"
        onClick={() => { void save() }}
        disabled={!dirty || saving}
        className="rounded-xl border border-border text-sm font-semibold disabled:opacity-50"
        style={TOUCH}
      >
        Save notes
      </button>
    </div>
  )
}

/**
 * The plan's Analysis tab: every figure with its n and denominator, completion
 * beside evidence, the baseline comparison and the plan's own verdict. Nothing
 * here decides the verdict; only the user sets it, and only on the plan.
 */
export function PlanAnalysis({ plan }: PlanAnalysisProps) {
  const isDesktop = useIsDesktop()
  const { series, loading } = usePlanSeries(plan.id)
  const baselineSeries = useVersionSeries(plan.baselineVersionId)
  const { getArchetype } = useArchetypes()
  const [filter, setFilter] = useState<BaselineFilter>({})

  if (loading || baselineSeries === undefined) {
    return <div aria-busy="true" aria-label="Loading analysis" className="min-h-40" />
  }

  const analysis = planAnalysis(plan, series, baselineSeries, filter)
  const progress = planProgress(plan, series)
  const { record } = analysis.overall
  const nameOf = (id: string) => getArchetype(id)?.name ?? plan.targets.find(t => t.archetypeId === id)?.archetypeName ?? id
  const total = analysis.matchups.length
  const underSample = analysis.matchups.filter(m => m.record.n < SMALL_SAMPLE).length
  const completion = formatPct(progress.ratio)
  const footnotes = [
    ...(progress.retroactive > 0 ? [`${matches(progress.retroactive)} added retroactively, counted`] : []),
    ...exclusionNotes(record),
  ]

  async function setVerdict(verdict: Verdict | undefined) {
    try {
      await updatePlan(plan.id, { verdict })
      toast.success(verdict ? 'Plan verdict saved' : 'Plan verdict cleared')
    } catch {
      toast.error('Could not save the plan verdict')
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <BentoGrid label="Plan analysis" className={cn(isDesktop && 'grid-cols-4')}>
        <OverallTile overall={analysis.overall} />
        <Figure size="1x1" label="Completion" title="Completion">
          <span className="mt-auto font-mono text-[26px] font-semibold leading-none tabular-nums">{completion}</span>
          <span className="text-xs text-muted-foreground">{`${progress.countedTotal}/${progress.targetTotal} target matches`}</span>
        </Figure>
        <Figure size="1x1" label="Evidence" title="Evidence">
          <span className="mt-auto font-mono text-[26px] font-semibold leading-none tabular-nums">{`${underSample} of ${total}`}</span>
          <span className="text-xs text-muted-foreground">{`matchups under ${SMALL_SAMPLE} matches`}</span>
        </Figure>
        <BentoTile size="2x1" tone="muted" className="min-h-0">
          <p className="text-sm">{`Plan ${completion} complete · evidence: ${underSample} of ${total} matchup${total === 1 ? '' : 's'} under ${SMALL_SAMPLE} matches`}</p>
          <p className="mt-1 text-xs text-muted-foreground">Completion is not evidence. The verdict is always yours.</p>
        </BentoTile>
        {analysis.matchups.map(m => (
          <MatchupTile
            key={m.target.archetypeId}
            name={nameOf(m.target.archetypeId)}
            icons={getArchetype(m.target.archetypeId)?.icons ?? []}
            record={m.record}
            estimate={m.winRate}
            target={m.target.targetMatches}
          />
        ))}
        {progress.offPlan.n > 0 && <MatchupTile name="Off-plan" icons={[]} record={progress.offPlan} estimate={matchWinRate(progress.offPlan)} />}
        <SideTile label="Going first" side={analysis.firstSecond.first} />
        <SideTile label="Going second" side={analysis.firstSecond.second} />
        <SetupTile assessments={analysis.assessments} />
        <LossCausesTile causes={analysis.lossCauses} record={record} />
        <BaselineTile plan={plan} analysis={analysis} filter={filter} onFilter={setFilter} nameOf={nameOf} />
        {analysis.baseline && <AdjustedTile adjusted={analysis.baseline.adjusted} nameOf={nameOf} />}
        <BentoTile size="2x1" className="min-h-0">
          <HypothesisVerdict label="Plan verdict" size="touch" hypothesis={plan.hypothesis} verdict={plan.verdict} onChange={setVerdict} />
          <VerdictNotes key={plan.id} plan={plan} />
        </BentoTile>
      </BentoGrid>

      <div className="flex flex-col gap-1 px-1 text-xs text-muted-foreground">
        {footnotes.length > 0 && (
          <ul className="flex flex-col gap-1">
            {footnotes.map(f => <li key={f}>{f}</li>)}
          </ul>
        )}
        <p>Intervals are descriptive and assume independent matches.</p>
      </div>
    </div>
  )
}
