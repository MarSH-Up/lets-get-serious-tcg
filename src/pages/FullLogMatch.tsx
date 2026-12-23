import { useState, useEffect } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { useActiveSession } from '@/store/useActiveSession'
import { useMatches } from '@/hooks/useMatches'
import { db } from '@/db/database'
import {
  createSeries, deleteGame, undo, updateGame as updateStoredGame, updateSeriesAssessment, updateSeriesContext,
  SeriesValidationError, UndoConflictError,
  type GameEdit, type Mutation, type NewGame, type NewSeriesInput, type SeriesAssessmentEdit, type SeriesContextEdit,
} from '@/db/seriesRepo'
import { endTakesOverride, gamesDecideMatch, resolveSeriesResult } from '@/utils/series'
import { CardMultiPicker } from '@/components/CardMultiPicker'
import { OpponentDeckField } from '@/components/OpponentDeckField'
import { SeriesEndField, type ChosenEnd } from '@/components/SeriesEndField'
import { PlanPicker } from '@/components/testing/PlanPicker'
import { resolvePlanChoice, type PlanChoice } from '@/components/testing/planChoice'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import {
  OPPONENT_CONFIDENCE, SETUP_QUALITY, BRICK_LEVELS, PRIMARY_CAUSES,
  GAME_FORMATS, FAMILIARITY, PRIZE_IMPACTS, PLAYAROUND_QUALITY,
} from '@/constants/enums'
import type {
  MatchLog, MatchResult, SetupQuality, BrickLevel, OpponentConfidence,
  GameFormat, Familiarity, PrizeImpact, PlayaroundQuality, SeriesEnd, SeriesRow,
} from '@/types'

// ── BO3 game card ─────────────────────────────────────────────────────────────

type GameEntry = {
  result: MatchResult | null
  firstOrSecond: 'first' | 'second' | null
  showDetails: boolean
  turningPoint: string
  keyDecision: string
  notes: string
  setupQuality?: number | null
  brickLevel?: string | null
}

function emptyGame(): GameEntry {
  return { result: null, firstOrSecond: null, showDetails: false, turningPoint: '', keyDecision: '', notes: '', setupQuality: null, brickLevel: null }
}

function toneForResult(result: MatchResult | null): string {
  if (result === 'win') return '#2F7D5C'
  if (result === 'loss') return '#C2553B'
  if (result === 'tie') return '#C99A4A'
  return '#B8B0A2'
}

function letterForResult(result: MatchResult | null): string {
  if (result === 'win') return 'W'
  if (result === 'loss') return 'L'
  if (result === 'tie') return 'T'
  return '—'
}

function GameCard({
  gameNum,
  game,
  onChange,
}: {
  gameNum: number
  game: GameEntry
  onChange: (patch: Partial<GameEntry>) => void
}) {
  const tone = toneForResult(game.result)
  const letter = letterForResult(game.result)

  return (
    <div style={{ background: '#FFFFFF', border: '1px solid rgba(20,18,14,0.08)', borderRadius: 8, overflow: 'hidden', boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
      <div style={{ display: 'flex', alignItems: 'center', padding: '10px 12px', gap: 10 }}>
        {/* Result token */}
        <div style={{ width: 44, height: 44, borderRadius: 6, background: tone + '14', border: `1px solid ${tone}55`, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 9, color: '#8C857A', letterSpacing: '0.16em' }}>G{gameNum}</span>
          <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 18, fontWeight: 700, color: tone, lineHeight: 1 }}>{letter}</span>
        </div>
        {/* Middle */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 6, fontFamily: "'JetBrains Mono',monospace", fontSize: 10, color: '#5A554C', letterSpacing: '0.08em' }}>
            <span>{game.firstOrSecond === 'first' ? '1ST' : game.firstOrSecond === 'second' ? '2ND' : '—'}</span>
            <span style={{ color: '#B8B0A2' }}>/</span>
            <span>SETUP {game.setupQuality ?? '—'}</span>
            {game.brickLevel && (
              <>
                <span style={{ color: '#B8B0A2' }}>/</span>
                <span>BRICK {game.brickLevel.toUpperCase().slice(0, 4)}</span>
              </>
            )}
          </div>
          <div style={{ marginTop: 6, height: 4, borderRadius: 1, background: 'rgba(20,18,14,0.08)', overflow: 'hidden' }}>
            <div style={{ width: `${((game.setupQuality ?? 0) as number) * 20}%`, height: '100%', background: tone, opacity: 0.6 }} />
          </div>
        </div>
        {/* Edit toggle */}
        <button
          type="button"
          onClick={() => onChange({ showDetails: !game.showDetails })}
          style={{ background: 'transparent', border: '1px solid rgba(20,18,14,0.08)', color: '#8C857A', fontFamily: "'JetBrains Mono',monospace", fontSize: 9, fontWeight: 600, letterSpacing: '0.16em', padding: '5px 8px', borderRadius: 3, cursor: 'pointer' }}
        >
          {game.showDetails ? 'DONE' : 'EDIT'}
        </button>
      </div>

      {game.showDetails && (
        <div style={{ padding: '0 12px 12px', display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid rgba(20,18,14,0.08)' }}>
          {/* Result selector */}
          <div style={{ paddingTop: 10 }}>
            <p className="text-sm font-medium text-muted-foreground" style={{ marginBottom: 8 }}>Result</p>
            <div style={{ display: 'flex', gap: 8 }}>
              {[
                { value: 'win', label: 'WIN', letter: 'W', color: '#2F7D5C' },
                { value: 'loss', label: 'LOSS', letter: 'L', color: '#C2553B' },
                { value: 'tie', label: 'TIE', letter: 'T', color: '#C99A4A' },
              ].map(opt => {
                const isActive = game.result === opt.value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onChange({ result: opt.value as MatchResult })}
                    style={{ flex: 1, padding: '16px 8px', background: isActive ? opt.color + '14' : 'transparent', color: isActive ? opt.color : '#8C857A', border: `${isActive ? '1.5' : '1'}px solid ${isActive ? opt.color : 'rgba(20,18,14,0.08)'}`, borderRadius: 8, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}
                  >
                    <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 22, fontWeight: 700, letterSpacing: '-0.04em' }}>{opt.letter}</span>
                    <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 9, fontWeight: 700, letterSpacing: '0.22em' }}>{opt.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* First / Second selector */}
          <div>
            <p className="text-sm font-medium text-muted-foreground" style={{ marginBottom: 8 }}>First or Second</p>
            <div style={{ display: 'flex', gap: 8 }}>
              {[{ value: 'first', label: 'WENT FIRST', ord: 'ST' }, { value: 'second', label: 'WENT SECOND', ord: 'ND' }].map(opt => {
                const isActive = game.firstOrSecond === opt.value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onChange({ firstOrSecond: opt.value as 'first' | 'second' })}
                    style={{ flex: 1, padding: '12px 8px', background: isActive ? '#EFEBE3' : 'transparent', color: isActive ? '#1A1814' : '#8C857A', border: `${isActive ? '1.5' : '1'}px solid ${isActive ? '#5A554C' : 'rgba(20,18,14,0.08)'}`, borderRadius: 8, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}
                  >
                    <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 16, fontWeight: 700 }}>
                      {opt.value === 'first' ? '1' : '2'}<sup style={{ fontSize: 9, fontWeight: 600 }}>{opt.ord}</sup>
                    </span>
                    <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 9, letterSpacing: '0.18em' }}>{opt.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Notes */}
          <div>
            <p className="text-sm font-medium text-muted-foreground" style={{ marginBottom: 6 }}>Turning point</p>
            <Textarea
              placeholder="Key moment in this game…"
              value={game.turningPoint}
              onChange={(e) => onChange({ turningPoint: e.target.value })}
              rows={2}
              className="bg-card border-border"
            />
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground" style={{ marginBottom: 6 }}>Key decision</p>
            <Textarea
              placeholder="Most impactful decision…"
              value={game.keyDecision}
              onChange={(e) => onChange({ keyDecision: e.target.value })}
              rows={2}
              className="bg-card border-border"
            />
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground" style={{ marginBottom: 6 }}>Notes</p>
            <Textarea
              placeholder="Notes for this game…"
              value={game.notes}
              onChange={(e) => onChange({ notes: e.target.value })}
              rows={2}
              className="bg-card border-border"
            />
          </div>
        </div>
      )}
    </div>
  )
}

