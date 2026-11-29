import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { ChartColumn, Download, FileInput, FlaskConical, Globe, Info, Layers, List, Plus, Power, Settings as SettingsIcon, Zap } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import { useActiveSession } from '@/store/useActiveSession'
import { useMatches } from '@/hooks/useMatches'
import { useSeriesRows } from '@/hooks/useSeriesRows'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { useArchetypes } from '@/hooks/useArchetypes'
import { useDecks } from '@/hooks/useDecks'
import { db } from '@/db/database'
import { LGSWordmark } from '@/components/LGSWordmark'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { BentoGrid, BentoTile, StatTile } from '@/components/bento'
import { opponentGroupKey, resolveOpponentGroup } from '@/utils/opponentMerge'
import { groupIntoSeries } from '@/utils/series'
import type { MatchSeries } from '@/utils/series'
import { matchRecord, matchWinRate, needsAttentionText, streak } from '@/stats/matchStats'
import type { Archetype, Deck, MatchResult } from '@/types'

// ── Design tokens ──────────────────────────────────────────────────────────────

const T = {
  bg: '#F5F2EC',
  bg2: '#EFEBE3',
  surface: '#FFFFFF',
  surface2: '#FAF8F3',
  hairline: 'rgba(20,18,14,0.08)',
  hairline2: 'rgba(20,18,14,0.05)',
  ink: '#1A1814',
  ink2: '#5A554C',
  ink3: '#8C857A',
  ink4: '#B8B0A2',
  win: '#2F7D5C',
  winSoft: '#E5F0E9',
  loss: '#C2553B',
  lossSoft: '#F6E6E0',
  tie: '#C99A4A',
  tieSoft: '#F4ECDB',
  shadow1: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)',
  shadow2: '0 1px 2px rgba(20,18,14,0.04), 0 4px 12px rgba(20,18,14,0.05), 0 0 0 1px rgba(20,18,14,0.04)',
  mono: "'JetBrains Mono', monospace",
}

// ── Info dialog ────────────────────────────────────────────────────────────────

function InfoDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Why this app?</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-sm text-muted-foreground leading-relaxed">
          <p>
            Stats are important. Most players rely on instinct — this app gives you a personal data trail: what decks you face, how your setup holds up, and where games are actually lost.
          </p>
          <Separator />
          <p className="text-foreground font-medium text-xs uppercase tracking-wider">What's coming</p>
          <p>
            The next step is stats analysis — crossing your logged data with publicly available stats from Limitless to see how your matchup results compare to the meta, identify weak spots in your build, and surface specific improvements.
          </p>
          <p>
            This will be powered by a specialized AI TCG analyzer currently in development, designed to turn raw match logs into actionable deck decisions.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ── Result strip ───────────────────────────────────────────────────────────────

function ResultStrip({ results, size = 20 }: { results: MatchResult[]; size?: number }) {
  const colorOf = (r: MatchResult) =>
    r === 'win' ? { bg: '#2F7D5C', fg: '#fff' } :
    r === 'loss' ? { bg: '#C2553B', fg: '#fff' } :
    { bg: '#C99A4A', fg: '#fff' }
  const letterOf = (r: MatchResult) => r === 'win' ? 'W' : r === 'loss' ? 'L' : 'T'

  return (
    <div className="flex gap-1 flex-wrap">
      {results.map((r, i) => {
        const c = colorOf(r)
        return (
          <div
            key={i}
            style={{
              width: size, height: size, borderRadius: size / 2,
              background: c.bg, color: c.fg,
              fontFamily: T.mono,
              fontSize: size * 0.5, fontWeight: 700,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              letterSpacing: '-0.02em',
            }}
          >
            {letterOf(r)}
          </div>
        )
      })}
    </div>
  )
}

// ── Icons ──────────────────────────────────────────────────────────────────────

const ArrowRightIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 12h14M13 6l6 6-6 6"/>
  </svg>
)

// ── Mobile building blocks ─────────────────────────────────────────────────────

function MobileHeader({ onInfo }: { onInfo: () => void }) {
  return (
    <div className="flex items-center justify-between">
      <LGSWordmark />
      <button
        type="button"
        onClick={onInfo}
        className="w-10 h-10 rounded-full flex items-center justify-center border border-border bg-card text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
        aria-label="About this app"
      >
        <Info size={16} />
      </button>
    </div>
  )
}

/** Body of a primary (ink) action tile: an eyebrow line, the action, an arrow. */
function CtaBody({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <span className="flex flex-1 items-center justify-between gap-3">
      <span>
        <span className="block text-xs font-medium opacity-60 mb-1">{eyebrow}</span>
        <span className="block text-[17px] font-semibold tracking-tight">{title}</span>
      </span>
      <span aria-hidden className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center bg-primary-foreground/10">
        <ArrowRightIcon />
      </span>
    </span>
  )
}

