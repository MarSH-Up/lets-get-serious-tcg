import { useCallback, useEffect, useId, useMemo, useRef, useState, type JSX, type ReactNode } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ExternalLinkIcon } from 'lucide-react'
import { toast } from 'sonner'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { BentoGrid, BentoTile } from '@/components/bento'
import { MetaSheet } from '@/components/meta/MetaSheet'
import { OFFICIAL_LABEL, SETTING_LABEL, STATUS_LABEL, formatShare, playersLabel, plural, tournamentDay } from '@/components/meta/format'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useArchetypes } from '@/hooks/useArchetypes'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { setUserMapping, useArchetypeMappings } from '@/meta/archetypeSync'
import { LIVE_JOB_STATUSES, tournamentHref, useNow, useTournamentDetail, type TournamentDetailData } from '@/meta/hooks'
import { decklistText } from '@/meta/decklistText'
import { setLinkStatus } from '@/meta/links'
import {
  availability,
  metaShare,
  playerArchetypeIndex,
  topCutSize,
  validPairingRecord,
  type Availability,
  type MetaAnalysis,
  type MetaShareRow,
} from '@/meta/metaStats'
import { setPeriodOverride, useCompetitivePeriods } from '@/meta/periods'
import { tournamentStatus } from '@/meta/status'
import type { JobSpec } from '@/meta/sync/jobs'
import { planRefresh, planSelection } from '@/meta/sync/planner'
import { requestDownload } from '@/meta/sync/useMetaSync'
import type { ArchetypeResolver, MetaDecklist, MetaPairing, MetaStanding, MetaTournament, SyncEndpoint } from '@/meta/types'
import type { ExternalArchetype, OfficialRecord } from '@/providers/types'
import { cn } from '@/lib/utils'

type TabKey = 'standings' | 'metagame' | 'pairings' | 'decklists' | 'topcut'

const TABS: Record<TabKey, { label: string; analysis: MetaAnalysis; endpoints: SyncEndpoint[] }> = {
  standings: { label: 'Standings', analysis: 'officialRecords', endpoints: ['standings'] },
  metagame: { label: 'Metagame', analysis: 'metaShare', endpoints: ['standings'] },
  pairings: { label: 'Pairings', analysis: 'pairingRecords', endpoints: ['pairings'] },
  decklists: { label: 'Decklists', analysis: 'decklists', endpoints: ['standings'] },
  topcut: { label: 'Top cut', analysis: 'topCut', endpoints: ['standings', 'details'] },
}

const SECTION_LABEL = { pokemon: 'Pokémon', trainer: 'Trainer', energy: 'Energy' } as const

const nowIso = () => new Date().toISOString()

function record(r: OfficialRecord): string {
  return `${r.wins}-${r.losses}-${r.ties}`
}

function externalKey(e: ExternalArchetype): string {
  return `${e.provider}:${e.externalId}`
}

/** Display name and icons of an external archetype: the personal archetype it maps to, else its source name. */
function useArchetypeView() {
  const { resolve } = useArchetypeMappings()
  const { getArchetype } = useArchetypes()
  return useMemo(
    () => ({
      resolve,
      ofId(archetypeId: string) {
        const a = getArchetype(archetypeId)
        return { name: a?.name ?? archetypeId, icons: a?.icons ?? [] }
      },
      ofExternal(e: ExternalArchetype | null) {
        if (!e) return { name: 'No archetype', icons: [] as string[], mapped: false }
        const id = resolve(e.provider, e.externalId)
        const a = id ? getArchetype(id) : undefined
        return a ? { name: a.name, icons: a.icons, mapped: true } : { name: e.name, icons: e.icons, mapped: id !== null }
      },
    }),
    [resolve, getArchetype],
  )
}

type ArchetypeView = ReturnType<typeof useArchetypeView>

/* ---------- availability ---------- */

/** Specs for a tab's Download: the missing endpoints, or the tab's endpoints again when none is missing. */
function tabDownload(t: MetaTournament, endpoints: SyncEndpoint[]): { specs: JobSpec[]; force: boolean } {
  const missing = planSelection([t], 'manual').filter(s => endpoints.includes(s.endpoint))
  if (missing.length > 0) return { specs: missing, force: false }
  return { specs: planRefresh(t).filter(s => endpoints.includes(s.endpoint)), force: true }
}

