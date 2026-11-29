import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useArchetypes } from '@/hooks/useArchetypes'
import { useDecks } from '@/hooks/useDecks'
import { PlanValidationError, createPlan, validatePlanInput, type PlanInput } from '@/db/testingPlanRepo'
import { PlanTemplateError, draftPlanImport, type PlanImportDraft } from '@/utils/planJson'
import type { Archetype, Deck, DeckVersion } from '@/types'

const CONTROL = 'h-11'
const SELECT = 'h-11 w-full rounded-lg border border-input bg-card px-3 text-sm'
const LABEL = 'text-sm font-medium text-muted-foreground'
const NO_BASELINE = ''

const FORMAT_LABEL = { bo1: 'BO1', bo3: 'BO3', mixed: 'Mixed' } as const

const nameKey = (value: string) => value.trim().toLowerCase()

function versionName(version: DeckVersion, decks: Deck[]): string {
  return `${decks.find(d => d.id === version.deckId)?.name ?? 'Unknown deck'} · ${version.versionLabel}`
}

/** The template's baseline label, looked up among the other versions of the chosen version's deck. */
function baselineFor(versionId: string, label: string | undefined, versions: DeckVersion[]): string {
  const chosen = versions.find(v => v.id === versionId)
  if (!chosen || label === undefined) return NO_BASELINE
  const matches = versions.filter(v => v.deckId === chosen.deckId && v.id !== chosen.id && nameKey(v.versionLabel) === nameKey(label))
  return matches.length === 1 ? matches[0].id : NO_BASELINE
}

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className={LABEL}>{label}</label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function ErrorList({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null
  return (
    <div role="alert" className="rounded-xl border border-lgs-loss/30 bg-lgs-loss/10 px-4 py-3 text-sm">
      <ul className="flex flex-col gap-1">
        {errors.map(message => <li key={message}>{message}</li>)}
      </ul>
    </div>
  )
}

function versionHint(draft: PlanImportDraft): string {
  const { deck } = draft.template
  const wanted = `${deck.name} · ${deck.versionLabel}`
  if (draft.versionCandidates.length === 1) return `Matched ${wanted} by name.`
  if (draft.versionCandidates.length > 1) return `More than one version matches ${wanted}. Pick the one to test.`
  return `No version matches ${wanted}. Pick the version to test; nothing is created for you.`
}

interface ReviewProps {
  draft: PlanImportDraft
  versions: DeckVersion[]
  decks: Deck[]
  archetypes: Archetype[]
  onBack: () => void
  onCreated: (planId: string) => void
}

function ReviewStep({ draft, versions, decks, archetypes, onBack, onCreated }: ReviewProps) {
  const { template } = draft
  const [name, setName] = useState(template.name)
  const [versionId, setVersionId] = useState(draft.versionCandidates.length === 1 ? draft.versionCandidates[0].id : '')
  const [baselineId, setBaselineId] = useState(() =>
    baselineFor(draft.versionCandidates.length === 1 ? draft.versionCandidates[0].id : '', template.baselineVersionLabel, versions))
  const [picks, setPicks] = useState(() => draft.targets.map(t => t.resolved?.id ?? ''))
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const candidateIds = new Set(draft.versionCandidates.map(v => v.id))
  const orderedVersions = [...versions].sort((a, b) => Number(candidateIds.has(b.id)) - Number(candidateIds.has(a.id)))
  const chosen = versions.find(v => v.id === versionId)
  const baselineOptions = chosen ? versions.filter(v => v.deckId === chosen.deckId && v.id !== chosen.id) : []

  function changeVersion(id: string) {
    setVersionId(id)
    setBaselineId(baselineFor(id, template.baselineVersionLabel, versions))
  }

  function changePick(index: number, archetypeId: string) {
    setPicks(current => current.map((p, i) => (i === index ? archetypeId : p)))
  }

  async function handleCreate() {
    if (busy) return
    const missing: string[] = []
    if (!name.trim()) missing.push('Give the plan a name')
    if (!chosen) missing.push('Pick the version to test')
    if (picks.some(p => p === '')) missing.push('Pick an archetype for every target')
    if (missing.length > 0 || !chosen) {
      setErrors(missing)
      return
    }

    const input: PlanInput = {
      name: name.trim(),
      deckId: chosen.deckId,
      deckVersionId: chosen.id,
      baselineVersionId: baselineId || undefined,
      hypothesis: template.hypothesis,
      format: template.format,
      targets: draft.targets.map((t, i) => {
        const archetype = archetypes.find(a => a.id === picks[i])
        const target = { archetypeId: picks[i], archetypeName: archetype?.name ?? t.input.archetypeName, targetMatches: t.input.targetMatches }
        return t.input.targetWinRate === undefined ? target : { ...target, targetWinRate: t.input.targetWinRate }
      }),
      status: 'active',
      notes: template.notes || undefined,
    }
    const found = validatePlanInput(input, versions)
    if (found.length > 0) {
      setErrors(found)
      return
    }

    setBusy(true)
    try {
      const created = await createPlan(input)
      onCreated(created.id)
    } catch (e) {
      setErrors(e instanceof PlanValidationError ? e.errors : ['Could not import the plan. Try again.'])
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Review the plan before it is created. Nothing is saved until you confirm, and no deck, version or archetype is ever created.
      </p>
      <ErrorList errors={errors} />

      <Field label="Plan name" htmlFor="import-plan-name">
        <Input id="import-plan-name" className={CONTROL} value={name} onChange={e => setName(e.target.value)} />
      </Field>

      <Field label="Version under test" htmlFor="import-plan-version" hint={versionHint(draft)}>
        <select id="import-plan-version" className={SELECT} value={versionId} onChange={e => changeVersion(e.target.value)}>
          <option value="">Select version...</option>
          {orderedVersions.map(v => <option key={v.id} value={v.id}>{versionName(v, decks)}</option>)}
        </select>
      </Field>

      {chosen && (
        <Field
          label="Baseline version"
          htmlFor="import-plan-baseline"
          hint={template.baselineVersionLabel && baselineId === NO_BASELINE ? `The template names baseline ${template.baselineVersionLabel}, which this deck does not have.` : 'Optional'}
        >
          <select id="import-plan-baseline" className={SELECT} value={baselineId} onChange={e => setBaselineId(e.target.value)}>
            <option value={NO_BASELINE}>No baseline</option>
            {baselineOptions.map(v => <option key={v.id} value={v.id}>{v.versionLabel}</option>)}
          </select>
        </Field>
      )}

      <div className="flex flex-col gap-1">
        <span className={LABEL}>Hypothesis</span>
        <p className="text-sm">{template.hypothesis}</p>
        <p className="text-xs text-muted-foreground">{`Format: ${FORMAT_LABEL[template.format]}`}</p>
      </div>

      <div className="flex flex-col gap-3">
        <span className={LABEL}>Targets</span>
        {draft.targets.map((t, i) => {
          const candidateSet = new Set(t.candidates.map(a => a.id))
          const ordered = [...archetypes].sort((a, b) => Number(candidateSet.has(b.id)) - Number(candidateSet.has(a.id)))
          const hint = t.resolved
            ? `${t.input.targetMatches} ${t.input.targetMatches === 1 ? 'match' : 'matches'}`
            : `${t.input.targetMatches} ${t.input.targetMatches === 1 ? 'match' : 'matches'}. No single archetype matches "${t.input.archetypeName}". Pick one.`
          return (
            <Field key={`${t.input.archetypeName}-${i}`} label={t.input.archetypeName} htmlFor={`import-target-${i}`} hint={hint}>
              <select
                id={`import-target-${i}`}
                className={SELECT}
                value={picks[i]}
                onChange={e => changePick(i, e.target.value)}
              >
                <option value="">Pick an archetype...</option>
                {ordered.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
          )
        })}
      </div>

      {template.notes && (
        <div className="flex flex-col gap-1">
          <span className={LABEL}>Notes</span>
          <p className="text-sm">{template.notes}</p>
        </div>
      )}

      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-11 flex-1" onClick={onBack}>Back</Button>
        <Button type="button" className="h-11 flex-1" disabled={busy || versions.length === 0} onClick={handleCreate}>
          Create plan
        </Button>
      </div>
    </div>
  )
}

function SourceStep({ onDraft, onCancel, versions, decks, archetypes }: {
  onDraft: (draft: PlanImportDraft) => void
  onCancel: () => void
  versions: DeckVersion[]
  decks: Deck[]
  archetypes: Archetype[]
}) {
  const [source, setSource] = useState('')
  const [error, setError] = useState<string | null>(null)

  function review(text: string) {
    try {
      onDraft(draftPlanImport(text, versions, decks, archetypes))
      setError(null)
    } catch (e) {
      setError(e instanceof PlanTemplateError ? e.message : 'Could not read that template')
    }
  }

  async function handleFile(file: File) {
    try {
      const text = await file.text()
      setSource(text)
      review(text)
    } catch {
      setError('Could not read that file')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {error && <ErrorList errors={[error]} />}
      <Field label="Template file" htmlFor="import-plan-file">
        <input
          id="import-plan-file"
          type="file"
          accept="application/json,.json"
          className="min-h-11 text-sm file:mr-3 file:h-10 file:rounded-lg file:border file:border-border file:bg-card file:px-3"
          onChange={e => { const f = e.target.files?.[0]; if (f) void handleFile(f); e.target.value = '' }}
        />
      </Field>
      <Field label="Or paste the template" htmlFor="import-plan-text">
        <Textarea
          id="import-plan-text"
          rows={6}
          className="bg-card font-mono text-xs"
          value={source}
          onChange={e => setSource(e.target.value)}
          placeholder='{ "kind": "lgs-testing-plan", ... }'
        />
      </Field>
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-11 flex-1" onClick={onCancel}>Cancel</Button>
        <Button type="button" className="h-11 flex-1" disabled={source.trim() === ''} onClick={() => review(source)}>
          Review template
        </Button>
      </div>
    </div>
  )
}

function ImportFlow({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate()
  const { decks, versions } = useDecks()
  const { archetypes } = useArchetypes()
  const [draft, setDraft] = useState<PlanImportDraft | null>(null)

  if (!draft) return <SourceStep onDraft={setDraft} onCancel={onDone} versions={versions} decks={decks} archetypes={archetypes} />
  return (
    <ReviewStep
      draft={draft}
      versions={versions}
      decks={decks}
      archetypes={archetypes}
      onBack={() => setDraft(null)}
      onCreated={planId => {
        toast.success('Plan imported')
        onDone()
        navigate(`/testing/${planId}`)
      }}
    />
  )
}

export function PlanImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import plan template</DialogTitle>
          <DialogDescription>Load a testing plan someone exported. You review it before anything is saved.</DialogDescription>
        </DialogHeader>
        <ImportFlow onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
