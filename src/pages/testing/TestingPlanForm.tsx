import { useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { toast } from 'sonner'
import { v4 as uuidv4 } from 'uuid'
import { Download, Plus, Trash2 } from 'lucide-react'
import { BentoGrid, BentoTile } from '@/components/bento'
import { OpponentDeckField } from '@/components/OpponentDeckField'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useDecks } from '@/hooks/useDecks'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { db } from '@/db/database'
import {
  PlanLockedError, PlanValidationError, SNAPSHOT_GONE_MESSAGE, createPlan, deletePlan, duplicatePlan, restorePlan, setPlanStatus,
  type DeletedPlan,
  updatePlan, validatePlanInput, validateTargets, type PlanInput, type PlanPatch,
} from '@/db/testingPlanRepo'
import { exportPlanTemplate } from '@/utils/planJson'
import type { MetaPlanDraftState } from './MetaPlanBuilder'
import { cn } from '@/lib/utils'
import type { DeckVersion, PlanFormat, PlanRevision, PlanStatus, PlanTarget, TestingPlan } from '@/types'

const LOCKED_NOTE = 'Locked: this plan has matches. Duplicate it to test another version.'
const NO_BASELINE = 'none'

const FORMATS: Array<{ value: PlanFormat; label: string }> = [
  { value: 'bo1', label: 'BO1' },
  { value: 'bo3', label: 'BO3' },
  { value: 'mixed', label: 'Mixed' },
]

const STATUS_LABEL: Record<PlanStatus, string> = { active: 'Active', completed: 'Completed', archived: 'Archived' }

const STATUS_ACTIONS: Record<PlanStatus, Array<{ to: PlanStatus; label: string }>> = {
  active: [{ to: 'completed', label: 'Complete' }, { to: 'archived', label: 'Archive' }],
  completed: [{ to: 'active', label: 'Reactivate' }, { to: 'archived', label: 'Archive' }],
  archived: [{ to: 'active', label: 'Reactivate' }],
}

const FIELD_LABEL = 'text-sm font-medium text-muted-foreground'
const CONTROL = 'h-11'
const SELECT = 'w-full data-[size=default]:h-11 bg-card'

interface TargetRow {
  key: string
  archetypeId?: string
  name: string
  matches: string
  winRate: string
}

function emptyRow(): TargetRow {
  return { key: uuidv4(), name: '', matches: '', winRate: '' }
}

function rowsFrom(targets: PlanTarget[]): TargetRow[] {
  if (targets.length === 0) return [emptyRow()]
  return targets.map(t => ({
    key: uuidv4(),
    archetypeId: t.archetypeId,
    name: t.archetypeName,
    matches: String(t.targetMatches),
    winRate: t.targetWinRate === undefined ? '' : String(t.targetWinRate),
  }))
}

function targetsFrom(rows: TargetRow[]): PlanTarget[] {
  return rows.flatMap(r => {
    if (!r.archetypeId) return []
    const target: PlanTarget = { archetypeId: r.archetypeId, archetypeName: r.name.trim(), targetMatches: Number(r.matches) }
    return [r.winRate.trim() === '' ? target : { ...target, targetWinRate: Number(r.winRate) }]
  })
}

function describeRevision(r: PlanRevision): string {
  if (r.field === 'targets' && Array.isArray(r.previous)) {
    return `Targets were: ${r.previous.map(t => `${t.archetypeName} ${t.targetMatches}`).join(', ') || 'none'}`
  }
  if (r.field === 'format') {
    return `Format was: ${FORMATS.find(f => f.value === r.previous)?.label ?? String(r.previous)}`
  }
  return `Hypothesis was: ${String(r.previous)}`
}

