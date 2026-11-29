import { useId, useState, type JSX } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { saveSnapshot } from '@/db/snapshotRepo'
import { useArchetypes } from '@/hooks/useArchetypes'
import type { MetaDataset } from '@/meta/dataset'
import { useCompetitivePeriods } from '@/meta/periods'
import { buildSnapshot, defaultSnapshotName } from '@/meta/snapshotBuild'
import { filterSummary, plural } from './format'
import { MetaSheet } from './MetaSheet'

const MAX_NAME = 80

function SaveForm(props: { dataset: MetaDataset; onClose: () => void; onSaved: (id: string) => void }): JSX.Element {
  const { dataset, onClose, onSaved } = props
  const nameId = useId()
  const { archetypes, loading: archetypesLoading } = useArchetypes()
  const { periods, loading: periodsLoading } = useCompetitivePeriods()
  const [name, setName] = useState(() => defaultSnapshotName(dataset, dataset.now.toISOString().slice(0, 10)))
  const [saving, setSaving] = useState(false)

  const { share } = dataset.meta
  const nothingClassified = share.classifiedEntries === 0
  const provisional = share.provisional || dataset.matrix.provisional
  const blank = name.trim().length === 0
  // Names and icons are copied from the catalog, so saving waits until it has loaded.
  const loading = archetypesLoading || periodsLoading
  const disabled = loading || saving || nothingClassified || blank

  async function save() {
    if (disabled) return
    const id = crypto.randomUUID()
    setSaving(true)
    try {
      await saveSnapshot(buildSnapshot({ id, name, createdAt: new Date().toISOString(), dataset, archetypes, periods }))
    } catch {
      toast.error('Could not save the snapshot')
      setSaving(false)
      return
    }
    onClose()
    onSaved(id)
  }

  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          value={name}
          maxLength={MAX_NAME}
          className="min-h-10"
          onChange={event => setName(event.target.value)}
        />
      </div>
      <div className="grid gap-1 text-sm">
        <span className="break-words text-muted-foreground">{filterSummary(dataset.meta.filters, dataset.meta.window)}</span>
        <span className="tabular-nums">
          {`${plural(share.tournaments, 'tournament')} · ${plural(share.totalEntries, 'entry', 'entries')} (${share.classifiedEntries} classified) · ${plural(dataset.matrix.validPairings, 'valid pairing')}`}
        </span>
      </div>
      {provisional && (
        <p className="text-sm text-muted-foreground">
          Some tournaments are live or not fully downloaded; this snapshot will be marked provisional
        </p>
      )}
      {nothingClassified && <p className="text-sm text-destructive">Nothing to save: no classified entries</p>}
      <Button className="min-h-11" disabled={disabled} onClick={save}>
        Save snapshot
      </Button>
    </div>
  )
}

/**
 * Freezes the meta view in `dataset` into a snapshot. Calls `onSaved(id)` once it is stored; the caller
 * decides where to go next (the snapshot list opens the new snapshot's page).
 */
export function SaveSnapshotSheet(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  dataset: MetaDataset
  onSaved: (id: string) => void
}): JSX.Element {
  const { open, onOpenChange, dataset, onSaved } = props
  return (
    <MetaSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Save snapshot"
      description="A snapshot freezes these figures. Later downloads and mappings do not change it."
    >
      <SaveForm dataset={dataset} onClose={() => onOpenChange(false)} onSaved={onSaved} />
    </MetaSheet>
  )
}
