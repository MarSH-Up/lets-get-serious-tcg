import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useSessions } from '@/hooks/useSessions'
import { useActiveSession } from '@/store/useActiveSession'
import { summarizeSessions, type SessionSummary } from '@/utils/sessionStats'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { SESSION_TYPES } from '@/constants/enums'
import type { MatchResult } from '@/types'

const T = {
  surface: '#FFFFFF',
  bg2: '#EFEBE3',
  ink: '#1A1814',
  ink2: '#5A554C',
  ink3: '#8C857A',
  ink4: '#B8B0A2',
  win: '#2F7D5C',
  winSoft: '#E5F0E9',
  loss: '#C2553B',
  tie: '#C99A4A',
  hairline: 'rgba(20,18,14,0.08)',
  hairline2: 'rgba(20,18,14,0.05)',
  shadow1: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)',
  mono: "'JetBrains Mono', monospace",
}

const TYPE_LABEL = new Map(SESSION_TYPES.map(t => [t.value as string, t.label]))

function exclusionNotes(notFinalized: number, inconsistent: number): string[] {
  const notes: string[] = []
  if (notFinalized > 0) notes.push(`${notFinalized} ${notFinalized === 1 ? 'match' : 'matches'} not finished, excluded`)
  if (inconsistent > 0) notes.push(`${inconsistent} ${inconsistent === 1 ? 'match needs' : 'matches need'} attention, excluded (see History)`)
  return notes
}

function resultColor(r: MatchResult) {
  return r === 'win' ? T.win : r === 'loss' ? T.loss : T.tie
}

function Strip({ results }: { results: MatchResult[] }) {
  if (results.length === 0) return null
  return (
    <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
      {results.map((r, i) => (
        <span key={i} style={{ width: 8, height: 8, borderRadius: 2, background: resultColor(r) }} />
      ))}
    </div>
  )
}

