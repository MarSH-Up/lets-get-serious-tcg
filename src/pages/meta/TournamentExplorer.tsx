import { useMemo, useState, type JSX } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ExternalLinkIcon } from 'lucide-react'
import { toast } from 'sonner'
import { BentoTile } from '@/components/bento'
import { DownloadPrompt } from '@/components/meta/DownloadPrompt'
import { SETTING_LABEL, STATUS_LABEL, filterSummary, playersLabel, plural, tournamentDay } from '@/components/meta/format'
import { Button } from '@/components/ui/button'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { useMetaFilters } from '@/meta/filters'
import { tournamentHref, useFilteredMeta, useLiveJobIds, useNow } from '@/meta/hooks'
import { tournamentStatus } from '@/meta/status'
import { jobId } from '@/meta/sync/jobs'
import { holds, planSelection, type TournamentEndpoint } from '@/meta/sync/planner'
import { requestDownload } from '@/meta/sync/useMetaSync'
import type { MetaTournament } from '@/meta/types'
import { cn } from '@/lib/utils'

type EndpointState = 'held' | 'queued' | 'missing'

const ENDPOINTS: Array<{ endpoint: TournamentEndpoint; label: string }> = [
  { endpoint: 'standings', label: 'Standings' },
  { endpoint: 'details', label: 'Details' },
  { endpoint: 'pairings', label: 'Pairings' },
]

const BADGE: Record<EndpointState, string> = {
  held: 'border-transparent bg-lgs-win/10 text-foreground',
  queued: 'border-transparent bg-muted text-foreground',
  missing: 'border-dashed border-border text-muted-foreground',
}

function endpointState(t: MetaTournament, endpoint: TournamentEndpoint, live: Set<string>): EndpointState {
  if (holds(t, endpoint)) return 'held'
  const id = jobId({ provider: t.provider, endpoint, tournamentId: t.id, page: null })
  return live.has(id) ? 'queued' : 'missing'
}

interface RowProps {
  t: MetaTournament
  live: Set<string>
  now: number
  selected: boolean
  onToggle: (id: string) => void
  /** The filter query string, carried to the detail so its way back shows the same list. */
  search: string
}

function Badges({ t, live }: Pick<RowProps, 't' | 'live'>) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {ENDPOINTS.map(({ endpoint, label }) => {
        const state = endpointState(t, endpoint, live)
        return (
          <span key={endpoint} className={cn('rounded-full border px-2 py-0.5 text-xs font-medium', BADGE[state])}>
            {`${label}: ${state}`}
          </span>
        )
      })}
    </span>
  )
}

function SourceLink({ t }: { t: MetaTournament }) {
  const url = t.provenance.sourceUrl
  if (!url) return <span className="text-xs text-muted-foreground">No source link</span>
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-10 items-center gap-1 text-sm font-medium whitespace-nowrap underline-offset-4 hover:underline"
    >
      Source · {t.provenance.sourceName}
      <ExternalLinkIcon aria-hidden className="size-3.5" />
    </a>
  )
}

function SelectBox({ t, selected, onToggle }: Pick<RowProps, 't' | 'selected' | 'onToggle'>) {
  const downloadable = planSelection([t], 'manual').length > 0
  return (
    <label className="inline-flex min-h-10 min-w-10 shrink-0 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        className="size-5 accent-primary"
        aria-label={`Select ${t.name}`}
        checked={selected}
        disabled={!downloadable}
        onChange={() => onToggle(t.id)}
      />
    </label>
  )
}

function rowFacts(t: MetaTournament, now: number) {
  return {
    day: tournamentDay(t.date),
    players: playersLabel(t.players),
    setting: SETTING_LABEL[t.classification.setting],
    status: STATUS_LABEL[tournamentStatus(t, new Date(now))],
  }
}

function TournamentTile(props: RowProps) {
  const { t, now } = props
  const facts = rowFacts(t, now)
  return (
    <li data-tournament={t.id}>
      <BentoTile size="2x1" className="gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <SelectBox {...props} />
          <div className="min-w-0 flex-1">
            <Link to={`${tournamentHref(t.id)}${props.search}`} className="inline-flex min-h-10 items-center font-semibold break-words">
              {t.name}
            </Link>
            <p className="text-xs text-muted-foreground">
              {[facts.day, facts.players, facts.setting, facts.status].join(' · ')}
            </p>
          </div>
        </div>
        <Badges t={t} live={props.live} />
        <SourceLink t={t} />
      </BentoTile>
    </li>
  )
}

function TournamentRow(props: RowProps) {
  const { t, now } = props
  const facts = rowFacts(t, now)
  return (
    <tr data-tournament={t.id} className="border-t border-border align-middle">
      <td className="py-1 pr-2">
        <SelectBox {...props} />
      </td>
      <td className="py-2 pr-3">
        <Link to={`${tournamentHref(t.id)}${props.search}`} className="font-medium underline-offset-4 hover:underline">
          {t.name}
        </Link>
      </td>
      <td className="py-2 pr-3 whitespace-nowrap tabular-nums">{facts.day}</td>
      <td className="py-2 pr-3 tabular-nums">{t.players ?? '—'}</td>
      <td className="py-2 pr-3">{facts.setting}</td>
      <td className="py-2 pr-3">{facts.status}</td>
      <td className="py-2 pr-3">
        <Badges t={t} live={props.live} />
      </td>
      <td className="py-2 whitespace-nowrap">
        <SourceLink t={t} />
      </td>
    </tr>
  )
}

