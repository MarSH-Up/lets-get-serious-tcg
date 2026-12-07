import { useState, type JSX, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { toast } from 'sonner'
import { ClipboardList, Table2, Target } from 'lucide-react'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { BentoGrid, BentoTile } from '@/components/bento'
import { basedOn, formatShare, plural, recordText, savedDay } from '@/components/meta/format'
import { UnreadableSnapshot } from '@/components/meta/UnreadableSnapshot'
import { Button } from '@/components/ui/button'
import { deleteSnapshot, plansUsingSnapshot, SnapshotInUseError } from '@/db/snapshotRepo'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { snapshotCellContext } from '@/meta/matrix'
import { exclusionLabel } from '@/meta/snapshotExclusions'
import { benchmarkHref, matchupsHref, META_PATHS, metaPlanHref } from '@/meta/paths'
import { useMetaSnapshot } from '@/meta/snapshotQueries'
import { isReadableSnapshot } from '@/meta/snapshotShape'
import type { MetaSnapshot, SnapshotArchetype, TestingPlan } from '@/types'

/**
 * A saved snapshot, rendered only from the stored object: this page never reads lgs-meta, mappings or the
 * live archetype catalog, so later downloads, remaps and renames cannot change what it shows (spec 5, 6.9).
 */

/** A day (YYYY-MM-DD) or a full timestamp, shown as its calendar day; anything else shows as stored. */
function dayText(value: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : value
}

function periodText(s: MetaSnapshot): string {
  if (s.period) return `${s.period.name} (${s.period.id}) v${s.period.version}`
  const { period } = s.methodology
  return period ? `${period.id} v${period.version}` : 'none'
}

function Disclosure(props: { label: string; children: ReactNode }): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-2 grid min-w-0 gap-2">
      <Button
        variant="outline"
        className="min-h-10 justify-start"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
      >
        {props.label}
      </Button>
      {open && props.children}
    </div>
  )
}

function archetypeFigures(a: SnapshotArchetype, classifiedEntries: number) {
  return {
    share: classifiedEntries === 0 ? 'No data' : formatShare(a.entries, classifiedEntries),
    entries: `${a.entries} of ${classifiedEntries} entries`,
    record:
      a.officialRecordEntries === 0
        ? 'Official record No data'
        : `Official record ${recordText(a.record)}${a.officialRecordEntries < a.entries ? ` (${a.officialRecordEntries} of ${a.entries} entries)` : ''}`,
  }
}

function ArchetypeList({ snapshot }: { snapshot: MetaSnapshot }): JSX.Element {
  return (
    <ul className="grid min-w-0 gap-1">
      {snapshot.archetypes.map(a => {
        const figures = archetypeFigures(a, snapshot.coverage.classifiedEntries)
        return (
          <li key={a.archetypeId} className="flex min-h-10 min-w-0 items-center gap-3 py-1">
            <ArchetypeSprite icons={a.iconsAtTime} name={a.nameAtTime} size={28} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{a.nameAtTime}</span>
              <span className="block text-xs text-muted-foreground">{figures.entries}</span>
              <span className="block text-xs text-muted-foreground">{figures.record}</span>
            </span>
            <span className="font-mono text-base font-semibold tabular-nums">{figures.share}</span>
          </li>
        )
      })}
    </ul>
  )
}

