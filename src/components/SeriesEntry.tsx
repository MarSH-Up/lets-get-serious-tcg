import { useState } from 'react'
import { AI_REVIEW_PAUSED } from '@/constants/features'
import { suspicionReasons, type MatchSeries } from '@/utils/series'
import type { MatchLog, MatchResult, SeriesEnd } from '@/types'

const T = {
  bg2: '#EFEBE3',
  hairline2: 'rgba(20,18,14,0.05)',
  ink: '#1A1814',
  ink2: '#5A554C',
  ink3: '#8C857A',
  ink4: '#B8B0A2',
  win: '#2F7D5C',
  loss: '#C2553B',
  tie: '#C99A4A',
  mono: "'JetBrains Mono', monospace",
}

function resultColor(r: MatchResult) {
  if (r === 'win') return T.win
  if (r === 'loss') return T.loss
  return T.tie
}

function resultLetter(r: MatchResult) {
  if (r === 'win') return 'W'
  if (r === 'loss') return 'L'
  return 'T'
}

const END_TAGS: Partial<Record<SeriesEnd, string>> = {
  time: 'Time',
  concession: 'Concession',
  administrative: 'Admin',
  intentional_draw: 'ID',
}

/** Row actions stay at least 40 px tall so they are easy to hit on a phone. */
const ACTION_BUTTON: React.CSSProperties = {
  minHeight: 40, minWidth: 40, fontSize: 12, fontWeight: 600, background: 'none',
  borderRadius: 8, padding: '0 12px', cursor: 'pointer', flexShrink: 0,
}

/** Inline confirm buttons: 40 px tall, wide enough to tell apart, never a text link. */
const CONFIRM_BUTTON: React.CSSProperties = {
  minHeight: 40, minWidth: 80, fontSize: 13, background: 'none',
  borderRadius: 8, padding: '0 16px', cursor: 'pointer',
}

function Chip({ children, color, title }: { children: string; color: string; title?: string }) {
  return (
    <span title={title} style={{ color, border: `1px solid ${color}55`, borderRadius: 999, padding: '0 6px', whiteSpace: 'nowrap' }}>
      {children}
    </span>
  )
}

/** True when the game holds an imported PTCG Live log, the only kind of game an AI review can read. */
function hasGameLog(game: MatchLog): boolean {
  return typeof game.gameLog === 'string' && game.gameLog.trim() !== ''
}

/** While AI review is paused only a stored review can be opened; otherwise any imported log can be reviewed. */
function canOpenReview(game: MatchLog, reviewedGameIds: ReadonlySet<string> | undefined): boolean {
  return AI_REVIEW_PAUSED ? (reviewedGameIds?.has(game.id) ?? false) : hasGameLog(game)
}

function ReviewButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={e => { e.stopPropagation(); onClick() }}
      style={{ ...ACTION_BUTTON, color: T.ink2, border: `1px solid ${T.ink4}` }}
    >
      {AI_REVIEW_PAUSED ? 'View review' : 'Review with AI'}
    </button>
  )
}

function GameLine({ game, index, compact, onEdit, onReview }: {
  game: MatchLog
  index: number
  compact: boolean
  onEdit: () => void
  /** Offered only for a game whose review can be opened. */
  onReview?: () => void
}) {
  const color = resultColor(game.result)
  const line = (
    <button
      type="button"
      onClick={onEdit}
      style={{
        width: '100%', textAlign: 'left', cursor: 'pointer',
        display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 12, rowGap: 4,
        minHeight: 40,
        padding: compact ? '9px 16px' : '9px 20px 9px 68px',
        background: 'transparent', border: 'none',
        borderTop: onReview ? 'none' : `1px solid ${T.hairline2}`,
        fontFamily: T.mono, fontSize: 11, color: T.ink3, letterSpacing: '0.04em',
      }}
    >
      <span style={{ color: T.ink4 }}>G{game.gameNumber ?? index + 1}</span>
      <span style={{ color, fontWeight: 700, width: 12 }}>{resultLetter(game.result)}</span>
      <span>{game.firstOrSecond === 'first' ? '1ST' : '2ND'}</span>
      <span>SETUP {game.setupQuality}</span>
      <span>BRICK {game.brickLevel.toUpperCase()}</span>
      {game.primaryCause && game.result !== 'win' && (
        <span style={{ color: T.loss }}>{game.primaryCause.replace(/_/g, ' ').toUpperCase()}</span>
      )}
      <span style={{ marginLeft: 'auto', color: T.ink4, whiteSpace: 'nowrap' }}>EDIT →</span>
    </button>
  )
  if (!onReview) return line
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingRight: compact ? 16 : 20, borderTop: `1px solid ${T.hairline2}` }}>
      {line}
      <ReviewButton onClick={onReview} />
    </div>
  )
}

