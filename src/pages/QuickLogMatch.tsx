import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Separator } from '@/components/ui/separator'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { useActiveSession } from '@/store/useActiveSession'
import { useMatches } from '@/hooks/useMatches'
import { createSeries, SeriesValidationError, type NewGame, type NewSeriesInput } from '@/db/seriesRepo'
import { db } from '@/db/database'
import { PlanPicker } from '@/components/testing/PlanPicker'
import { resolvePlanChoice, type PlanChoice } from '@/components/testing/planChoice'
import { endTakesOverride, gamesDecideMatch } from '@/utils/series'
import { CardMultiPicker } from '@/components/CardMultiPicker'
import { OpponentDeckField } from '@/components/OpponentDeckField'
import { SeriesEndField, type ChosenEnd } from '@/components/SeriesEndField'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import {
  OPPONENT_CONFIDENCE, PRIMARY_CAUSES, PRIZE_IMPACTS,
  GAME_FORMATS, FAMILIARITY, PLAYAROUND_QUALITY,
} from '@/constants/enums'
import type {
  MatchResult, SetupQuality, BrickLevel, OpponentConfidence,
  GameFormat, Familiarity, PrizeImpact, PlayaroundQuality, SeriesEnd,
} from '@/types'

// ── TapSelect ─────────────────────────────────────────────────────────────────

type TapGroupProps<T extends string | number> = {
  options: { value: T; label: string }[]
  value: T | null
  onChange: (v: T) => void
  cols?: number
}