function ActionSub({ text }: { text: string }) {
  return <span className="mt-0.5 text-xs text-muted-foreground">{text}</span>
}

// ── Deck performance ───────────────────────────────────────────────────────────

interface DeckPerformance {
  key: string
  name: string
  pokemon?: string[]
  w: number
  l: number
  t: number
  total: number
  wr: number
}

/**
 * Finalized matches grouped by the deck they were logged with. The id is the
 * identity, so renaming a deck does not split its history; the name snapshot is
 * only a fallback for ids that no longer match a deck, and is labeled as such.
 */
function deckPerformance(series: MatchSeries[], decks: Deck[]): DeckPerformance[] {
  const decksById = new Map(decks.map(d => [d.id, d]))
  const groups = new Map<string, { name: string; pokemon?: string[]; series: MatchSeries[] }>()

  for (const s of series) {
    const id = s.row?.myDeckId ?? s.lead?.myDeckId
    const deck = id ? decksById.get(id) : undefined
    const key = deck ? `id:${deck.id}` : `name:${s.context.myDeck}`
    const name = deck ? deck.name : `${s.context.myDeck} (unlinked)`
    const group = groups.get(key) ?? { name, pokemon: deck?.pokemon, series: [] }
    group.series.push(s)
    groups.set(key, group)
  }

  return Array.from(groups.entries())
    .map(([key, g]) => {
      const record = matchRecord(g.series)
      const estimate = matchWinRate(record)
      return {
        key,
        name: g.name,
        pokemon: g.pokemon?.length ? g.pokemon : undefined,
        w: record.wins,
        l: record.losses,
        t: record.ties,
        total: record.n,
        wr: Math.round((estimate?.rate ?? 0) * 100),
      }
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 6)
}

interface MatchupPerformance {
  key: string
  name: string
  icons: string[]
  w: number
  l: number
  t: number
  total: number
  wr: number
}

/** The panels of the no-session dashboard, shared by the desktop and the phone layout. */
function dashboardPanels(allFinal: MatchSeries[], decks: Deck[], archetypes: Archetype[]) {
  const deckPerf = deckPerformance(allFinal, decks)

  const matchupPerf: MatchupPerformance[] = Object.entries(
    allFinal.reduce<Record<string, { w: number; l: number; t: number }>>((acc, s) => {
      const key = opponentGroupKey(s.context)
      if (!key) return acc
      if (!acc[key]) acc[key] = { w: 0, l: 0, t: 0 }
      if (s.result === 'win') acc[key].w++
      else if (s.result === 'loss') acc[key].l++
      else acc[key].t++
      return acc
    }, {})
  ).map(([key, s]) => ({ key, ...resolveOpponentGroup(key, archetypes), ...s, total: s.w + s.l + s.t, wr: Math.round((s.w / (s.w + s.l + s.t)) * 100) }))
    .sort((a, b) => b.total - a.total).slice(0, 6)

  const recentStrip = allFinal.slice(0, 30).map(s => s.result as MatchResult)

  return { deckPerf, matchupPerf, recentStrip }
}

function HomeSkeleton({ isDesktop }: { isDesktop: boolean }) {
  const block = 'rounded-2xl bg-muted animate-pulse'
  return (
    <div
      role="status"
      aria-label="Loading home"
      className={isDesktop ? 'flex flex-col gap-4' : 'min-h-svh flex flex-col gap-4 bg-background px-4 pt-6'}
      style={isDesktop ? { padding: '28px 32px 60px' } : undefined}
    >
      <div className={`${block} h-8 w-40`} />
      <div className={`${block} h-16 w-full`} />
      <div className="grid grid-cols-2 gap-3">
        {[0, 1, 2, 3].map(i => <div key={i} className={`${block} h-20`} />)}
      </div>
      <div className={`${block} h-40 w-full`} />
    </div>
  )
}

function matchCountText(count: number): string {
  return `${count} match${count !== 1 ? 'es' : ''}`
}

function notFinishedText(count: number): string {
  return count > 0 ? `${count} match${count !== 1 ? 'es' : ''} not finished, excluded` : ''
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function Home() {
  const navigate = useNavigate()
  const isDesktop = useIsDesktop()
  const { activeSession, activeDeck, activeVersion, clearSession } = useActiveSession()
  const { matches, loading: matchesLoading } = useMatches(activeSession?.id)
  const { matches: allMatches, loading: allMatchesLoading } = useMatches()
  const { archetypes } = useArchetypes()
  const { decks } = useDecks()
  const [infoOpen, setInfoOpen] = useState(false)
  const [sessionCount, setSessionCount] = useState(0)

  useState(() => { db.sessions.count().then(setSessionCount) })

  // A BO3 counts as one match, not as its two or three games. The series rows
  // carry verified ends, so abandoned matches drop out of every figure below.
  // Rows are scoped like the games: the session view only sees its own rows.
  const sessionRows = useSeriesRows(activeSession?.id)
  const allRows = useSeriesRows()
  const loading = matchesLoading || allMatchesLoading || sessionRows === undefined || allRows === undefined
  const sessionSeries = groupIntoSeries(matches, sessionRows ?? [])
  const allSeries = groupIntoSeries(allMatches, allRows ?? [])
  const sessionFinal = sessionSeries.filter(s => s.finalized)
  const allFinal = allSeries.filter(s => s.finalized)

  const sessionRecord = matchRecord(sessionSeries)
  const allRecord = matchRecord(allSeries)
  const wins = sessionRecord.wins
  const losses = sessionRecord.losses
  const ties = sessionRecord.ties
  const total = sessionRecord.n
  const wr = Math.round((matchWinRate(sessionRecord)?.rate ?? 0) * 100)
  const last7 = [...sessionFinal].reverse().slice(0, 7) as { result: MatchResult }[]

  const allWins = allRecord.wins
  const allLosses = allRecord.losses
  const allTies = allRecord.ties
  const allTotal = allRecord.n
  const allWr = Math.round((matchWinRate(allRecord)?.rate ?? 0) * 100)
  const notFinishedNote = notFinishedText(allRecord.notFinalized)
  const sessionNotFinishedNote = notFinishedText(sessionRecord.notFinalized)
  const attentionNote = needsAttentionText(allRecord)
  const sessionAttentionNote = needsAttentionText(sessionRecord)

  // Desktop streak
  const sessionType = activeSession?.type?.replace(/_/g, ' ') ?? ''

  // The streak counts matches, so a won BO3 extends it by one.
  const streakText = (() => {
    const current = streak(sessionSeries)
    if (!current) return ''
    const word = current.result === 'win' ? 'win' : current.result === 'loss' ? 'loss' : 'tie'
    return `${current.count}-${word} streak`
  })()

  async function handleEndSession() {
    if (!activeSession) return
    await db.sessions.update(activeSession.id, { isActive: false })
    clearSession()
    toast('Session ended')
  }

  // Without the rows a verified or abandoned series would briefly count as legacy,
  // and without the games every series would look empty.
  if (loading) return <HomeSkeleton isDesktop={isDesktop} />

  // ── Desktop: no active session — dashboard ────────────────────────────────
  if (!activeSession && isDesktop) {
    const today = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })

    const { deckPerf, matchupPerf, recentStrip } = dashboardPanels(allFinal, decks, archetypes)

    return (
      <div style={{ padding: '28px 32px 60px' }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <div style={{ fontSize: 13, color: T.ink3 }}>{today}</div>
            <h1 style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.025em', margin: '4px 0 0', color: T.ink }}>Dashboard</h1>
          </div>
          <button
            type="button"
            onClick={() => navigate('/create-session')}
            style={{ padding: '10px 16px', background: T.ink, color: '#fff', border: 'none', borderRadius: 12, fontSize: 14, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: 'inherit' }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14"/></svg>
            New session
          </button>
        </div>

        {allTotal === 0 ? (
          <div style={{ background: T.surface, borderRadius: 18, boxShadow: T.shadow1, padding: '60px 32px', textAlign: 'center' }}>
            <p style={{ fontSize: 15, fontWeight: 500, color: T.ink2 }}>No matches logged yet</p>
            <p style={{ fontSize: 13, color: T.ink3, marginTop: 6 }}>Start a session and log your first match to see stats here.</p>
          </div>
        ) : (
          <>
            {/* 4 stat tiles */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 12, marginBottom: 16 }}>
              {([
                { label: 'Matches', value: allTotal, color: T.ink },
                { label: 'Win rate', value: `${allWr}%`, color: T.win },
                { label: 'Record', value: `${allWins}–${allLosses}–${allTies}`, color: T.ink },
                { label: 'Sessions', value: sessionCount, color: T.ink },
              ] as { label: string; value: number | string; color: string }[]).map(({ label, value, color }) => (
                <div key={label} style={{ background: T.surface, borderRadius: 14, boxShadow: T.shadow1, padding: '16px 18px' }}>
                  <div style={{ fontSize: 12, color: T.ink3, marginBottom: 6 }}>{label}</div>
                  <div style={{ fontFamily: T.mono, fontSize: 22, fontWeight: 600, color, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>{value}</div>
                </div>
              ))}
            </div>

            {/* 2-col: deck performance + top matchups */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
              <div style={{ background: T.surface, borderRadius: 16, boxShadow: T.shadow1, padding: 20 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: T.ink, marginBottom: 14 }}>Deck performance</div>
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {deckPerf.map((d, i) => (
                    <div key={d.key} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: i > 0 ? `1px solid ${T.hairline2}` : 'none' }}>
                      {d.pokemon && <ArchetypeSprite icons={d.pokemon} name={d.name} size={22} />}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, color: T.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name}</div>
                        <div style={{ fontSize: 11, color: T.ink3, marginTop: 1, fontFamily: T.mono }}>{d.w}–{d.l}{d.t > 0 ? `–${d.t}` : ''} · {d.total} matches</div>
                      </div>
                      <span style={{ fontFamily: T.mono, fontSize: 12, fontWeight: 700, color: d.wr >= 60 ? T.win : d.wr >= 45 ? T.ink2 : T.loss, background: d.wr >= 60 ? T.winSoft : d.wr >= 45 ? T.bg2 : T.lossSoft, borderRadius: 999, padding: '2px 8px', flexShrink: 0 }}>{d.wr}%</span>
                    </div>
                  ))}
                </div>
              </div>

              <div style={{ background: T.surface, borderRadius: 16, boxShadow: T.shadow1, padding: 20 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: T.ink, marginBottom: 14 }}>Top matchups</div>
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {matchupPerf.map((o, i) => (
                    <div key={o.key} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: i > 0 ? `1px solid ${T.hairline2}` : 'none' }}>
                      <ArchetypeSprite icons={o.icons} name={o.name} size={22} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, color: T.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.name}</div>
                        <div style={{ fontSize: 11, color: T.ink3, marginTop: 1, fontFamily: T.mono }}>{o.w}–{o.l}{o.t > 0 ? `–${o.t}` : ''} · {matchCountText(o.total)}</div>
                      </div>
                      <span style={{ fontFamily: T.mono, fontSize: 12, fontWeight: 700, color: o.wr >= 60 ? T.win : o.wr >= 45 ? T.ink2 : T.loss, background: o.wr >= 60 ? T.winSoft : o.wr >= 45 ? T.bg2 : T.lossSoft, borderRadius: 999, padding: '2px 8px', flexShrink: 0 }}>{o.wr}%</span>
                    </div>
                  ))}
                  {matchupPerf.length === 0 && <p style={{ fontSize: 13, color: T.ink3 }}>No opponent data yet</p>}
                </div>
              </div>
            </div>

            {/* Recent form */}
            {recentStrip.length > 0 && (
              <div style={{ background: T.surface, borderRadius: 16, boxShadow: T.shadow1, padding: 20 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: T.ink }}>Recent form</div>
                  <button type="button" onClick={() => navigate('/history')} style={{ fontSize: 12, color: T.ink3, background: 'none', border: 'none', cursor: 'pointer', fontWeight: 500, padding: 0, fontFamily: 'inherit' }}>History →</button>
                </div>
                <ResultStrip results={recentStrip} size={24} />
              </div>
            )}
          </>
        )}

        {notFinishedNote && (
          <p style={{ fontSize: 12, color: T.ink3, marginTop: 12 }}>{notFinishedNote}</p>
        )}
        {attentionNote && (
          <p style={{ fontSize: 12, color: T.loss, marginTop: 4 }}>{attentionNote}</p>
        )}

        <InfoDialog open={infoOpen} onOpenChange={setInfoOpen} />
      </div>
    )
  }

  // ── Mobile: no active session ──────────────────────────────────────────────
  if (!activeSession) {
    const { deckPerf, matchupPerf, recentStrip } = dashboardPanels(allFinal, decks, archetypes)
    const hasMatches = allTotal > 0
    return (
      <div className="min-h-svh flex flex-col gap-3 bg-background px-4 pt-2.5 pb-6">
        <MobileHeader onInfo={() => setInfoOpen(true)} />
        <p className="text-sm text-muted-foreground">No active session. Start one to begin logging.</p>

        <BentoGrid>
          <BentoTile size="2x1" tone="ink" to="/create-session" label="Start a session">
            <CtaBody eyebrow="Ready to track?" title="Start a session" />
          </BentoTile>

          {hasMatches ? (
            <>
              <StatTile
                size="2x2"
                tone="win"
                label="Win rate"
                value={`${allWr}%`}
                sub={`${matchCountText(allTotal)}, all time`}
                valueClassName="text-lgs-win"
              />
              <StatTile label="Matches" value={allTotal} />
              <StatTile label="Record" value={`${allWins}–${allLosses}–${allTies}`} />
              <StatTile label="Sessions" value={sessionCount} />
              <BentoTile size="1x1" to="/stats" icon={<ChartColumn />} title="Stats">
                <ActionSub text="full breakdown" />
              </BentoTile>

              <BentoTile size="2x1" title="Deck performance">
                {deckPerf.map(d => (
                  <div key={d.key} className="flex items-center gap-2.5 py-2 border-t border-border/50 first-of-type:border-t-0">
                    {d.pokemon && <ArchetypeSprite icons={d.pokemon} name={d.name} size={22} />}
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-foreground truncate">{d.name}</div>
                      <div className="text-xs text-muted-foreground" style={{ fontFamily: T.mono }}>{d.w}–{d.l}{d.t > 0 ? `–${d.t}` : ''} · {d.total} matches</div>
                    </div>
                    <span style={{ fontFamily: T.mono, fontSize: 12, fontWeight: 700, color: d.wr >= 60 ? T.win : d.wr >= 45 ? T.ink2 : T.loss }}>{d.wr}%</span>
                  </div>
                ))}
              </BentoTile>

              <BentoTile size="2x1" title="Top matchups">
                {matchupPerf.map(o => (
                  <div key={o.key} className="flex items-center gap-2.5 py-2 border-t border-border/50 first-of-type:border-t-0">
                    <ArchetypeSprite icons={o.icons} name={o.name} size={22} />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-foreground truncate">{o.name}</div>
                      <div className="text-xs text-muted-foreground" style={{ fontFamily: T.mono }}>{o.w}–{o.l}{o.t > 0 ? `–${o.t}` : ''} · {matchCountText(o.total)}</div>
                    </div>
                    <span style={{ fontFamily: T.mono, fontSize: 12, fontWeight: 700, color: o.wr >= 60 ? T.win : o.wr >= 45 ? T.ink2 : T.loss }}>{o.wr}%</span>
                  </div>
                ))}
                {matchupPerf.length === 0 && <p className="text-xs text-muted-foreground py-2">No opponent data yet</p>}
              </BentoTile>

              {recentStrip.length > 0 && (
                <BentoTile size="2x1">
                  <div className="flex items-center justify-between mb-2">
                    <h2 className="text-sm font-semibold tracking-tight">Recent form</h2>
                    <button
                      type="button"
                      onClick={() => navigate('/history')}
                      className="min-h-10 px-2 -mr-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                    >
                      History →
                    </button>
                  </div>
                  <ResultStrip results={recentStrip} size={22} />
                </BentoTile>
              )}
            </>
          ) : (
            <>
              <BentoTile size="2x1" className="items-center justify-center text-center">
                <p className="text-sm font-medium text-foreground/70">No matches logged yet</p>
                <p className="text-xs text-muted-foreground mt-1.5">Start a session and log your first match to see stats here.</p>
              </BentoTile>
              <BentoTile size="1x1" to="/stats" icon={<ChartColumn />} title="Stats">
                <ActionSub text="full breakdown" />
              </BentoTile>
            </>
          )}

          <BentoTile size="1x1" to="/history" icon={<List />} title="Match History">
            <ActionSub text="every match" />
          </BentoTile>
          <BentoTile size="1x1" to="/decks" icon={<Layers />} title="Deck Versions">
            <ActionSub text="builds & versions" />
          </BentoTile>
          <BentoTile size="1x1" to="/testing" icon={<FlaskConical />} title="Testing Lab">
            <ActionSub text="test deck changes" />
          </BentoTile>
          <BentoTile size="1x1" to="/meta" icon={<Globe />} title="Meta">
            <ActionSub text="tournament meta" />
          </BentoTile>
          <BentoTile size="1x1" to="/import-log" icon={<FileInput />} title="Import game log">
            <ActionSub text="from PTCG Live" />
          </BentoTile>
          <BentoTile size="1x1" to="/export" icon={<Download />} title="Export data">
            <ActionSub text="backup & analysis" />
          </BentoTile>
          {/* With figures the Stats tile sits up top, so Settings closes the odd row. */}
          <BentoTile size={hasMatches ? '2x1' : '1x1'} to="/settings" icon={<SettingsIcon />} title="Settings" />
        </BentoGrid>

        {(notFinishedNote || attentionNote) && (
          <div className="flex flex-col gap-1">
            {notFinishedNote && <p className="text-xs text-muted-foreground">{notFinishedNote}</p>}
            {attentionNote && <p className="text-xs text-destructive">{attentionNote}</p>}
          </div>
        )}

        <InfoDialog open={infoOpen} onOpenChange={setInfoOpen} />
      </div>
    )
  }

  // ── Desktop: active session ────────────────────────────────────────────────
  if (isDesktop) {
    const dateLabel = `${activeSession.sessionDate} · ${activeSession.location}`
    const last26 = [...sessionFinal].slice(0, 26).map(s => s.result as MatchResult)
    const navLinks: { label: string; path: string }[] = [
      { label: 'Quick log match', path: '/quick-log' },
      { label: 'Full log match', path: '/full-log' },
      { label: 'Browse decks', path: '/decks' },
      { label: 'Export data', path: '/export' },
    ]

    return (
      <div style={{ padding: '24px 32px 60px', maxWidth: 1240 }}>
        {/* Greeting */}
        <div>
          <div style={{ fontSize: 13, color: T.ink3 }}>{dateLabel}</div>
          <h1 style={{ fontSize: 30, fontWeight: 600, letterSpacing: '-0.025em', margin: '4px 0 0', color: T.ink }}>
            You're up next.
          </h1>
        </div>

        {/* 2-col grid */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 20, marginTop: 24 }}>

          {/* LEFT: active session card */}
          <div style={{ background: T.surface, borderRadius: 18, boxShadow: T.shadow2, padding: 24 }}>

            {/* Live row */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ position: 'relative', display: 'inline-flex', width: 8, height: 8 }}>
                  <style>{`@keyframes lgs-ping{75%,100%{transform:scale(2);opacity:0}}`}</style>
                  <span style={{
                    position: 'absolute', inset: 0, borderRadius: '50%',
                    background: T.win, animation: 'lgs-ping 1.4s ease-out infinite', opacity: 0.35,
                  }} />
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: T.win, position: 'relative' }} />
                </span>
                <span style={{ fontSize: 14, fontWeight: 600, color: T.win }}>
                  Live · {activeSession.location}
                </span>
              </div>
              <span style={{ fontSize: 13, color: T.ink3 }}>{activeSession.sessionDate}</span>
            </div>

            {/* Deck section */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 13, color: T.ink3 }}>Piloting</div>
              <h2 style={{ fontSize: 32, fontWeight: 600, letterSpacing: '-0.025em', margin: '4px 0 10px', color: T.ink, display: 'flex', alignItems: 'center', gap: 10 }}>
                {activeDeck?.pokemon && activeDeck.pokemon.length > 0 && <ArchetypeSprite icons={activeDeck.pokemon} name={activeDeck.name} size={36} />}
                {activeDeck?.name}
              </h2>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {activeVersion && (
                  <span style={{
                    padding: '4px 10px', borderRadius: 999,
                    border: `1px solid ${T.hairline}`,
                    background: T.surface2, color: T.ink2,
                    fontSize: 12, fontWeight: 500,
                  }}>
                    {activeVersion.versionLabel}
                  </span>
                )}
                {activeSession.bestOf && (
                  <span style={{
                    padding: '4px 10px', borderRadius: 999,
                    border: `1px solid ${T.hairline}`,
                    background: T.bg2, color: T.ink,
                    fontSize: 12, fontWeight: 500,
                  }}>
                    Best of {activeSession.bestOf}
                  </span>
                )}
                <span style={{
                  padding: '4px 10px', borderRadius: 999,
                  border: `1px solid ${T.hairline}`,
                  background: T.surface2, color: T.ink2,
                  fontSize: 12, fontWeight: 500, textTransform: 'capitalize',
                }}>
                  {activeSession.type.replace(/_/g, ' ')}
                </span>
              </div>
            </div>

            {/* Metrics 3-col */}
            <div style={{
              display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 16,
              paddingTop: 18, borderTop: `1px solid ${T.hairline}`,
            }}>
              <div>
                <div style={{ fontSize: 13, color: T.ink3 }}>Win rate</div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 3, marginTop: 4 }}>
                  <span style={{
                    fontFamily: T.mono, fontSize: 26, fontWeight: 600, color: T.win,
                    fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.025em', lineHeight: 1,
                  }}>
                    {total > 0 ? wr : '—'}
                  </span>
                  {total > 0 && <span style={{ color: T.ink3, fontSize: 14 }}>%</span>}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 13, color: T.ink3 }}>Logged</div>
                <div style={{ marginTop: 4 }}>
                  <span style={{
                    fontFamily: T.mono, fontSize: 26, fontWeight: 600, color: T.ink,
                    fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.025em', lineHeight: 1,
                  }}>
                    {total}
                  </span>
                </div>
              </div>
              <div>
                <div style={{ fontSize: 13, color: T.ink3 }}>Record</div>
                <div style={{
                  display: 'flex', alignItems: 'baseline', gap: 4,
                  fontSize: 26, fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.025em', marginTop: 4,
                  fontFamily: T.mono,
                }}>
                  <span style={{ color: T.win }}>{wins}</span>
                  <span style={{ color: T.ink3, fontWeight: 400, fontSize: 18 }}>–</span>
                  <span style={{ color: T.loss }}>{losses}</span>
                  <span style={{ color: T.ink3, fontWeight: 400, fontSize: 18 }}>–</span>
                  <span style={{ color: T.tie }}>{ties}</span>
                </div>
              </div>
            </div>

            {/* Result strip */}
            <div style={{ marginTop: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontSize: 13, fontWeight: 500, color: T.ink2 }}>
                  Last {last26.length} match{last26.length !== 1 ? 'es' : ''}
                </span>
                {streakText && (
                  <span style={{ fontSize: 12, color: T.ink3 }}>{streakText}</span>
                )}
              </div>
              {last26.length > 0 && <ResultStrip results={last26} size={26} />}
              {sessionNotFinishedNote && (
                <p style={{ fontSize: 12, color: T.ink3, marginTop: 8 }}>{sessionNotFinishedNote}</p>
              )}
              {sessionAttentionNote && (
                <p style={{ fontSize: 12, color: T.loss, marginTop: 4 }}>{sessionAttentionNote}</p>
              )}
            </div>

            {/* Log CTA */}
            <button
              type="button"
              onClick={() => navigate('/full-log')}
              style={{
                width: '100%',
                padding: '16px 18px',
                background: T.ink,
                color: '#fff',
                border: 'none',
                borderRadius: 14,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginTop: 22,
              }}
            >
              <div>
                <div style={{ fontSize: 12, opacity: 0.6, marginBottom: 2 }}>
                  {sessionType} · match {total + 1}
                </div>
                <div style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-0.015em' }}>
                  Log next match
                </div>
              </div>
              <ArrowRightIcon size={20} />
            </button>
          </div>

          {/* RIGHT column */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

            {/* All-time stats */}
            <div style={{ background: T.surface, borderRadius: 18, boxShadow: T.shadow1, padding: 20 }}>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 14, letterSpacing: '-0.005em', color: T.ink }}>
                All-time
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                {([
                  { label: 'Matches', value: allTotal, color: T.ink },
                  { label: 'Win rate', value: allTotal > 0 ? allWr : '—', unit: allTotal > 0 ? '%' : undefined, color: T.win },
                  { label: 'Wins', value: allWins, color: T.win },
                  { label: 'Losses', value: allLosses, color: T.loss },
                ] as { label: string; value: number | string; unit?: string; color: string }[]).map(({ label, value, unit, color }) => (
                  <div key={label}>
                    <div style={{ fontSize: 13, color: T.ink3 }}>{label}</div>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 3, marginTop: 4 }}>
                      <span style={{
                        fontFamily: T.mono,
                        fontSize: 26, fontWeight: 600, color,
                        fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.025em',
                      }}>
                        {value}
                      </span>
                      {unit && <span style={{ color: T.ink3, fontSize: 13 }}>{unit}</span>}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Quick actions */}
            <div style={{ background: T.surface, borderRadius: 18, boxShadow: T.shadow1, padding: 20 }}>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12, color: T.ink }}>
                Quick actions
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {navLinks.map(({ label, path }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => navigate(path)}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: T.bg2,
                      color: T.ink,
                      fontSize: 13,
                      fontWeight: 500,
                      cursor: 'pointer',
                      border: 'none',
                      width: '100%',
                    }}
                  >
                    <span>{label}</span>
                    <span style={{ color: T.ink3 }}>→</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <InfoDialog open={infoOpen} onOpenChange={setInfoOpen} />
      </div>
    )
  }

  // ── Mobile: active session ─────────────────────────────────────────────────
  const sessionTypeLabel = activeSession.type.replace(/_/g, ' ')
  const showSessionForm = last7.length > 0 || sessionNotFinishedNote !== '' || sessionAttentionNote !== ''
  return (
    <div className="min-h-svh flex flex-col gap-3 bg-background px-4 pt-2.5 pb-6">
      <MobileHeader onInfo={() => setInfoOpen(true)} />

      <BentoGrid>
        {/* Session */}
        <BentoTile size="2x1">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <span className="relative inline-flex w-2 h-2">
                <span className="absolute inset-0 rounded-full animate-ping opacity-35 bg-lgs-win" />
                <span className="w-2 h-2 rounded-full bg-lgs-win" />
              </span>
              <span className="text-sm font-semibold text-lgs-win">
                Live · {activeSession.location}
              </span>
            </div>
            <span className="text-xs text-muted-foreground">{activeSession.sessionDate}</span>
          </div>
          <div className="text-xs text-muted-foreground">Piloting</div>
          <h2 className="mt-0.5 text-[22px] font-semibold tracking-tight leading-tight text-foreground flex items-center gap-2">
            {activeDeck?.pokemon && activeDeck.pokemon.length > 0 && <ArchetypeSprite icons={activeDeck.pokemon} name={activeDeck.name} size={28} />}
            {activeDeck?.name}
          </h2>
          <div className="flex items-center gap-1.5 mt-2 flex-wrap">
            {activeVersion && (
              <span className="text-xs font-medium px-2.5 py-1 rounded-full border border-border bg-secondary text-foreground/70">
                {activeVersion.versionLabel}
              </span>
            )}
            {activeSession.bestOf && (
              <span className="text-xs font-medium px-2.5 py-1 rounded-full border border-border bg-muted text-foreground">
                Best of {activeSession.bestOf}
              </span>
            )}
            <span className="text-xs font-medium px-2.5 py-1 rounded-full border border-border bg-secondary text-foreground/70 capitalize">
              {sessionTypeLabel}
            </span>
          </div>
        </BentoTile>

        {/* Primary action */}
        <BentoTile size="2x1" tone="ink" to="/full-log" label="Log next match">
          <CtaBody eyebrow={`${sessionTypeLabel} · match ${total + 1}`} title="Log next match" />
        </BentoTile>
      </BentoGrid>

      {/* This session's figures */}
      <BentoGrid label="This session">
        <StatTile
          size="2x2"
          tone="win"
          label="Win rate"
          value={total > 0 ? `${wr}%` : '—'}
          sub={`${matchCountText(total)} this session`}
          valueClassName="text-lgs-win"
        />
        <StatTile label="Logged" value={total} />
        <StatTile
          label="Record"
          value={(
            <>
              <span className="text-lgs-win">{wins}</span>
              <span className="text-muted-foreground font-normal">–</span>
              <span className="text-lgs-loss">{losses}</span>
              <span className="text-muted-foreground font-normal">–</span>
              <span className="text-lgs-tie">{ties}</span>
            </>
          )}
        />
        {showSessionForm && (
          <BentoTile size="2x1">
            {last7.length > 0 && (
              <>
                <div className="flex items-center justify-between mb-2">
                  <h2 className="text-sm font-semibold tracking-tight">
                    Last {last7.length} match{last7.length !== 1 ? 'es' : ''}
                  </h2>
                  {streakText && <span className="text-xs text-muted-foreground">{streakText}</span>}
                </div>
                <ResultStrip results={last7.map(m => m.result)} />
              </>
            )}
            {sessionNotFinishedNote && (
              <p className="text-xs text-muted-foreground mt-2">{sessionNotFinishedNote}</p>
            )}
            {sessionAttentionNote && (
              <p className="text-xs text-destructive mt-1">{sessionAttentionNote}</p>
            )}
          </BentoTile>
        )}
      </BentoGrid>

      {/* All-time */}
      <BentoGrid>
        <BentoTile size="2x1" title="All-time">
          <div className="grid grid-cols-4 gap-2 mt-1">
            {([
              { label: 'Matches', value: String(allTotal), color: 'text-foreground' },
              { label: 'Win rate', value: allTotal > 0 ? `${allWr}%` : '—', color: 'text-lgs-win' },
              { label: 'Wins', value: String(allWins), color: 'text-lgs-win' },
              { label: 'Losses', value: String(allLosses), color: 'text-lgs-loss' },
            ]).map(({ label, value, color }) => (
              <div key={label}>
                <div className="text-xs text-muted-foreground">{label}</div>
                <div className={`mt-0.5 font-mono text-[17px] font-semibold tabular-nums ${color}`}>{value}</div>
              </div>
            ))}
          </div>
        </BentoTile>
      </BentoGrid>

      {/* Actions */}
      <BentoGrid>
        <BentoTile size="1x1" to="/quick-log" icon={<Zap />} title="Quick log">
          <ActionSub text="~30s · result only" />
        </BentoTile>
        <BentoTile size="1x1" to="/history" icon={<List />} title="History">
          <ActionSub text={matchCountText(total)} />
        </BentoTile>
        <BentoTile size="1x1" to="/decks" icon={<Layers />} title="Decks">
          <ActionSub text="builds & versions" />
        </BentoTile>
        <BentoTile size="1x1" to="/stats" icon={<ChartColumn />} title="Stats">
          <ActionSub text="full breakdown" />
        </BentoTile>
        <BentoTile size="1x1" to="/testing" icon={<FlaskConical />} title="Testing Lab">
          <ActionSub text="test deck changes" />
        </BentoTile>
        <BentoTile size="2x1" to="/meta" icon={<Globe />} title="Meta">
          <ActionSub text="tournament meta" />
        </BentoTile>
        <BentoTile size="1x1" to="/import-log" icon={<FileInput />} title="Import game log">
          <ActionSub text="from PTCG Live" />
        </BentoTile>
        <BentoTile size="1x1" to="/export" icon={<Download />} title="Export">
          <ActionSub text="backup & analysis" />
        </BentoTile>
        <BentoTile size="1x1" to="/settings" icon={<SettingsIcon />} title="Settings" />
        <BentoTile size="1x1" to="/create-session" icon={<Plus />} title="New session" />
        <BentoTile size="1x1" tone="loss" onClick={handleEndSession} icon={<Power />} title="End session" />
      </BentoGrid>

      <InfoDialog open={infoOpen} onOpenChange={setInfoOpen} />
    </div>
  )
}
