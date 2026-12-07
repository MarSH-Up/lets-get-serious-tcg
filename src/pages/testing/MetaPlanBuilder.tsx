import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { BarChart3 } from 'lucide-react'
import { BentoGrid, BentoTile } from '@/components/bento'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatShare, rateText } from '@/components/meta/format'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { META_PATHS } from '@/meta/paths'
import { useMetaSnapshots } from '@/meta/snapshotQueries'
import { isReadableSnapshot } from '@/meta/snapshotShape'
import { snapshotCellContext } from '@/meta/matrix'
import { STRATEGY_DEFAULTS, metaTargets, originParams, type Candidate, type CandidateStatus, type MetaPlanStrategy } from '@/stats/metaPlan'
import { winRate } from '@/utils/wilson'
import { cn } from '@/lib/utils'
import type { MetaPlanStrategyKind, MetaSnapshot, PlanTarget } from '@/types'
import type { PlanOriginDraft } from '@/db/testingPlanRepo'

/** What the builder hands to the new-plan form through router state. */
export interface MetaPlanDraftState {
  metaDraft: { targets: PlanTarget[]; origin: PlanOriginDraft; snapshotName: string }
}

const STRATEGIES: Array<{ kind: MetaPlanStrategyKind; label: string }> = [
  { kind: 'share', label: 'By meta share' },
  { kind: 'matchup_risk', label: 'By matchup difficulty' },
]
const TOP_N: Array<{ value: number | null; label: string }> = [
  { value: 6, label: '6' },
  { value: 8, label: '8' },
  { value: 12, label: '12' },
  { value: null, label: 'All' },
]
const UNKNOWN: Array<{ value: 'minimum' | 'exclude'; label: string }> = [
  { value: 'minimum', label: 'Give the minimum' },
  { value: 'exclude', label: 'Leave out' },
]
const STATUS_LABEL: Record<CandidateStatus, string> = {
  weighted: 'Weighted',
  unknown_matchup: 'Unknown matchup',
  below_threshold: 'Below threshold',
}

const FIELD_LABEL = 'text-sm font-medium text-muted-foreground'
const SELECT = 'h-11 w-full rounded-lg border border-input bg-card px-2.5 text-base md:text-sm'

function wholeNumber(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '') return null
  const value = Number(trimmed)
  return Number.isInteger(value) && value >= 0 ? value : null
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className={FIELD_LABEL}>{label}</label>
      {children}
    </div>
  )
}