function ArchetypeTable({ snapshot }: { snapshot: MetaSnapshot }): JSX.Element {
  return (
    <div className="overflow-x-auto">
      <table aria-label="Archetypes" className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th className="py-2 pr-3 font-medium">Archetype</th>
            <th className="py-2 pr-3 text-right font-medium">Share</th>
            <th className="py-2 pr-3 text-right font-medium">Entries</th>
            <th className="py-2 text-right font-medium">Official record</th>
          </tr>
        </thead>
        <tbody>
          {snapshot.archetypes.map(a => {
            const figures = archetypeFigures(a, snapshot.coverage.classifiedEntries)
            return (
              <tr key={a.archetypeId} className="border-t border-border">
                <td className="py-2 pr-3">
                  <span className="flex min-h-10 items-center gap-2">
                    <ArchetypeSprite icons={a.iconsAtTime} name={a.nameAtTime} size={24} />
                    <span>{a.nameAtTime}</span>
                  </span>
                </td>
                <td className="py-2 pr-3 text-right font-mono font-semibold tabular-nums">{figures.share}</td>
                <td className="py-2 pr-3 text-right text-muted-foreground tabular-nums">{figures.entries}</td>
                <td className="py-2 text-right text-muted-foreground tabular-nums">
                  {figures.record.replace('Official record ', '')}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function CoverageBody({ snapshot }: { snapshot: MetaSnapshot }): JSX.Element {
  const { coverage } = snapshot
  const provisional = snapshotCellContext(snapshot).provisional
  const excluded = Object.entries(coverage.exclusions).filter(([, count]) => count > 0)
  return (
    <div className="grid min-w-0 gap-0.5 text-sm">
      <span>{basedOn(coverage.tournamentsWithData, coverage.tournaments)}</span>
      <span className="tabular-nums">{`${plural(coverage.totalEntries, 'entry', 'entries')} (${coverage.classifiedEntries} classified)`}</span>
      <span className="tabular-nums">{`${plural(coverage.validPairings, 'valid pairing')} of ${coverage.totalPairings}`}</span>
      <span className="text-xs text-muted-foreground tabular-nums">
        {`Matchup data · ${basedOn(coverage.pairingTournamentsWithData, coverage.tournaments)}`}
      </span>
      {coverage.aggregateMatches !== undefined && (
        <span className="text-xs text-muted-foreground tabular-nums">
          {`${plural(coverage.aggregateMatches, 'match', 'matches')} from aggregate matchup counts`}
        </span>
      )}
      {provisional && <span className="text-xs font-medium text-muted-foreground">Provisional</span>}
      <Disclosure label="Excluded from the counts">
        {excluded.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing was excluded</p>
        ) : (
          <ul aria-label="Exclusions" className="grid gap-1 text-xs">
            {excluded.map(([key, count]) => (
              <li key={key} className="flex justify-between gap-3 border-b border-border py-1 last:border-b-0">
                <span className="min-w-0 break-words">{exclusionLabel(key)}</span>
                <span className="font-medium tabular-nums">{count}</span>
              </li>
            ))}
          </ul>
        )}
      </Disclosure>
    </div>
  )
}

function MethodologyBody({ snapshot }: { snapshot: MetaSnapshot }): JSX.Element {
  const { methodology, dataRange, sources } = snapshot
  const versions: Array<[string, string]> = [
    ['Statistics', methodology.statsDefinitions],
    ['Aggregation', methodology.aggregationRules],
    ['Exclusions', methodology.exclusionRules],
    ['Allocation', methodology.allocationAlgorithm],
    ['Mapping set', methodology.mappingSet],
  ]
  const events =
    dataRange.firstEvent !== null && dataRange.lastEvent !== null
      ? `First event ${dayText(dataRange.firstEvent)} · last event ${dayText(dataRange.lastEvent)}`
      : 'No events in range'
  return (
    <div className="grid min-w-0 gap-1 text-sm">
      <dl className="grid gap-0.5 text-xs">
        {versions.map(([label, value]) => (
          <div key={label} className="flex min-w-0 justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 text-right font-mono break-all">{value}</dd>
          </div>
        ))}
      </dl>
      <span>{`Period: ${periodText(snapshot)}`}</span>
      <span>{`Data range ${dayText(dataRange.from)} to ${dayText(dataRange.to)}`}</span>
      <span className="text-xs text-muted-foreground">{events}</span>
      <Disclosure label={plural(sources.length, 'source')}>
        <ul className="grid gap-1 text-xs">
          {sources.map(source => (
            <li key={`${source.provider}:${source.externalId}`} className="flex min-w-0 justify-between gap-3 py-1">
              <span className="min-w-0 break-words">{source.name}</span>
              <span className="text-muted-foreground tabular-nums">{dayText(source.date)}</span>
            </li>
          ))}
        </ul>
      </Disclosure>
    </div>
  )
}

function PlanLinks({ plans }: { plans: TestingPlan[] }): JSX.Element {
  return (
    <ul className="grid min-w-0 gap-1">
      {plans.map(plan => (
        <li key={plan.id}>
          <Link
            to={`/testing/${encodeURIComponent(plan.id)}`}
            className="flex min-h-10 items-center text-sm font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {plan.name}
          </Link>
        </li>
      ))}
    </ul>
  )
}

function UsedByBody({ plans }: { plans: TestingPlan[] | undefined }): JSX.Element {
  if (plans === undefined) return <span className="text-sm text-muted-foreground">Loading…</span>
  if (plans.length === 0) return <span className="text-sm text-muted-foreground">No plan uses this snapshot yet</span>
  return <PlanLinks plans={plans} />
}

function DeleteSection({ snapshot, plans }: { snapshot: MetaSnapshot; plans: TestingPlan[] | undefined }): JSX.Element {
  const navigate = useNavigate()
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const blockedBy = plans ?? []

  async function remove() {
    setBusy(true)
    try {
      await deleteSnapshot(snapshot.id)
    } catch (error) {
      setBusy(false)
      setAsked(false)
      toast.error(error instanceof SnapshotInUseError ? error.message : 'Could not delete the snapshot')
      return
    }
    navigate(META_PATHS.snapshots)
  }

  if (!asked) {
    return (
      <Button variant="destructive" className="min-h-10 self-start" onClick={() => setAsked(true)}>
        Delete snapshot
      </Button>
    )
  }
  // Plans made from this snapshot refuse the delete: say so with their links instead of asking to confirm.
  if (blockedBy.length > 0) {
    return (
      <div role="group" aria-label="Delete refused" className="grid gap-2 rounded-2xl border border-border bg-card p-4">
        <p className="text-sm font-medium">Cannot delete this snapshot: plans were made from it. Delete or change them first.</p>
        <PlanLinks plans={blockedBy} />
        <Button variant="outline" className="min-h-10 self-start" onClick={() => setAsked(false)}>
          Close
        </Button>
      </div>
    )
  }
  return (
    <div role="group" aria-label="Confirm delete" className="grid gap-3 rounded-2xl border border-destructive/25 bg-destructive/5 p-4">
      <p className="text-sm break-words">{`Delete "${snapshot.name}"? This cannot be undone.`}</p>
      <div className="flex gap-3">
        <Button variant="outline" className="min-h-10 flex-1" disabled={busy} onClick={() => setAsked(false)}>
          Cancel
        </Button>
        <Button variant="destructive" className="min-h-10 flex-1" disabled={busy} onClick={remove}>
          Delete
        </Button>
      </div>
    </div>
  )
}

function SnapshotView({ snapshot }: { snapshot: MetaSnapshot }): JSX.Element {
  const isDesktop = useIsDesktop()
  const plans = useLiveQuery(() => plansUsingSnapshot(snapshot.id), [snapshot.id])
  const header = (
    <header className="grid min-w-0 gap-0.5">
      <Link to={META_PATHS.snapshots} className="flex min-h-10 items-center text-sm text-muted-foreground underline-offset-4 hover:underline">
        All snapshots
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight break-words">{snapshot.name}</h1>
      <p className="text-sm text-muted-foreground">{`Saved ${savedDay(snapshot.createdAt)}`}</p>
      <p className="text-sm text-muted-foreground">Frozen: later downloads and mappings do not change it</p>
    </header>
  )
  const coverage = (
    <BentoTile size="2x1" title="Coverage">
      <CoverageBody snapshot={snapshot} />
    </BentoTile>
  )
  const archetypes = (
    <BentoTile size="2x2" title="Archetypes">
      {snapshot.archetypes.length === 0 ? (
        <span className="text-sm text-muted-foreground">No data</span>
      ) : isDesktop ? (
        <ArchetypeTable snapshot={snapshot} />
      ) : (
        <ArchetypeList snapshot={snapshot} />
      )}
      <span className="mt-2 text-xs text-muted-foreground">Share of classified entries</span>
    </BentoTile>
  )
  const links = [
    <BentoTile key="matrix" size="1x1" icon={<Table2 />} to={matchupsHref(snapshot.id)} title="Matchup matrix">
      <span className="text-xs text-muted-foreground">Frozen cells</span>
    </BentoTile>,
    <BentoTile key="benchmark" size="1x1" icon={<Target />} to={benchmarkHref(snapshot.id)} title="Benchmark">
      <span className="text-xs text-muted-foreground">Your decks against it</span>
    </BentoTile>,
    <BentoTile key="plan" size="1x1" icon={<ClipboardList />} to={metaPlanHref(snapshot.id)} title="Plan from this snapshot">
      <span className="text-xs text-muted-foreground">Split a test budget</span>
    </BentoTile>,
  ]
  const methodology = (
    <BentoTile size="2x1" title="Methodology">
      <MethodologyBody snapshot={snapshot} />
    </BentoTile>
  )
  const usedBy = (
    <BentoTile size="2x1" title="Used by plans">
      <UsedByBody plans={plans} />
    </BentoTile>
  )

  if (isDesktop) {
    return (
      <div className="mx-auto grid max-w-6xl gap-6 p-8">
        {header}
        <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start gap-6">
          <div className="grid min-w-0 gap-3">
            {coverage}
            {archetypes}
          </div>
          <div className="grid min-w-0 gap-3">
            <div className="grid grid-cols-3 gap-3">{links}</div>
            {methodology}
            {usedBy}
            <DeleteSection snapshot={snapshot} plans={plans} />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="grid min-w-0 gap-4 px-4 pt-3 pb-6">
      {header}
      <BentoGrid>
        {coverage}
        {archetypes}
        {links}
        {methodology}
        {usedBy}
      </BentoGrid>
      <DeleteSection snapshot={snapshot} plans={plans} />
    </div>
  )
}

/** Route /meta/snapshots/:id. */
export function SnapshotDetail(): JSX.Element {
  const { id } = useParams()
  const snapshot = useMetaSnapshot(id)
  if (snapshot === undefined) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>
  if (snapshot === null) {
    return (
      <div className="grid gap-3 p-4">
        <h1 className="text-xl font-semibold tracking-tight">Snapshot not found</h1>
        <Link to={META_PATHS.snapshots} className="flex min-h-10 items-center text-sm underline underline-offset-4">
          All snapshots
        </Link>
      </div>
    )
  }
  if (!isReadableSnapshot(snapshot)) return <UnreadableDetail id={String(snapshot.id)} />
  return <SnapshotView snapshot={snapshot} />
}

function UnreadableDetail({ id }: { id: string }): JSX.Element {
  const navigate = useNavigate()
  return (
    <div className="grid min-w-0 gap-4 px-4 pt-5 pb-6">
      <h1 className="text-2xl font-semibold tracking-tight">Snapshot</h1>
      <UnreadableSnapshot id={id} onDeleted={() => navigate(META_PATHS.snapshots)} />
      <Link to={META_PATHS.snapshots} className="flex min-h-10 items-center text-sm underline underline-offset-4">
        All snapshots
      </Link>
    </div>
  )
}
