import { useMemo, useState, type JSX, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { SlidersHorizontal } from 'lucide-react'
import { BentoGrid, BentoTile } from '@/components/bento'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { Chip, ChipGroup } from '@/components/meta/Chip'
import { FilterBar } from '@/components/meta/FilterBar'
import { FilterSheet } from '@/components/meta/FilterSheet'
import { MetaSheet } from '@/components/meta/MetaSheet'
import { basedOn, filterSummary, formatShare, plural, rateText, recordText } from '@/components/meta/format'
import { Button } from '@/components/ui/button'
import { useArchetypes } from '@/hooks/useArchetypes'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { useMetaDataset, type MetaDataset } from '@/meta/dataset'
import { useMetaFilters } from '@/meta/filters'
import { useMetaTournaments } from '@/meta/hooks'
import { archetypeHref } from '@/meta/paths'
import { useCompetitivePeriods } from '@/meta/periods'
import type { MetaTournament } from '@/meta/types'
import { shareTrend, tournamentsPerWeek, winRateTrend, type ShareTrendPoint, type TrendBucket, type WinRateTrendPoint } from '@/meta/trends'
import { winRate } from '@/utils/wilson'

const TOP_ARCHETYPES = 6
const SHARE_TITLE = 'Meta share by week'
const RATE_TITLE = 'Win rate by week (valid pairing record)'
const DAY_MS = 86_400_000

/** Same key as the matchup matrix page, same 'true' / 'false' format, so both pages share the toggle. */
const MIRRORS_KEY = 'lgs.meta.matrix.mirrors'

function readMirrors(): boolean {
  try {
    return localStorage.getItem(MIRRORS_KEY) === 'true'
  } catch {
    return false
  }
}

function writeMirrors(on: boolean): void {
  try {
    localStorage.setItem(MIRRORS_KEY, String(on))
  } catch {
    return
  }
}

/** What the week labels need beyond the bucket: the year when the window spans two. */
interface LabelStyle {
  years: boolean
}

function dayLabel(day: string, { years }: LabelStyle): string {
  return new Date(`${day}T00:00:00.000Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(years ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  })
}

/** "Oct 31 to Nov 1" when the window clips the week, else null. */
function partialRange(bucket: TrendBucket, style: LabelStyle): string | null {
  const monday = Date.parse(`${bucket.key}T00:00:00.000Z`)
  const sunday = new Date(monday + 6 * DAY_MS).toISOString().slice(0, 10)
  if (bucket.from === bucket.key && bucket.to === sunday) return null
  return `${dayLabel(bucket.from, style)} to ${dayLabel(bucket.to, style)}`
}

/**
 * Organizers of the stored tournaments for the filter sheet: named ones first, then the id fallbacks
 * (the list endpoint carries only the id; the name arrives with details).
 */
function organizerOptions(ts: MetaTournament[]): Array<{ id: string; name: string }> {
  const names = new Map<string, string | null>()
  for (const t of ts) {
    if (t.organizerId === null) continue
    if (t.organizerName || !names.has(t.organizerId)) names.set(t.organizerId, t.organizerName || null)
  }
  const named = [...names].flatMap(([id, name]) => (name ? [{ id, name }] : []))
  const unnamed = [...names].flatMap(([id, name]) => (name ? [] : [{ id, name: `Organizer ${id}` }]))
  return [
    ...named.sort((a, b) => a.name.localeCompare(b.name)),
    ...unnamed.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
  ]
}

interface ShareCell {
  /** Null reads "No data". */
  value: string | null
  entries: string
  fraction: number
  tournaments: number
  /** Short notes after the figure: small sample, tournaments awaiting details, provisional. */
  notes: string[]
}

function shareCell(point: ShareTrendPoint, archetypeId: string, awaiting: number): ShareCell {
  const { share } = point
  const provisional = (share.provisional && point.tournaments > 0) || awaiting > 0
  const waiting = awaiting > 0 ? `${awaiting} awaiting details` : null
  if (share.classifiedEntries === 0) {
    return { value: null, entries: '', fraction: 0, tournaments: point.tournaments, notes: [waiting, provisional ? 'Provisional' : null].filter(isText) }
  }
  const row = share.rows.find(r => r.archetypeId === archetypeId)
  const numerator = row?.share.numerator ?? 0
  const denominator = share.classifiedEntries
  const small = winRate(numerator, denominator).small
  return {
    value: formatShare(numerator, denominator),
    entries: `${numerator} of ${denominator} entries`,
    fraction: numerator / denominator,
    tournaments: point.tournaments,
    notes: [small ? 'Small sample' : null, waiting, provisional ? 'Provisional' : null].filter(isText),
  }
}

function isText(value: string | null): value is string {
  return value !== null
}

interface RateCell {
  value: string
  /** Record and sample; null at n = 0. */
  detail: string | null
  /** Short notes after the figure: small sample, the mirror contribution, awaiting details, provisional. */
  notes: string[]
}

/**
 * The sample is matches: the non-mirror matches plus, when mirrors are on, the mirror cell's match count.
 * The mirror cell's own W-L-T are player observations (two per match) and never form a record or a sample.
 */
function rateCell(point: WinRateTrendPoint, awaiting: number): RateCell {
  const { overall } = point
  const { mirror, nonMirror } = overall
  const mirrorCounted = overall.includeMirrors && mirror !== null
  const n = nonMirror.n + (mirrorCounted ? mirror.n : 0)
  const record = recordText({ wins: nonMirror.W, losses: nonMirror.L, ties: nonMirror.T })
  const mirrorNote = !mirror
    ? null
    : mirrorCounted
      ? `Includes ${plural(mirror.n, 'mirror match', 'mirror matches')}`
      : `${plural(mirror.n, 'mirror match', 'mirror matches')} not counted`
  const hasRate = overall.rate !== null
  return {
    value: rateText(overall.rate),
    detail: hasRate ? `${record}${mirrorCounted ? ' non-mirror' : ''} · n=${n}` : null,
    notes: [
      hasRate && winRate(nonMirror.W, n).small ? 'Small sample' : null,
      mirrorNote,
      awaiting > 0 ? `${awaiting} awaiting details` : null,
      point.provisional || awaiting > 0 ? 'Provisional' : null,
    ].filter(isText),
  }
}

function useTrendData(data: MetaDataset | undefined, archetypeIds: string[], includeMirrors: boolean, phase: MetaDataset['meta']['filters']['phase']) {
  return useMemo(() => {
    if (!data) return undefined
    const window = data.meta.window
    const shares = shareTrend({
      tournaments: data.meta.deduped,
      standings: data.standings,
      aggregates: data.meta.rows.aggregates,
      resolve: data.resolve,
      now: data.now,
      window,
    })
    const rates = new Map(
      archetypeIds.map(archetypeId => [
        archetypeId,
        winRateTrend({
          tournaments: data.meta.deduped,
          pairings: data.pairings,
          standings: data.standings,
          aggregateMatchups: data.aggregateMatchups,
          resolve: data.resolve,
          phase,
          now: data.now,
          window,
          archetypeId,
          includeMirrors,
        }),
      ]),
    )
    const awaiting = tournamentsPerWeek(data.meta.result.awaitingDetails, window)
    return { shares, rates, awaiting }
  }, [data, archetypeIds, includeMirrors, phase])
}

function ArchetypeName(props: { id: string; name: string; icons: string[] }): JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <ArchetypeSprite icons={props.icons} name={props.name} size={24} />
      <Link to={archetypeHref(props.id)} className="inline-flex min-h-10 min-w-0 items-center truncate text-sm font-semibold underline-offset-2 hover:underline">
        {props.name}
      </Link>
    </span>
  )
}

function WeekLabel({ bucket, style }: { bucket: TrendBucket; style: LabelStyle }): JSX.Element {
  const partial = partialRange(bucket, style)
  return (
    <span className="min-w-0 text-sm font-medium">
      <span>{`Week of ${dayLabel(bucket.key, style)}`}</span>
      {partial && <span className="ml-1 text-xs font-normal text-muted-foreground">{`Partial week: ${partial}`}</span>}
    </span>
  )
}

function ShareRows(props: { points: ShareTrendPoint[]; archetypeId: string; awaiting: Map<string, number>; style: LabelStyle }): JSX.Element {
  const { points, archetypeId, awaiting, style } = props
  const cells = points.map(p => shareCell(p, archetypeId, awaiting.get(p.bucket.key) ?? 0))
  const max = Math.max(0, ...cells.map(c => c.fraction))
  return (
    <ul className="grid min-w-0 gap-3">
      {points.map((point, i) => {
        const cell = cells[i]
        return (
          <li key={point.bucket.key} className="grid min-w-0 gap-1">
            <div className="flex min-w-0 items-baseline justify-between gap-3">
              <WeekLabel bucket={point.bucket} style={style} />
              <span className="font-mono text-base font-semibold tabular-nums">{cell.value ?? 'No data'}</span>
            </div>
            <div aria-hidden className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary" style={{ width: max > 0 ? `${(cell.fraction / max) * 100}%` : '0%' }} />
            </div>
            <span className="text-xs text-muted-foreground">
              {[cell.entries || null, plural(cell.tournaments, 'tournament'), ...cell.notes].filter(Boolean).join(' · ')}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function RateRows(props: { points: WinRateTrendPoint[]; awaiting: Map<string, number>; style: LabelStyle }): JSX.Element {
  const { points, awaiting, style } = props
  return (
    <ul className="grid min-w-0 gap-3">
      {points.map(point => {
        const cell = rateCell(point, awaiting.get(point.bucket.key) ?? 0)
        return (
          <li key={point.bucket.key} className="grid min-w-0 gap-0.5">
            <div className="flex min-w-0 items-baseline justify-between gap-3">
              <WeekLabel bucket={point.bucket} style={style} />
              <span className="font-mono text-base font-semibold tabular-nums">{cell.value}</span>
            </div>
            <span className="text-xs text-muted-foreground">
              {[cell.detail, ...cell.notes].filter(Boolean).join(' · ')}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function WeekTable(props: { title: string; buckets: TrendBucket[]; style: LabelStyle; rows: Array<{ id: string; name: string; icons: string[]; cells: ReactNode[] }> }): JSX.Element {
  const { title, buckets, style, rows } = props
  return (
    <div className="overflow-x-auto">
      <table aria-label={title} className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="py-2 pr-3 font-medium">Archetype</th>
            {buckets.map(b => (
              <th key={b.key} scope="col" title={`Week of ${dayLabel(b.key, style)}`} className="px-2 py-2 text-right font-medium">
                <div>{dayLabel(b.key, style)}</div>
                {partialRange(b, style) && <div className="text-xs font-normal">{`Partial week: ${partialRange(b, style)}`}</div>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id} className="border-t border-border align-top">
              <td className="py-2 pr-3">
                <ArchetypeName id={row.id} name={row.name} icons={row.icons} />
              </td>
              {row.cells.map((cell, i) => (
                <td key={buckets[i].key} className="px-2 py-2 text-right tabular-nums">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Small({ children }: { children: ReactNode }): JSX.Element {
  return <div className="text-xs text-muted-foreground">{children}</div>
}

export function MetaTrends(): JSX.Element {
  const isDesktop = useIsDesktop()
  const { filters, setFilters, reset } = useMetaFilters()
  const data = useMetaDataset(filters)
  const tournaments = useMetaTournaments()
  const { periods } = useCompetitivePeriods()
  const { getArchetype } = useArchetypes()
  const [picked, setPicked] = useState<string | null>(null)
  const [includeMirrors, setIncludeMirrors] = useState(readMirrors)
  const [sheet, setSheet] = useState<'filters' | 'archetypes' | null>(null)

  const shareRows = useMemo(() => data?.meta.share.rows ?? [], [data])
  const top = useMemo(() => shareRows.slice(0, TOP_ARCHETYPES).map(r => r.archetypeId), [shareRows])
  const selected = picked !== null && shareRows.some(r => r.archetypeId === picked) ? picked : (top[0] ?? null)
  const rateIds = useMemo(() => (isDesktop ? top : selected === null ? [] : [selected]), [isDesktop, top, selected])
  const trend = useTrendData(data, rateIds, includeMirrors, filters.phase)

  const organizers = useMemo(() => organizerOptions(tournaments ?? []), [tournaments])
  const countries = useMemo(() => [...new Set((tournaments ?? []).flatMap(t => (t.country ? [t.country] : [])))].sort(), [tournaments])

  if (!data || !trend) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>

  const { meta } = data
  const total = meta.deduped.length + meta.result.awaitingDetails.length
  const pending = total - meta.share.tournamentsWithData
  const coverage = `${basedOn(meta.share.tournamentsWithData, total)}${pending > 0 ? ` · ${pending} pending` : ''}`
  const provisional = meta.share.provisional || meta.result.awaitingDetails.length > 0
  const summary = filterSummary(filters, meta.window)
  const describe = (id: string) => {
    const archetype = getArchetype(id)
    return { id, name: archetype?.name ?? id, icons: archetype?.icons ?? [] }
  }
  const buckets = trend.shares.map(p => p.bucket)
  const style: LabelStyle = { years: meta.window.from.slice(0, 4) !== meta.window.to.slice(0, 4) }
  const awaitingOf = (b: TrendBucket) => trend.awaiting.get(b.key) ?? 0
  const close = (open: boolean) => {
    if (!open) setSheet(null)
  }

  const sheets = (
    <>
      <FilterSheet
        open={sheet === 'filters'}
        onOpenChange={close}
        filters={filters}
        onChange={setFilters}
        onReset={reset}
        window={meta.window}
        periods={periods}
        organizers={organizers}
        countries={countries}
      />
      <MetaSheet open={sheet === 'archetypes'} onOpenChange={close} title="All archetypes" description={coverage}>
        <ul className="grid min-w-0 gap-1">
          {shareRows.map(r => {
            const a = describe(r.archetypeId)
            return (
              <li key={r.archetypeId}>
                <button
                  type="button"
                  aria-pressed={r.archetypeId === selected}
                  onClick={() => {
                    setPicked(r.archetypeId)
                    setSheet(null)
                  }}
                  className="flex min-h-10 w-full min-w-0 items-center gap-3 rounded-lg px-2 py-1 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:bg-muted"
                >
                  <ArchetypeSprite icons={a.icons} name={a.name} size={24} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{a.name}</span>
                  <span className="font-mono text-sm tabular-nums">{formatShare(r.share.numerator, r.share.denominator)}</span>
                </button>
              </li>
            )
          })}
        </ul>
      </MetaSheet>
    </>
  )

  const noData = (
    <>
      <p className="text-sm">No data for these filters.</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Nothing downloaded matches yet. Trends never download anything; open Meta to download tournaments or change the filters.
      </p>
      <Link to="/meta" className="mt-3 inline-flex min-h-10 items-center self-start rounded-md border border-border px-3 text-sm font-medium">
        Open Meta
      </Link>
    </>
  )

  const mirrorToggle = (
    <Chip pressed={includeMirrors} onClick={() => {
        writeMirrors(!includeMirrors)
        setIncludeMirrors(!includeMirrors)
      }}>
      Include mirrors
    </Chip>
  )

  if (isDesktop) {
    const shareTable = top.map(id => {
      const a = describe(id)
      return {
        ...a,
        cells: trend.shares.map(p => {
          const cell = shareCell(p, id, awaitingOf(p.bucket))
          const lines = [cell.entries.replace(' entries', '') || null, ...cell.notes].filter(Boolean).join(' · ')
          if (cell.value === null && cell.notes.length === 0) return 'No data'
          return (
            <>
              <div className="font-mono font-semibold">{cell.value ?? 'No data'}</div>
              <Small>{lines}</Small>
            </>
          )
        }),
      }
    })
    const rateTable = top.map(id => {
      const a = describe(id)
      return {
        ...a,
        cells: (trend.rates.get(id) ?? []).map(p => {
          const cell = rateCell(p, awaitingOf(p.bucket))
          if (cell.detail === null && cell.notes.length === 0) return cell.value
          return (
            <>
              <div className="font-mono font-semibold">{cell.value}</div>
              <Small>{[cell.detail, ...cell.notes].filter(Boolean).join(' · ')}</Small>
            </>
          )
        }),
      }
    })
    return (
      <div className="mx-auto flex max-w-6xl flex-col gap-6 p-8">
        <header className="grid content-start gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Trends</h1>
          <p className="text-sm text-muted-foreground">{summary}</p>
        </header>
        <FilterBar filters={filters} onChange={setFilters} onReset={reset} window={meta.window} onOpenSheet={() => setSheet('filters')} />
        <p className="text-sm text-muted-foreground">
          {coverage}
          {provisional ? ' · Provisional' : ''}
        </p>
        {top.length === 0 ? (
          <BentoTile size="2x1" title="No data">
            {noData}
          </BentoTile>
        ) : (
          <>
            <section className="grid gap-2 rounded-2xl border border-border bg-card p-4 shadow-(--lgs-shadow1)">
              <h2 className="text-sm font-semibold tracking-tight">{SHARE_TITLE}</h2>
              <WeekTable title={SHARE_TITLE} buckets={buckets} style={style} rows={shareTable} />
              <p className="text-xs text-muted-foreground">Share of classified entries in tournaments that started that week (UTC).</p>
            </section>
            <section className="grid gap-2 rounded-2xl border border-border bg-card p-4 shadow-(--lgs-shadow1)">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold tracking-tight">{RATE_TITLE}</h2>
                {mirrorToggle}
              </div>
              <WeekTable title={RATE_TITLE} buckets={buckets} style={style} rows={rateTable} />
            </section>
          </>
        )}
        {sheets}
      </div>
    )
  }

  const chipIds = selected !== null && !top.includes(selected) ? [...top, selected] : top
  const selectedArchetype = selected === null ? null : describe(selected)
  const selectedRates = selected === null ? undefined : trend.rates.get(selected)

  return (
    <div className="grid min-w-0 gap-4 px-4 pt-5 pb-6">
      <header className="grid min-w-0 gap-0.5">
        <h1 className="text-2xl font-semibold tracking-tight">Trends</h1>
        <p className="text-sm break-words text-muted-foreground">{summary}</p>
      </header>
      <BentoGrid>
        <BentoTile size="2x1" title="Coverage">
          <span className="text-sm">{coverage}</span>
          {provisional && <span className="text-xs text-muted-foreground">Provisional</span>}
          <Button variant="outline" className="mt-auto min-h-10 self-start" onClick={() => setSheet('filters')}>
            <SlidersHorizontal aria-hidden />
            Filters
          </Button>
        </BentoTile>
        {selectedArchetype === null ? (
          <BentoTile size="2x2" title="No data">
            {noData}
          </BentoTile>
        ) : (
          <>
            <BentoTile size="2x1" title="Archetype">
              <ChipGroup label="Archetype" hideLabel>
                {chipIds.map(id => (
                  <Chip key={id} pressed={id === selected} onClick={() => setPicked(id)}>
                    {describe(id).name}
                  </Chip>
                ))}
                {shareRows.length > TOP_ARCHETYPES && <Chip pressed={false} onClick={() => setSheet('archetypes')}>More</Chip>}
              </ChipGroup>
            </BentoTile>
            <BentoTile size="2x2" title={SHARE_TITLE}>
              <ArchetypeName {...selectedArchetype} />
              <ShareRows points={trend.shares} archetypeId={selectedArchetype.id} awaiting={trend.awaiting} style={style} />
              <p className="mt-3 text-xs text-muted-foreground">Share of classified entries in tournaments that started that week (UTC). Bars scale to the highest week.</p>
            </BentoTile>
            <BentoTile size="2x2" title={RATE_TITLE}>
              <div className="mb-2 flex items-center justify-between gap-3">
                <ArchetypeName {...selectedArchetype} />
                {mirrorToggle}
              </div>
              <RateRows points={selectedRates ?? []} awaiting={trend.awaiting} style={style} />
            </BentoTile>
          </>
        )}
      </BentoGrid>
      {sheets}
    </div>
  )
}