/**
 * One logged match. A BO3 shows its series record with the individual games
 * folded underneath, so a 2-1 reads as a single win rather than three rows.
 */
export function SeriesEntry({
  series,
  onEditGame,
  onReviewGame,
  reviewedGameIds,
  onDeleteSeries,
  onCorrect,
  plan,
  onAddToPlan,
  onRemoveFromPlan,
  planMissing = false,
  onClearPlanLink,
  compact = false,
}: {
  series: MatchSeries
  onEditGame: (gameId: string) => void
  /** Opens the AI review of one game. */
  onReviewGame?: (gameId: string) => void
  /** Games with a stored AI review; the only ones offered while AI review is paused. */
  reviewedGameIds?: ReadonlySet<string>
  onDeleteSeries: () => void
  /** Opens the manual correction; offered only for suspicious legacy matches. */
  onCorrect?: () => void
  /** The testing plan this match belongs to; retroactive when explicitly added after being played before the plan existed. */
  plan?: { name: string; retroactive: boolean }
  /** Offered when some active plan would accept the whole match. */
  onAddToPlan?: () => void
  onRemoveFromPlan?: () => void
  /** The match names a plan that is not on this device. */
  planMissing?: boolean
  onClearPlanLink?: () => void
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const color = resultColor(series.result)
  const multiGame = series.games.length > 1
  const noGames = series.games.length === 0
  const lead = series.lead
  const endTag = series.end ? END_TAGS[series.end] : undefined
  const canCorrect = onCorrect !== undefined && series.status === 'legacy_assumed_finalized' && !noGames
  // A verified match cannot be corrected; when its games disagree with it, deleting is the way out.
  const canDeleteInline = !canCorrect && series.suspicious.includes('row_games_mismatch')
  const reasons = suspicionReasons(series)
  const time = new Date(series.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

  function askToDelete() {
    setOpen(true)
    setConfirming(true)
  }

  function primaryAction() {
    if (multiGame || noGames) setOpen(o => !o)
    else if (lead) onEditGame(lead.id)
  }

  return (
    <div style={{ borderBottom: `1px solid ${T.hairline2}` }}>
      <div
        onClick={primaryAction}
        onMouseEnter={e => (e.currentTarget.style.background = '#FAF8F3')}
        onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
        title={multiGame || noGames ? 'Show this match' : 'Open this log'}
        style={{
          display: 'flex', alignItems: 'center', gap: compact ? 12 : 16,
          padding: compact ? '12px 16px' : '14px 20px',
          cursor: 'pointer',
          transition: 'background .12s',
        }}
      >
        {!compact && (
          <span style={{ width: 64, fontFamily: T.mono, fontSize: 13, color: T.ink3, flexShrink: 0 }}>{time}</span>
        )}

        <div style={{
          width: 34, height: 34, borderRadius: compact ? 8 : 999,
          background: compact ? color + '14' : color,
          border: compact ? `1px solid ${color}55` : 'none',
          color: compact ? color : '#fff',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontFamily: T.mono, fontSize: 15, fontWeight: 700, flexShrink: 0,
        }}>
          {resultLetter(series.result)}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: T.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {series.context.opponentDeck}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', minWidth: 0, columnGap: 8, rowGap: 4, marginTop: 2, fontFamily: T.mono, fontSize: 10, color: T.ink3, letterSpacing: '0.06em' }}>
            {series.context.roundNumber != null && <span>R{String(series.context.roundNumber).padStart(2, '0')}</span>}
            <span>{series.context.myDeck}{series.context.myDeckVersion ? ` ${series.context.myDeckVersion}` : ''}</span>
            {!multiGame && lead && <span>{lead.firstOrSecond === 'first' ? '1ST' : '2ND'} · SETUP {lead.setupQuality}</span>}
            {endTag && <Chip color={T.ink2}>{endTag}</Chip>}
            {series.status === 'not_finalized' && <Chip color={T.tie}>Not finalized</Chip>}
            {series.status === 'legacy_assumed_finalized' && <Chip color={T.ink4}>Legacy · assumed finished</Chip>}
            {series.suspicious.length > 0 && (
              <Chip color={T.loss}>Check this match</Chip>
            )}
            {plan && <Chip color={T.ink2}>{`Plan · ${plan.name}`}</Chip>}
            {plan?.retroactive && <Chip color={T.ink3}>Added retroactively</Chip>}
            {planMissing && <Chip color={T.tie}>Plan missing</Chip>}
          </div>
          {reasons && (
            <div style={{ marginTop: 4, fontSize: 12, lineHeight: 1.35, color: T.loss }}>{reasons}</div>
          )}
        </div>

        {multiGame && (
          <span style={{
            fontFamily: T.mono, fontSize: 12, fontWeight: 700, color,
            background: color + '14', borderRadius: 999, padding: '3px 9px', flexShrink: 0,
          }}>
            {series.wins}–{series.losses}{series.ties > 0 ? `–${series.ties}` : ''}
          </span>
        )}
        {canCorrect && series.suspicious.length > 0 && (
          <button
            type="button"
            onClick={e => { e.stopPropagation(); onCorrect?.() }}
            style={{ ...ACTION_BUTTON, color: T.loss, border: `1px solid ${T.loss}55` }}
          >
            Fix
          </button>
        )}
        {canDeleteInline && !confirming && (
          <button
            type="button"
            onClick={e => { e.stopPropagation(); askToDelete() }}
            style={{ ...ACTION_BUTTON, color: T.loss, border: `1px solid ${T.loss}55` }}
          >
            Delete
          </button>
        )}
        {!multiGame && lead && onReviewGame && canOpenReview(lead, reviewedGameIds) && (
          <ReviewButton onClick={() => onReviewGame(lead.id)} />
        )}
        {onAddToPlan && (
          <button
            type="button"
            onClick={e => { e.stopPropagation(); onAddToPlan() }}
            style={{ ...ACTION_BUTTON, color: T.ink2, border: `1px solid ${T.ink4}` }}
          >
            Add to plan…
          </button>
        )}
        {onRemoveFromPlan && (
          <button
            type="button"
            onClick={e => { e.stopPropagation(); onRemoveFromPlan() }}
            style={{ ...ACTION_BUTTON, color: T.ink2, border: `1px solid ${T.ink4}` }}
          >
            Remove from plan
          </button>
        )}
        {onClearPlanLink && (
          <button
            type="button"
            onClick={e => { e.stopPropagation(); onClearPlanLink() }}
            style={{ ...ACTION_BUTTON, color: T.ink2, border: `1px solid ${T.ink4}` }}
          >
            Clear plan link
          </button>
        )}
        {series.isBO3 && (
          <span style={{ fontFamily: T.mono, fontSize: 10, color: T.ink4, flexShrink: 0 }}>BO3</span>
        )}

        <span style={{
          color: T.ink3, flexShrink: 0, fontSize: 11, fontFamily: T.mono,
          display: 'flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap',
        }}>
          {multiGame ? `${series.games.length} games ${open ? '▾' : '▸'}` : noGames ? `no games ${open ? '▾' : '▸'}` : 'open →'}
        </span>
      </div>

      {open && (
        <div style={{ background: '#FAF8F3' }}>
          {series.games.map((g, i) => (
            <GameLine
              key={g.id}
              game={g}
              index={i}
              compact={compact}
              onEdit={() => onEditGame(g.id)}
              onReview={multiGame && onReviewGame && canOpenReview(g, reviewedGameIds) ? () => onReviewGame(g.id) : undefined}
            />
          ))}
          <div style={{ padding: compact ? '8px 16px' : '8px 20px 10px 68px', borderTop: `1px solid ${T.hairline2}` }}>
            {confirming ? (
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, fontSize: 12, color: T.loss }}>
                <span style={{ flexBasis: '100%' }}>
                  Delete {noGames ? 'this match' : series.games.length === 1 ? 'this log' : `all ${series.games.length} games`}?
                </span>
                <button type="button" onClick={() => setConfirming(false)} style={{ ...CONFIRM_BUTTON, color: T.ink2, border: `1px solid ${T.ink4}` }}>Cancel</button>
                <button type="button" onClick={onDeleteSeries} style={{ ...CONFIRM_BUTTON, color: T.loss, border: `1px solid ${T.loss}55`, fontWeight: 600 }}>Delete</button>
              </div>
            ) : (
              <button type="button" onClick={() => setConfirming(true)} style={{ ...CONFIRM_BUTTON, color: T.loss, border: `1px solid ${T.loss}55`, paddingLeft: 12, paddingRight: 12 }}>
                Delete match
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