// ── Series helpers ────────────────────────────────────────────────────────────

function seriesDecided(games: GameEntry[]): boolean {
  const wins = games.filter(g => g.result === 'win').length
  const losses = games.filter(g => g.result === 'loss').length
  return wins >= 2 || losses >= 2
}

function resultOf(results: MatchResult[]): MatchResult {
  const wins = results.filter(r => r === 'win').length
  const losses = results.filter(r => r === 'loss').length
  if (wins > losses) return 'win'
  if (losses > wins) return 'loss'
  return 'tie'
}

function blankToUndefined(value: unknown): unknown {
  return value === '' || value === null ? undefined : value
}

/** Only the fields the user actually changed, so an edit never rewrites what it did not touch. */
function changedFields<T extends object>(next: T, original: MatchLog): Partial<T> {
  const stored = original as unknown as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(next).filter(([key, value]) => blankToUndefined(value) !== blankToUndefined(stored[key])),
  ) as Partial<T>
}

function hasKeys(value: object): boolean {
  return Object.keys(value).length > 0
}

/** Marks a field that is edited once for every game of the match. */
function WholeMatchNote() {
  return <span style={{ fontSize: 11, fontWeight: 500, color: '#8C857A' }}>applies to the whole match</span>
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function FullLogMatch() {
  const navigate = useNavigate()
  const { id: editId } = useParams<{ id?: string }>()
  const isEditing = !!editId
  const { activeSession, activeDeck, activeVersion } = useActiveSession()
  const { matches: allMatches } = useMatches()
  const isBO3 = !isEditing && activeSession?.bestOf === 3
  const isDesktop = useIsDesktop()

  // BO3 games
  const [games, setGames] = useState<[GameEntry, GameEntry, GameEntry]>([emptyGame(), emptyGame(), emptyGame()])

  function updateGame(idx: 0 | 1 | 2, patch: Partial<GameEntry>) {
    setGames(prev => {
      const next = [...prev] as [GameEntry, GameEntry, GameEntry]
      next[idx] = { ...next[idx], ...patch }
      return next
    })
  }

  const game1Done = games[0].result !== null
  const game2Done = games[1].result !== null
  const showGame2 = game1Done
  const showGame3 = game2Done && !seriesDecided([games[0], games[1]])
  // Only games still on screen count.
  const shownGames = games.slice(0, showGame3 ? 3 : showGame2 ? 2 : 1)
  const playedGames = isBO3 ? shownGames.filter(g => g.result !== null) : []

  // How the match ended, asked only when the games do not decide it
  const [endChoice, setEndChoice] = useState<ChosenEnd | null>(null)
  const [override, setOverride] = useState<MatchResult | null>(null)

  // Single-match state (BO1 + edit mode)
  const [editingMatch, setEditingMatch] = useState<MatchLog | null>(null)
  const [seriesRow, setSeriesRow] = useState<SeriesRow | null>(null)
  const [seriesGames, setSeriesGames] = useState<MatchLog[]>([])
  const [confirmDelete, setConfirmDelete] = useState(false)
  // New logs only: editing a game never changes plan membership.
  const [planChoice, setPlanChoice] = useState<PlanChoice>(undefined)
  const [opponentDeck, setOpponentDeck] = useState('')
  const [opponentArchetypeId, setOpponentArchetypeId] = useState<string | undefined>(undefined)
  const [opponentConfidence, setOpponentConfidence] = useState<OpponentConfidence>('certain')
  const [result, setResult] = useState<MatchResult | null>(null)
  const [firstOrSecond, setFirstOrSecond] = useState<'first' | 'second' | null>(null)
  const [roundNumber, setRoundNumber] = useState('')
  const [gameNumber, setGameNumber] = useState('')
  const [setupQuality, setSetupQuality] = useState<SetupQuality | null>(null)
  const [brickLevel, setBrickLevel] = useState<BrickLevel | null>(null)
  const [primaryCause, setPrimaryCause] = useState('')
  const [avoidableLoss, setAvoidableLoss] = useState<boolean | null>(null)
  const [format, setFormat] = useState<GameFormat | ''>('')
  const [secondaryCause, setSecondaryCause] = useState('')
  const [pilotScore, setPilotScore] = useState<number | null>(null)
  const [matchupFamiliarity, setMatchupFamiliarity] = useState<Familiarity | ''>('')
  const [prizeImpact, setPrizeImpact] = useState<PrizeImpact | ''>('')
  const [prizeIssueType, setPrizeIssueType] = useState('')
  const [prizePlayaround, setPrizePlayaround] = useState<PlayaroundQuality | ''>('')
  const [keyPrizedCards, setKeyPrizedCards] = useState('')
  const [turningPoint, setTurningPoint] = useState('')
  const [keyDecision, setKeyDecision] = useState('')
  const [deadCard, setDeadCard] = useState('')
  const [standoutCard, setStandoutCard] = useState('')
  const [notes, setNotes] = useState('')

  const allOpponents = Array.from(new Set(allMatches.map(m => m.opponentDeck)))

  function handleOpponentChange(val: string, archetypeId?: string) {
    setOpponentDeck(val)
    setOpponentArchetypeId(archetypeId)
  }

  const bestOf: 1 | 3 = isBO3 ? 3 : 1
  const results: MatchResult[] = isBO3 ? playedGames.map(g => g.result!) : result ? [result] : []
  const end: SeriesEnd | null = gamesDecideMatch(bestOf, results) ? 'decided' : endChoice
  const matchResult: MatchResult | null = end === null ? null : endTakesOverride(end) ? override : resultOf(results)

  // While editing, the diagnosis follows the whole match with this game's new result.
  const editedMatchResult = editingMatch
    ? resolveSeriesResult(
      seriesGames.map(g => (g.id === editingMatch.id && result ? { ...g, result } : g)),
      seriesRow ?? undefined,
    ).result
    : null
  const seriesScopedSetup = seriesRow?.assessmentScope === 'series'

  // The diagnosis explains a match that was played and not won.
  const showCauseFields = isEditing
    ? editedMatchResult !== null && editedMatchResult !== 'win'
    : matchResult !== null && matchResult !== 'win' && results.length > 0 && end !== 'intentional_draw'

  function handleEndChange(next: ChosenEnd, nextOverride: MatchResult | null) {
    setEndChoice(next)
    setOverride(nextOverride)
  }

  useEffect(() => {
    if (!editId) return
    let cancelled = false
    async function load(id: string) {
      const m = await db.matchLogs.get(id)
      if (!m || cancelled) return
      const seriesId = m.seriesId ?? m.id
      const [row, linked] = await Promise.all([
        db.series.get(seriesId),
        db.matchLogs.where('seriesId').equals(seriesId).toArray(),
      ])
      if (cancelled) return
      setSeriesRow(row ?? null)
      setSeriesGames(linked.length > 0 ? linked : [m])
      setEditingMatch(m)
      setOpponentDeck(m.opponentDeck)
      setOpponentArchetypeId(m.opponentArchetypeId)
      setOpponentConfidence(m.opponentDeckConfidence)
      setResult(m.result)
      setFirstOrSecond(m.firstOrSecond)
      setSetupQuality(m.setupQuality)
      setBrickLevel(m.brickLevel)
      setPrimaryCause(m.primaryCause)
      setAvoidableLoss(m.avoidableLoss ?? null)
      setFormat(m.format ?? '')
      setRoundNumber(m.roundNumber?.toString() ?? '')
      setGameNumber(m.gameNumber?.toString() ?? '')
      setSecondaryCause(m.secondaryCause ?? '')
      setPilotScore(m.pilotScore ?? null)
      setMatchupFamiliarity(m.matchupFamiliarity ?? '')
      setPrizeImpact(m.prizeImpactLevel ?? '')
      setPrizeIssueType(m.prizeIssueType ?? '')
      setPrizePlayaround(m.prizePlayaroundQuality ?? '')
      setKeyPrizedCards(m.keyPrizedCards ?? '')
      setTurningPoint(m.turningPoint ?? '')
      setKeyDecision(m.keyDecision ?? '')
      setDeadCard(m.deadCard ?? '')
      setStandoutCard(m.standoutCard ?? '')
      setNotes(m.notes ?? '')
    }
    load(editId)
    return () => { cancelled = true }
  }, [editId])

  // Game-level optional fields
  function gameOptional() {
    return {
      pilotScore: pilotScore ?? undefined,
      prizeImpactLevel: prizeImpact || undefined,
      prizeIssueType: prizeIssueType || undefined,
      prizePlayaroundQuality: prizePlayaround || undefined,
      keyPrizedCards: keyPrizedCards || undefined,
      deadCard: deadCard || undefined,
      standoutCard: standoutCard || undefined,
    }
  }

  async function undoDelete(m: Mutation) {
    try {
      await undo(m)
    } catch (e) {
      if (e instanceof UndoConflictError) {
        toast.error('This match changed since; undo is no longer possible')
        return
      }
      toast.error('Could not undo that change')
    }
  }

  async function handleDelete() {
    if (!editId) return
    let removed: Mutation
    try {
      removed = await deleteGame(editId)
    } catch (e) {
      toast.error(e instanceof SeriesValidationError ? e.message : 'Could not delete the log')
      return
    }
    toast.success('Log deleted', {
      duration: 10000,
      action: { label: 'Undo', onClick: () => { void undoDelete(removed) } },
    })
    navigate('/history')
  }

  /**
   * Game fields go to this game; match fields and a match-wide setup go to every game of the series.
   * The session/deck context of an existing log is never rewritten from whatever session happens
   * to be active now — that would reassign the log to today's deck. The repository refuses it anyway.
   */
  async function saveEdit(m: MatchLog, played: { result: MatchResult; firstOrSecond: 'first' | 'second' }) {
    const matchWon = editedMatchResult === 'win'
    const assessment: SeriesAssessmentEdit = { setupQuality: setupQuality ?? undefined, brickLevel: brickLevel ?? undefined }
    const gameEdit = changedFields<GameEdit>({
      ...played,
      gameNumber: gameNumber ? parseInt(gameNumber) : undefined,
      ...(seriesScopedSetup ? {} : assessment),
      ...gameOptional(),
      turningPoint: turningPoint || undefined,
      keyDecision: keyDecision || undefined,
      notes: notes || undefined,
    }, m)
    const contextEdit = changedFields<SeriesContextEdit>({
      opponentDeck: opponentDeck.trim(),
      opponentArchetypeId,
      opponentDeckConfidence: opponentConfidence,
      roundNumber: roundNumber ? parseInt(roundNumber) : undefined,
      format: format || undefined,
      primaryCause: matchWon ? '' : primaryCause,
      secondaryCause: secondaryCause || undefined,
      avoidableLoss: matchWon ? undefined : (avoidableLoss ?? undefined),
      matchupFamiliarity: matchupFamiliarity || undefined,
    }, m)
    const assessmentEdit = seriesScopedSetup ? changedFields(assessment, m) : {}
    const seriesId = m.seriesId ?? m.id

    // The game edit goes first: it is the one the repository may refuse.
    if (hasKeys(gameEdit)) await updateStoredGame(m.id, gameEdit)
    if (hasKeys(contextEdit)) await updateSeriesContext(seriesId, contextEdit)
    if (hasKeys(assessmentEdit)) await updateSeriesAssessment(seriesId, assessmentEdit)
  }

  async function handleSave() {
    if (isEditing) {
      if (!editingMatch) return
      // The loss diagnosis describes the match, not the game: a dropped game
      // inside a won series never had one, so editing it must not demand one.
      if (!opponentDeck.trim() || !setupQuality || !brickLevel || !result || !firstOrSecond) {
        toast.error('Fill in all required fields')
        return
      }
      try {
        await saveEdit(editingMatch, { result, firstOrSecond })
      } catch (e) {
        toast.error(e instanceof SeriesValidationError ? e.message : 'Could not save the match')
        return
      }
      toast.success('Match updated!')
      navigate('/history')
      return
    }

    if (!opponentDeck.trim()) { toast.error('Fill in all required fields'); return }
    // A concession, administrative result or intentional draw can stand with no games.
    const canSkipGames = endTakesOverride(end)
    if (isBO3) {
      if (playedGames.length === 0 && !canSkipGames) { toast.error('Log at least one game'); return }
      if (playedGames.some(g => !g.firstOrSecond)) { toast.error('Select First or Second for each game'); return }
    } else if ((!result && !canSkipGames) || (result && !firstOrSecond)) {
      toast.error('Fill in all required fields'); return
    }
    const assessment = setupQuality && brickLevel ? { setupQuality, brickLevel } : null
    if (results.length > 0 && !assessment) { toast.error('Fill in all required fields'); return }
    if (!end) { toast.error('Choose how the match ended'); return }
    if (endTakesOverride(end) && !override) { toast.error('Choose the match result'); return }
    if (showCauseFields && (!primaryCause || avoidableLoss === null)) {
      toast.error(isBO3 ? 'Fill in primary cause and avoidable loss' : 'Fill in all required fields')
      return
    }
    if (!activeSession || !activeDeck || !activeVersion) {
      toast.error('No active session'); navigate('/'); return
    }

    const context: NewSeriesInput['context'] = {
      opponentDeck: opponentDeck.trim(),
      opponentArchetypeId,
      opponentDeckConfidence: opponentConfidence,
      roundNumber: roundNumber ? parseInt(roundNumber) : undefined,
      primaryCause: showCauseFields ? primaryCause : '',
      avoidableLoss: showCauseFields ? (avoidableLoss ?? false) : undefined,
      format: format || undefined,
      secondaryCause: secondaryCause || undefined,
      matchupFamiliarity: matchupFamiliarity || undefined,
    }
    const played = isBO3
      ? playedGames.map(g => ({
        result: g.result!,
        firstOrSecond: g.firstOrSecond!,
        turningPoint: g.turningPoint.trim() || turningPoint.trim() || undefined,
        keyDecision: g.keyDecision.trim() || keyDecision.trim() || undefined,
        notes: g.notes.trim() || notes.trim() || undefined,
      }))
      : result && firstOrSecond
        ? [{ result, firstOrSecond, turningPoint: turningPoint || undefined, keyDecision: keyDecision || undefined, notes: notes || undefined }]
        : []
    const newGames: NewGame[] = assessment
      ? played.map(g => ({ ...context, ...assessment, ...gameOptional(), ...g }))
      : []

    try {
      await createSeries({
        session: activeSession,
        deck: activeDeck,
        version: activeVersion,
        context,
        bestOf,
        end,
        resultOverride: endTakesOverride(end) ? override ?? undefined : undefined,
        // The full log asks setup and brick once for the whole BO3 too.
        assessmentScope: isBO3 ? 'series' : 'game',
        testingPlanId: await resolvePlanChoice(planChoice, activeSession, bestOf),
        games: newGames,
      })
    } catch (e) {
      toast.error(e instanceof SeriesValidationError ? e.message : 'Could not save the match')
      return
    }
    toast.success(isBO3 && newGames.length > 0
      ? `${newGames.length} game${newGames.length > 1 ? 's' : ''} logged!`
      : 'Match logged!')
    navigate('/')
  }

  // Derive series result tag for the header
  const seriesTag = isBO3 ? matchResult : null
  const planPicker = !isEditing && activeSession
    ? <PlanPicker session={activeSession} bestOf={bestOf} value={planChoice} onChange={setPlanChoice} />
    : null

  if (isDesktop) {
    return (
      <div style={{ padding: '24px 32px 60px', maxWidth: 1100 }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
          <div>
            <div style={{ fontSize: 13, color: '#8C857A' }}>
              {editingMatch
                ? `${editingMatch.sessionDate} · ${editingMatch.myDeck} ${editingMatch.myDeckVersion} · vs. ${opponentDeck || 'opponent'}`
                : `Round ${roundNumber || '—'} · vs. ${opponentDeck || 'opponent'}`}
            </div>
            <h1 style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.025em', margin: '4px 0 0', color: '#1A1814' }}>
              {isEditing ? 'Edit match' : 'Full match log'}
            </h1>
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            {seriesTag && (
              <div style={{
                padding: '4px 10px', borderRadius: 6,
                background: toneForResult(seriesTag) + '14',
                border: `1px solid ${toneForResult(seriesTag)}55`,
                fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 700,
                color: toneForResult(seriesTag), letterSpacing: '0.12em',
              }}>
                {seriesTag.toUpperCase()}
              </div>
            )}
          </div>
        </div>

        {/* 2-col grid */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 20, marginTop: 24 }}>

          {/* LEFT column */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>

            {planPicker}

            {/* Card 1: Series / Opponent */}
            <div style={{ background: '#FFFFFF', borderRadius: 18, boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)', padding: 20 }}>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 14, color: '#1A1814' }}>Opponent {isEditing && <WholeMatchNote />}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Opponent deck</span>
                  <OpponentDeckField
                    value={opponentDeck}
                    archetypeId={opponentArchetypeId}
                    onChange={handleOpponentChange}
                    historyOpponents={allOpponents}
                  />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Confidence</span>
                  <Select value={opponentConfidence} onValueChange={(v) => setOpponentConfidence(v as OpponentConfidence)}>
                    <SelectTrigger className="py-2 text-xs bg-card border-border"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {OPPONENT_CONFIDENCE.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Round #</span>
                  <Input type="number" min="1" placeholder="—" value={roundNumber} onChange={(e) => setRoundNumber(e.target.value)} className="py-3 text-center text-base bg-card border-border" />
                </div>
              </div>

              {isBO3 && (
                <>
                  <div style={{ fontSize: 14, fontWeight: 600, marginTop: 14, marginBottom: 12, color: '#1A1814' }}>Series · Best of 3</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <GameCard gameNum={1} game={games[0]} onChange={(p) => updateGame(0, p)} />
                    {showGame2 && <GameCard gameNum={2} game={games[1]} onChange={(p) => updateGame(1, p)} />}
                    {showGame3 && <GameCard gameNum={3} game={games[2]} onChange={(p) => updateGame(2, p)} />}
                  </div>
                </>
              )}

              {!isBO3 && (
                <>
                  <div style={{ height: 1, background: 'rgba(20,18,14,0.05)', margin: '16px 0' }} />
                  <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12, color: '#1A1814' }}>Result</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                    {[
                      { value: 'win' as MatchResult, letter: 'W', label: 'Win', color: '#2F7D5C' },
                      { value: 'loss' as MatchResult, letter: 'L', label: 'Loss', color: '#C2553B' },
                      { value: 'tie' as MatchResult, letter: 'T', label: 'Tie', color: '#C99A4A' },
                    ].map(opt => {
                      const isActive = result === opt.value
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setResult(opt.value)}
                          style={{
                            padding: '24px 12px', borderRadius: 14, textAlign: 'center', cursor: 'pointer',
                            background: isActive ? opt.color : '#FFFFFF',
                            color: isActive ? '#fff' : '#5A554C',
                            border: `1px solid ${isActive ? opt.color : 'rgba(20,18,14,0.08)'}`,
                          }}
                        >
                          <div style={{ fontSize: 36, fontWeight: 700, letterSpacing: '-0.04em', lineHeight: 1, fontFamily: "'JetBrains Mono', monospace" }}>{opt.letter}</div>
                          <div style={{ fontSize: 13, fontWeight: 500, marginTop: 6, opacity: isActive ? 0.85 : 1 }}>{opt.label}</div>
                        </button>
                      )
                    })}
                  </div>

                  <div style={{ fontSize: 14, fontWeight: 600, marginTop: 14, marginBottom: 10, color: '#1A1814' }}>First or Second</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    {[
                      { value: 'first' as const, label: 'WENT FIRST', ord: 'ST' },
                      { value: 'second' as const, label: 'WENT SECOND', ord: 'ND' },
                    ].map(opt => {
                      const isActive = firstOrSecond === opt.value
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setFirstOrSecond(opt.value)}
                          style={{
                            padding: '12px 8px', borderRadius: 12, cursor: 'pointer', textAlign: 'center',
                            background: isActive ? '#EFEBE3' : '#FFFFFF',
                            color: isActive ? '#1A1814' : '#5A554C',
                            border: `1px solid ${isActive ? '#1A1814' : 'rgba(20,18,14,0.08)'}`,
                            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
                          }}
                        >
                          <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 16, fontWeight: 700 }}>
                            {opt.value === 'first' ? '1' : '2'}<sup style={{ fontSize: 9, fontWeight: 600 }}>{opt.ord}</sup>
                          </span>
                          <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 9, letterSpacing: '0.18em' }}>{opt.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </>
              )}

              {!isEditing && (
                <div style={{ marginTop: 16 }}>
                  <SeriesEndField bestOf={bestOf} games={results} value={endChoice} override={override} onChange={handleEndChange} />
                </div>
              )}
            </div>

            {/* Card 2: Diagnosis */}
            <div style={{ background: '#FFFFFF', borderRadius: 18, boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)', padding: 20 }}>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 14, color: '#1A1814' }}>Diagnosis</div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Primary cause</span>{isEditing && <WholeMatchNote />}
                  <Select value={primaryCause} onValueChange={setPrimaryCause}>
                    <SelectTrigger className="py-3 bg-card border-border"><SelectValue placeholder="Select…" /></SelectTrigger>
                    <SelectContent>{PRIMARY_CAUSES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Secondary cause</span>{isEditing && <WholeMatchNote />}
                  <Select value={secondaryCause} onValueChange={setSecondaryCause}>
                    <SelectTrigger className="py-3 bg-card border-border"><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>{PRIMARY_CAUSES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>

              <div style={{ marginTop: 14 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Setup quality</span>{isEditing && seriesScopedSetup && <WholeMatchNote />}
                  <div style={{ display: 'flex', gap: 6, border: '1px solid rgba(20,18,14,0.08)', borderRadius: 10, padding: 4, background: '#FAF8F3' }}>
                    {[1, 2, 3, 4, 5].map(n => {
                      const isActive = setupQuality === n
                      return (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setSetupQuality(n as SetupQuality)}
                          style={{ flex: 1, padding: '10px 4px', borderRadius: 7, border: 'none', background: isActive ? '#1A1814' : 'transparent', color: isActive ? '#FFFFFF' : '#8C857A', fontFamily: "'JetBrains Mono',monospace", fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
                        >
                          {n}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Brick level</span>{isEditing && seriesScopedSetup && <WholeMatchNote />}
                  <div style={{ display: 'flex', gap: 6 }}>
                    {[
                      { value: 'none' as BrickLevel, label: 'None' },
                      { value: 'mild' as BrickLevel, label: 'Mild' },
                      { value: 'moderate' as BrickLevel, label: 'Moderate' },
                      { value: 'heavy' as BrickLevel, label: 'Heavy' },
                    ].map(opt => {
                      const isActive = brickLevel === opt.value
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setBrickLevel(opt.value)}
                          style={{
                            flex: 1, padding: '10px 4px', borderRadius: 8,
                            border: `${isActive ? '1.5' : '1'}px solid ${isActive ? '#1A1814' : 'rgba(20,18,14,0.08)'}`,
                            background: isActive ? '#1A1814' : 'transparent',
                            color: isActive ? '#FFFFFF' : '#8C857A',
                            cursor: 'pointer', fontSize: 12, fontWeight: 600, fontFamily: "'JetBrains Mono',monospace",
                          }}
                        >
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              {showCauseFields && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Avoidable loss?</span>{isEditing && <WholeMatchNote />}
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        onClick={() => setAvoidableLoss(true)}
                        style={{ flex: 1, padding: '12px', background: avoidableLoss === true ? '#FAF8F3' : 'transparent', color: avoidableLoss === true ? '#1A1814' : '#8C857A', border: `${avoidableLoss === true ? '1.5' : '1'}px solid ${avoidableLoss === true ? '#5A554C' : 'rgba(20,18,14,0.08)'}`, borderRadius: 8, cursor: 'pointer', fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 700, letterSpacing: '0.18em' }}
                      >
                        YES
                      </button>
                      <button
                        type="button"
                        onClick={() => setAvoidableLoss(false)}
                        style={{ flex: 1, padding: '12px', background: avoidableLoss === false ? '#FAF8F3' : 'transparent', color: avoidableLoss === false ? '#1A1814' : '#8C857A', border: `${avoidableLoss === false ? '1.5' : '1'}px solid ${avoidableLoss === false ? '#5A554C' : 'rgba(20,18,14,0.08)'}`, borderRadius: 8, cursor: 'pointer', fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 700, letterSpacing: '0.18em' }}
                      >
                        NO
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT column */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>

            {/* Card 3: Notes */}
            <div style={{ background: '#FFFFFF', borderRadius: 18, boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)', padding: 20 }}>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12, color: '#1A1814' }}>Notes</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Turning point</span>
                  <Textarea placeholder="Key moment that flipped the game" value={turningPoint} onChange={(e) => setTurningPoint(e.target.value)} rows={3} className="bg-card border-border" />
                </div>
                {!isBO3 && (
                  <>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Dead card</span>
                      <Input placeholder="Card name" value={deadCard} onChange={(e) => setDeadCard(e.target.value)} className="py-2 text-sm bg-card border-border" />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Standout card</span>
                      <Input placeholder="Card name" value={standoutCard} onChange={(e) => setStandoutCard(e.target.value)} className="py-2 text-sm bg-card border-border" />
                    </div>
                  </>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Notes</span>
                  <Textarea placeholder="Any additional notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="bg-card border-border" />
                </div>
              </div>
            </div>

            {/* Card 4: Prize & optional */}
            <div style={{ background: '#FFFFFF', borderRadius: 18, boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)', padding: 20 }}>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12, color: '#1A1814' }}>Prize & optional</div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}>
                <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Prize impact</span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                  {[
                    { value: 'none' as PrizeImpact, label: 'None' },
                    { value: 'minor' as PrizeImpact, label: 'Minor' },
                    { value: 'major' as PrizeImpact, label: 'Major' },
                    { value: 'decisive' as PrizeImpact, label: 'Decisive' },
                  ].map(opt => {
                    const isActive = prizeImpact === opt.value
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setPrizeImpact(opt.value)}
                        style={{
                          padding: '10px 4px', textAlign: 'center', borderRadius: 8, cursor: 'pointer', fontSize: 12, fontWeight: 500,
                          background: isActive ? '#EFEBE3' : 'transparent',
                          color: isActive ? '#1A1814' : '#8C857A',
                          border: `${isActive ? '1.5' : '1'}px solid ${isActive ? '#5A554C' : 'rgba(20,18,14,0.08)'}`,
                        }}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              {prizeImpact !== '' && prizeImpact !== 'none' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Key prized cards</span>
                  <CardMultiPicker deckCards={activeVersion?.deckCards} value={keyPrizedCards} onChange={setKeyPrizedCards} />
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 14 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Format</span>{isEditing && <WholeMatchNote />}
                  <Select value={format} onValueChange={(v) => setFormat(v as GameFormat)}>
                    <SelectTrigger className="py-2 text-xs bg-card border-border"><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>{GAME_FORMATS.map(f => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Matchup familiarity</span>{isEditing && <WholeMatchNote />}
                  <Select value={matchupFamiliarity} onValueChange={(v) => setMatchupFamiliarity(v as Familiarity)}>
                    <SelectTrigger className="py-2 text-xs bg-card border-border"><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>{FAMILIARITY.map(f => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Pilot score</span>
                <div style={{ display: 'flex', gap: 6, border: '1px solid rgba(20,18,14,0.08)', borderRadius: 10, padding: 4, background: '#FAF8F3' }}>
                  {[1, 2, 3, 4, 5].map(n => {
                    const isActive = pilotScore === n
                    return (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setPilotScore(n)}
                        style={{ flex: 1, padding: '10px 4px', borderRadius: 7, border: 'none', background: isActive ? '#1A1814' : 'transparent', color: isActive ? '#FFFFFF' : '#8C857A', fontFamily: "'JetBrains Mono',monospace", fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
                      >
                        {n}
                      </button>
                    )
                  })}
                </div>
              </div>

              {isBO3 && (
                <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Overall notes</span>
                  <Textarea placeholder="Notes for the overall set" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className="bg-card border-border" />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Action buttons */}
        <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end', alignItems: 'center' }}>
          {isEditing && (
            confirmDelete ? (
              <div style={{ marginRight: 'auto', display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', background: '#FFF5F3', border: '1px solid rgba(194,85,59,0.18)', borderRadius: 10 }}>
                <span style={{ fontSize: 13, color: '#C2553B' }}>Delete this game permanently?</span>
                <button type="button" onClick={() => setConfirmDelete(false)} style={{ fontSize: 13, color: '#8C857A', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 500, padding: 0 }}>Cancel</button>
                <button type="button" onClick={handleDelete} style={{ fontSize: 13, color: '#C2553B', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600, padding: 0 }}>Delete</button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                style={{ marginRight: 'auto', padding: '12px 16px', borderRadius: 12, background: 'transparent', color: '#C2553B', border: '1px solid rgba(194,85,59,0.24)', fontSize: 14, fontWeight: 500, cursor: 'pointer' }}
              >
                Delete log
              </button>
            )
          )}
          <button
            type="button"
            onClick={() => navigate(-1)}
            style={{ padding: '12px 20px', borderRadius: 12, background: '#FFFFFF', color: '#5A554C', border: '1px solid rgba(20,18,14,0.08)', fontSize: 14, fontWeight: 500, cursor: 'pointer' }}
          >
            {isEditing ? 'Cancel' : 'Switch to quick'}
          </button>
          <button
            type="button"
            onClick={handleSave}
            style={{ padding: '12px 22px', borderRadius: 12, background: '#1A1814', color: '#fff', border: 'none', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
          >
            {isEditing ? 'Update match' : 'Save match'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-svh flex flex-col bg-background">
      {/* AppBar */}
      <header className="sticky top-0 z-10 bg-background px-4 pt-2.5 pb-3 flex items-center gap-3 border-b border-border">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="w-8 h-8 rounded-full flex items-center justify-center bg-card border border-border text-muted-foreground cursor-pointer"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="m15 18-6-6 6-6" /></svg>
        </button>
        <div className="flex-1">
          <h1 className="text-lg font-semibold tracking-tight text-foreground">
            {isEditing ? 'Edit Match' : 'Full Log'}
          </h1>
        </div>
        {seriesTag && (
          <div style={{
            padding: '4px 10px',
            borderRadius: 6,
            background: toneForResult(seriesTag) + '14',
            border: `1px solid ${toneForResult(seriesTag)}55`,
            fontFamily: "'JetBrains Mono',monospace",
            fontSize: 11,
            fontWeight: 700,
            color: toneForResult(seriesTag),
            letterSpacing: '0.12em',
          }}>
            {seriesTag.toUpperCase()}
          </div>
        )}
      </header>

      {/* Tape strip */}
      <div className="px-4 py-2 bg-card border-b border-border flex items-center gap-2" style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: '#8C857A', letterSpacing: '0.06em' }}>
        <span style={{ color: '#D9B36A' }}>◆</span>
        <span className="uppercase">{activeDeck?.name ?? '—'}</span>
        <span className="opacity-40">›</span>
        <span>{activeVersion?.versionLabel ?? '—'}</span>
      </div>

      <main className="flex-1 overflow-auto px-4 py-4 flex flex-col gap-5">

        {planPicker}

        {/* Opponent */}
        <div className="bg-card rounded-2xl p-4 flex flex-col gap-3" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
          <p className="text-sm font-semibold text-foreground tracking-tight">Opponent {isEditing && <WholeMatchNote />}</p>
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-muted-foreground">Opponent deck <span style={{ color: '#C2553B' }}>*</span></p>
            <OpponentDeckField
              value={opponentDeck}
              archetypeId={opponentArchetypeId}
              onChange={handleOpponentChange}
              historyOpponents={allOpponents}
            />
            <Select value={opponentConfidence} onValueChange={(v) => setOpponentConfidence(v as OpponentConfidence)}>
              <SelectTrigger className="py-2 text-xs bg-card border-border"><SelectValue /></SelectTrigger>
              <SelectContent>
                {OPPONENT_CONFIDENCE.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-muted-foreground">Round #</p>
            <Input
              type="number" min="1" placeholder="—"
              value={roundNumber} onChange={(e) => setRoundNumber(e.target.value)}
              className="py-3 text-center text-base bg-card border-border"
            />
          </div>
        </div>

        <div style={{ height: 1, background: 'rgba(20,18,14,0.05)' }} />

        {/* BO3 game cards */}
        {isBO3 && (
          <div className="flex flex-col gap-3">
            <p className="text-sm font-semibold text-foreground tracking-tight">Games</p>
            <GameCard gameNum={1} game={games[0]} onChange={(p) => updateGame(0, p)} />
            {showGame2 && <GameCard gameNum={2} game={games[1]} onChange={(p) => updateGame(1, p)} />}
            {showGame3 && <GameCard gameNum={3} game={games[2]} onChange={(p) => updateGame(2, p)} />}
          </div>
        )}

        {/* BO1 / edit — result + first/second */}
        {!isBO3 && (
          <div className="bg-card rounded-2xl p-4 flex flex-col gap-4" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
            <p className="text-sm font-semibold text-foreground tracking-tight">Result</p>
            <div>
              <p className="text-sm font-medium text-muted-foreground" style={{ marginBottom: 8 }}>Result <span style={{ color: '#C2553B' }}>*</span></p>
              <div style={{ display: 'flex', gap: 8 }}>
                {[
                  { value: 'win', label: 'WIN', letter: 'W', color: '#2F7D5C' },
                  { value: 'loss', label: 'LOSS', letter: 'L', color: '#C2553B' },
                  { value: 'tie', label: 'TIE', letter: 'T', color: '#C99A4A' },
                ].map(opt => {
                  const isActive = result === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setResult(opt.value as MatchResult)}
                      style={{ flex: 1, padding: '16px 8px', background: isActive ? opt.color + '14' : 'transparent', color: isActive ? opt.color : '#8C857A', border: `${isActive ? '1.5' : '1'}px solid ${isActive ? opt.color : 'rgba(20,18,14,0.08)'}`, borderRadius: 8, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}
                    >
                      <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 22, fontWeight: 700, letterSpacing: '-0.04em' }}>{opt.letter}</span>
                      <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 9, fontWeight: 700, letterSpacing: '0.22em' }}>{opt.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
            <div>
              <p className="text-sm font-medium text-muted-foreground" style={{ marginBottom: 8 }}>First or Second <span style={{ color: '#C2553B' }}>*</span></p>
              <div style={{ display: 'flex', gap: 8 }}>
                {[{ value: 'first', label: 'WENT FIRST', ord: 'ST' }, { value: 'second', label: 'WENT SECOND', ord: 'ND' }].map(opt => {
                  const isActive = firstOrSecond === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setFirstOrSecond(opt.value as 'first' | 'second')}
                      style={{ flex: 1, padding: '12px 8px', background: isActive ? '#EFEBE3' : 'transparent', color: isActive ? '#1A1814' : '#8C857A', border: `${isActive ? '1.5' : '1'}px solid ${isActive ? '#5A554C' : 'rgba(20,18,14,0.08)'}`, borderRadius: 8, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}
                    >
                      <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 16, fontWeight: 700 }}>
                        {opt.value === 'first' ? '1' : '2'}<sup style={{ fontSize: 9, fontWeight: 600 }}>{opt.ord}</sup>
                      </span>
                      <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 9, letterSpacing: '0.18em' }}>{opt.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
            {isEditing && (
              <div className="flex flex-col gap-2">
                <p className="text-sm font-medium text-muted-foreground">Game #</p>
                <Input type="number" min="1" placeholder="—" value={gameNumber} onChange={(e) => setGameNumber(e.target.value)} className="py-2 text-sm bg-card border-border" />
              </div>
            )}
          </div>
        )}

        {!isEditing && (
          <SeriesEndField bestOf={bestOf} games={results} value={endChoice} override={override} onChange={handleEndChange} />
        )}

        <div style={{ height: 1, background: 'rgba(20,18,14,0.05)' }} />

        {/* Required global details */}
        <div className="bg-card rounded-2xl p-4 flex flex-col gap-4" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
          <p className="text-sm font-semibold text-foreground tracking-tight">
            {isBO3 ? 'Set details' : 'Match details'}
          </p>

          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-muted-foreground">Setup quality <span style={{ color: '#C2553B' }}>*</span></p>{isEditing && seriesScopedSetup && <WholeMatchNote />}
            <div style={{ display: 'flex', gap: 6, border: '1px solid rgba(20,18,14,0.08)', borderRadius: 10, padding: 4, background: '#FAF8F3' }}>
              {SETUP_QUALITY.map(s => {
                const isActive = setupQuality === s.value
                return (
                  <button
                    key={s.value}
                    type="button"
                    onClick={() => setSetupQuality(s.value as SetupQuality)}
                    style={{ flex: 1, padding: '10px 4px', borderRadius: 7, border: 'none', background: isActive ? '#1A1814' : 'transparent', color: isActive ? '#FFFFFF' : '#8C857A', fontFamily: "'JetBrains Mono',monospace", fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
                  >
                    {s.value}
                  </button>
                )
              })}
            </div>
            <p className="text-xs text-muted-foreground">1 = bricked · 5 = perfect</p>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-muted-foreground">Brick level <span style={{ color: '#C2553B' }}>*</span></p>{isEditing && seriesScopedSetup && <WholeMatchNote />}
            <div style={{ display: 'flex', gap: 6 }}>
              {BRICK_LEVELS.map((b, i) => {
                const isActive = brickLevel === b.value
                const dots = i + 1
                return (
                  <button
                    key={b.value}
                    type="button"
                    onClick={() => setBrickLevel(b.value as BrickLevel)}
                    style={{ flex: 1, padding: '10px 4px', borderRadius: 8, border: `${isActive ? '1.5' : '1'}px solid ${isActive ? '#1A1814' : 'rgba(20,18,14,0.08)'}`, background: isActive ? '#1A1814' : 'transparent', color: isActive ? '#FFFFFF' : '#8C857A', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}
                  >
                    <div style={{ display: 'flex', gap: 2 }}>
                      {Array.from({ length: dots }).map((_, di) => (
                        <div key={di} style={{ width: 4, height: 4, borderRadius: '50%', background: isActive ? '#FFFFFF' : '#8C857A', opacity: isActive ? 1 : 0.5 + di * 0.15 }} />
                      ))}
                    </div>
                    <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 8, letterSpacing: '0.1em', fontWeight: 600 }}>{b.label.toUpperCase().slice(0, 4)}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {showCauseFields && (
            <>
              <div className="flex flex-col gap-2">
                <p className="text-sm font-medium text-muted-foreground">Primary cause <span style={{ color: '#C2553B' }}>*</span></p>{isEditing && <WholeMatchNote />}
                <Select value={primaryCause} onValueChange={setPrimaryCause}>
                  <SelectTrigger className="py-3 bg-card border-border"><SelectValue placeholder="Select…" /></SelectTrigger>
                  <SelectContent>{PRIMARY_CAUSES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-2">
                <p className="text-sm font-medium text-muted-foreground">Avoidable loss? <span style={{ color: '#C2553B' }}>*</span></p>{isEditing && <WholeMatchNote />}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setAvoidableLoss(true)}
                    style={{ flex: 1, padding: '12px', background: avoidableLoss === true ? '#FAF8F3' : 'transparent', color: avoidableLoss === true ? '#1A1814' : '#8C857A', border: `${avoidableLoss === true ? '1.5' : '1'}px solid ${avoidableLoss === true ? '#5A554C' : 'rgba(20,18,14,0.08)'}`, borderRadius: 8, cursor: 'pointer', fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 700, letterSpacing: '0.18em' }}
                  >
                    YES
                  </button>
                  <button
                    type="button"
                    onClick={() => setAvoidableLoss(false)}
                    style={{ flex: 1, padding: '12px', background: avoidableLoss === false ? '#FAF8F3' : 'transparent', color: avoidableLoss === false ? '#1A1814' : '#8C857A', border: `${avoidableLoss === false ? '1.5' : '1'}px solid ${avoidableLoss === false ? '#5A554C' : 'rgba(20,18,14,0.08)'}`, borderRadius: 8, cursor: 'pointer', fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 700, letterSpacing: '0.18em' }}
                  >
                    NO · CORRECT LOSS
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Optional fields */}
        <div className="bg-card rounded-2xl p-4 flex flex-col gap-4" style={{ boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)' }}>
          <p className="text-sm font-semibold text-foreground tracking-tight">Optional</p>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium text-muted-foreground">Format</p>{isEditing && <WholeMatchNote />}
              <Select value={format} onValueChange={(v) => setFormat(v as GameFormat)}>
                <SelectTrigger className="py-2 text-xs bg-card border-border"><SelectValue placeholder="—" /></SelectTrigger>
                <SelectContent>{GAME_FORMATS.map(f => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium text-muted-foreground">Secondary cause</p>{isEditing && <WholeMatchNote />}
              <Select value={secondaryCause} onValueChange={setSecondaryCause}>
                <SelectTrigger className="py-2 text-xs bg-card border-border"><SelectValue placeholder="—" /></SelectTrigger>
                <SelectContent>{PRIMARY_CAUSES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-muted-foreground">Pilot score</p>
            <div style={{ display: 'flex', gap: 6, border: '1px solid rgba(20,18,14,0.08)', borderRadius: 10, padding: 4, background: '#FAF8F3' }}>
              {[1, 2, 3, 4, 5].map(n => {
                const isActive = pilotScore === n
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setPilotScore(n)}
                    style={{ flex: 1, padding: '10px 4px', borderRadius: 7, border: 'none', background: isActive ? '#1A1814' : 'transparent', color: isActive ? '#FFFFFF' : '#8C857A', fontFamily: "'JetBrains Mono',monospace", fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
                  >
                    {n}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <p className="text-sm font-medium text-muted-foreground">Matchup familiarity</p>{isEditing && <WholeMatchNote />}
            <Select value={matchupFamiliarity} onValueChange={(v) => setMatchupFamiliarity(v as Familiarity)}>
              <SelectTrigger className="py-2 text-xs bg-card border-border"><SelectValue placeholder="—" /></SelectTrigger>
              <SelectContent>{FAMILIARITY.map(f => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <p className="text-sm font-medium text-muted-foreground">Prize impact</p>
            <Select value={prizeImpact} onValueChange={(v) => setPrizeImpact(v as PrizeImpact)}>
              <SelectTrigger className="py-2 text-xs bg-card border-border"><SelectValue placeholder="—" /></SelectTrigger>
              <SelectContent>{PRIZE_IMPACTS.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>

          {prizeImpact && prizeImpact !== 'none' && (
            <>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground">Prize playaround quality</p>
                <Select value={prizePlayaround} onValueChange={(v) => setPrizePlayaround(v as PlayaroundQuality)}>
                  <SelectTrigger className="py-2 text-xs bg-card border-border"><SelectValue placeholder="—" /></SelectTrigger>
                  <SelectContent>{PLAYAROUND_QUALITY.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground">Key prized cards</p>
                <CardMultiPicker
                  deckCards={activeVersion?.deckCards}
                  value={keyPrizedCards}
                  onChange={setKeyPrizedCards}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground">Prize issue type</p>
                <Input placeholder="Describe the issue" value={prizeIssueType} onChange={(e) => setPrizeIssueType(e.target.value)} className="py-2 text-sm bg-card border-border" />
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium text-muted-foreground">Dead card</p>
              <Input placeholder="Card name" value={deadCard} onChange={(e) => setDeadCard(e.target.value)} className="py-2 text-sm bg-card border-border" />
            </div>
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium text-muted-foreground">Standout card</p>
              <Input placeholder="Card name" value={standoutCard} onChange={(e) => setStandoutCard(e.target.value)} className="py-2 text-sm bg-card border-border" />
            </div>
          </div>

          {!isBO3 && (
            <>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground">Turning point</p>
                <Textarea placeholder="Key moment that flipped the game" value={turningPoint} onChange={(e) => setTurningPoint(e.target.value)} rows={2} className="bg-card border-border" />
              </div>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground">Key decision</p>
                <Textarea placeholder="Most impactful decision" value={keyDecision} onChange={(e) => setKeyDecision(e.target.value)} rows={2} className="bg-card border-border" />
              </div>
            </>
          )}

          {isBO3 && (
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium text-muted-foreground">Overall notes</p>
              <p className="text-xs text-muted-foreground -mt-1">Per-game turning points and decisions go in each game card above</p>
              <Textarea placeholder="Notes for the overall set" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="bg-card border-border" />
            </div>
          )}

          {!isBO3 && (
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium text-muted-foreground">Notes</p>
              <Textarea placeholder="Any additional notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className="bg-card border-border" />
            </div>
          )}
        </div>
      </main>

      <footer className="px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border bg-background flex flex-col gap-2">
        {isEditing && (
          confirmDelete ? (
            <div className="flex flex-wrap items-center gap-3 px-3 py-2.5 rounded-xl" style={{ background: '#FFF5F3', border: '1px solid rgba(194,85,59,0.18)' }}>
              <span style={{ flexBasis: '100%', fontSize: 13, color: '#C2553B' }}>Delete this game permanently?</span>
              <button type="button" onClick={() => setConfirmDelete(false)} style={{ flex: 1, minHeight: 40, fontSize: 14, color: '#5A554C', background: '#FFFFFF', border: '1px solid rgba(20,18,14,0.12)', borderRadius: 10, cursor: 'pointer', fontWeight: 500 }}>Cancel</button>
              <button type="button" onClick={handleDelete} style={{ flex: 1, minHeight: 40, fontSize: 14, color: '#C2553B', background: '#FFFFFF', border: '1px solid rgba(194,85,59,0.4)', borderRadius: 10, cursor: 'pointer', fontWeight: 600 }}>Delete</button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              style={{ width: '100%', minHeight: 40, padding: '11px', background: 'transparent', color: '#C2553B', border: '1px solid rgba(194,85,59,0.24)', borderRadius: 12, fontFamily: 'inherit', fontSize: 14, fontWeight: 500, cursor: 'pointer' }}
            >
              Delete log
            </button>
          )
        )}
        <div className="flex gap-2">
        <button
          type="button"
          onClick={() => navigate(-1)}
          style={{ flex: 1, padding: '15px 16px', background: '#FFFFFF', color: '#1A1814', border: '1px solid rgba(20,18,14,0.08)', borderRadius: 14, fontFamily: 'inherit', fontSize: 15, fontWeight: 500, cursor: 'pointer' }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSave}
          style={{ flex: 1, padding: '15px 16px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 14, fontFamily: 'inherit', fontSize: 15, fontWeight: 600, letterSpacing: '-0.005em', cursor: 'pointer' }}
        >
          {isEditing ? 'Update Match' : 'Save match'}
        </button>
        </div>
      </footer>
    </div>
  )
}
