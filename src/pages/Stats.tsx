import { useNavigate } from 'react-router-dom'
import { useMatches } from '@/hooks/useMatches'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { useArchetypes } from '@/hooks/useArchetypes'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { opponentGroupKey, resolveOpponentGroup } from '@/utils/opponentMerge'
import { groupIntoSeries } from '@/utils/series'
import { BentoGrid, BentoTile, StatTile } from '@/components/bento'
import { matchRecord, matchWinRate, needsAttentionText, selfAssessments } from '@/stats/matchStats'
import { useSeriesRows } from '@/hooks/useSeriesRows'
import { winRate } from '@/utils/wilson'
import { PRIMARY_CAUSES } from '@/constants/enums'
import type { MatchResult } from '@/types'

// ── Design tokens (mirrors Home.tsx) ──────────────────────────────────────────
const T = {
  bg: '#F5F2EC',
  surface: '#FFFFFF',
  hairline2: 'rgba(20,18,14,0.05)',
  ink: '#1A1814',
  ink2: '#5A554C',
  ink3: '#8C857A',
  win: '#2F7D5C',
  winSoft: '#E5F0E9',
  loss: '#C2553B',
  lossSoft: '#F6E6E0',
  tie: '#C99A4A',
  tieSoft: '#F4ECDB',
  bg2: '#EFEBE3',
  shadow1: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)',
  mono: "'JetBrains Mono', monospace",
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function pct(n: number, total: number): string {
  return total === 0 ? '—' : `${Math.round((n / total) * 100)}%`
}

function wrColor(n: number, total: number) {
  if (total === 0) return { color: T.ink3, bg: T.bg2 }
  const r = n / total
  if (r >= 0.6) return { color: T.win, bg: T.winSoft }
  if (r >= 0.45) return { color: T.ink2, bg: T.bg2 }
  return { color: T.loss, bg: T.lossSoft }
}

/** The same thresholds as wrColor, as a text class that also reads in dark mode. */
function wrTextClass(n: number, total: number): string {
  const { color } = wrColor(n, total)
  if (color === T.win) return 'text-lgs-win'
  if (color === T.loss) return 'text-lgs-loss'
  return total === 0 ? 'text-muted-foreground' : 'text-foreground'
}

function resultStats(results: MatchResult[]) {
  const w = results.filter(r => r === 'win').length
  const l = results.filter(r => r === 'loss').length
  const t = results.filter(r => r === 'tie').length
  const total = results.length
  return { w, l, t, total, pct: pct(w, total), ci: winRate(w, total) }
}

function wrStats(ms: { result: MatchResult }[]) {
  const w = ms.filter(m => m.result === 'win').length
  const l = ms.filter(m => m.result === 'loss').length
  const t = ms.filter(m => m.result === 'tie').length
  return { w, l, t, total: ms.length, pct: pct(w, ms.length), ci: winRate(w, ms.length) }
}

/** The range the true rate plausibly sits in, so a 3-1 does not read as 75%. */
function Interval({ ci }: { ci: { low: number; high: number; total: number; small: boolean } }) {
  if (ci.total === 0) return null
  return (
    <span
      title={`95% confidence interval over ${ci.total} — the true rate is plausibly anywhere in this range`}
      style={{ fontFamily: T.mono, fontSize: 10, color: ci.small ? '#C99A4A' : T.ink3, whiteSpace: 'nowrap' }}
    >
      {Math.round(ci.low * 100)}–{Math.round(ci.high * 100)}%{ci.small ? ' · small' : ''}
    </span>
  )
}

// ── Card wrapper ───────────────────────────────────────────────────────────────

/** On a phone (`bento`) the same section renders as a wide bento tile. */
function Card({ title, children, bento = false }: { title: string; children: React.ReactNode; bento?: boolean }) {
  if (bento) return <BentoTile size="2x1" title={title}>{children}</BentoTile>
  return (
    <div style={{ background: T.surface, borderRadius: 16, boxShadow: T.shadow1, padding: 20 }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: T.ink, marginBottom: 14 }}>{title}</div>
      {children}
    </div>
  )
}

// ── Main ───────────────────────────────────────────────────────────────────────