function Gate(props: { state: Availability; onDownload: () => void; children: ReactNode }) {
  const { state, onDownload, children } = props
  if (state === 'available') return <>{children}</>
  if (state === 'queued') {
    return (
      <div className="grid gap-1">
        <p className="text-sm font-medium">Queued</p>
        <p className="text-xs text-muted-foreground">It downloads while the app is open.</p>
      </div>
    )
  }
  if (state === 'not_downloaded') {
    return (
      <div className="grid justify-items-start gap-2">
        <p className="text-sm font-medium">Not downloaded yet</p>
        <Button className="min-h-10" onClick={onDownload}>
          Download
        </Button>
      </div>
    )
  }
  const text = state === 'not_in_dataset' ? 'Not available for this dataset' : 'Not provided by this source'
  return <p className="text-sm font-medium">{text}</p>
}

/* ---------- standings ---------- */

/** A player's name; a link-like button to their decklist when the tournament has one stored. */
function PlayerName(props: { standing: MetaStanding; hasDecklist: boolean; onOpen: (player: string) => void; className?: string }) {
  const { standing, hasDecklist, onOpen, className } = props
  if (!hasDecklist) return <span className={className}>{standing.displayName}</span>
  return (
    <button
      type="button"
      aria-label={`View decklist of ${standing.displayName}`}
      onClick={() => onOpen(standing.player)}
      className={cn(
        'min-h-10 min-w-0 rounded-sm text-left underline-offset-4 hover:underline focus-visible:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        className,
      )}
    >
      {standing.displayName}
    </button>
  )
}

