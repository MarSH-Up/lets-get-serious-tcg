import { useId, useState, type FormEvent, type JSX } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useNow, utcToday } from '@/meta/hooks'
import { currentPeriod, savePeriod, useCompetitivePeriods } from '@/meta/periods'
import type { CompetitivePeriod, PeriodPlatform } from '@/types'
import { MetaSheet } from './MetaSheet'

interface Draft {
  id: string | null
  name: string
  format: string
  platform: PeriodPlatform
  effectiveFrom: string
  effectiveTo: string
  regulationMarks: string
  legalExpansions: string[]
  verified: boolean
}

const EMPTY: Draft = {
  id: null,
  name: '',
  format: 'STANDARD',
  platform: 'any',
  effectiveFrom: '',
  effectiveTo: '',
  regulationMarks: '',
  legalExpansions: [],
  verified: false,
}

const PLATFORM_LABEL: Record<PeriodPlatform, string> = { any: 'Any platform', live: 'Pokémon TCG Live', in_person: 'In person' }

function draftOf(p: CompetitivePeriod): Draft {
  return {
    id: p.id,
    name: p.name,
    format: p.format,
    platform: p.platform,
    effectiveFrom: p.effectiveFrom,
    effectiveTo: p.effectiveTo ?? '',
    regulationMarks: p.regulationMarks.join(', '),
    legalExpansions: p.legalExpansions,
    verified: p.verification === 'verified',
  }
}

function marks(text: string): string[] {
  return text.split(/[\s,]+/).map(m => m.trim().toUpperCase()).filter(Boolean)
}

function PeriodItem({ period, current, onEdit }: { period: CompetitivePeriod; current: boolean; onEdit: () => void }) {
  const verified = period.verification === 'verified'
  return (
    <li className="flex min-w-0 items-center gap-3 rounded-lg border border-border p-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium break-words">{period.name}</span>
          <Badge variant={verified ? 'default' : 'outline'}>{verified ? 'Verified' : 'Unverified'}</Badge>
          {current && <Badge variant="secondary">Current</Badge>}
        </div>
        <p className="text-xs text-muted-foreground">
          {period.effectiveFrom} to {period.effectiveTo ?? 'open'} · {PLATFORM_LABEL[period.platform]}
          {period.regulationMarks.length > 0 ? ` · ${period.regulationMarks.join(', ')}` : ''}
          {period.source === 'bundled' ? ' · bundled' : ' · yours'}
        </p>
      </div>
      <Button variant="outline" className="min-h-10" aria-label={`Edit ${period.name}`} onClick={onEdit}>
        Edit
      </Button>
    </li>
  )
}

function PeriodForm({ initial, onDone }: { initial: Draft; onDone: () => void }) {
  const ids = { name: useId(), format: useId(), platform: useId(), from: useId(), to: useId(), marks: useId(), verified: useId() }
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await savePeriod({
        ...(draft.id ? { id: draft.id } : {}),
        name: draft.name.trim(),
        format: draft.format.trim() || 'STANDARD',
        platform: draft.platform,
        effectiveFrom: draft.effectiveFrom,
        ...(draft.effectiveTo ? { effectiveTo: draft.effectiveTo } : {}),
        legalExpansions: draft.legalExpansions,
        regulationMarks: marks(draft.regulationMarks),
        verification: draft.verified ? 'verified' : 'unverified',
      })
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this period.')
    } finally {
      setBusy(false)
    }
  }

  const field = 'grid min-w-0 gap-1.5'
  return (
    <form onSubmit={submit} className="grid min-w-0 gap-3 rounded-lg border border-border p-3">
      <h3 className="text-sm font-semibold">{draft.id ? 'Edit period' : 'Add a period'}</h3>
      <div className={field}>
        <Label htmlFor={ids.name}>Name</Label>
        <Input id={ids.name} required value={draft.name} className="min-h-10" onChange={e => set({ name: e.target.value })} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className={field}>
          <Label htmlFor={ids.format}>Format</Label>
          <Input id={ids.format} value={draft.format} className="min-h-10" onChange={e => set({ format: e.target.value })} />
        </div>
        <div className={field}>
          <Label htmlFor={ids.platform}>Platform</Label>
          <select
            id={ids.platform}
            value={draft.platform}
            onChange={e => set({ platform: e.target.value as PeriodPlatform })}
            className="min-h-10 w-full min-w-0 rounded-md border border-input bg-transparent px-2 text-sm"
          >
            {(Object.keys(PLATFORM_LABEL) as PeriodPlatform[]).map(p => (
              <option key={p} value={p}>
                {PLATFORM_LABEL[p]}
              </option>
            ))}
          </select>
        </div>
        <div className={field}>
          <Label htmlFor={ids.from}>Starts</Label>
          <Input id={ids.from} type="date" required value={draft.effectiveFrom} className="min-h-10" onChange={e => set({ effectiveFrom: e.target.value })} />
        </div>
        <div className={field}>
          <Label htmlFor={ids.to}>Ends (optional)</Label>
          <Input id={ids.to} type="date" value={draft.effectiveTo} className="min-h-10" onChange={e => set({ effectiveTo: e.target.value })} />
        </div>
      </div>
      <div className={field}>
        <Label htmlFor={ids.marks}>Regulation marks</Label>
        <Input id={ids.marks} value={draft.regulationMarks} placeholder="H, I, J" className="min-h-10" onChange={e => set({ regulationMarks: e.target.value })} />
      </div>
      <Label htmlFor={ids.verified} className="min-h-10">
        <input id={ids.verified} type="checkbox" checked={draft.verified} onChange={e => set({ verified: e.target.checked })} />
        Verified against an official source
      </Label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11 flex-1" disabled={busy}>
          Save period
        </Button>
        {draft.id && (
          <Button type="button" variant="outline" className="min-h-11 flex-1" onClick={onDone} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}

function PeriodsBody() {
  const { periods, loading } = useCompetitivePeriods()
  const now = useNow(60_000)
  const [editing, setEditing] = useState<{ key: number; draft: Draft }>({ key: 0, draft: EMPTY })
  const current = currentPeriod(periods, utcToday(now))
  const sorted = [...periods].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))
  const restart = (draft: Draft) => setEditing(e => ({ key: e.key + 1, draft }))

  return (
    <div className="grid min-w-0 gap-4">
      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <ul className="grid gap-2">
          {sorted.map(p => (
            <PeriodItem key={p.id} period={p} current={current?.id === p.id} onEdit={() => restart(draftOf(p))} />
          ))}
        </ul>
      )}
      <PeriodForm key={editing.key} initial={editing.draft} onDone={() => restart(EMPTY)} />
    </div>
  )
}

/** Legality windows used by the period filter: verification badge, current one marked, add and edit. */
export function PeriodsSheet(props: { open: boolean; onOpenChange: (open: boolean) => void }): JSX.Element {
  return (
    <MetaSheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Competitive periods"
      description="Unverified periods make tournament periods inferred, never verified. Editing a bundled period makes it yours."
    >
      <PeriodsBody />
    </MetaSheet>
  )
}