/** Hands the template to the browser as a file; works with a tap on mobile. */
function downloadTemplate(plan: TestingPlan): void {
  const blob = new Blob([JSON.stringify(exportPlanTemplate(plan), null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  const slug = plan.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  a.download = `testing-plan-${slug || 'template'}.json`
  a.click()
  URL.revokeObjectURL(url)
}

/** Undo for a plan delete; a match that joined another plan meanwhile stays there, and the user is told. */
async function undoDelete(deleted: DeletedPlan): Promise<void> {
  try {
    const { seriesKeptElsewhere: kept } = await restorePlan(deleted)
    if (kept > 0) {
      toast(`Plan restored. ${kept === 1 ? '1 match stayed in its new plan' : `${kept} matches stayed in their new plan`}`)
    }
  } catch {
    toast.error('Could not restore the plan')
  }
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function EditedHistory({ revisions }: { revisions: PlanRevision[] }) {
  if (revisions.length === 0) return null
  const last = revisions[revisions.length - 1]
  return (
    <details className="rounded-xl border border-border bg-card text-sm">
      <summary className="flex min-h-11 cursor-pointer items-center px-4 font-medium">
        {`Edited ${revisions.length} ${revisions.length === 1 ? 'time' : 'times'}, last ${formatDate(last.at)}`}
      </summary>
      <ul className="flex flex-col gap-1.5 px-4 pb-3 text-muted-foreground">
        {[...revisions].reverse().map(r => (
          <li key={`${r.at}-${r.field}`}>{`${formatDate(r.at)}: ${describeRevision(r)}`}</li>
        ))}
      </ul>
    </details>
  )
}

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={htmlFor} className={FIELD_LABEL}>{label}</label>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </div>
  )
}

interface FormValues {
  name: string
  input: PlanInput
  incompleteRows: boolean
  /**
   * A locked plan whose deck, version and baseline are unchanged: the repository
   * does not re-check them, so the form does not either. Its version may have
   * been deleted since, and the rest of the plan must still save.
   */
  identityKept: boolean
}

/** Required-field messages first, then the repository's own rules, so the form and the write path never disagree. */
function formErrors({ name, input, incompleteRows, identityKept }: FormValues, allVersions: DeckVersion[]): string[] {
  const list: string[] = []
  if (!name) list.push('Give the plan a name')
  if (!input.deckId) list.push('Pick a deck')
  else if (!input.deckVersionId) list.push('Pick the version to test')
  if (!input.hypothesis) list.push('Write the hypothesis')
  if (incompleteRows) list.push('Pick an archetype for every target')

  // Without a deck and version the identity rules only repeat the messages above; the target rules still apply.
  const identityKnown = input.deckId !== '' && input.deckVersionId !== ''
  const checked = identityKnown ? input : { ...input, baselineVersionId: undefined }
  const rules = identityKept ? validateTargets(input) : validatePlanInput(checked, allVersions)
  for (const message of rules) {
    const repeats = !identityKnown && message === 'The version under test must belong to the deck'
    const redundant = incompleteRows && message === 'Add at least one target matchup'
    if (!repeats && !redundant && !list.includes(message)) list.push(message)
  }
  return list
}

type MetaDraft = MetaPlanDraftState['metaDraft']

/** Router state is untyped, so the builder's hand-off is checked before it prefills anything. */
function metaDraftFrom(state: unknown): MetaDraft | undefined {
  if (typeof state !== 'object' || state === null || !('metaDraft' in state)) return undefined
  const draft = state.metaDraft as Partial<MetaDraft> | null
  if (!draft || !Array.isArray(draft.targets) || draft.origin?.kind !== 'meta' || typeof draft.snapshotName !== 'string') return undefined
  return draft as MetaDraft
}

interface PlanFormBodyProps {
  plan?: TestingPlan
  locked: boolean
  metaDraft?: MetaDraft
}

function PlanFormBody({ plan, locked, metaDraft }: PlanFormBodyProps) {
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const { decks, versions, versionsForDeck } = useDecks()

  const [name, setName] = useState(plan?.name ?? '')
  const [deckId, setDeckId] = useState(plan?.deckId ?? '')
  const [versionId, setVersionId] = useState(plan?.deckVersionId ?? '')
  const [baselineId, setBaselineId] = useState(plan?.baselineVersionId ?? '')
  const [hypothesis, setHypothesis] = useState(plan?.hypothesis ?? '')
  const [format, setFormat] = useState<PlanFormat>(plan?.format ?? 'mixed')
  const [rows, setRows] = useState<TargetRow[]>(() => rowsFrom(plan?.targets ?? metaDraft?.targets ?? []))
  const [notes, setNotes] = useState(plan?.notes ?? '')
  const [copyVersionId, setCopyVersionId] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const errorRef = useRef<HTMLDivElement>(null)

  const deckVersions = deckId ? versionsForDeck(deckId) : []
  const baselineOptions = deckVersions.filter(v => v.id !== versionId || v.id === baselineId)
  const copyOptions = plan ? versionsForDeck(plan.deckId).filter(v => v.id !== plan.deckVersionId) : []

  const snapshotGone = errors.includes(SNAPSHOT_GONE_MESSAGE)

  function showErrors(list: string[]) {
    setErrors(list)
    // Focus scrolls the list into view, so a failed save on a long form is never silent.
    requestAnimationFrame(() => errorRef.current?.focus())
  }

  function changeDeck(id: string) {
    setDeckId(id)
    const vs = versionsForDeck(id)
    setVersionId(vs.length === 1 ? vs[0].id : '')
    setBaselineId('')
  }

  function updateRow(key: string, change: Partial<TargetRow>) {
    setRows(current => current.map(r => (r.key === key ? { ...r, ...change } : r)))
  }

  /** `manual` drops the snapshot origin, keeping the targets exactly as typed. */
  async function handleSave(manual = false) {
    if (busy) return
    const { status, ...fields } = {
      name: name.trim(),
      deckId,
      deckVersionId: versionId,
      baselineVersionId: baselineId || undefined,
      hypothesis: hypothesis.trim(),
      format,
      targets: targetsFrom(rows),
      status: plan?.status ?? 'active',
      notes: notes.trim() || undefined,
    }
    const input: PlanInput = { ...fields, status }
    const identityKept = locked && plan !== undefined && fields.deckId === plan.deckId
      && fields.deckVersionId === plan.deckVersionId && fields.baselineVersionId === plan.baselineVersionId
    const found = formErrors({ name: fields.name, input, incompleteRows: rows.some(r => !r.archetypeId), identityKept }, versions)
    if (found.length > 0) {
      showErrors(found)
      return
    }
    setBusy(true)
    try {
      if (plan) {
        await updatePlan(plan.id, fields satisfies PlanPatch)
        toast.success('Plan saved')
        navigate(`/testing/${plan.id}`)
      } else {
        const created = await createPlan(input, manual ? undefined : metaDraft?.origin)
        toast.success('Plan created')
        navigate(`/testing/${created.id}`)
      }
    } catch (e) {
      if (e instanceof PlanValidationError) showErrors(e.errors)
      else if (e instanceof PlanLockedError) showErrors([e.message])
      else showErrors(['Could not save the plan. Try again.'])
      setBusy(false)
    }
  }

  async function handleStatus(status: PlanStatus) {
    if (!plan) return
    try {
      await setPlanStatus(plan.id, status)
      toast.success(`Plan marked ${STATUS_LABEL[status].toLowerCase()}`)
    } catch {
      showErrors(['Could not change the status. Try again.'])
    }
  }

  async function handleDuplicate() {
    if (!plan || !copyVersionId) return
    try {
      const copy = await duplicatePlan(plan.id, copyVersionId)
      toast.success('Plan duplicated')
      navigate(`/testing/${copy.id}/edit`)
    } catch (e) {
      showErrors(e instanceof PlanValidationError ? e.errors : ['Could not duplicate the plan. Try again.'])
    }
  }

  async function handleDelete() {
    if (!plan) return
    try {
      const deleted = await deletePlan(plan.id)
      toast.success('Plan deleted', {
        duration: 10000,
        action: { label: 'Undo', onClick: () => { void undoDelete(deleted) } },
      })
      navigate('/testing')
    } catch {
      showErrors(['Could not delete the plan. Try again.'])
    }
  }

  return (
    <div className="min-h-svh flex flex-col bg-background">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-background px-4 pt-2.5 pb-3">
        <Link
          to="/testing"
          aria-label="Back to Testing Lab"
          className="flex size-10 items-center justify-center rounded-full border border-border bg-card text-muted-foreground"
        >
          <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="m15 18-6-6 6-6" /></svg>
        </Link>
        <h1 className="flex-1 text-lg font-semibold tracking-tight">{plan ? 'Edit plan' : 'New plan'}</h1>
        {plan && <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium">{STATUS_LABEL[plan.status]}</span>}
      </header>

      <main className={cn('flex flex-1 flex-col gap-3 px-4 py-4', desktop && 'mx-auto w-full max-w-2xl')}>
        {plan && <EditedHistory revisions={plan.revisions} />}

        {!plan && metaDraft && (
          <p role="note" className="rounded-xl border border-border bg-muted px-4 py-3 text-sm">
            {`Targets from snapshot ${metaDraft.snapshotName}. Edit them freely; the original allocation is kept with the plan.`}
          </p>
        )}

        {errors.length > 0 && (
          <div
            ref={errorRef}
            role="alert"
            tabIndex={-1}
            className="rounded-xl border border-lgs-loss/30 bg-lgs-loss/10 px-4 py-3 text-sm outline-none"
          >
            <ul className="flex flex-col gap-1">
              {errors.map(message => <li key={message}>{message}</li>)}
            </ul>
            {snapshotGone && (
              <Button type="button" variant="outline" className="mt-3 h-11" disabled={busy} onClick={() => handleSave(true)}>
                Save as manual plan
              </Button>
            )}
          </div>
        )}

        <BentoGrid>
          <BentoTile size="2x1" title="Plan">
            <div className="mt-2">
              <Field label="Plan name" htmlFor="plan-name">
                <Input id="plan-name" className={CONTROL} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Gardevoir tech test" />
              </Field>
            </div>
          </BentoTile>

          <BentoTile size="2x1" title="Deck">
            <div className="mt-2 flex flex-col gap-3">
              {locked && plan ? (
                <>
                  <div className="flex flex-col gap-0.5">
                    <span className={FIELD_LABEL}>Deck</span>
                    <span className="text-sm font-medium">{plan.deckName}</span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className={FIELD_LABEL}>Version under test</span>
                    <span className="text-sm font-medium">{plan.versionLabel}</span>
                  </div>
                  <p className="text-sm text-muted-foreground">{LOCKED_NOTE}</p>
                </>
              ) : (
                <>
                  <Field label="Deck">
                    <Select value={deckId} onValueChange={changeDeck}>
                      <SelectTrigger aria-label="Deck" className={SELECT}>
                        <SelectValue placeholder="Select deck..." />
                      </SelectTrigger>
                      <SelectContent>
                        {decks.map(d => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </Field>
                  {deckId && (
                    <Field label="Version under test">
                      <Select value={versionId} onValueChange={setVersionId}>
                        <SelectTrigger aria-label="Version under test" className={SELECT}>
                          <SelectValue placeholder="Select version..." />
                        </SelectTrigger>
                        <SelectContent>
                          {deckVersions.map(v => <SelectItem key={v.id} value={v.id}>{v.versionLabel}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </Field>
                  )}
                </>
              )}
              {deckId && versionId && (
                <Field label="Baseline version" hint="Optional">
                  <Select
                    value={baselineId || NO_BASELINE}
                    onValueChange={v => setBaselineId(v === NO_BASELINE ? '' : v)}
                  >
                    <SelectTrigger aria-label="Baseline version" className={SELECT}>
                      <SelectValue placeholder="No baseline" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_BASELINE}>No baseline</SelectItem>
                      {baselineOptions.map(v => <SelectItem key={v.id} value={v.id}>{v.versionLabel}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            </div>
          </BentoTile>

          <BentoTile size="2x1" title="Hypothesis">
            <div className="mt-2">
              <Textarea
                aria-label="Hypothesis"
                rows={3}
                value={hypothesis}
                onChange={e => setHypothesis(e.target.value)}
                placeholder="What do you expect this version to change?"
                className="bg-card"
              />
            </div>
          </BentoTile>

          <BentoTile size="2x1" title="Format">
            <div role="radiogroup" aria-label="Format" className="mt-2 grid grid-cols-3 gap-2">
              {FORMATS.map(f => (
                <button
                  key={f.value}
                  type="button"
                  role="radio"
                  aria-checked={format === f.value}
                  onClick={() => setFormat(f.value)}
                  className={cn(
                    'min-h-11 rounded-lg border font-mono text-sm font-semibold',
                    format === f.value ? 'border-foreground bg-muted text-foreground' : 'border-border bg-transparent text-muted-foreground',
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </BentoTile>

          <BentoTile size="2x1" title="Targets">
            <div className="mt-2 flex flex-col gap-3">
              {rows.map((row, i) => (
                <div key={row.key} className="flex flex-col gap-2 rounded-xl border border-border bg-muted/40 p-3">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <OpponentDeckField
                        value={row.name}
                        archetypeId={row.archetypeId}
                        onChange={(value, archetypeId) => updateRow(row.key, { name: value, archetypeId })}
                        historyOpponents={[]}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      className="size-11 shrink-0"
                      aria-label={`Remove target ${i + 1}`}
                      onClick={() => setRows(current => current.filter(r => r.key !== row.key))}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Matches">
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        step={1}
                        aria-label={`Target matches ${i + 1}`}
                        className={CONTROL}
                        value={row.matches}
                        placeholder="e.g. 5"
                        onChange={e => updateRow(row.key, { matches: e.target.value })}
                      />
                    </Field>
                    <Field label="Win rate %" hint="Optional">
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={100}
                        step={1}
                        aria-label={`Target win rate ${i + 1}`}
                        className={CONTROL}
                        value={row.winRate}
                        onChange={e => updateRow(row.key, { winRate: e.target.value })}
                      />
                    </Field>
                  </div>
                </div>
              ))}
              <Button type="button" variant="outline" className="h-11" onClick={() => setRows(current => [...current, emptyRow()])}>
                <Plus aria-hidden />
                Add target
              </Button>
            </div>
          </BentoTile>

          <BentoTile size="2x1" title="Notes">
            <div className="mt-2">
              <Textarea aria-label="Notes" rows={2} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Optional" className="bg-card" />
            </div>
          </BentoTile>

          {plan && (
            <>
              <BentoTile size="2x1" title="Status">
                <div className="mt-2 flex flex-col gap-3">
                  <p className="text-sm text-muted-foreground">{`This plan is ${STATUS_LABEL[plan.status].toLowerCase()}.`}</p>
                  <div className="flex flex-wrap gap-2">
                    {STATUS_ACTIONS[plan.status].map(a => (
                      <Button key={a.to} type="button" variant="outline" className="h-11 flex-1" onClick={() => handleStatus(a.to)}>
                        {a.label}
                      </Button>
                    ))}
                  </div>
                </div>
              </BentoTile>

              <BentoTile size="2x1" title="Template">
                <div className="mt-2 flex flex-col gap-3">
                  <p className="text-sm text-muted-foreground">
                    A file with the hypothesis, format and targets, to share or import elsewhere. It has no results or ids.
                  </p>
                  <Button type="button" variant="outline" className="h-11" onClick={() => downloadTemplate(plan)}>
                    <Download aria-hidden />
                    Export template
                  </Button>
                </div>
              </BentoTile>

              <BentoTile size="2x1" title="Duplicate">
                <div className="mt-2 flex flex-col gap-3">
                  {copyOptions.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Add another version of this deck in Decks to test the same plan on it.</p>
                  ) : (
                    <p className="text-sm text-muted-foreground">Same hypothesis, format and targets, for another version of this deck.</p>
                  )}
                  <Select value={copyVersionId} onValueChange={setCopyVersionId} disabled={copyOptions.length === 0}>
                    <SelectTrigger aria-label="Version for the copy" className={SELECT}>
                      <SelectValue placeholder="Select version..." />
                    </SelectTrigger>
                    <SelectContent>
                      {copyOptions.map(v => <SelectItem key={v.id} value={v.id}>{v.versionLabel}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button type="button" variant="outline" className="h-11" disabled={!copyVersionId} onClick={handleDuplicate}>
                    Duplicate for another version
                  </Button>
                </div>
              </BentoTile>

              <BentoTile size="2x1" title="Delete">
                <div className="mt-2 flex flex-col gap-3">
                  <p className="text-sm text-muted-foreground">Your logged matches are kept. You can undo right after.</p>
                  <Button type="button" variant="destructive" className="h-11" onClick={handleDelete}>
                    Delete plan
                  </Button>
                </div>
              </BentoTile>
            </>
          )}
        </BentoGrid>
      </main>

      <footer className="flex gap-2 border-t border-border bg-background px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <Button type="button" variant="outline" className="h-12 flex-1 text-[15px]" onClick={() => navigate('/testing')}>
          Cancel
        </Button>
        <Button type="button" className="h-12 flex-1 text-[15px]" disabled={busy} onClick={() => handleSave()}>
          Save plan
        </Button>
      </footer>
    </div>
  )
}

export default function TestingPlanForm() {
  const { planId } = useParams()
  const metaDraft = metaDraftFrom(useLocation().state)
  const loaded = useLiveQuery(async () => {
    if (!planId) return { plan: undefined, members: 0 }
    const [plan, members] = await Promise.all([db.testingPlans.get(planId), db.series.where('testingPlanId').equals(planId).count()])
    return { plan: plan ?? null, members }
  }, [planId])

  if (!planId) return <PlanFormBody locked={false} metaDraft={metaDraft} />
  if (loaded === undefined) return <p className="p-8 text-center text-sm text-muted-foreground" aria-label="Loading plan">Loading...</p>
  if (!loaded.plan) {
    return (
      <div className="flex min-h-svh flex-col items-center justify-center gap-3 bg-background p-8 text-center">
        <p className="text-base font-semibold">Plan not found</p>
        <Link to="/testing" className="inline-flex h-11 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground no-underline">
          Back to Testing Lab
        </Link>
      </div>
    )
  }
  return <PlanFormBody key={loaded.plan.id} plan={loaded.plan} locked={loaded.members > 0} />
}