export default function Stats() {
  const navigate = useNavigate()
  const isDesktop = useIsDesktop()
  const { matches } = useMatches()
  const { archetypes } = useArchetypes()

  // Per-game metrics (first/second, causes) stay per game; setup and brick are
  // self-assessments, counted once per answer; results by matchup and session
  // type are counted per match, so a BO3 is one win, not two. Matches that were
  // abandoned are left out of everything and disclosed.
  const seriesRows = useSeriesRows()
  const allSeries = groupIntoSeries(matches, seriesRows ?? [])
  const finalSeries = allSeries.filter(s => s.finalized)
  const record = matchRecord(allSeries)
  const games = finalSeries.flatMap(s => s.games)
  const total = games.length
  const seriesTotal = record.n
  const losses = games.filter(m => m.result === 'loss')
  const notFinishedNote = record.notFinalized > 0
    ? `${record.notFinalized} match${record.notFinalized !== 1 ? 'es' : ''} not finished, excluded`
    : ''
  const attentionNote = needsAttentionText(record)
  const overall = matchWinRate(record)

  // Without the rows a verified or abandoned series would briefly count as legacy.
  if (seriesRows === undefined) return null

  if (seriesTotal === 0) {
    return (
      <div style={{ padding: '40px 24px', textAlign: 'center', color: T.ink3 }}>
        <p style={{ fontSize: 15, fontWeight: 500, color: T.ink2, marginBottom: 6 }}>No matches logged yet</p>
        <p style={{ fontSize: 13 }}>Stats appear once you start logging games.</p>
        {notFinishedNote && <p style={{ fontSize: 12, marginTop: 8 }}>{notFinishedNote}</p>}
        {attentionNote && <p style={{ fontSize: 12, marginTop: 4, color: T.loss }}>{attentionNote}</p>}
        <button
          type="button"
          onClick={() => navigate('/')}
          style={{ marginTop: 20, padding: '10px 20px', background: T.ink, color: '#fff', border: 'none', borderRadius: 10, fontFamily: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
        >
          Back to home
        </button>
      </div>
    )
  }

  // ── Computed data ────────────────────────────────────────────────────────────

  // First / Second
  const firstMs = games.filter(m => m.firstOrSecond === 'first')
  const secondMs = games.filter(m => m.firstOrSecond === 'second')

  // Setup quality win rates
  const assessments = selfAssessments(allSeries)
  const assessmentUnit = assessments.every(a => a.unit === 'series')
    ? 'series'
    : assessments.every(a => a.unit === 'game') ? 'games' : 'games and series'
  const setupStats = ([1, 2, 3, 4, 5] as const).map(q => {
    const qs = assessments.filter(a => a.setupQuality === q)
    return { q, ...wrStats(qs) }
  })

  // Brick level win rates
  const brickStats = (['none', 'mild', 'moderate', 'heavy'] as const).map(b => {
    const bs = assessments.filter(a => a.brickLevel === b)
    return { level: b, label: b.charAt(0).toUpperCase() + b.slice(1), ...wrStats(bs) }
  }).filter(b => b.total > 0)

  // Loss attribution
  const causeStats = PRIMARY_CAUSES.map(c => ({
    label: c.label,
    value: c.value,
    count: losses.filter(m => m.primaryCause === c.value).length,
  })).filter(c => c.count > 0).sort((a, b) => b.count - a.count)

  // Avoidable losses
  const avoidable = losses.filter(m => m.avoidableLoss === true).length

  // Prize impact
  const prizeMs = games.filter(m => m.prizeImpactLevel && m.prizeImpactLevel !== 'none')
  const decisiveMs = games.filter(m => m.prizeImpactLevel === 'decisive')
  const decisiveLoss = losses.filter(m => m.prizeImpactLevel === 'decisive').length
  const wellPlayedMs = games.filter(m => m.prizePlayaroundQuality === 'well_played')

  // Matchups (min 2 games, top 10 by volume) — grouped by archetype when linked
  const matchupMap = new Map<string, MatchResult[]>()
  finalSeries.forEach(s => {
    const k = opponentGroupKey(s.context)
    if (!k) return
    const arr = matchupMap.get(k) ?? []
    arr.push(s.result)
    matchupMap.set(k, arr)
  })
  const matchups = Array.from(matchupMap.entries())
    .map(([key, results]) => ({ key, ...resolveOpponentGroup(key, archetypes), ...resultStats(results) }))
    .filter(m => m.total >= 2)
    .sort((a, b) => b.total - a.total)
    .slice(0, 12)

  // Session type performance, per match
  const sessionTypeMap = new Map<string, MatchResult[]>()
  finalSeries.forEach(s => {
    const arr = sessionTypeMap.get(s.context.sessionType) ?? []
    arr.push(s.result)
    sessionTypeMap.set(s.context.sessionType, arr)
  })
  const sessionStats = Array.from(sessionTypeMap.entries())
    .map(([type, results]) => ({ type: type.replace(/_/g, ' '), ...resultStats(results) }))
    .filter(s => s.total >= 2)
    .sort((a, b) => b.total - a.total)

  // ── Shared sections ──────────────────────────────────────────────────────────

  const unitCaption = assessmentUnit === 'games and series'
    ? 'Counts are games, except answers logged once per best-of-three, which count as one series.'
    : `Counts are ${assessmentUnit}.`

  const FirstSecond = () => (
    <Card title="Going first vs second">
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        {[{ label: 'Going first', ms: firstMs }, { label: 'Going second', ms: secondMs }].map(({ label, ms }) => {
          const s = wrStats(ms)
          const { color, bg } = wrColor(s.w, s.total)
          return (
            <div key={label} style={{ background: T.bg, borderRadius: 12, padding: '12px 14px' }}>
              <div style={{ fontSize: 12, color: T.ink3, marginBottom: 6 }}>{label}</div>
              <div style={{ fontFamily: T.mono, fontSize: 22, fontWeight: 700, color, background: bg, display: 'inline-block', padding: '2px 10px', borderRadius: 8, marginBottom: 6 }}>{s.pct}</div>
              <div style={{ fontSize: 11, color: T.ink3, fontFamily: T.mono }}>{s.w}–{s.l}{s.t > 0 ? `–${s.t}` : ''} · {s.total} games</div>
              <div style={{ marginTop: 3 }}><Interval ci={s.ci} /></div>
            </div>
          )
        })}
      </div>
    </Card>
  )

  const SetupQuality = () => (
    <Card title="Win rate by setup quality" bento={!isDesktop}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
        {setupStats.map((s, i) => {
          const { color } = wrColor(s.w, s.total)
          const barW = s.total > 0 ? Math.round((s.w / s.total) * 100) : 0
          return (
            <div key={s.q} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderTop: i > 0 ? `1px solid ${T.hairline2}` : 'none' }}>
              <span style={{ fontFamily: T.mono, fontSize: 12, fontWeight: 600, color: T.ink2, width: 32, flexShrink: 0 }}>{s.q} {['', '★', '★★', '★★★', '★★★★', '★★★★★'][s.q] ?? ''}</span>
              <div style={{ flex: 1, height: 6, background: T.bg, borderRadius: 99, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${barW}%`, background: color, borderRadius: 99, transition: 'width 0.3s' }} />
              </div>
              <span style={{ fontFamily: T.mono, fontSize: 12, fontWeight: 600, color, width: 38, textAlign: 'right', flexShrink: 0 }}>{s.pct}</span>
              <span style={{ fontSize: 11, color: T.ink3, width: 22, textAlign: 'right', flexShrink: 0 }}>{s.total}</span>
            </div>
          )
        })}
      </div>
      <p style={{ fontSize: 11, color: T.ink3, marginTop: 8 }}>{unitCaption}</p>
    </Card>
  )

  const BrickLevel = () => brickStats.length > 0 ? (
    <Card title="Win rate by brick level" bento={!isDesktop}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
        {brickStats.map((b, i) => {
          const { color } = wrColor(b.w, b.total)
          const barW = b.total > 0 ? Math.round((b.w / b.total) * 100) : 0
          return (
            <div key={b.level} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderTop: i > 0 ? `1px solid ${T.hairline2}` : 'none' }}>
              <span style={{ fontSize: 12, color: T.ink2, width: 72, flexShrink: 0 }}>{b.label}</span>
              <div style={{ flex: 1, height: 6, background: T.bg, borderRadius: 99, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${barW}%`, background: color, borderRadius: 99 }} />
              </div>
              <span style={{ fontFamily: T.mono, fontSize: 12, fontWeight: 600, color, width: 38, textAlign: 'right', flexShrink: 0 }}>{b.pct}</span>
              <span style={{ fontSize: 11, color: T.ink3, width: 22, textAlign: 'right', flexShrink: 0 }}>{b.total}</span>
            </div>
          )
        })}
      </div>
      <p style={{ fontSize: 11, color: T.ink3, marginTop: 8 }}>{unitCaption}</p>
    </Card>
  ) : null

  const LossAttribution = () => losses.length > 0 ? (
    <Card title={`Loss attribution (${losses.length} losses)`} bento={!isDesktop}>
      {causeStats.length === 0
        ? <p style={{ fontSize: 13, color: T.ink3 }}>No cause data yet</p>
        : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
            {causeStats.map((c, i) => {
              const bar = Math.round((c.count / losses.length) * 100)
              return (
                <div key={c.value} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderTop: i > 0 ? `1px solid ${T.hairline2}` : 'none' }}>
                  <span style={{ fontSize: 12, color: T.ink2, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.label}</span>
                  <div style={{ width: 80, height: 5, background: T.bg, borderRadius: 99, flexShrink: 0, overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${bar}%`, background: T.loss, borderRadius: 99 }} />
                  </div>
                  <span style={{ fontFamily: T.mono, fontSize: 11, color: T.ink3, width: 28, textAlign: 'right', flexShrink: 0 }}>{c.count}</span>
                  <span style={{ fontFamily: T.mono, fontSize: 11, color: T.ink3, width: 32, textAlign: 'right', flexShrink: 0 }}>{bar}%</span>
                </div>
              )
            })}
          </div>
        )
      }
      {avoidable > 0 && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${T.hairline2}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 13, color: T.ink2 }}>Avoidable losses</span>
          <span style={{ fontFamily: T.mono, fontSize: 13, fontWeight: 600, color: T.tie }}>{avoidable} ({pct(avoidable, losses.length)})</span>
        </div>
      )}
    </Card>
  ) : null

  const PrizeImpact = () => prizeMs.length > 0 ? (
    <Card title="Prize impact" bento={!isDesktop}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 13, color: T.ink2 }}>Games with prize impact</span>
          <span style={{ fontFamily: T.mono, fontSize: 13, fontWeight: 600, color: T.ink }}>{prizeMs.length} ({pct(prizeMs.length, total)})</span>
        </div>
        {decisiveMs.length > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: T.ink2 }}>Decisive prize events</span>
            <span style={{ fontFamily: T.mono, fontSize: 13, fontWeight: 600, color: T.loss }}>{decisiveMs.length} ({pct(decisiveMs.length, total)})</span>
          </div>
        )}
        {decisiveLoss > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: T.ink2 }}>Losses attributed to decisive prizes</span>
            <span style={{ fontFamily: T.mono, fontSize: 13, fontWeight: 600, color: T.loss }}>{decisiveLoss} ({pct(decisiveLoss, losses.length)} of losses)</span>
          </div>
        )}
        {wellPlayedMs.length > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, color: T.ink2 }}>Well-played around prizes → wins</span>
            <span style={{ fontFamily: T.mono, fontSize: 13, fontWeight: 600, color: T.win }}>{wellPlayedMs.filter(m => m.result === 'win').length} / {wellPlayedMs.length}</span>
          </div>
        )}
      </div>
    </Card>
  ) : null

  const Matchups = () => matchups.length > 0 ? (
    <Card title="Matchup breakdown" bento={!isDesktop}>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {matchups.map((m, i) => {
          const { color, bg } = wrColor(m.w, m.total)
          return (
            <div key={m.key} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: i > 0 ? `1px solid ${T.hairline2}` : 'none' }}>
              <ArchetypeSprite icons={m.icons} name={m.name} size={22} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 500, color: T.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</div>
                <div style={{ fontSize: 11, color: T.ink3, fontFamily: T.mono, marginTop: 1, display: 'flex', gap: 8 }}>
                  <span>{m.w}–{m.l}{m.t > 0 ? `–${m.t}` : ''} · {m.total} matches</span>
                  <Interval ci={m.ci} />
                </div>
              </div>
              <span style={{ fontFamily: T.mono, fontSize: 12, fontWeight: 700, color, background: bg, borderRadius: 999, padding: '2px 8px', flexShrink: 0 }}>{m.pct}</span>
            </div>
          )
        })}
      </div>
    </Card>
  ) : null

  const SessionTypes = () => sessionStats.length > 1 ? (
    <Card title="Performance by session type" bento={!isDesktop}>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {sessionStats.map((s, i) => {
          const { color, bg } = wrColor(s.w, s.total)
          return (
            <div key={s.type} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderTop: i > 0 ? `1px solid ${T.hairline2}` : 'none' }}>
              <div style={{ flex: 1 }}>
                <span style={{ fontSize: 13, color: T.ink2, textTransform: 'capitalize' }}>{s.type}</span>
              </div>
              <span style={{ fontSize: 11, color: T.ink3, fontFamily: T.mono }}>{s.w}–{s.l}{s.t > 0 ? `–${s.t}` : ''}</span>
              <span style={{ fontFamily: T.mono, fontSize: 12, fontWeight: 700, color, background: bg, borderRadius: 999, padding: '2px 8px', flexShrink: 0 }}>{s.pct}</span>
            </div>
          )
        })}
      </div>
    </Card>
  ) : null

  // ── Desktop layout ───────────────────────────────────────────────────────────

  if (isDesktop) {
    return (
      <div style={{ padding: '28px 32px 60px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <h1 style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.025em', margin: 0, color: T.ink }}>Stats</h1>
            <div style={{ fontSize: 13, color: T.ink3, marginTop: 4 }}>{seriesTotal} matches · {total} games across all sessions</div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <FirstSecond />
            <SetupQuality />
            <BrickLevel />
            <SessionTypes />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <LossAttribution />
            <PrizeImpact />
            <Matchups />
          </div>
        </div>
        {notFinishedNote && <p style={{ fontSize: 12, color: T.ink3, marginTop: 12 }}>{notFinishedNote}</p>}
        {attentionNote && <p style={{ fontSize: 12, color: T.loss, marginTop: 4 }}>{attentionNote}</p>}
      </div>
    )
  }

  // ── Mobile layout (bento) ────────────────────────────────────────────────────

  return (
    <div style={{ padding: '20px 16px 80px', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
        <button type="button" onClick={() => navigate(-1)} className="min-h-10" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px 0', color: T.ink3, fontSize: 13, fontFamily: 'inherit' }}>← Back</button>
        <h1 style={{ fontSize: 20, fontWeight: 600, letterSpacing: '-0.02em', margin: 0, color: T.ink, flex: 1 }}>Stats</h1>
        <span style={{ fontSize: 12, color: T.ink3, fontFamily: T.mono }}>{seriesTotal} matches · {total} games</span>
      </div>
      <BentoGrid>
        <StatTile
          size="2x2"
          label="Win rate"
          value={overall ? `${Math.round(overall.rate * 100)}%` : '—'}
          sub={(
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span>{record.wins}–{record.losses}–{record.ties} · {seriesTotal} match{seriesTotal !== 1 ? 'es' : ''}</span>
              {overall && <Interval ci={overall} />}
            </span>
          )}
          // Coloured by value like the other rates; "—" falls to the muted colour.
          valueClassName={wrTextClass(record.wins, record.n)}
        />
        {[{ label: 'Going first', ms: firstMs }, { label: 'Going second', ms: secondMs }].map(({ label, ms }) => {
          const s = wrStats(ms)
          return (
            <StatTile
              key={label}
              label={label}
              value={s.pct}
              valueClassName={wrTextClass(s.w, s.total)}
              sub={(
                <>
                  <span className="block font-mono">{s.w}–{s.l}{s.t > 0 ? `–${s.t}` : ''} · {s.total} games</span>
                  <span className="block mt-0.5"><Interval ci={s.ci} /></span>
                </>
              )}
            />
          )
        })}
        <SetupQuality />
        <BrickLevel />
        <LossAttribution />
        <PrizeImpact />
        <Matchups />
        <SessionTypes />
      </BentoGrid>
      {notFinishedNote && <p style={{ fontSize: 12, color: T.ink3 }}>{notFinishedNote}</p>}
      {attentionNote && <p style={{ fontSize: 12, color: T.loss }}>{attentionNote}</p>}
    </div>
  )
}