function Chips<T extends string | number | null>({ label, options, value, onChange }: {
  label: string
  options: Array<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className={FIELD_LABEL}>{label}</span>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
        {options.map(o => (
          <button
            key={o.label}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn(
              'min-h-10 min-w-12 flex-1 rounded-lg border px-3 text-sm font-semibold',
              value === o.value ? 'border-foreground bg-muted text-foreground' : 'border-border bg-transparent text-muted-foreground',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function NumberField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <Field label={label}>
      <Input
        type="number"
        inputMode="numeric"
        min={0}
        step={1}
        aria-label={label}
        className="h-11"
        value={value}
        onChange={e => onChange(e.target.value)}
      />
    </Field>
  )
}

function SnapshotTile({ snapshots, snapshot, onPick }: { snapshots: MetaSnapshot[]; snapshot: MetaSnapshot; onPick: (id: string) => void }) {
  return (
    <BentoTile size="2x1" title="Snapshot">
      <div className="mt-2 flex flex-col gap-2">
        <select aria-label="Snapshot" className={SELECT} value={snapshot.id} onChange={e => onPick(e.target.value)}>
          {snapshots.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        {snapshotCellContext(snapshot).provisional && (
          <p className="text-sm font-medium">Provisional: this snapshot includes data that may still change.</p>
        )}
      </div>
    </BentoTile>
  )
}

function candidateCell(c: Candidate): string | null {
  if (c.cell === null) return null
  if (c.cell.rate === null || c.cell.sampleSize === 0) return 'No data'
  return `${c.cell.mirror ? 'Mirror ' : ''}${rateText(c.cell.rate)} · n = ${c.cell.sampleSize}`
}

/** Same rule as the matrix page: the Wilson estimate's `small` flag (n < 10). */
function smallSample(c: Candidate): boolean {
  if (c.status !== 'weighted' || c.cell === null || c.cell.sampleSize === 0) return false
  return winRate(c.cell.aggregate.numerator, c.cell.sampleSize).small
}

function CandidateRow({ c, feasible }: { c: Candidate; feasible: boolean }) {
  const cell = candidateCell(c)
  const share = c.classifiedEntries > 0 ? formatShare(c.entries, c.classifiedEntries) : 'No data'
  return (
    <li className="flex items-start justify-between gap-3 border-b border-border py-2 last:border-b-0">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{c.name}</span>
        <span className="font-mono text-xs tabular-nums text-muted-foreground">{`Share ${share}`}</span>
        {cell !== null && <span className="font-mono text-xs tabular-nums text-muted-foreground">{cell}</span>}
        {smallSample(c) && <span className="text-xs text-muted-foreground">Small sample</span>}
        <span className="text-xs text-muted-foreground">{STATUS_LABEL[c.status]}</span>
      </div>
      <span aria-label="Allocated matches" className="font-mono text-lg font-semibold tabular-nums">{feasible ? c.allocated : '-'}</span>
    </li>
  )
}

interface PreviewProps {
  candidates: Candidate[]
  budget: number
  total: number | null
  message: string
  notes: string[]
}

function PreviewTile({ candidates, budget, total, message, notes }: PreviewProps) {
  return (
    <BentoTile size="2x2" title="Preview">
      <ul aria-label="Candidates" className="mt-1 flex flex-col">
        {candidates.map(c => <CandidateRow key={c.archetypeId} c={c} feasible={total !== null} />)}
      </ul>
      {total !== null
        ? <p className="mt-2 font-mono text-sm font-semibold tabular-nums">{`Σ ${total} of ${budget} matches`}</p>
        : <p role="alert" className="mt-2 text-sm font-medium">{message}</p>}
      {notes.map(note => <p key={note} className="mt-1 text-xs text-muted-foreground">{note}</p>)}
    </BentoTile>
  )
}

interface FormValues {
  kind: MetaPlanStrategyKind
  budget: string
  topN: number | null
  minShare: string
  minPerTarget: string
  deckArchetypeId: string
  minCellMatches: string
  unknownCells: 'minimum' | 'exclude'
}

/** The strategy for the typed values, or the one message that says why they cannot be used. */
function strategyFor(v: FormValues): { strategy: MetaPlanStrategy } | { error: string } {
  const minPerTarget = wholeNumber(v.minPerTarget)
  if (minPerTarget === null) return { error: 'Minimum matches per target must be a whole number, 0 or more.' }
  const share = Number(v.minShare)
  if (v.minShare.trim() === '' || !Number.isFinite(share) || share < 0 || share > 100) {
    return { error: 'Minimum share must be a percentage from 0 to 100.' }
  }
  const budget = v.budget.trim() === '' ? 0 : Number(v.budget)
  const base = { budget, topN: v.topN, minShare: share / 100, minPerTarget }
  if (v.kind === 'share') return { strategy: { kind: 'share', ...base } }
  const minCellMatches = wholeNumber(v.minCellMatches)
  if (minCellMatches === null) return { error: 'Minimum matches per cell must be a whole number, 0 or more.' }
  if (v.deckArchetypeId === '') return { error: 'This snapshot has no archetype to compare against.' }
  return { strategy: { kind: 'matchup_risk', ...base, deckArchetypeId: v.deckArchetypeId, minCellMatches, unknownCells: v.unknownCells } }
}

function Builder({ snapshots, snapshot, onPick, notFound }: { snapshots: MetaSnapshot[]; snapshot: MetaSnapshot; onPick: (id: string) => void; notFound: boolean }) {
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const [values, setValues] = useState<FormValues>({
    kind: 'share',
    budget: String(STRATEGY_DEFAULTS.budget),
    topN: STRATEGY_DEFAULTS.topN,
    minShare: String(STRATEGY_DEFAULTS.minShare * 100),
    minPerTarget: String(STRATEGY_DEFAULTS.minPerTarget),
    deckArchetypeId: '',
    minCellMatches: String(STRATEGY_DEFAULTS.minCellMatches),
    unknownCells: STRATEGY_DEFAULTS.unknownCells,
  })
  const set = (change: Partial<FormValues>) => setValues(current => ({ ...current, ...change }))

  const archetypes = useMemo(
    () => [...snapshot.archetypes].sort((a, b) => b.entries - a.entries || (a.archetypeId < b.archetypeId ? -1 : 1)),
    [snapshot],
  )
  // A deck archetype from another snapshot is not valid here, so fall back to this snapshot's first.
  const deckArchetypeId = archetypes.some(a => a.archetypeId === values.deckArchetypeId) ? values.deckArchetypeId : (archetypes[0]?.archetypeId ?? '')
  const effective = { ...values, deckArchetypeId }

  const built = strategyFor(effective)
  const draft = 'strategy' in built ? metaTargets(snapshot, built.strategy) : null
  const total = draft?.result.ok ? draft.result.allocations.reduce((sum, a) => sum + a.matches, 0) : null
  const message = 'error' in built ? built.error : draft?.result.ok === false ? draft.result.message : ''
  const feasible = draft !== null && draft.result.ok

  function handleContinue() {
    if (!draft || !feasible) return
    const state: MetaPlanDraftState = {
      metaDraft: {
        targets: draft.targets,
        origin: { kind: 'meta', snapshotId: snapshot.id, strategy: draft.strategy.kind, params: originParams(draft) },
        snapshotName: snapshot.name,
      },
    }
    navigate('/testing/new', { state })
  }

  return (
    <>
      <main className={cn('flex flex-1 flex-col gap-3 px-4 py-4', desktop && 'mx-auto w-full max-w-5xl')}>
        {notFound && <p role="status" className="rounded-xl border border-border bg-muted px-4 py-3 text-sm">Snapshot not found, showing the newest one</p>}
        <BentoGrid className={cn(desktop && 'grid-cols-4')}>
          <SnapshotTile snapshots={snapshots} snapshot={snapshot} onPick={onPick} />

          <BentoTile size="2x1" title="Strategy">
            <div className="mt-2">
              <Chips label="Strategy" options={STRATEGIES.map(s => ({ value: s.kind, label: s.label }))} value={values.kind} onChange={kind => set({ kind })} />
            </div>
          </BentoTile>

          <BentoTile size="2x1" title="Settings">
            <div className="mt-2 flex flex-col gap-3">
              <NumberField label="Budget in matches" value={values.budget} onChange={budget => set({ budget })} />
              <Chips label="Top archetypes" options={TOP_N} value={values.topN} onChange={topN => set({ topN })} />
              <NumberField label="Minimum share %" value={values.minShare} onChange={minShare => set({ minShare })} />
              <NumberField label="Minimum matches per target" value={values.minPerTarget} onChange={minPerTarget => set({ minPerTarget })} />
              {values.kind === 'matchup_risk' && (
                <>
                  <Field label="Your deck's archetype" htmlFor="meta-plan-deck">
                    <select
                      id="meta-plan-deck"
                      aria-label="Your deck's archetype"
                      className={SELECT}
                      value={deckArchetypeId}
                      onChange={e => set({ deckArchetypeId: e.target.value })}
                    >
                      {archetypes.map(a => <option key={a.archetypeId} value={a.archetypeId}>{a.nameAtTime}</option>)}
                    </select>
                  </Field>
                  <p className="text-xs text-muted-foreground">
                    Starts as the most played archetype in this snapshot. Change it to the archetype of your own deck.
                  </p>
                  <NumberField label="Minimum matches per cell" value={values.minCellMatches} onChange={minCellMatches => set({ minCellMatches })} />
                  <Chips label="Unknown matchups" options={UNKNOWN} value={values.unknownCells} onChange={unknownCells => set({ unknownCells })} />
                </>
              )}
            </div>
          </BentoTile>

          {draft !== null
            ? <PreviewTile candidates={draft.candidates} budget={'strategy' in built ? built.strategy.budget : 0} total={total} message={message} notes={draft.notes} />
            : (
              <BentoTile size="2x2" title="Preview">
                <p role="alert" className="mt-1 text-sm font-medium">{message}</p>
              </BentoTile>
            )}
        </BentoGrid>
      </main>

      <footer className="flex gap-2 border-t border-border bg-background px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <Button type="button" className="h-12 flex-1 text-[15px]" disabled={!feasible} onClick={handleContinue}>
          Continue
        </Button>
      </footer>
    </>
  )
}

const BACK_CLASS = 'flex size-10 items-center justify-center rounded-full border border-border bg-card text-muted-foreground'
const BACK_ICON = <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="m15 18-6-6 6-6" /></svg>

/**
 * Back to where the builder was opened from (a snapshot, the Testing Lab); picking another snapshot replaces
 * the entry, so one step back is always the previous page. Opened directly (no history), it leads to the
 * Testing Lab. `direct` is decided once on mount by the caller: each replace gives the location a new key.
 */
function BackButton({ direct }: { direct: boolean }) {
  const navigate = useNavigate()
  if (direct) {
    return (
      <Link to="/testing" aria-label="Back to Testing Lab" className={BACK_CLASS}>
        {BACK_ICON}
      </Link>
    )
  }
  return (
    <button type="button" aria-label="Back" className={BACK_CLASS} onClick={() => navigate(-1)}>
      {BACK_ICON}
    </button>
  )
}

function Screen({ direct, children }: { direct: boolean; children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-background px-4 pt-2.5 pb-3">
        <BackButton direct={direct} />
        <h1 className="flex-1 text-lg font-semibold tracking-tight">Plan from meta</h1>
      </header>
      {children}
    </div>
  )
}

/** Route `/testing/from-meta?snapshot=<id>`: drafts plan targets from a saved snapshot, then continues in the new-plan form. */
export function MetaPlanBuilder() {
  const [params, setParams] = useSearchParams()
  const stored = useMetaSnapshots()
  const requested = params.get('snapshot') ?? undefined
  const location = useLocation()
  // Decided once, before the stale-link replace and any snapshot pick: both replace the entry with a new key.
  const [direct] = useState(() => location.key === 'default')
  // Damaged rows are never offered nor opened: a requested one reads as not found.
  const snapshots = useMemo(() => stored?.filter(isReadableSnapshot), [stored])
  // Read from the same list, never from a second query: a query keyed by the id would still hold the previous
  // answer (null for "no id") right after a pick, and the stale-link replace would bounce back to the newest.
  const requestedSnapshot = snapshots === undefined ? undefined : requested === undefined ? null : (snapshots.find(s => s.id === requested) ?? null)
  const newest = snapshots?.[0]
  const staleLink = requested !== undefined && requestedSnapshot === null && newest !== undefined

  // A link to a snapshot that is not here is replaced by the newest one; the state remembers why, so the notice survives the replace.
  useEffect(() => {
    if (staleLink) setParams({ snapshot: newest.id }, { replace: true, state: { snapshotNotFound: true } })
  }, [staleLink, newest, setParams])

  if (snapshots === undefined || requestedSnapshot === undefined) {
    return <div className="min-h-svh bg-background" aria-busy="true" aria-label="Loading snapshots" />
  }

  if (snapshots.length === 0) {
    const damaged = (stored?.length ?? 0) > 0
    return (
      <Screen direct={direct}>
        <main className="flex flex-1 flex-col gap-3 px-4 py-4">
          <BentoGrid>
            <BentoTile size="2x2" icon={<BarChart3 />} title={damaged ? 'No readable snapshot' : 'No snapshots yet'}>
              <p className="mt-1 text-sm text-muted-foreground">
                {damaged ? 'No snapshot here can be read. Open the snapshots to delete the damaged ones.' : 'No snapshots yet. Save one from the meta first.'}
              </p>
              <Link
                to={META_PATHS.snapshots}
                className="mt-3 inline-flex h-11 items-center self-start rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground no-underline"
              >
                Open snapshots
              </Link>
            </BentoTile>
          </BentoGrid>
        </main>
      </Screen>
    )
  }

  const snapshot = requestedSnapshot ?? snapshots[0]
  return (
    <Screen direct={direct}>
      <Builder
        key={snapshot.id}
        snapshots={snapshots}
        snapshot={snapshot}
        onPick={id => setParams({ snapshot: id }, { replace: true })}
        notFound={staleLink || (location.state as { snapshotNotFound?: boolean } | null)?.snapshotNotFound === true}
      />
    </Screen>
  )
}