function StandingsView(props: {
  standings: MetaStanding[]
  view: ArchetypeView
  desktop: boolean
  decklistPlayers: ReadonlySet<string>
  onOpenDecklist: (player: string) => void
}) {
  const { standings, view, desktop, decklistPlayers, onOpenDecklist } = props
  if (standings.length === 0) return <p className="text-sm text-muted-foreground">No data</p>
  const note = (
    <p className="text-xs text-muted-foreground">
      Official record is the organizer-recorded W-L-T, kept apart from the valid pairing record.
    </p>
  )
  if (desktop) {
    return (
      <div className="grid gap-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              {['Placing', 'Player', 'Archetype', 'Official record W-L-T'].map(h => (
                <th key={h} className="py-2 pr-3 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {standings.map(s => {
              const a = view.ofExternal(s.archetype)
              return (
                <tr key={s.id} className="border-t border-border">
                  <td className="py-2 pr-3 tabular-nums">{s.placing ?? '—'}</td>
                  <td className="py-2 pr-3">
                    <PlayerName standing={s} hasDecklist={decklistPlayers.has(s.player)} onOpen={onOpenDecklist} />
                  </td>
                  <td className="py-2 pr-3">
                    <span className="flex items-center gap-2">
                      <ArchetypeSprite icons={a.icons} name={a.name} size={24} />
                      <span>{a.name}</span>
                    </span>
                  </td>
                  <td className="py-2 font-mono tabular-nums">{record(s.record)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {note}
      </div>
    )
  }
  return (
    <div className="grid gap-2">
      <ul className="grid min-w-0 gap-2">
        {standings.map(s => {
          const a = view.ofExternal(s.archetype)
          return (
            <li key={s.id} className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-3">
              <span className="w-9 shrink-0 font-mono text-sm font-semibold tabular-nums">
                {s.placing === null ? '—' : `#${s.placing}`}
              </span>
              <ArchetypeSprite icons={a.icons} name={a.name} size={28} />
              <span className="grid min-w-0 flex-1">
                <PlayerName
                  standing={s}
                  hasDecklist={decklistPlayers.has(s.player)}
                  onOpen={onOpenDecklist}
                  className="truncate text-sm font-medium"
                />
                <span className="truncate text-xs text-muted-foreground">{a.name}</span>
                <span className="text-xs tabular-nums">{`Official record ${record(s.record)}`}</span>
              </span>
            </li>
          )
        })}
      </ul>
      {note}
    </div>
  )
}

/* ---------- metagame ---------- */

function ArchetypePicker(props: { target: ExternalArchetype[] | null; onClose: () => void }) {
  const { target, onClose } = props
  const { archetypes } = useArchetypes()
  const [chosen, setChosen] = useState<ExternalArchetype | null>(null)
  const [query, setQuery] = useState('')
  const external = chosen ?? (target?.length === 1 ? target[0] : null)
  const q = query.trim().toLowerCase()
  const options = archetypes.filter(a => a.name.toLowerCase().includes(q)).slice(0, 40)

  function close() {
    setChosen(null)
    setQuery('')
    onClose()
  }
  function pick(archetypeId: string) {
    if (!external) return
    setUserMapping(external.provider, external.externalId, archetypeId, nowIso())
      .then(close)
      .catch(() => toast.error('Could not save the mapping'))
  }

  return (
    <MetaSheet
      open={target !== null}
      onOpenChange={open => {
        if (!open) close()
      }}
      title="Change mapping"
      description={external ? `Map "${external.name}" to one of your archetypes. Only this mapping changes.` : 'Which source archetype?'}
    >
      {external ? (
        <div className="grid gap-2">
          <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search archetypes" aria-label="Search archetypes" className="min-h-10" />
          <ul className="grid gap-1">
            {options.map(a => (
              <li key={a.id}>
                <Button variant="ghost" className="min-h-10 w-full justify-start gap-2" onClick={() => pick(a.id)}>
                  <ArchetypeSprite icons={a.icons} name={a.name} size={24} />
                  {a.name}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <ul className="grid gap-1">
          {(target ?? []).map(e => (
            <li key={externalKey(e)}>
              <Button variant="outline" className="min-h-10 w-full justify-start" onClick={() => setChosen(e)}>
                {e.name}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </MetaSheet>
  )
}

/** External archetypes behind the entries, keyed by provider and id, with their entry counts. */
function externalsOf(data: TournamentDetailData, fromStandings: boolean): Array<{ e: ExternalArchetype; entries: number }> {
  const byKey = new Map<string, { e: ExternalArchetype; entries: number }>()
  const add = (e: ExternalArchetype | null, n: number) => {
    if (!e) return
    const item = byKey.get(externalKey(e)) ?? { e, entries: 0 }
    item.entries += n
    byKey.set(externalKey(e), item)
  }
  if (fromStandings) data.standings.forEach(s => add(s.archetype, 1))
  else data.aggregates.forEach(a => add(a.archetype, a.entries))
  return [...byKey.values()]
}

function MetagameView(props: { data: TournamentDetailData; view: ArchetypeView; desktop: boolean; now: number }) {
  const { data, view, desktop, now } = props
  const t = data.tournament
  const [target, setTarget] = useState<ExternalArchetype[] | null>(null)
  const fromStandings = t.granularity.includes('standings')
  const share = metaShare({ tournaments: [t], standings: data.standings, aggregates: data.aggregates, resolve: view.resolve, now: new Date(now) })
  const externals = externalsOf(data, fromStandings)
  const behind = (row: MetaShareRow) => externals.filter(x => view.resolve(x.e.provider, x.e.externalId) === row.archetypeId).map(x => x.e)
  const unmapped = externals.filter(x => view.resolve(x.e.provider, x.e.externalId) === null)
  const aggregateCaption = <p className="text-xs text-muted-foreground">Aggregate counts from the dataset</p>
  const changeButton = (row: MetaShareRow) => (
    <Button variant="outline" size="sm" className="min-h-10" onClick={() => setTarget(behind(row))}>
      Change mapping
    </Button>
  )

  const rows = share.rows.map(row => ({ row, ...view.ofId(row.archetypeId) }))
  const extra = (row: MetaShareRow) => [
    row.officialRecordEntries > 0 ? `Official record ${record(row.officialRecord)}` : null,
    row.topCut.eligibleEntries > 0 ? `${row.topCut.entries} of ${row.entries} in top cut` : null,
  ]

  return (
    <div className="grid gap-3">
      {t.multideck === true && (
        <p className="text-sm">Players registered several decks: no entry is attributed to an archetype.</p>
      )}
      {!fromStandings && aggregateCaption}
      {share.provisional && share.classifiedEntries > 0 && (
        <p className="text-xs font-medium text-muted-foreground">Provisional · the tournament is still running</p>
      )}
      {share.classifiedEntries === 0 ? (
        <p className="text-sm text-muted-foreground">No data</p>
      ) : desktop ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                {['Archetype', 'Share', 'Entries', 'Official record W-L-T', 'Top cut', ''].map(h => (
                  <th key={h} className="py-2 pr-3 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ row, name, icons }) => (
                <tr key={row.archetypeId} className="border-t border-border">
                  <td className="py-2 pr-3">
                    <span className="flex items-center gap-2">
                      <ArchetypeSprite icons={icons} name={name} size={24} />
                      <span>{name}</span>
                    </span>
                  </td>
                  <td className="py-2 pr-3 font-mono font-semibold tabular-nums">{formatShare(row.share.numerator, row.share.denominator)}</td>
                  <td className="py-2 pr-3 tabular-nums">{`${row.entries} of ${row.share.denominator} entries`}</td>
                  <td className="py-2 pr-3 font-mono tabular-nums">{row.officialRecordEntries > 0 ? record(row.officialRecord) : '—'}</td>
                  <td className="py-2 pr-3 tabular-nums">{row.topCut.eligibleEntries > 0 ? `${row.topCut.entries} of ${row.entries}` : '—'}</td>
                  <td className="py-2">{changeButton(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="grid min-w-0 gap-2">
          {rows.map(({ row, name, icons }) => (
            <li key={row.archetypeId} className="grid min-w-0 gap-2 rounded-xl border border-border bg-card p-3">
              <div className="flex min-w-0 items-center gap-3">
                <ArchetypeSprite icons={icons} name={name} size={28} />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-sm font-medium">{name}</span>
                  <span className="text-xs text-muted-foreground">{`${row.entries} of ${row.share.denominator} entries`}</span>
                </span>
                <span className="font-mono text-base font-semibold tabular-nums">{formatShare(row.share.numerator, row.share.denominator)}</span>
              </div>
              {extra(row).map(line => line && <span key={line} className="text-xs tabular-nums">{line}</span>)}
              <span>{changeButton(row)}</span>
            </li>
          ))}
        </ul>
      )}
      {share.totalEntries > 0 && (
        <p className="text-xs text-muted-foreground">
          {`Share of ${plural(share.classifiedEntries, 'classified entry', 'classified entries')} · ${share.exclusions.unclassified} unclassified`}
          {share.exclusions.multideck.entries > 0 ? ` · ${share.exclusions.multideck.entries} multideck` : ''}
        </p>
      )}
      {unmapped.length > 0 && (
        <section aria-label="Unclassified archetypes" className="grid gap-1">
          <h3 className="text-sm font-semibold">Unclassified</h3>
          <ul className="grid gap-1">
            {unmapped.map(({ e, entries }) => (
              <li key={externalKey(e)} className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm">{`${e.name} · ${plural(entries, 'entry', 'entries')}`}</span>
                <Button variant="outline" size="sm" className="min-h-10" onClick={() => setTarget([e])}>
                  Map
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.matchups.length > 0 && (
        <section aria-label="Matchup counts" className="grid gap-1">
          <h3 className="text-sm font-semibold">Matchup counts</h3>
          {aggregateCaption}
          <ul className="grid gap-1">
            {data.matchups.map(m => (
              <li key={m.id} className="flex min-w-0 items-center justify-between gap-2 text-sm">
                <span className="min-w-0 truncate">{`${view.ofExternal(m.a).name} vs ${view.ofExternal(m.b).name}`}</span>
                <span className="font-mono tabular-nums">{`${m.wins}-${m.losses}-${m.ties}`}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <ArchetypePicker target={target} onClose={() => setTarget(null)} />
    </div>
  )
}

/* ---------- pairings ---------- */

function outcomeLabel(p: MetaPairing, name: (player: string) => string): string {
  switch (p.outcome) {
    case 'player1Win':
      return `${name(p.player1)} won`
    case 'player2Win':
      return p.player2 ? `${name(p.player2)} won` : 'Unknown outcome'
    case 'tie':
      return 'Tie'
    case 'doubleLoss':
      return 'Double loss'
    case 'bye':
      return 'Bye'
    case 'unknown':
      return 'Unknown outcome'
  }
}

function exclusionLine(ex: ReturnType<typeof validPairingRecord>['exclusions']): string {
  const parts = [
    ex.bye > 0 ? plural(ex.bye, 'bye') : null,
    ex.doubleLoss > 0 ? plural(ex.doubleLoss, 'double loss', 'double losses') : null,
    ex.unknownOutcome > 0 ? plural(ex.unknownOutcome, 'unknown outcome') : null,
    ex.unclassified > 0 ? `${ex.unclassified} with an unclassified archetype` : null,
    ex.multideck > 0 ? `${ex.multideck} multideck` : null,
  ].filter(Boolean)
  return parts.length > 0 ? `excluded: ${parts.join(', ')}` : 'no exclusions'
}

function PairingsView(props: { data: TournamentDetailData; resolve: ArchetypeResolver }) {
  const { data, resolve } = props
  const t = data.tournament
  if (data.pairings.length === 0) return <p className="text-sm text-muted-foreground">No data</p>
  const names = new Map(data.standings.map(s => [s.player, s.displayName]))
  const name = (player: string) => names.get(player) ?? player
  const result = validPairingRecord(data.pairings, [t], playerArchetypeIndex(data.standings, resolve), 'all')
  const phases = new Set(data.pairings.map(p => p.phase))
  const groups = new Map<string, { label: string; pairings: MetaPairing[] }>()
  for (const p of data.pairings) {
    const key = `${p.phase}:${p.round}`
    const label = phases.size > 1 ? `Phase ${p.phase} · Round ${p.round}` : `Round ${p.round}`
    const group = groups.get(key) ?? { label, pairings: [] }
    group.pairings.push(p)
    groups.set(key, group)
  }

  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">
        {`${result.observations.length} valid of ${plural(result.total, 'pairing')} · ${exclusionLine(result.exclusions)}`}
      </p>
      {[...groups.entries()].map(([key, group]) => (
        <section key={key} aria-label={group.label} className="grid gap-1">
          <h3 className="text-sm font-semibold">{group.label}</h3>
          <ul className="grid gap-1">
            {group.pairings.map(p => (
              <li key={p.id} className="flex min-w-0 flex-wrap items-center gap-x-2 rounded-xl border border-border bg-card px-3 py-2 text-sm">
                {p.table !== null && <span className="text-xs text-muted-foreground tabular-nums">{`Table ${p.table}`}</span>}
                <span className="min-w-0 flex-1 break-words">{p.player2 ? `${name(p.player1)} vs ${name(p.player2)}` : name(p.player1)}</span>
                <span className="text-xs font-medium">{outcomeLabel(p, name)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/* ---------- decklists ---------- */

const ALL_ARCHETYPES = 'all'
const NO_ARCHETYPE = 'none'

function byPlacingThenPlayer(standingOf: Map<string, MetaStanding>) {
  return (x: MetaDecklist, y: MetaDecklist) =>
    (standingOf.get(x.player)?.placing ?? Infinity) - (standingOf.get(y.player)?.placing ?? Infinity) ||
    x.player.localeCompare(y.player)
}

/** "#1 · Official record 9-1-1": the organizer-recorded W-L-T (spec 6.3), not the valid pairing record. */
function placingLine(s: MetaStanding): string {
  return `${s.placing === null ? 'Unplaced' : `#${s.placing}`} · Official record ${record(s.record)}`
}

function copyList(d: MetaDecklist) {
  Promise.resolve()
    .then(() => navigator.clipboard.writeText(decklistText(d.cards)))
    .then(() => toast.success('Decklist copied'))
    .catch(() => toast.error('Could not copy the decklist'))
}

function DecklistCards({ d }: { d: MetaDecklist }) {
  return (
    <div className="grid gap-2 border-t border-border px-3 py-2">
      {(['pokemon', 'trainer', 'energy'] as const).map(section => {
        const cards = d.cards.filter(c => c.section === section)
        if (cards.length === 0) return null
        return (
          <div key={section} className="grid gap-0.5">
            <h4 className="text-xs font-semibold text-muted-foreground">{SECTION_LABEL[section]}</h4>
            <ul className="grid gap-0.5 text-sm">
              {cards.map(c => (
                <li key={`${c.set}-${c.number}-${c.name}`} className="flex justify-between gap-2">
                  <span>{`${c.count} ${c.name}`}</span>
                  <span className="text-xs text-muted-foreground">{`${c.set} ${c.number}`}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      <Button variant="outline" className="min-h-10 justify-self-start" onClick={() => copyList(d)}>
        Copy list
      </Button>
    </div>
  )
}

/** `focusPlayer` is consumed once on mount: that list opens (under the "All" filter), scrolls into view and takes focus. */
function DecklistsView(props: { data: TournamentDetailData; view: ArchetypeView; focusPlayer: string | null; onFocused: () => void }) {
  const { data, view, focusPlayer, onFocused } = props
  const [open, setOpen] = useState<string | null>(() => data.decklists.find(d => d.player === focusPlayer)?.id ?? null)
  const [archetype, setArchetype] = useState(ALL_ARCHETYPES)
  const filterId = useId()
  const focusRow = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (focusPlayer === null) return
    const row = focusRow.current
    if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'start' })
    row?.focus()
    onFocused()
  }, [focusPlayer, onFocused])
  if (data.decklists.length === 0) return <p className="text-sm text-muted-foreground">No data</p>
  const standingOf = new Map(data.standings.map(s => [s.player, s]))
  const keyOf = (d: MetaDecklist) => {
    const e = standingOf.get(d.player)?.archetype
    return e ? externalKey(e) : NO_ARCHETYPE
  }
  const options = new Map<string, { name: string; count: number }>()
  for (const d of data.decklists) {
    const key = keyOf(d)
    const seen = options.get(key)
    options.set(key, { name: seen?.name ?? view.ofExternal(standingOf.get(d.player)?.archetype ?? null).name, count: (seen?.count ?? 0) + 1 })
  }
  const sortedOptions = [...options].sort(([, a], [, b]) => b.count - a.count || a.name.localeCompare(b.name))
  const lists = data.decklists
    .filter(d => archetype === ALL_ARCHETYPES || keyOf(d) === archetype)
    .sort(byPlacingThenPlayer(standingOf))

  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <label htmlFor={filterId} className="text-sm font-medium">
          Archetype
        </label>
        <select
          id={filterId}
          value={archetype}
          onChange={e => setArchetype(e.target.value)}
          className="min-h-10 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-sm sm:max-w-xs"
        >
          <option value={ALL_ARCHETYPES}>{`All (${data.decklists.length})`}</option>
          {sortedOptions.map(([key, o]) => (
            <option key={key} value={key}>{`${o.name} (${o.count})`}</option>
          ))}
        </select>
      </div>
      <ul className="grid gap-2">
        {lists.map(d => {
          const s = standingOf.get(d.player)
          const expanded = open === d.id
          const name = s ? view.ofExternal(s.archetype).name : null
          return (
            <li key={d.id} className="grid rounded-xl border border-border bg-card">
              <button
                ref={d.player === focusPlayer ? focusRow : undefined}
                type="button"
                aria-expanded={expanded}
                onClick={() => setOpen(expanded ? null : d.id)}
                className="flex min-h-10 items-center justify-between gap-2 px-3 py-2 text-left text-sm"
              >
                <span className="grid min-w-0">
                  <span className="truncate font-medium">{s?.displayName ?? d.player}</span>
                  {s && <span className="text-xs text-muted-foreground tabular-nums">{placingLine(s)}</span>}
                </span>
                {name && <span className="truncate text-xs text-muted-foreground">{name}</span>}
              </button>
              {expanded && <DecklistCards d={d} />}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/* ---------- header ---------- */

function PeriodTile(props: { data: TournamentDetailData }) {
  const { data } = props
  const t = data.tournament
  const { periods, overrides } = useCompetitivePeriods()
  const [open, setOpen] = useState(false)
  const overridden = overrides.some(o => o.tournamentId === t.id)
  const { periodId, confidence } = data.period
  const name = periodId === null ? null : (periods.find(p => p.id === periodId)?.name ?? periodId)
  const line = name === null ? 'No matching period' : `${name} · ${overridden ? 'set by you' : confidence}`
  const sorted = [...periods].sort((x, y) => y.effectiveFrom.localeCompare(x.effectiveFrom))

  function choose(id: string | null) {
    setPeriodOverride(t.id, id, nowIso())
      .then(() => setOpen(false))
      .catch(() => toast.error('Could not save the period'))
  }

  return (
    <BentoTile size="2x1" title="Period">
      <p className="text-sm">{line}</p>
      <div className="mt-auto flex flex-wrap gap-2 pt-2">
        <Button variant="outline" className="min-h-10" onClick={() => setOpen(true)}>
          Change
        </Button>
        {overridden && (
          <Button variant="outline" className="min-h-10" onClick={() => choose(null)}>
            Clear override
          </Button>
        )}
      </div>
      <MetaSheet open={open} onOpenChange={setOpen} title="Change period" description="Pins this tournament to a period you choose.">
        <ul className="grid gap-1">
          {sorted.map(p => (
            <li key={p.id}>
              <Button variant="ghost" aria-label={p.name} className="h-auto min-h-10 w-full flex-col items-start" onClick={() => choose(p.id)}>
                <span>{p.name}</span>
                <span className="text-xs text-muted-foreground">{`${p.effectiveFrom} to ${p.effectiveTo ?? 'now'}`}</span>
              </Button>
            </li>
          ))}
        </ul>
      </MetaSheet>
    </BentoTile>
  )
}

function LinksTile(props: { data: TournamentDetailData; search: string }) {
  const { data, search } = props
  const t = data.tournament
  const byId = new Map(data.linkedTournaments.map(o => [o.id, o]))
  const other = (a: string, b: string) => byId.get(a === t.id ? b : a)
  const suggested = data.links.filter(l => l.status === 'suggested').flatMap(l => {
    const o = other(l.a, l.b)
    return o ? [o] : []
  })
  const confirmed = data.links.filter(l => l.status === 'confirmed').flatMap(l => {
    const o = other(l.a, l.b)
    return o ? [o] : []
  })
  if (suggested.length === 0 && confirmed.length === 0) return null

  function decide(o: MetaTournament, status: 'confirmed' | 'rejected') {
    setLinkStatus(t.id, o.id, status, nowIso()).catch(() => toast.error('Could not save the link'))
  }

  return (
    <BentoTile size="2x1" title="Same event elsewhere">
      {confirmed.length > 0 && (
        <p className="text-sm">
          Also in:{' '}
          {confirmed.map((o, i) => (
            <span key={o.id}>
              {i > 0 && ', '}
              <Link to={`${tournamentHref(o.id)}${search}`} className="font-medium underline underline-offset-4">
                {o.name}
              </Link>
            </span>
          ))}
        </p>
      )}
      {suggested.length > 0 && (
        <section aria-label="Possibly the same event" className="grid gap-2 pt-1">
          {suggested.map(o => (
            <div key={o.id} className="grid gap-1">
              <p className="text-xs text-muted-foreground">Possibly the same event</p>
              <p className="text-sm font-medium">{o.name}</p>
              <p className="text-xs text-muted-foreground">{`${tournamentDay(o.date)} · ${o.provenance.sourceName}`}</p>
              <div className="flex flex-wrap gap-2">
                <Button className="min-h-10" onClick={() => decide(o, 'confirmed')}>
                  Confirm
                </Button>
                <Button variant="outline" className="min-h-10" onClick={() => decide(o, 'rejected')}>
                  Not the same
                </Button>
              </div>
            </div>
          ))}
        </section>
      )}
    </BentoTile>
  )
}

/* ---------- page ---------- */

function DetailView({ data }: { data: TournamentDetailData }) {
  const desktop = useIsDesktop()
  const now = useNow(60_000)
  const view = useArchetypeView()
  const { search } = useLocation()
  const [tab, setTab] = useState<TabKey>('standings')
  const [focusPlayer, setFocusPlayer] = useState<string | null>(null)
  const [refreshed, setRefreshed] = useState(false)
  const baseId = useId()
  const t = data.tournament
  const status = tournamentStatus(t, new Date(now))
  const cut = topCutSize(t.phases)
  const tabs: TabKey[] = ['standings', 'metagame', 'pairings', 'decklists', ...(cut !== null ? (['topcut'] as const) : [])]
  const active = tabs.includes(tab) ? tab : 'standings'
  const queued = data.jobs.filter(j => LIVE_JOB_STATUSES.includes(j.status)).map(j => j.endpoint)
  const canRefresh = t.provider === 'limitless-play' && (status === 'live' || status === 'completed')

  function refresh() {
    requestDownload(planRefresh(t), { force: true })
      .then(() => setRefreshed(true))
      .catch(() => toast.error('Could not queue the refresh'))
  }
  function download(key: TabKey) {
    const { specs, force } = tabDownload(t, TABS[key].endpoints)
    requestDownload(specs, { force }).catch(() => toast.error('Could not queue the download'))
  }

  const decklistPlayers = useMemo(() => new Set(data.decklists.map(d => d.player)), [data.decklists])
  const clearFocus = useCallback(() => setFocusPlayer(null), [])
  function openDecklist(player: string) {
    setFocusPlayer(player)
    setTab('decklists')
  }

  const panels: Record<TabKey, () => ReactNode> = {
    standings: () => (
      <StandingsView standings={data.standings} view={view} desktop={desktop} decklistPlayers={decklistPlayers} onOpenDecklist={openDecklist} />
    ),
    metagame: () => <MetagameView data={data} view={view} desktop={desktop} now={now} />,
    pairings: () => <PairingsView data={data} resolve={view.resolve} />,
    decklists: () => <DecklistsView data={data} view={view} focusPlayer={focusPlayer} onFocused={clearFocus} />,
    topcut: () => (
      <div className="grid gap-2">
        <h3 className="text-sm font-semibold">{`Top ${cut}`}</h3>
        <StandingsView
          standings={data.standings.filter(s => cut !== null && s.placing !== null && s.placing <= cut)}
          view={view}
          desktop={desktop}
          decklistPlayers={decklistPlayers}
          onOpenDecklist={openDecklist}
        />
      </div>
    ),
  }
  const state = availability(t, TABS[active].analysis, queued)

  return (
    <div className={cn('grid min-w-0 gap-4', desktop ? 'mx-auto max-w-6xl p-8' : 'px-4 pt-5 pb-6')}>
      <header className="grid min-w-0 gap-1">
        <Link to={`/meta/tournaments${search}`} className="inline-flex min-h-10 items-center self-start text-sm text-muted-foreground">
          ← Tournaments
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight break-words">{t.name}</h1>
        <p className="text-sm text-muted-foreground">
          {[tournamentDay(t.date), playersLabel(t.players), t.organizerName ?? 'Organizer unknown'].join(' · ')}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {[SETTING_LABEL[t.classification.setting], OFFICIAL_LABEL[t.classification.official], STATUS_LABEL[status]].map(label => (
            <span key={label} className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">
              {label}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {t.provenance.sourceUrl && (
            <a
              href={t.provenance.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 items-center gap-1 text-sm font-medium underline-offset-4 hover:underline"
            >
              Source · {t.provenance.sourceName}
              <ExternalLinkIcon aria-hidden className="size-3.5" />
            </a>
          )}
          {canRefresh && (
            <Button variant="outline" className="min-h-10" onClick={refresh} disabled={refreshed}>
              Refresh
            </Button>
          )}
          {refreshed && <span className="text-xs text-muted-foreground">Refresh queued</span>}
        </div>
      </header>

      <BentoGrid className={desktop ? 'grid-cols-4' : undefined}>
        <PeriodTile data={data} />
        <LinksTile data={data} search={search} />
      </BentoGrid>

      <div role="tablist" aria-label="Tournament data" className="flex min-w-0 gap-1 overflow-x-auto">
        {tabs.map(key => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`${baseId}-${key}`}
            aria-selected={key === active}
            aria-controls={`${baseId}-panel`}
            onClick={() => setTab(key)}
            className={cn(
              'min-h-10 shrink-0 rounded-full border px-3 text-sm font-medium',
              key === active ? 'border-transparent bg-primary text-primary-foreground' : 'border-border bg-card',
            )}
          >
            {TABS[key].label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${baseId}-panel`} aria-labelledby={`${baseId}-${active}`} className="min-w-0">
        <Gate state={state} onDownload={() => download(active)}>
          {panels[active]()}
        </Gate>
      </div>
    </div>
  )
}

/** One tournament: header, period, links and its data tabs, each gated by what is downloaded. */
export function TournamentDetail(): JSX.Element {
  const { id = '' } = useParams<{ id: string }>()
  const data = useTournamentDetail(id)
  if (data === undefined) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>
  if (data === null) {
    return (
      <div className="grid gap-2 px-4 pt-5 pb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Tournament not found</h1>
        <Link to="/meta/tournaments" className="inline-flex min-h-10 items-center self-start text-sm font-medium underline underline-offset-4">
          All tournaments
        </Link>
      </div>
    )
  }
  // Keyed by tournament: tab and "Refresh queued" state never carry over to another tournament ("Also in" links).
  return <DetailView key={data.tournament.id} data={data} />
}