function SessionRow({
  summary,
  isActive,
  compact,
  onDelete,
}: {
  summary: SessionSummary
  isActive: boolean
  compact: boolean
  onDelete: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const { session, matches, games, wins, losses, ties, winRate } = summary
  const notes = exclusionNotes(summary.notFinalized, summary.inconsistent)
  const touch = compact ? { minHeight: 40 } : {}

  return (
    <div data-session-row style={{ borderTop: `1px solid ${T.hairline2}`, padding: compact ? '14px 16px' : '14px 20px' }}>
      <div data-session-main style={compact
        ? { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 10 }
        : { display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 14, fontWeight: 600, color: T.ink }}>{session.sessionDate}</span>
            <span style={{ fontSize: 12, color: T.ink3 }}>{TYPE_LABEL.get(session.type) ?? session.type}</span>
            {session.bestOf === 3 && (
              <span style={{ fontFamily: T.mono, fontSize: 10, color: T.ink4 }}>BO3</span>
            )}
            {isActive && (
              <span style={{ fontSize: 11, fontWeight: 600, color: T.win, background: T.winSoft, borderRadius: 999, padding: '2px 8px' }}>
                Live
              </span>
            )}
          </div>
          <div style={{ fontSize: 12, color: T.ink3, marginTop: 3 }}>
            {session.location || '—'}
            {session.goal ? ` · ${session.goal}` : ''}
          </div>
        </div>

        <div style={{ minWidth: compact ? 0 : 120 }}>
          <div style={{ fontFamily: T.mono, fontSize: 12, color: T.ink2 }}>
            {matches} {matches === 1 ? 'match' : 'matches'}
            {games !== matches ? ` · ${games} games` : ''}
          </div>
          <div style={{ marginTop: 4 }}><Strip results={summary.results} /></div>
        </div>

        <div style={compact ? { textAlign: 'left' } : { width: 96, textAlign: 'right', flexShrink: 0 }}>
          {winRate === null ? (
            <span style={{ fontSize: 12, color: T.ink4 }}>{matches === 0 ? 'nothing logged' : 'No data'}</span>
          ) : (
            <>
              <span style={{ fontFamily: T.mono, fontSize: 15, fontWeight: 700, color: winRate >= 0.5 ? T.win : T.loss }}>
                {Math.round(winRate * 100)}%
              </span>
              <div style={{ fontFamily: T.mono, fontSize: 11, color: T.ink3 }}>
                {wins}–{losses}{ties > 0 ? `–${ties}` : ''}
              </div>
            </>
          )}
        </div>

        {!confirming && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            style={{ ...touch, flexShrink: 0, padding: '7px 12px', background: 'transparent', color: T.loss, border: `1px solid rgba(194,85,59,0.24)`, borderRadius: 9, fontSize: 12, fontWeight: 500, fontFamily: 'inherit', cursor: 'pointer' }}
          >
            Delete
          </button>
        )}
      </div>

      {notes.map(note => (
        <div key={note} style={{ fontSize: 12, color: T.ink3, marginTop: 8 }}>{note}</div>
      ))}

      {confirming && (
        <div style={{ marginTop: 10, padding: '10px 12px', background: '#FFF5F3', border: '1px solid rgba(194,85,59,0.18)', borderRadius: 10, display: 'flex', alignItems: compact ? 'stretch' : 'center', flexDirection: compact ? 'column' : 'row', gap: 12, flexWrap: 'wrap' }}>
          <span style={{ flex: 1, fontSize: 13, color: T.loss, minWidth: compact ? 0 : 220 }}>
            {games === 0
              ? 'Delete this empty session?'
              : `Delete this session and the ${matches} ${matches === 1 ? 'match' : 'matches'} logged in it (${games} ${games === 1 ? 'game' : 'games'})?`}
            {isActive ? ' It is the session you are logging into right now.' : ''}
          </span>
          <div style={{ display: 'flex', gap: compact ? 10 : 12, alignItems: 'center' }}>
            <button type="button" onClick={() => setConfirming(false)} style={compact
              ? { ...touch, flex: 1, fontSize: 14, color: T.ink2, background: T.surface, border: `1px solid ${T.hairline}`, borderRadius: 9, cursor: 'pointer', fontWeight: 500, fontFamily: 'inherit' }
              : { fontSize: 13, color: T.ink3, background: 'none', border: 'none', cursor: 'pointer', fontWeight: 500, padding: 0 }}>
              Cancel
            </button>
            <button type="button" onClick={() => { setConfirming(false); onDelete() }} style={compact
              ? { ...touch, flex: 1, fontSize: 14, color: '#fff', background: T.loss, border: 'none', borderRadius: 9, cursor: 'pointer', fontWeight: 600, fontFamily: 'inherit' }
              : { fontSize: 13, color: T.loss, background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600, padding: 0 }}>
              Delete
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function SessionList() {
  const navigate = useNavigate()
  const isDesktop = useIsDesktop()
  const compact = !isDesktop
  const { sessions, matches, seriesRows, loading, deleteSession, restoreSession } = useSessions()
  const { activeSession, clearSession } = useActiveSession()

  const summaries = summarizeSessions(sessions, matches, seriesRows)
  const totalGames = matches.length

  async function handleDelete(sessionId: string) {
    const removed = await deleteSession(sessionId)
    if (!removed) return
    // A deleted session cannot stay the one you are logging into.
    if (activeSession?.id === sessionId) clearSession()

    toast.success(
      removed.games.length > 0
        ? `Session deleted with ${removed.games.length} ${removed.games.length === 1 ? 'game' : 'games'}`
        : 'Session deleted',
      {
        duration: 10000,
        action: { label: 'Undo', onClick: () => { restoreSession(removed) } },
      },
    )
  }

  const count = `${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'} · ${totalGames} games`
  const newSession = (
    <button
      type="button"
      onClick={() => navigate('/create-session')}
      style={{ marginLeft: 'auto', minHeight: compact ? 40 : undefined, padding: compact ? '8px 14px' : '10px 16px', background: T.ink, color: '#fff', border: 'none', borderRadius: 10, fontSize: 14, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}
    >
      + New session
    </button>
  )

  return (
    <div style={{ padding: compact ? '0 16px 40px' : '24px 32px 60px', maxWidth: 1100 }}>
      {compact ? (
        <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 0', borderBottom: `1px solid ${T.hairline}` }}>
          <button
            type="button"
            aria-label="Back"
            onClick={() => navigate(-1)}
            style={{ minHeight: 40, minWidth: 40, padding: '0 8px 0 0', background: 'none', border: 'none', color: T.ink2, fontSize: 14, fontFamily: 'inherit', cursor: 'pointer', textAlign: 'left' }}
          >
            ← Back
          </button>
          <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0, color: T.ink }}>Sessions</h1>
          {newSession}
        </header>
      ) : (
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
          <h1 style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.025em', margin: 0, color: T.ink }}>
            Sessions
          </h1>
          <span style={{ fontSize: 14, color: T.ink3 }}>{count}</span>
          {newSession}
        </div>
      )}
      {compact && <p style={{ fontSize: 13, color: T.ink3, margin: '12px 0 0' }}>{count}</p>}

      {!loading && sessions.length === 0 && (
        <div style={{ textAlign: 'center', padding: '64px 0', color: T.ink3 }}>
          <p style={{ fontSize: 16, marginBottom: 6, color: T.ink2 }}>No sessions yet</p>
          <p style={{ fontSize: 14 }}>A session is one event or testing day. Start one to log matches into it.</p>
        </div>
      )}

      {!loading && sessions.length > 0 && (
        <>
          <div style={{ marginTop: 20, background: T.surface, borderRadius: 16, boxShadow: T.shadow1, overflow: 'hidden' }}>
            {summaries.map(s => (
              <SessionRow
                key={s.session.id}
                summary={s}
                isActive={activeSession?.id === s.session.id}
                compact={compact}
                onDelete={() => handleDelete(s.session.id)}
              />
            ))}
          </div>
          <p style={{ fontSize: 12, color: T.ink3, marginTop: 12 }}>
            Deleting a session also deletes the matches logged in it, since a match belongs to its session.
            You can undo it right after, and your decks are never touched.
          </p>
        </>
      )}
    </div>
  )
}
