import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { toast } from 'sonner'
import { Skeleton } from '@/components/ui/skeleton'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useMatches } from '@/hooks/useMatches'
import { useSeriesRows } from '@/hooks/useSeriesRows'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { SeriesEntry } from '@/components/SeriesEntry'
import { SeriesCorrectionDialog, type LegacyFix } from '@/components/SeriesCorrectionDialog'
import { Button } from '@/components/ui/button'
import { groupIntoSeries, type MatchSeries } from '@/utils/series'
import { matchRecord, matchWinRate, needsAttentionText } from '@/stats/matchStats'
import { correctLegacySeries, SeriesValidationError, UndoConflictError, type Mutation } from '@/db/seriesRepo'
import { db } from '@/db/database'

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

function ActiveSessionsBanner({ count, onEndOthers }: { count: number; onEndOthers: () => void }) {
  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm"
    >
      <span>{count} sessions are marked active. The most recent one stays active.</span>
      <Button size="sm" variant="outline" onClick={onEndOthers}>End the other {count - 1}</Button>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function MatchHistory() {
  const navigate = useNavigate()
  const isDesktop = useIsDesktop()
  const { matches, loading: matchesLoading, deleteSeries, undo } = useMatches()
  const seriesRows = useSeriesRows()
  const sessions = useLiveQuery(() => db.sessions.toArray(), [])
  const [correcting, setCorrecting] = useState<string | null>(null)
  // Without the rows a verified series would briefly look like a legacy one.
  const loading = matchesLoading || seriesRows === undefined

  // A BO3 counts once: the record is measured in matches, not games.
  const allSeries = groupIntoSeries(matches, seriesRows ?? [])
  const grouped = allSeries.reduce<Record<string, MatchSeries[]>>((acc, s) => {
    const key = s.context.sessionDate
    if (!acc[key]) acc[key] = []
    acc[key].push(s)
    return acc
  }, {})
  const dates = Object.keys(grouped).sort().reverse()

  // Abandoned series stay listed, but only finished matches count in any figure.
  const listed = allSeries.length
  const record = matchRecord(allSeries)
  const total = record.n
  const { wins: totalWins, losses: totalLosses, ties: totalTies } = record
  const estimate = matchWinRate(record)
  const wr = estimate ? Math.round(estimate.rate * 100) : null
  const gameCount = matches.length
  const attentionNote = needsAttentionText(record)

  // After a sync two devices can both have an active session: the newest wins.
  const activeSessions = (sessions ?? [])
    .filter(s => s.isActive)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const otherActive = activeSessions.slice(1)
  const banner = otherActive.length > 0
    ? <ActiveSessionsBanner count={activeSessions.length} onEndOthers={endOtherSessions} />
    : null

  function endOtherSessions() {
    db.sessions
      .bulkUpdate(otherActive.map(s => ({ key: s.id, changes: { isActive: false } })))
      .catch(() => toast.error('Could not end the other sessions'))
  }

  function undoMutation(mutation: Mutation) {
    undo(mutation).catch((error: unknown) => {
      toast.error(error instanceof UndoConflictError ? error.message : 'Could not undo that change')
    })
  }

  async function handleDeleteSeries(series: MatchSeries) {
    try {
      const mutation = await deleteSeries(series.seriesId)
      const count = mutation.before.games.length
      toast.success(count > 1 ? `Match deleted (${count} games)` : 'Log deleted', {
        duration: 10000,
        action: { label: 'Undo', onClick: () => undoMutation(mutation) },
      })
    } catch {
      toast.error('Could not delete the match')
    }
  }

  /** Resolves to null on success, or to the reason to show in the dialog. */
  async function handleCorrect(series: MatchSeries, fix: LegacyFix): Promise<string | null> {
    try {
      const mutation = await correctLegacySeries(series.seriesId, fix)
      toast.success('Match corrected', {
        duration: 10000,
        action: { label: 'Undo', onClick: () => undoMutation(mutation) },
      })
      return null
    } catch (error) {
      return error instanceof SeriesValidationError ? error.message : 'Could not save the correction'
    }
  }

  const correctingSeries = allSeries.find(s => s.seriesId === correcting) ?? null
  const correctionDialog = (
    <SeriesCorrectionDialog
      series={correctingSeries}
      onClose={() => setCorrecting(null)}
      onConfirm={fix => (correctingSeries ? handleCorrect(correctingSeries, fix) : Promise.resolve(null))}
    />
  )

  // ── Desktop variant ──────────────────────────────────────────────────────────
  if (isDesktop) {
    const summaryStats: { label: string; value: number | string; unit?: string; color: string }[] = [
      { label: 'Win rate', value: wr ?? 'No data', unit: wr !== null ? '%' : undefined, color: T.win },
      { label: 'Matches', value: total, color: T.ink },
      { label: 'Wins', value: totalWins, color: T.win },
      { label: 'Losses', value: totalLosses, color: T.loss },
    ]

    if (!loading && listed === 0) {
      return (
        <div style={{ padding: '24px 32px 60px', maxWidth: 1240 }}>
          {banner}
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
        {attentionNote && <p style={{ fontSize: 13, color: T.loss, marginTop: 6 }}>{attentionNote}</p>}

        {banner && <div style={{ marginTop: 18 }}>{banner}</div>}

        {/* Summary stat strip */}
        {!loading && listed > 0 && (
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
          <div aria-label="Loading history" style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {[1, 2, 3, 4].map(n => (
              <div key={n} style={{ height: 52, borderRadius: 10, background: T.bg2 }} />
            ))}
          </div>
        )}

        {/* Table area */}
        {!loading && listed > 0 && (
          <div style={{ marginTop: 24, background: T.surface, borderRadius: 16, boxShadow: T.shadow1, overflow: 'hidden' }}>
            {dates.map((date) => {
              const daySeries = grouped[date]
              const { wins: w, losses: l, ties: t } = matchRecord(daySeries)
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
                      onCorrect={() => setCorrecting(s.seriesId)}
                    />
                  ))}
                </div>
              )
            })}
          </div>
        )}
        {correctionDialog}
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
          {attentionNote && <p className="text-xs text-destructive">{attentionNote}</p>}
        </div>
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          ← Back
        </button>
      </header>

      {banner && <div className="px-4 py-3 border-b border-border">{banner}</div>}

      {/* Aggregate strip */}
      {listed > 0 && (
        <div className="px-4 py-3 border-b border-border bg-card flex items-center justify-between">
          <div>
            <div className="text-muted-foreground uppercase" style={{ fontFamily: T.mono, fontSize: 9, letterSpacing: '0.18em' }}>
              All sessions
            </div>
            <div className="flex items-baseline gap-1.5 mt-1">
              <span style={{ fontFamily: T.mono, fontSize: 26, fontWeight: 600, color: T.win, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.025em', lineHeight: 1 }}>
                {wr ?? 'No data'}
              </span>
              {wr !== null && <span style={{ color: T.ink3, fontFamily: T.mono, fontSize: 11 }}>% wr</span>}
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
          <div aria-label="Loading history" className="flex flex-col gap-2 p-4">
            {[1, 2, 3, 4].map(n => <Skeleton key={n} className="h-14 w-full rounded-lg" />)}
          </div>
        )}

        {!loading && listed === 0 && (
          <div className="text-center py-16 text-muted-foreground">
            <p className="text-base mb-1">No matches yet</p>
            <p className="text-sm">Start a session and log your first match</p>
          </div>
        )}

        {!loading && dates.map((date) => {
          const daySeries = grouped[date]
          const { wins: w, losses: l, ties: t } = matchRecord(daySeries)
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
                  onCorrect={() => setCorrecting(s.seriesId)}
                />
              ))}
            </div>
          )
        })}

        {!loading && listed > 0 && (
          <div className="py-6 text-center text-muted-foreground/40" style={{ fontFamily: T.mono, fontSize: 10, letterSpacing: '0.16em' }}>
            ─ END OF LOG ─
          </div>
        )}
      </ScrollArea>
      {correctionDialog}
    </div>
  )
}
