import { useState, type JSX } from 'react'
import { useNavigate } from 'react-router-dom'
import { Camera } from 'lucide-react'
import { BentoGrid, BentoTile } from '@/components/bento'
import { filterSummary, plural, savedDay } from '@/components/meta/format'
import { SaveSnapshotSheet } from '@/components/meta/SaveSnapshotSheet'
import { UnreadableSnapshot } from '@/components/meta/UnreadableSnapshot'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { useMetaDataset } from '@/meta/dataset'
import { useMetaFilters } from '@/meta/filters'
import { snapshotCellContext } from '@/meta/matrix'
import { snapshotHref } from '@/meta/paths'
import { useMetaSnapshots } from '@/meta/snapshotQueries'
import { isReadableSnapshot } from '@/meta/snapshotShape'
import type { MetaSnapshot } from '@/types'

function SnapshotTile({ snapshot }: { snapshot: MetaSnapshot }): JSX.Element {
  const { name, createdAt, filters, dataRange, coverage } = snapshot
  const provisional = snapshotCellContext(snapshot).provisional
  return (
    <BentoTile size="2x1" to={snapshotHref(snapshot.id)} title={name}>
      <span className="text-xs text-muted-foreground">{`Saved ${savedDay(createdAt)}`}</span>
      <span className="mt-0.5 text-xs break-words text-muted-foreground">
        {filterSummary(filters, { from: dataRange.from, to: dataRange.to })}
      </span>
      <span className="mt-auto flex items-center gap-2 pt-2 text-xs">
        <span className="tabular-nums">{plural(coverage.tournaments, 'tournament')}</span>
        {provisional && <span className="rounded-full bg-muted px-2 py-0.5 font-medium">Provisional</span>}
      </span>
    </BentoTile>
  )
}

/** Route /meta/snapshots: every saved snapshot, and the entry to save the current meta view as a new one. */
export function SnapshotList(): JSX.Element {
  const isDesktop = useIsDesktop()
  const navigate = useNavigate()
  const { filters } = useMetaFilters()
  const dataset = useMetaDataset(filters)
  const snapshots = useMetaSnapshots()
  const [saving, setSaving] = useState(false)

  const heading = (
    <header className="grid min-w-0 gap-0.5">
      <h1 className="text-2xl font-semibold tracking-tight">Snapshots</h1>
      <p className="text-sm text-muted-foreground">Frozen copies of the meta: later downloads and mappings never change them.</p>
    </header>
  )

  return (
    <div className={isDesktop ? 'mx-auto grid max-w-3xl gap-6 p-8' : 'grid min-w-0 gap-4 px-4 pt-5 pb-6'}>
      {heading}
      <BentoGrid>
        {dataset ? (
          <BentoTile size="2x1" icon={<Camera />} title="Save current meta" onClick={() => setSaving(true)}>
            <span className="text-xs text-muted-foreground">{filterSummary(dataset.meta.filters, dataset.meta.window)}</span>
          </BentoTile>
        ) : (
          <BentoTile size="2x1" icon={<Camera />} title="Save current meta" className="opacity-60">
            <span className="text-xs text-muted-foreground">Loading meta…</span>
          </BentoTile>
        )}
        {snapshots === undefined ? (
          <BentoTile size="2x1">
            <span className="text-sm text-muted-foreground">Loading…</span>
          </BentoTile>
        ) : snapshots.length === 0 ? (
          <BentoTile size="2x1" title="No snapshots yet">
            <span className="text-sm text-muted-foreground">Save the current meta to keep a frozen copy of it.</span>
          </BentoTile>
        ) : (
          snapshots.map(snapshot =>
            isReadableSnapshot(snapshot) ? (
              <SnapshotTile key={snapshot.id} snapshot={snapshot} />
            ) : (
              <UnreadableSnapshot key={String(snapshot.id)} id={String(snapshot.id)} />
            ),
          )
        )}
      </BentoGrid>
      {dataset && (
        <SaveSnapshotSheet
          open={saving}
          onOpenChange={setSaving}
          dataset={dataset}
          onSaved={id => navigate(snapshotHref(id))}
        />
      )}
    </div>
  )
}
