import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useMatches } from '@/hooks/useMatches'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { SeriesEntry } from '@/components/SeriesEntry'
import { groupIntoSeries, type MatchSeries } from '@/utils/series'
import { UndoConflictError } from '@/db/seriesRepo'

// ── Design tokens ──────────────────────────────────────────────────────────────

const T = {
  bg: '#F5F2EC',
  bg2: '#EFEBE3',
  surface: '#FFFFFF',
  hairline: 'rgba(20,18,14,0.08)',
  hairline2: 'rgba(20,18,14,0.05)',
  ink: '#1A1814',
  ink2: '#5A554C',
  ink3: '#8C857A',
  ink4: '#B8B0A2',
  win: '#2F7D5C',
  loss: '#C2553B',
  tie: '#C99A4A',
  shadow1: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)',
  mono: "'JetBrains Mono', monospace",
}

function tally(series: MatchSeries[]) {
  return {
    w: series.filter(s => s.result === 'win').length,
    l: series.filter(s => s.result === 'loss').length,
    t: series.filter(s => s.result === 'tie').length,
  }
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function MatchHistory() {
  const navigate = useNavigate()
  const isDesktop = useIsDesktop()
  const { matches, loading, deleteSeries, undo } = useMatches()

  // A BO3 counts once: the record is measured in matches, not games.
  const allSeries = groupIntoSeries(matches)
  const grouped = allSeries.reduce<Record<string, MatchSeries[]>>((acc, s) => {
    const key = s.context.sessionDate
    if (!acc[key]) acc[key] = []
    acc[key].push(s)
    return acc
  }, {})
  const dates = Object.keys(grouped).sort().reverse()

  const total = allSeries.length
  const { w: totalWins, l: totalLosses, t: totalTies } = tally(allSeries)
  const wr = total > 0 ? Math.round((totalWins / total) * 100) : 0
  const gameCount = matches.length

  async function handleDeleteSeries(series: MatchSeries) {
    const mutation = await deleteSeries(series.seriesId)
    const count = mutation.before.games.length
    toast.success(count > 1 ? `Match deleted (${count} games)` : 'Log deleted', {
      duration: 10000,
      action: {
        label: 'Undo',
        onClick: () => {
          undo(mutation).catch((error: unknown) => {
            if (!(error instanceof UndoConflictError)) throw error
            toast.error('This match changed since; undo is no longer possible')
          })
        },
      },
    })
  }

  // ── Desktop variant ──────────────────────────────────────────────────────────
  if (isDesktop) {
    const summaryStats: { label: string; value: number | string; unit?: string; color: string }[] = [
      { label: 'Win rate', value: total > 0 ? wr : '—', unit: total > 0 ? '%' : undefined, color: T.win },
      { label: 'Matches', value: total, color: T.ink },
      { label: 'Wins', value: totalWins, color: T.win },
      { label: 'Losses', value: totalLosses, color: T.loss },
    ]

    if (!loading && total === 0) {
      return (
        <div style={{ padding: '24px 32px 60px', maxWidth: 1240 }}>
          <div style={{ textAlign: 'center', padding: '64px 0', color: T.ink3 }}>
            <p style={{ fontSize: 16, marginBottom: 6, color: T.ink2 }}>No matches yet</p>
            <p style={{ fontSize: 14 }}>Start a session and log your first match</p>
          </div>
        </div>
      )
    }

    return (
      <div style={{ padding: '24px 32px 60px', maxWidth: 1240 }}>

        {/* Header row */}
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
          <h1 style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.025em', margin: 0, color: T.ink }}>
            History
          </h1>
          <span style={{ fontSize: 14, color: T.ink3 }}>
            {total} matches · {gameCount} games · {dates.length} days
          </span>
        </div>

        {/* Summary stat strip */}
        {!loading && total > 0 && (
          <div style={{ marginTop: 18, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
            {summaryStats.map(({ label, value, unit, color }) => (
              <div key={label} style={{ background: T.surface, borderRadius: 14, boxShadow: T.shadow1, padding: 16 }}>
                <div style={{ fontSize: 12, color: T.ink3 }}>{label}</div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, marginTop: 6 }}>
                  <span style={{
                    fontFamily: T.mono, fontSize: 26, fontWeight: 600,
                    fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.025em', color,
                  }}>
                    {value}
                  </span>
                  {unit && <span style={{ color: T.ink3, fontSize: 13 }}>{unit}</span>}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Loading skeletons */}
        {loading && (
          <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {[1, 2, 3, 4].map(n => (
              <div key={n} style={{ height: 52, borderRadius: 10, background: T.bg2 }} />
            ))}
          </div>
        )}

        {/* Table area */}
        {!loading && total > 0 && (
          <div style={{ marginTop: 24, background: T.surface, borderRadius: 16, boxShadow: T.shadow1, overflow: 'hidden' }}>
            {dates.map((date) => {
              const daySeries = grouped[date]
              const { w, l, t } = tally(daySeries)
              const groupLabel = daySeries[0]?.context.location ?? daySeries[0]?.context.sessionType ?? ''

              return (
                <div key={date}>
                  <div style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '14px 20px', background: T.bg2, borderBottom: `1px solid ${T.hairline}`,
                  }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600, color: T.ink }}>{date}</div>
                      {groupLabel && <div style={{ fontSize: 12, color: T.ink3, marginTop: 2 }}>{groupLabel}</div>}
                    </div>
                    <div style={{ display: 'flex', gap: 8, fontSize: 13, fontVariantNumeric: 'tabular-nums', fontWeight: 600, fontFamily: T.mono }}>
                      <span style={{ color: T.win }}>{w}W</span>
                      <span style={{ color: T.ink4 }}>·</span>
                      <span style={{ color: T.loss }}>{l}L</span>
                      <span style={{ color: T.ink4 }}>·</span>
                      <span style={{ color: T.tie }}>{t}T</span>
                    </div>
                  </div>

                  {daySeries.map(s => (
                    <SeriesEntry
                      key={s.seriesId}
                      series={s}
                      onEditGame={(gameId) => navigate(`/history/${gameId}/edit`)}
                      onDeleteSeries={() => handleDeleteSeries(s)}
                    />
                  ))}
                </div>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  // ── Mobile variant ───────────────────────────────────────────────────────────
  return (
    <div className="min-h-svh flex flex-col bg-background">
      <header className="sticky top-0 z-10 bg-background border-b border-border px-4 py-3 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">History</h1>
          <p className="text-xs text-muted-foreground">{total} matches · {gameCount} games · {dates.length} days</p>
        </div>
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          ← Back
        </button>
      </header>

      {/* Aggregate strip */}
      {total > 0 && (
        <div className="px-4 py-3 border-b border-border bg-card flex items-center justify-between">
          <div>
            <div className="text-muted-foreground uppercase" style={{ fontFamily: T.mono, fontSize: 9, letterSpacing: '0.18em' }}>
              All sessions
            </div>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span style={{ fontFamily: T.mono, fontSize: 26, fontWeight: 600, color: T.win, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.025em', lineHeight: 1 }}>
                {wr}
              </span>
              <span style={{ color: T.ink3, fontFamily: T.mono, fontSize: 11 }}>% wr</span>
            </div>
          </div>
          <div className="flex items-baseline gap-1" style={{ fontFamily: T.mono, fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', fontVariantNumeric: 'tabular-nums' }}>
            <span style={{ color: T.win }}>{totalWins}W</span>
            <span className="text-muted-foreground/40">·</span>
            <span style={{ color: T.loss }}>{totalLosses}L</span>
            <span className="text-muted-foreground/40">·</span>
            <span style={{ color: T.tie }}>{totalTies}T</span>
          </div>
        </div>
      )}

      <ScrollArea className="flex-1">
        {loading && (
          <div className="flex flex-col gap-2 p-4">
            {[1, 2, 3, 4].map(n => <Skeleton key={n} className="h-14 w-full rounded-lg" />)}
          </div>
        )}

        {!loading && total === 0 && (
          <div className="text-center py-16 text-muted-foreground">
            <p className="text-base mb-1">No matches yet</p>
            <p className="text-sm">Start a session and log your first match</p>
          </div>
        )}

        {!loading && dates.map((date) => {
          const daySeries = grouped[date]
          const { w, l, t } = tally(daySeries)
          return (
            <div key={date}>
              <div className="px-4 pt-3 pb-2 flex items-baseline justify-between bg-background border-b border-border/30">
                <div>
                  <div style={{ fontFamily: T.mono, fontSize: 10, fontWeight: 700, letterSpacing: '0.18em', color: T.ink2 }}>
                    {date.toUpperCase()}
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    {daySeries[0]?.context.location ?? daySeries[0]?.context.sessionType}
                  </div>
                </div>
                <div className="flex gap-1" style={{ fontFamily: T.mono, fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', fontVariantNumeric: 'tabular-nums' }}>
                  <span style={{ color: T.win }}>{w}W</span>
                  <span className="text-muted-foreground/40">·</span>
                  <span style={{ color: T.loss }}>{l}L</span>
                  <span className="text-muted-foreground/40">·</span>
                  <span style={{ color: T.tie }}>{t}T</span>
                </div>
              </div>

              {daySeries.map(s => (
                <SeriesEntry
                  key={s.seriesId}
                  series={s}
                  compact
                  onEditGame={(gameId) => navigate(`/history/${gameId}/edit`)}
                  onDeleteSeries={() => handleDeleteSeries(s)}
                />
              ))}
            </div>
          )
        })}

        {!loading && total > 0 && (
          <div className="py-6 text-center text-muted-foreground/40" style={{ fontFamily: T.mono, fontSize: 10, letterSpacing: '0.16em' }}>
            ─ END OF LOG ─
          </div>
        )}
      </ScrollArea>
    </div>
  )
}