/** Newest first; on the same date, the bigger event first. */
function byDateThenPlayers(a: MetaTournament, b: MetaTournament): number {
  return Date.parse(b.date) - Date.parse(a.date) || (b.players ?? -1) - (a.players ?? -1)
}

function TournamentGroup(props: {
  label: string
  ts: MetaTournament[]
  desktop: boolean
  row: Omit<RowProps, 't' | 'selected'>
  selected: Set<string>
}) {
  const { label, ts, desktop, row, selected } = props
  if (desktop) {
    return (
      <div className="overflow-x-auto">
        <table aria-label={label} className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-2 pr-2 font-medium">
                <span className="sr-only">Select</span>
              </th>
              {['Name', 'Date', 'Players', 'Setting', 'Status', 'Downloads', 'Source'].map(h => (
                <th key={h} className="py-2 pr-3 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ts.map(t => (
              <TournamentRow key={t.id} t={t} selected={selected.has(t.id)} {...row} />
            ))}
          </tbody>
        </table>
      </div>
    )
  }
  return (
    <ul aria-label={label} className="grid min-w-0 gap-3">
      {ts.map(t => (
        <TournamentTile key={t.id} t={t} selected={selected.has(t.id)} {...row} />
      ))}
    </ul>
  )
}

/**
 * Every tournament the meta filters match, then those awaiting details. Rows link
 * to their detail and their source; a multi-selection downloads only after the
 * user confirms the request count and ETA.
 */
export function TournamentExplorer(): JSX.Element {
  const isDesktop = useIsDesktop()
  const { search } = useLocation()
  const { filters } = useMetaFilters()
  const meta = useFilteredMeta(filters)
  const live = useLiveJobIds()
  const now = useNow(60_000)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [confirming, setConfirming] = useState(false)

  const all = useMemo(() => (meta ? [...meta.result.matching, ...meta.result.awaitingDetails] : []), [meta])
  const chosen = all.filter(t => selected.has(t.id))
  const specs = planSelection(chosen, 'manual')

  if (!meta || !live) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>

  function toggle(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  function clearSelection() {
    setSelected(new Set())
    setConfirming(false)
  }
  function confirmDownload() {
    requestDownload(specs)
      .then(clearSelection)
      .catch(() => toast.error('Could not queue the download'))
  }

  const row = { live, now, onToggle: toggle, search }
  const matching = [...meta.result.matching].sort(byDateThenPlayers)
  const awaitingDetails = [...meta.result.awaitingDetails].sort(byDateThenPlayers)

  return (
    <div className={cn('grid min-w-0 gap-4', isDesktop ? 'mx-auto max-w-6xl p-8' : 'px-4 pt-5 pb-6')}>
      <header className="grid min-w-0 gap-0.5">
        <Link to={`/meta${search}`} className="inline-flex min-h-10 items-center self-start text-sm text-muted-foreground">
          ← Meta
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Tournaments</h1>
        <p className="text-sm break-words text-muted-foreground">{filterSummary(filters, meta.window)}</p>
      </header>

      {chosen.length > 0 && (
        <div className="sticky top-2 z-10 grid gap-2 rounded-2xl border border-border bg-card p-4 shadow-(--lgs-shadow1)">
          {confirming ? (
            <DownloadPrompt
              specs={specs}
              title={`Download ${plural(chosen.length, 'selected tournament')}?`}
              onConfirm={confirmDownload}
              onCancel={() => setConfirming(false)}
            />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button className="min-h-10" onClick={() => setConfirming(true)}>
                {`Download ${chosen.length} selected`}
              </Button>
              <Button variant="outline" className="min-h-10" onClick={clearSelection}>
                Clear selection
              </Button>
            </div>
          )}
        </div>
      )}

      <section className="grid min-w-0 gap-2">
        <h2 className="text-sm font-semibold tracking-tight">{plural(matching.length, 'matching tournament')}</h2>
        {matching.length === 0 ? (
          <p className="text-sm text-muted-foreground">No tournaments match these filters.</p>
        ) : (
          <TournamentGroup label="Matching tournaments" ts={matching} desktop={isDesktop} row={row} selected={selected} />
        )}
      </section>

      {awaitingDetails.length > 0 && (
        <section className="grid min-w-0 gap-2">
          <h2 className="text-sm font-semibold tracking-tight">Awaiting details</h2>
          <p className="text-xs text-muted-foreground">
            Their setting, best-of and phases are not downloaded yet, so these filters cannot place them.
          </p>
          <TournamentGroup label="Awaiting details" ts={awaitingDetails} desktop={isDesktop} row={row} selected={selected} />
        </section>
      )}
    </div>
  )
}
