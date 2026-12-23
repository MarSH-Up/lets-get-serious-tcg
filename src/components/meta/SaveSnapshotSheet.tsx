import { useId, useMemo, useRef, useState, type JSX } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { saveSnapshot } from '@/db/snapshotRepo'
import { useArchetypes } from '@/hooks/useArchetypes'
import type { MetaDataset } from '@/meta/dataset'
import { useCompetitivePeriods } from '@/meta/periods'
import { META_PATHS } from '@/meta/paths'
import { buildSnapshot, defaultSnapshotName } from '@/meta/snapshotBuild'
import { LARGE_SNAPSHOT_BYTES, SNAPSHOT_NAME_MAX, snapshotBytes } from '@/meta/snapshotShape'
import { basedOn, filterSummary, plural } from './format'
import { MetaSheet } from './MetaSheet'

/** A snapshot is one record that syncs whole; above this the user is warned before saving. */
const LARGE_BYTES = LARGE_SNAPSHOT_BYTES
const PLACEHOLDER_ID = '00000000-0000-4000-8000-000000000000'

/**
 * A unique id for a new snapshot: `crypto.randomUUID()` where it exists, otherwise a v4 UUID built from
 * `crypto.getRandomValues` (randomUUID is missing on plain-http origins, e.g. phone testing over the LAN).
 */
function newSnapshotId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function sizeText(bytes: number): string {
  return bytes < LARGE_BYTES ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / LARGE_BYTES).toFixed(1)} MB`
}

function SaveForm(props: { dataset: MetaDataset; onClose: () => void; onSaved: (id: string) => void }): JSX.Element {
  const { dataset, onClose, onSaved } = props
  const nameId = useId()
  const { archetypes, loading: archetypesLoading } = useArchetypes()
  const { periods, loading: periodsLoading } = useCompetitivePeriods()
  const [name, setName] = useState(() => defaultSnapshotName(dataset, dataset.now.toISOString().slice(0, 10)))
  const [saving, setSaving] = useState(false)
  // A ref, not the state: two taps before the next render must still store one snapshot.
  const inFlight = useRef(false)

  const { share } = dataset.meta
  const nothingClassified = share.classifiedEntries === 0
  const provisional = share.provisional || dataset.matrix.provisional
  const blank = name.trim().length === 0
  // Names and icons are copied from the catalog, so saving waits until it has loaded.
  const loading = archetypesLoading || periodsLoading
  const disabled = loading || saving || nothingClassified || blank

  // The saved row is built from the same inputs; the name is a few bytes and left out of the estimate.
  const bytes = useMemo(() => {
    if (loading || nothingClassified) return null
    const draft = buildSnapshot({ id: PLACEHOLDER_ID, name: '', createdAt: new Date().toISOString(), dataset, archetypes, periods })
    return snapshotBytes(draft)
  }, [loading, nothingClassified, dataset, archetypes, periods])
  const large = bytes !== null && bytes > LARGE_BYTES
  // Every matching tournament, those still waiting for details included, as the Overview and the matrix count them.
  const total = dataset.matrix.tournaments
  const missing = total - share.tournamentsWithData

  async function save() {
    if (disabled || inFlight.current) return
    inFlight.current = true
    const id = newSnapshotId()
    setSaving(true)
    try {
      await saveSnapshot(buildSnapshot({ id, name, createdAt: new Date().toISOString(), dataset, archetypes, periods }))
    } catch {
      toast.error('Could not save the snapshot')
      inFlight.current = false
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
          maxLength={SNAPSHOT_NAME_MAX}
          className="min-h-10"
          onChange={event => setName(event.target.value)}
        />
      </div>
      <div className="grid gap-1 text-sm">
        <span className="break-words text-muted-foreground">{filterSummary(dataset.meta.filters, dataset.meta.window)}</span>
        <span>{basedOn(share.tournamentsWithData, total)}</span>
        <span className="tabular-nums">
          {`${plural(share.totalEntries, 'entry', 'entries')} (${share.classifiedEntries} classified) · ${plural(dataset.matrix.validPairings, 'valid pairing')}`}
        </span>
        {bytes !== null && <span className="text-muted-foreground tabular-nums">{`About ${sizeText(bytes)} when saved`}</span>}
      </div>
      {provisional && (
        <p className="text-sm text-muted-foreground">
          Some tournaments are live or not fully downloaded; this snapshot will be marked provisional
          {missing > 0 ? `. ${plural(missing, 'tournament')} still ${missing === 1 ? 'has' : 'have'} no data.` : ''}
        </p>
      )}
      {large && bytes !== null && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {`Large snapshot: ${sizeText(bytes)}. It syncs as one record; narrow the filters to make it smaller.`}
        </p>
      )}
      {nothingClassified && (
        <p className="text-sm text-destructive">
          Nothing to save: no classified entries.{' '}
          <Link to={META_PATHS.meta} className="font-medium underline underline-offset-4">
            Change the filters on the Meta page
          </Link>
        </p>
      )}
      <Button className="min-h-11" disabled={disabled} onClick={save}>
        {large ? 'Save anyway' : 'Save snapshot'}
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