function TapSelect<T extends string | number>({ options, value, onChange, cols = 3 }: TapGroupProps<T>) {
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
      {options.map((opt) => (
        <button
          key={String(opt.value)}
          type="button"
          onClick={() => onChange(opt.value)}
          className={`py-4 rounded-lg border text-sm font-medium transition-colors ${
            value === opt.value
              ? 'bg-primary text-primary-foreground border-primary'
              : 'bg-background border-border text-foreground hover:bg-muted'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

// ── BO3 game card ─────────────────────────────────────────────────────────────

type GameEntry = {
  result: MatchResult | null
  firstOrSecond: 'first' | 'second' | null
  showDetails: boolean
  notes: string
}

function emptyGame(): GameEntry {
  return { result: null, firstOrSecond: null, showDetails: false, notes: '' }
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
  return (
    <div className="rounded-lg border overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2.5 bg-muted/40 border-b">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Game {gameNum}
        </p>
        <button
          type="button"
          onClick={() => onChange({ showDetails: !game.showDetails })}
          className="text-xs text-primary hover:underline"
        >
          {game.showDetails ? '− Details' : '+ Details'}
        </button>
      </div>
      <div className="px-3 py-3 flex flex-col gap-3">
        <TapSelect
          options={[
            { value: 'win' as MatchResult, label: 'WIN' },
            { value: 'loss' as MatchResult, label: 'LOSS' },
            { value: 'tie' as MatchResult, label: 'TIE' },
          ]}
          value={game.result}
          onChange={(v) => onChange({ result: v })}
          cols={3}
        />
        <TapSelect
          options={[
            { value: 'first' as const, label: 'FIRST' },
            { value: 'second' as const, label: 'SECOND' },
          ]}
          value={game.firstOrSecond}
          onChange={(v) => onChange({ firstOrSecond: v })}
          cols={2}
        />
        {game.showDetails && (
          <Textarea
            placeholder="Notes for this game…"
            value={game.notes}
            onChange={(e) => onChange({ notes: e.target.value })}
            rows={2}
          />
        )}
      </div>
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

// ── Prefill from the Testing Lab ──────────────────────────────────────────────

const RESULTS: readonly MatchResult[] = ['win', 'loss', 'tie']

function parseResult(value: string | null): MatchResult | null {
  return RESULTS.find(r => r === value) ?? null
}

/** The plan's snapshot of the target name, else the archetype table's name. */
async function archetypeName(planId: string | undefined, archetypeId: string): Promise<string | undefined> {
  const plan = planId ? await db.testingPlans.get(planId) : undefined
  const target = plan?.targets.find(t => t.archetypeId === archetypeId)
  if (target) return target.archetypeName
  return (await db.archetypes.get(archetypeId))?.name
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function QuickLogMatch() {
  const navigate = useNavigate()
  // Testing Lab links: /quick-log?plan=<id>&archetype=<id>&result=<win|loss|tie>
  const [searchParams] = useSearchParams()
  const planParam = searchParams.get('plan') ?? undefined
  const archetypeParam = searchParams.get('archetype') ?? undefined
  // Opened from a plan, the form returns to that plan rather than Home.
  const exitTo = planParam ? `/testing/${encodeURIComponent(planParam)}` : '/'
  const { activeSession, activeDeck, activeVersion } = useActiveSession()
  const { matches } = useMatches(activeSession?.id)
  const isBO3 = activeSession?.bestOf === 3
  const isDesktop = useIsDesktop()

  // Shared
  const [opponentDeck, setOpponentDeck] = useState('')
  const [opponentArchetypeId, setOpponentArchetypeId] = useState<string | undefined>(undefined)
  const [opponentConfidence, setOpponentConfidence] = useState<OpponentConfidence>('certain')
  const [roundNumber, setRoundNumber] = useState('')
  const [planChoice, setPlanChoice] = useState<PlanChoice>(planParam)

  // BO3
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

  // BO1
  const [result, setResult] = useState<MatchResult | null>(() => parseResult(searchParams.get('result')))
  const [firstOrSecond, setFirstOrSecond] = useState<'first' | 'second' | null>(null)

  // How the match ended, asked only when the games do not decide it
  const [endChoice, setEndChoice] = useState<ChosenEnd | null>(null)
  const [override, setOverride] = useState<MatchResult | null>(null)

  // Required global
  const [setupQuality, setSetupQuality] = useState<SetupQuality | null>(null)
  const [brickLevel, setBrickLevel] = useState<BrickLevel | null>(null)
  const [primaryCause, setPrimaryCause] = useState('')
  const [avoidableLoss, setAvoidableLoss] = useState<boolean | null>(null)

  // Optional fields — all of them
  const [showOptional, setShowOptional] = useState(false)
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

  // Autocomplete
  const allOpponents = Array.from(new Set(matches.map(m => m.opponentDeck)))

  function handleOpponentChange(val: string, archetypeId?: string) {
    setOpponentDeck(val)
    setOpponentArchetypeId(archetypeId)
  }

  // A prefilled opponent goes through the same path as picking it in the field.
  useEffect(() => {
    if (!archetypeParam) return
    let cancelled = false
    void archetypeName(planParam, archetypeParam).then(name => {
      if (cancelled || !name) return
      setOpponentDeck(name)
      setOpponentArchetypeId(archetypeParam)
    })
    return () => { cancelled = true }
  }, [planParam, archetypeParam])

  // Series state helpers: only games still on screen count.
  const bestOf: 1 | 3 = isBO3 ? 3 : 1
  const shownGames = games.slice(0, showGame3 ? 3 : showGame2 ? 2 : 1)
  const playedGames = isBO3 ? shownGames.filter(g => g.result !== null) : []
  const results: MatchResult[] = isBO3 ? playedGames.map(g => g.result!) : result ? [result] : []
  const end: SeriesEnd | null = gamesDecideMatch(bestOf, results) ? 'decided' : endChoice
  const matchResult: MatchResult | null = end === null ? null : endTakesOverride(end) ? override : resultOf(results)
  // The diagnosis explains a match that was played and not won.
  const showCauseFields = matchResult !== null && matchResult !== 'win' && results.length > 0 && end !== 'intentional_draw'

  function handleEndChange(next: ChosenEnd, nextOverride: MatchResult | null) {
    setEndChoice(next)
    setOverride(nextOverride)
  }

  // Game-level optional fields
  function optionalFields(): Partial<NewGame> {
    return {
      pilotScore: pilotScore ?? undefined,
      prizeImpactLevel: prizeImpact || undefined,
      prizeIssueType: prizeIssueType.trim() || undefined,
      prizePlayaroundQuality: prizePlayaround || undefined,
      keyPrizedCards: keyPrizedCards.trim() || undefined,
      turningPoint: turningPoint.trim() || undefined,
      keyDecision: keyDecision.trim() || undefined,
      deadCard: deadCard.trim() || undefined,
      standoutCard: standoutCard.trim() || undefined,
    }
  }

  async function handleSave() {
    if (!activeSession || !activeDeck || !activeVersion) {
      toast.error('No active session')
      navigate(exitTo)
      return
    }
    if (!opponentDeck.trim()) { toast.error('Enter the opponent deck'); return }
    // A concession, administrative result or intentional draw can stand with no games.
    const canSkipGames = endTakesOverride(end)
    if (isBO3) {
      if (playedGames.length === 0 && !canSkipGames) { toast.error('Log at least one game'); return }
      if (playedGames.some(g => !g.firstOrSecond)) { toast.error('Select First or Second for each game'); return }
    } else if ((!result && !canSkipGames) || (result && !firstOrSecond)) {
      toast.error('Fill in all required fields'); return
    }
    const assessment = setupQuality && brickLevel ? { setupQuality, brickLevel } : null
    if (results.length > 0 && !assessment) { toast.error('Fill in setup quality and brick level'); return }
    if (!end) { toast.error('Choose how the match ended'); return }
    if (endTakesOverride(end) && !override) { toast.error('Choose the match result'); return }
    if (showCauseFields && (!primaryCause || avoidableLoss === null)) {
      toast.error(isBO3 ? 'Fill in primary cause and avoidable loss' : 'Fill in all required fields')
      return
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
      ? playedGames.map(g => ({ result: g.result!, firstOrSecond: g.firstOrSecond!, notes: g.notes.trim() || notes.trim() || undefined }))
      : result && firstOrSecond ? [{ result, firstOrSecond, notes: notes.trim() || undefined }] : []
    const newGames: NewGame[] = assessment
      ? played.map(g => ({ ...context, ...assessment, ...optionalFields(), ...g }))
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
        // QuickLog asks setup and brick once for the whole BO3.
        assessmentScope: isBO3 ? 'series' : 'game',
        games: newGames,
        testingPlanId: await resolvePlanChoice(planChoice, activeSession, bestOf),
      })
    } catch (e) {
      if (e instanceof SeriesValidationError) { toast.error(e.message); return }
      throw e
    }
    toast.success(isBO3 && newGames.length > 0
      ? `${newGames.length} game${newGames.length > 1 ? 's' : ''} logged!`
      : 'Match logged!')
    navigate(exitTo)
  }

  const optionalFieldCount = [format, secondaryCause, pilotScore !== null, matchupFamiliarity, prizeImpact, turningPoint, keyDecision, deadCard, standoutCard, notes].filter(Boolean).length

  if (isDesktop) {
    return (
      <div style={{ padding: '24px 32px 60px', maxWidth: 880 }}>
        {/* Breadcrumb */}
        <div style={{ fontSize: 13, color: '#8C857A' }}>
          {activeDeck?.name} · Session · Round {roundNumber || '—'}
        </div>
        <h1 style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.025em', margin: '4px 0 24px', color: '#1A1814' }}>
          Quick log match
        </h1>

        {/* Main card */}
        <div style={{ background: '#FFFFFF', borderRadius: 18, boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 4px 12px rgba(20,18,14,0.05), 0 0 0 1px rgba(20,18,14,0.04)', padding: 28, display: 'flex', flexDirection: 'column', gap: 24 }}>

          {activeSession && (
            <PlanPicker session={activeSession} bestOf={bestOf} value={planChoice} onChange={setPlanChoice} />
          )}

          {/* Result section */}
          {!isBO3 && (
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10, color: '#1A1814' }}>Result</div>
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
            </div>
          )}

          {/* BO3 game cards */}
          {isBO3 && (
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10, color: '#1A1814' }}>Games · Best of 3</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <GameCard gameNum={1} game={games[0]} onChange={(p) => updateGame(0, p)} />
                {showGame2 && <GameCard gameNum={2} game={games[1]} onChange={(p) => updateGame(1, p)} />}
                {showGame3 && <GameCard gameNum={3} game={games[2]} onChange={(p) => updateGame(2, p)} />}
              </div>
            </div>
          )}

          <SeriesEndField bestOf={bestOf} games={results} value={endChoice} override={override} onChange={handleEndChange} />

          <div style={{ height: 1, background: 'rgba(20,18,14,0.05)' }} />

          {/* 2-col: Opponent's deck + Coin flip */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
            {/* LEFT: Opponent's deck */}
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10, color: '#1A1814' }}>Opponent's deck</div>
              <OpponentDeckField
                value={opponentDeck}
                archetypeId={opponentArchetypeId}
                onChange={handleOpponentChange}
                historyOpponents={allOpponents}
              />
              <div style={{ marginTop: 8 }}>
                <Select value={opponentConfidence} onValueChange={(v) => setOpponentConfidence(v as OpponentConfidence)}>
                  <SelectTrigger className="py-2 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {OPPONENT_CONFIDENCE.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* RIGHT: Coin flip */}
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10, color: '#1A1814' }}>Coin flip</div>
              <div style={{ display: 'flex', gap: 8 }}>
                {[
                  { value: 'first' as const, display: '1st', label: 'Went first' },
                  { value: 'second' as const, display: '2nd', label: 'Went second' },
                ].map(opt => {
                  const isActive = firstOrSecond === opt.value
                  return (
                    <div
                      key={opt.value}
                      onClick={() => setFirstOrSecond(opt.value)}
                      style={{
                        flex: 1, padding: '14px 12px', borderRadius: 12, textAlign: 'center', cursor: 'pointer',
                        background: isActive ? '#EFEBE3' : '#FFFFFF',
                        color: isActive ? '#1A1814' : '#5A554C',
                        border: `1px solid ${isActive ? '#1A1814' : 'rgba(20,18,14,0.08)'}`,
                      }}
                    >
                      <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: '-0.02em' }}>{opt.display}</div>
                      <div style={{ fontSize: 12, marginTop: 2 }}>{opt.label}</div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>

          <div style={{ height: 1, background: 'rgba(20,18,14,0.05)' }} />

          {/* 2-col: Setup quality + Brick level */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
            {/* LEFT: Setup quality */}
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10, color: '#1A1814' }}>Setup quality</div>
              <div style={{ display: 'flex', gap: 8 }}>
                {[1, 2, 3, 4, 5].map(n => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setSetupQuality(n as SetupQuality)}
                    style={{
                      flex: 1, padding: '14px 0', textAlign: 'center', borderRadius: 10, cursor: 'pointer',
                      fontSize: 17, fontWeight: 600, fontVariantNumeric: 'tabular-nums',
                      background: setupQuality === n ? '#1A1814' : '#FFFFFF',
                      color: setupQuality === n ? '#fff' : '#5A554C',
                      border: `1px solid ${setupQuality === n ? '#1A1814' : 'rgba(20,18,14,0.08)'}`,
                    }}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <div style={{ marginTop: 6, fontSize: 12, color: '#8C857A', display: 'flex', justifyContent: 'space-between' }}>
                <span>Bricked</span>
                <span>Perfect</span>
              </div>
            </div>

            {/* RIGHT: Brick level */}
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10, color: '#1A1814' }}>Brick level</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                {[
                  { value: 'none' as BrickLevel, label: 'None' },
                  { value: 'mild' as BrickLevel, label: 'Mild' },
                  { value: 'moderate' as BrickLevel, label: 'Moderate' },
                  { value: 'heavy' as BrickLevel, label: 'Heavy' },
                ].map((opt, i) => {
                  const isActive = brickLevel === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setBrickLevel(opt.value)}
                      style={{
                        padding: '12px 6px', textAlign: 'center', borderRadius: 10, cursor: 'pointer',
                        fontSize: 13, fontWeight: 500,
                        background: i === 0 && brickLevel === 'none' ? '#EFEBE3' : isActive ? '#EFEBE3' : '#FFFFFF',
                        color: isActive ? '#1A1814' : '#5A554C',
                        border: `1px solid ${isActive ? '#1A1814' : 'rgba(20,18,14,0.08)'}`,
                      }}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Cause fields if loss or tie */}
          {showCauseFields && (
            <>
              <div style={{ height: 1, background: 'rgba(20,18,14,0.05)' }} />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Primary cause</span>
                  <Select value={primaryCause} onValueChange={setPrimaryCause}>
                    <SelectTrigger className="py-3"><SelectValue placeholder="Select…" /></SelectTrigger>
                    <SelectContent>
                      {PRIMARY_CAUSES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Avoidable?</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {[{ label: 'YES', val: true }, { label: 'NO', val: false }].map(opt => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => setAvoidableLoss(opt.val)}
                        style={{
                          flex: 1, padding: '12px', borderRadius: 10, cursor: 'pointer',
                          fontSize: 13, fontWeight: 600, fontFamily: "'JetBrains Mono', monospace", letterSpacing: '0.08em',
                          background: avoidableLoss === opt.val ? '#EFEBE3' : '#FFFFFF',
                          color: avoidableLoss === opt.val ? '#1A1814' : '#5A554C',
                          border: `1px solid ${avoidableLoss === opt.val ? '#1A1814' : 'rgba(20,18,14,0.08)'}`,
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}

          <div style={{ height: 1, background: 'rgba(20,18,14,0.05)' }} />

          {/* Round number + optional toggle */}
          <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: 16, alignItems: 'end' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Round #</span>
              <Input
                type="number"
                min="1"
                placeholder="—"
                value={roundNumber}
                onChange={(e) => setRoundNumber(e.target.value)}
                className="py-3 text-center text-base"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowOptional(!showOptional)}
              style={{
                width: '100%', padding: 12, background: 'transparent',
                border: '1px dashed rgba(20,18,14,0.08)', borderRadius: 10,
                color: '#5A554C', fontSize: 13, fontWeight: 500, cursor: 'pointer',
              }}
            >
              {showOptional ? 'Hide optional fields' : `+ ${optionalFieldCount > 0 ? optionalFieldCount + ' optional fields filled' : 'optional fields…'}`}
            </button>
          </div>

          {/* Optional fields */}
          {showOptional && (
            <>
              <div style={{ height: 1, background: 'rgba(20,18,14,0.05)' }} />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Format</span>
                  <Select value={format} onValueChange={(v) => setFormat(v as GameFormat)}>
                    <SelectTrigger className="py-2 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>
                      {GAME_FORMATS.map(f => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Secondary cause</span>
                  <Select value={secondaryCause} onValueChange={setSecondaryCause}>
                    <SelectTrigger className="py-2 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>
                      {PRIMARY_CAUSES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Dead card</span>
                  <Input placeholder="Card name" value={deadCard} onChange={(e) => setDeadCard(e.target.value)} className="py-2 text-sm" />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Standout card</span>
                  <Input placeholder="Card name" value={standoutCard} onChange={(e) => setStandoutCard(e.target.value)} className="py-2 text-sm" />
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Pilot score</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  {[1, 2, 3, 4, 5].map(n => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setPilotScore(n)}
                      style={{
                        flex: 1, padding: '10px 0', textAlign: 'center', borderRadius: 8, cursor: 'pointer',
                        fontSize: 14, fontWeight: 600,
                        background: pilotScore === n ? '#1A1814' : '#FFFFFF',
                        color: pilotScore === n ? '#fff' : '#5A554C',
                        border: `1px solid ${pilotScore === n ? '#1A1814' : 'rgba(20,18,14,0.08)'}`,
                      }}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Matchup familiarity</span>
                  <Select value={matchupFamiliarity} onValueChange={(v) => setMatchupFamiliarity(v as Familiarity)}>
                    <SelectTrigger className="py-2 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>
                      {FAMILIARITY.map(f => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Prize impact</span>
                  <Select value={prizeImpact} onValueChange={(v) => setPrizeImpact(v as PrizeImpact)}>
                    <SelectTrigger className="py-2 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>
                      {PRIZE_IMPACTS.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {prizeImpact && prizeImpact !== 'none' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Prize playaround quality</span>
                    <Select value={prizePlayaround} onValueChange={(v) => setPrizePlayaround(v as PlayaroundQuality)}>
                      <SelectTrigger className="py-2 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                      <SelectContent>
                        {PLAYAROUND_QUALITY.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Key prized cards</span>
                    <CardMultiPicker deckCards={activeVersion?.deckCards} value={keyPrizedCards} onChange={setKeyPrizedCards} />
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Turning point</span>
                <Textarea placeholder="Key moment that flipped the game" value={turningPoint} onChange={(e) => setTurningPoint(e.target.value)} rows={2} />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 500, color: '#1A1814' }}>Notes</span>
                <Textarea placeholder="Any additional notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
              </div>
            </>
          )}
        </div>

        {/* Action buttons */}
        <div style={{ display: 'flex', gap: 10, marginTop: 18, justifyContent: 'flex-end' }}>
          <button
            type="button"
            onClick={() => navigate(-1)}
            style={{ padding: '12px 20px', borderRadius: 12, background: '#FFFFFF', color: '#5A554C', border: '1px solid rgba(20,18,14,0.08)', fontSize: 14, fontWeight: 500, cursor: 'pointer' }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            style={{ padding: '12px 22px', borderRadius: 12, background: '#1A1814', color: '#fff', border: 'none', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
          >
            Save match
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-svh flex flex-col bg-background">
      <header className="sticky top-0 z-10 bg-background border-b px-4 py-3">
        <h1 className="text-xl font-bold">Quick Log</h1>
        <p className="text-xs text-muted-foreground">{activeDeck?.name} · {activeVersion?.versionLabel}</p>
      </header>

      {/* Tape strip */}
      <div className="px-4 py-2 bg-card border-b border-border flex items-center gap-2" style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10, color: '#8C857A', letterSpacing: '0.06em' }}>
        <span style={{ color: '#D9B36A' }}>◆</span>
        <span className="uppercase">{activeDeck?.name}</span>
        <span className="opacity-40">›</span>
        <span>{activeVersion?.versionLabel}</span>
        <span className="opacity-40">›</span>
        <span className="uppercase">{activeSession?.type.replace(/_/g, ' ')}</span>
      </div>

      <main className="flex-1 overflow-auto px-4 py-4 flex flex-col gap-5">

        {activeSession && (
          <PlanPicker session={activeSession} bestOf={bestOf} value={planChoice} onChange={setPlanChoice} />
        )}

        {/* Opponent */}
        <div className="flex flex-col gap-1.5">
          <Label>Opponent deck <span className="text-destructive">*</span></Label>
          <OpponentDeckField
            value={opponentDeck}
            archetypeId={opponentArchetypeId}
            onChange={handleOpponentChange}
            historyOpponents={allOpponents}
          />
          <Select value={opponentConfidence} onValueChange={(v) => setOpponentConfidence(v as OpponentConfidence)}>
            <SelectTrigger className="py-2 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {OPPONENT_CONFIDENCE.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {/* Round */}
        <div className="flex flex-col gap-1.5">
          <Label>Round #</Label>
          <Input
            type="number"
            min="1"
            placeholder="—"
            value={roundNumber}
            onChange={(e) => setRoundNumber(e.target.value)}
            className="py-3 text-center text-base"
          />
        </div>

        <Separator />

        {/* BO3 game cards */}
        {isBO3 && (
          <div className="flex flex-col gap-3">
            <GameCard gameNum={1} game={games[0]} onChange={(p) => updateGame(0, p)} />
            {showGame2 && <GameCard gameNum={2} game={games[1]} onChange={(p) => updateGame(1, p)} />}
            {showGame3 && <GameCard gameNum={3} game={games[2]} onChange={(p) => updateGame(2, p)} />}
          </div>
        )}

        {/* BO1 result + first/second */}
        {!isBO3 && (
          <>
            <div className="flex flex-col gap-2">
              <Label>Result <span className="text-destructive">*</span></Label>
              <div className="flex gap-2">
                {[
                  { value: 'win' as MatchResult, label: 'WIN', letter: 'W', color: '#2F7D5C' },
                  { value: 'loss' as MatchResult, label: 'LOSS', letter: 'L', color: '#C2553B' },
                  { value: 'tie' as MatchResult, label: 'TIE', letter: 'T', color: '#C99A4A' },
                ].map(opt => {
                  const isActive = result === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setResult(opt.value)}
                      style={{
                        flex: 1, padding: '20px 8px',
                        background: isActive ? opt.color + '14' : 'transparent',
                        color: isActive ? opt.color : '#8C857A',
                        border: `${isActive ? 1.5 : 1}px solid ${isActive ? opt.color : 'rgba(20,18,14,0.08)'}`,
                        borderRadius: 8, cursor: 'pointer',
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
                      }}
                    >
                      <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 28, fontWeight: 700, letterSpacing: '-0.04em' }}>{opt.letter}</span>
                      <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, fontWeight: 700, letterSpacing: '0.22em' }}>{opt.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Label>First or Second <span className="text-destructive">*</span></Label>
              <div className="flex gap-2">
                {[
                  { value: 'first' as const, label: 'WENT FIRST', display: '1' },
                  { value: 'second' as const, label: 'WENT SECOND', display: '2' },
                ].map(opt => {
                  const isActive = firstOrSecond === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setFirstOrSecond(opt.value)}
                      style={{
                        flex: 1, padding: '14px 8px',
                        background: isActive ? '#EFEBE3' : 'transparent',
                        color: isActive ? '#1A1814' : '#8C857A',
                        border: `${isActive ? 1.5 : 1}px solid ${isActive ? '#5A554C' : 'rgba(20,18,14,0.08)'}`,
                        borderRadius: 8, cursor: 'pointer',
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
                      }}
                    >
                      <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 18, fontWeight: 700 }}>
                        {opt.display}<sup style={{ fontSize: 11, fontWeight: 600 }}>{opt.value === 'first' ? 'ST' : 'ND'}</sup>
                      </span>
                      <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 9, letterSpacing: '0.18em' }}>{opt.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </>
        )}

        <SeriesEndField bestOf={bestOf} games={results} value={endChoice} override={override} onChange={handleEndChange} />

        <Separator />

        {/* Required global details */}
        <div className="flex flex-col gap-4">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
            {isBO3 ? 'Set details' : 'Match details'}
          </p>

          <div className="flex flex-col gap-2">
            <Label>Setup quality <span className="text-destructive">*</span></Label>
            <div className="rounded-md border border-border bg-card p-1.5">
              <div className="grid grid-cols-5 gap-1">
                {[1,2,3,4,5].map(n => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setSetupQuality(n as SetupQuality)}
                    style={{
                      padding: '14px 4px',
                      background: setupQuality === n ? '#1A1814' : 'transparent',
                      color: setupQuality === n ? '#F5F2EC' : '#5A554C',
                      border: 'none', borderRadius: 4, cursor: 'pointer',
                      fontFamily: "'JetBrains Mono', monospace", fontSize: 16, fontWeight: 700,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">1 = bricked · 5 = perfect</p>
          </div>

          <div className="flex flex-col gap-2">
            <Label>Brick level <span className="text-destructive">*</span></Label>
            <div className="grid grid-cols-4 gap-1.5">
              {[
                { value: 'none' as BrickLevel, label: 'None', dots: 0 },
                { value: 'mild' as BrickLevel, label: 'Mild', dots: 1 },
                { value: 'moderate' as BrickLevel, label: 'Moderate', dots: 2 },
                { value: 'heavy' as BrickLevel, label: 'Heavy', dots: 3 },
              ].map((opt) => {
                const isActive = brickLevel === opt.value
                const dotColor = opt.dots === 0 ? 'transparent' : opt.dots === 1 ? '#C99A4A' : opt.dots === 2 ? '#C99A4A' : '#C2553B'
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setBrickLevel(opt.value)}
                    style={{
                      padding: '12px 4px',
                      background: isActive ? '#EFEBE3' : 'transparent',
                      color: isActive ? '#1A1814' : '#8C857A',
                      border: `${isActive ? 1.5 : 1}px solid ${isActive ? '#5A554C' : 'rgba(20,18,14,0.08)'}`,
                      borderRadius: 8, cursor: 'pointer',
                      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5,
                    }}
                  >
                    <div style={{ display: 'flex', gap: 3 }}>
                      {[0,1,2,3].map(d => (
                        <span key={d} style={{
                          width: 4, height: 4, borderRadius: 1,
                          background: d < opt.dots ? dotColor : 'rgba(20,18,14,0.08)',
                        }} />
                      ))}
                    </div>
                    <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, fontWeight: 600, letterSpacing: '0.06em' }}>
                      {opt.label}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {showCauseFields && (
            <>
              <div className="flex flex-col gap-1.5">
                <Label>Primary cause <span className="text-destructive">*</span></Label>
                <Select value={primaryCause} onValueChange={setPrimaryCause}>
                  <SelectTrigger className="py-3"><SelectValue placeholder="Select…" /></SelectTrigger>
                  <SelectContent>
                    {PRIMARY_CAUSES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-2">
                <Label>Avoidable loss? <span className="text-destructive">*</span></Label>
                <TapSelect
                  options={[{ value: 'yes', label: 'YES' }, { value: 'no', label: 'NO' }]}
                  value={avoidableLoss === null ? null : avoidableLoss ? 'yes' : 'no'}
                  onChange={(v) => setAvoidableLoss(v === 'yes')}
                  cols={2}
                />
              </div>
            </>
          )}
        </div>

        {/* Optional fields */}
        <button
          type="button"
          className="text-sm text-primary underline text-left"
          onClick={() => setShowOptional(!showOptional)}
        >
          {showOptional ? '▲ Hide optional fields' : '▼ Show optional fields'}
        </button>

        {showOptional && (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label className="text-xs">Format</Label>
                <Select value={format} onValueChange={(v) => setFormat(v as GameFormat)}>
                  <SelectTrigger className="py-2 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                  <SelectContent>
                    {GAME_FORMATS.map(f => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label className="text-xs">Secondary cause</Label>
                <Select value={secondaryCause} onValueChange={setSecondaryCause}>
                  <SelectTrigger className="py-2 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                  <SelectContent>
                    {PRIMARY_CAUSES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <Label className="text-xs">Pilot score</Label>
              <TapSelect
                options={[1, 2, 3, 4, 5].map(n => ({ value: n, label: String(n) }))}
                value={pilotScore}
                onChange={setPilotScore}
                cols={5}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">Matchup familiarity</Label>
              <Select value={matchupFamiliarity} onValueChange={(v) => setMatchupFamiliarity(v as Familiarity)}>
                <SelectTrigger className="py-2 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                <SelectContent>
                  {FAMILIARITY.map(f => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">Prize impact</Label>
              <Select value={prizeImpact} onValueChange={(v) => setPrizeImpact(v as PrizeImpact)}>
                <SelectTrigger className="py-2 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                <SelectContent>
                  {PRIZE_IMPACTS.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            {prizeImpact && prizeImpact !== 'none' && (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label className="text-xs">Prize playaround quality</Label>
                  <Select value={prizePlayaround} onValueChange={(v) => setPrizePlayaround(v as PlayaroundQuality)}>
                    <SelectTrigger className="py-2 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>
                      {PLAYAROUND_QUALITY.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label className="text-xs">Key prized cards</Label>
                  <CardMultiPicker
                    deckCards={activeVersion?.deckCards}
                    value={keyPrizedCards}
                    onChange={setKeyPrizedCards}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label className="text-xs">Prize issue type</Label>
                  <Input
                    placeholder="Describe the issue"
                    value={prizeIssueType}
                    onChange={(e) => setPrizeIssueType(e.target.value)}
                    className="py-2 text-sm"
                  />
                </div>
              </>
            )}

            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">Turning point</Label>
              <Textarea
                placeholder="Key moment that flipped the game"
                value={turningPoint}
                onChange={(e) => setTurningPoint(e.target.value)}
                rows={2}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">Key decision</Label>
              <Textarea
                placeholder="Most impactful decision"
                value={keyDecision}
                onChange={(e) => setKeyDecision(e.target.value)}
                rows={2}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label className="text-xs">Dead card</Label>
                <Input
                  placeholder="Card name"
                  value={deadCard}
                  onChange={(e) => setDeadCard(e.target.value)}
                  className="py-2 text-sm"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label className="text-xs">Standout card</Label>
                <Input
                  placeholder="Card name"
                  value={standoutCard}
                  onChange={(e) => setStandoutCard(e.target.value)}
                  className="py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label className="text-xs">Notes</Label>
              <Textarea
                placeholder="Any additional notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
              />
            </div>
          </div>
        )}
      </main>

      <footer className="px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t flex gap-2">
        <button
          type="button"
          className="flex-1 border border-border bg-card text-foreground/70 rounded-xl py-[15px] text-sm font-medium cursor-pointer hover:bg-muted/50 transition-colors"
          onClick={() => navigate(exitTo)}
        >
          Cancel
        </button>
        <button
          type="button"
          className="flex-1 rounded-xl py-[15px] text-sm font-semibold cursor-pointer transition-colors"
          style={{ background: '#1A1814', color: '#ffffff' }}
          onClick={handleSave}
        >
          Save
        </button>
      </footer>
    </div>
  )
}
