import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Textarea } from '@/components/ui/textarea'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { useActiveSession } from '@/store/useActiveSession'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { useArchetypes } from '@/hooks/useArchetypes'
import { createSeries, SeriesValidationError, type NewGame } from '@/db/seriesRepo'
import { endTakesOverride, gamesDecideMatch } from '@/utils/series'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { OpponentDeckField } from '@/components/OpponentDeckField'
import { SeriesEndField, type ChosenEnd } from '@/components/SeriesEndField'
import { PlanPicker } from '@/components/testing/PlanPicker'
import { resolvePlanChoice, type PlanChoice } from '@/components/testing/planChoice'
import { getPtcgLiveUsername } from '@/services/ptcgLive'
import {
  parseGameLog, splitGameLogs, unseenFromDeck, suggestArchetype, type ParsedGameLog,
} from '@/utils/ptcgLiveLog'
import { PRIMARY_CAUSES } from '@/constants/enums'
import type { BrickLevel, MatchResult, SeriesEnd, SetupQuality } from '@/types'

const T = {
  surface: '#FFFFFF',
  bg2: '#EFEBE3',
  ink: '#1A1814',
  ink2: '#5A554C',
  ink3: '#8C857A',
  ink4: '#B8B0A2',
  win: '#2F7D5C',
  loss: '#C2553B',
  tie: '#C99A4A',
  warn: '#C99A4A',
  hairline: 'rgba(20,18,14,0.08)',
  shadow1: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)',
  mono: "'JetBrains Mono', monospace",
}

type GameInput = { setupQuality: SetupQuality | null; brickLevel: BrickLevel | null }

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', gap: 12, padding: '5px 0', fontSize: 13 }}>
      <span style={{ width: 130, color: T.ink3, flexShrink: 0 }}>{label}</span>
      <span style={{ color: T.ink, minWidth: 0 }}>{children}</span>
    </div>
  )
}

function resultTone(r: MatchResult | null) {
  return r === 'win' ? T.win : r === 'loss' ? T.loss : r === 'tie' ? T.tie : T.ink3
}

const TOUCH_MIN = 44

function BackHeader({ onBack }: { onBack: () => void }) {
  return (
    <header style={{ position: 'sticky', top: 0, zIndex: 10, background: '#FAF8F3', padding: '10px 16px 12px', display: 'flex', alignItems: 'center', gap: 12, borderBottom: `1px solid ${T.hairline}` }}>
      <button
        type="button"
        aria-label="Back"
        onClick={onBack}
        style={{ width: 40, height: 40, minHeight: 40, borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', background: T.surface, border: `1px solid ${T.hairline}`, color: T.ink2, cursor: 'pointer', flexShrink: 0 }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="m15 18-6-6 6-6" /></svg>
      </button>
      <h1 style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em', color: T.ink, margin: 0 }}>Import PTCG Live log</h1>
    </header>
  )
}

function GuardScreen({ isDesktop, message, action, onAction, onBack }: {
  isDesktop: boolean
  message: string
  action: string
  onAction: () => void
  onBack: () => void
}) {
  return (
    <div>
      {!isDesktop && <BackHeader onBack={onBack} />}
      <div data-testid="import-log-guard" style={isDesktop ? { padding: '32px', maxWidth: 640 } : { padding: 16 }}>
        {isDesktop && (
          <h1 style={{ fontSize: 24, fontWeight: 600, color: T.ink, marginBottom: 8 }}>Import PTCG Live log</h1>
        )}
        <p style={{ fontSize: 14, color: T.ink2, marginBottom: 16 }}>{message}</p>
        <button
          type="button"
          onClick={onAction}
          style={{ padding: '11px 18px', minHeight: isDesktop ? undefined : TOUCH_MIN, background: T.ink, color: '#fff', border: 'none', borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
        >
          {action}
        </button>
      </div>
    </div>
  )
}

export default function ImportLog() {
  const navigate = useNavigate()
  const isDesktop = useIsDesktop()
  const { activeSession, activeDeck, activeVersion } = useActiveSession()
  const { archetypes } = useArchetypes()

  const username = getPtcgLiveUsername()
  const [text, setText] = useState('')
  const [inputs, setInputs] = useState<Record<number, GameInput>>({})
  const [opponentDeck, setOpponentDeck] = useState('')
  const [opponentArchetypeId, setOpponentArchetypeId] = useState<string | undefined>(undefined)
  const [opponentTouched, setOpponentTouched] = useState(false)
  const [primaryCause, setPrimaryCause] = useState('')
  const [avoidableLoss, setAvoidableLoss] = useState<boolean | null>(null)
  const [roundNumber, setRoundNumber] = useState('')
  const [endChoice, setEndChoice] = useState<ChosenEnd | null>(null)
  const [override, setOverride] = useState<MatchResult | null>(null)
  const [saving, setSaving] = useState(false)
  const [planChoice, setPlanChoice] = useState<PlanChoice>(undefined)

  const games: ParsedGameLog[] = useMemo(() => {
    if (!text.trim() || !username) return []
    return splitGameLogs(text).map(chunk => parseGameLog(chunk, username))
  }, [text, username])

  const deckCards = activeVersion?.deckCards ?? []
  const unseenPerGame = useMemo(
    () => games.map(g => (deckCards.length ? unseenFromDeck(g.myCardsSeen, deckCards) : [])),
    [games, deckCards],
  )

  // The opponent is the same across the games of a series, so suggest once.
  const suggestion = useMemo(() => {
    const allPokemon = games.flatMap(g => g.opponentPokemon)
    return suggestArchetype(allPokemon, archetypes)
  }, [games, archetypes])

  const effectiveOpponentName = opponentTouched ? opponentDeck : (opponentDeck || suggestion?.name || '')
  const effectiveArchetypeId = opponentTouched ? opponentArchetypeId : (opponentArchetypeId ?? suggestion?.id)

  const wins = games.filter(g => g.result === 'win').length
  const losses = games.filter(g => g.result === 'loss').length
  // Several logs pasted together are one best of three (spec 12.4).
  const bestOf: 1 | 3 = games.length > 1 ? 3 : activeSession?.bestOf ?? 1
  const results = games.map(g => g.result).filter((r): r is MatchResult => r !== null)
  const end: SeriesEnd | null = gamesDecideMatch(bestOf, results) ? 'decided' : endChoice
  const gamesResult: MatchResult = wins > losses ? 'win' : losses > wins ? 'loss' : 'tie'
  const seriesResult: MatchResult = endTakesOverride(end) && override ? override : gamesResult
  const needsCause = games.length > 0 && seriesResult !== 'win' && end !== 'intentional_draw'

  function setGameInput(i: number, patch: Partial<GameInput>) {
    setInputs(prev => {
      const current: GameInput = prev[i] ?? { setupQuality: null, brickLevel: null }
      return { ...prev, [i]: { ...current, ...patch } }
    })
  }

  async function handleSave() {
    if (!activeSession || !activeDeck || !activeVersion) {
      toast.error('Start a session first'); return
    }
    if (games.length === 0) { toast.error('Paste a game log first'); return }
    if (games.some(g => !g.result)) { toast.error('A game has no result in its log — log it manually'); return }
    if (!effectiveOpponentName.trim()) { toast.error('Set the opponent deck'); return }
    if (games.some((_, i) => !inputs[i]?.setupQuality || !inputs[i]?.brickLevel)) {
      toast.error('Fill setup quality and brick level for every game'); return
    }
    if (!end) { toast.error('Choose how the match ended'); return }
    if (endTakesOverride(end) && !override) { toast.error('Choose the match result'); return }
    if (needsCause && (!primaryCause || avoidableLoss === null)) {
      toast.error('Fill in primary cause and avoidable loss'); return
    }

    const context = {
      opponentDeck: effectiveOpponentName.trim(),
      opponentArchetypeId: effectiveArchetypeId,
      opponentDeckConfidence: 'certain' as const,
      primaryCause: needsCause ? primaryCause : '',
      avoidableLoss: needsCause ? (avoidableLoss ?? false) : undefined,
      roundNumber: roundNumber ? parseInt(roundNumber) : undefined,
      format: 'standard' as const,
    }
    const newGames = games.map((g, i): NewGame => {
      const unseen = unseenPerGame[i]
      return {
        ...context,
        result: g.result!,
        firstOrSecond: g.firstOrSecond ?? 'first',
        setupQuality: inputs[i]!.setupQuality!,
        brickLevel: inputs[i]!.brickLevel!,
        gameLog: g.raw,
        turnCount: g.turnCount,
        prizesTaken: g.prizesTaken.me,
        opponentPrizesTaken: g.prizesTaken.opponent,
        openingHand: g.openingHand.join(', ') || undefined,
        prizedCardsRevealed: g.prizeCardsRevealed.join(', ') || undefined,
        unseenCards: unseen.map(c => `${c.quantity}x ${c.name}`).join(', ') || undefined,
      }
    })

    setSaving(true)
    try {
      await createSeries({
        session: activeSession,
        deck: activeDeck,
        version: activeVersion,
        context,
        bestOf,
        end,
        resultOverride: endTakesOverride(end) ? override ?? undefined : undefined,
        assessmentScope: 'game',
        games: newGames,
        testingPlanId: await resolvePlanChoice(planChoice, activeSession, bestOf),
      })
      toast.success(games.length > 1 ? `Match imported (${games.length} games)` : 'Match imported')
      navigate('/history')
    } catch (e) {
      if (e instanceof SeriesValidationError) { toast.error(e.message); return }
      throw e
    } finally {
      setSaving(false)
    }
  }

  // ── Guards ───────────────────────────────────────────────────────────────────

  if (!username) {
    return (
      <GuardScreen
        isDesktop={isDesktop}
        message="Set your PTCG Live username first — it is how the parser knows which side of the log is you."
        action="Go to Settings"
        onAction={() => navigate('/settings')}
        onBack={() => navigate(-1)}
      />
    )
  }

  if (!activeSession) {
    return (
      <GuardScreen
        isDesktop={isDesktop}
        message="Start a session first so the import knows which deck and event these games belong to."
        action="New session"
        onAction={() => navigate('/create-session')}
        onBack={() => navigate(-1)}
      />
    )
  }

  // ── Page ─────────────────────────────────────────────────────────────────────

  return (
    <div data-testid="import-log-page" style={isDesktop ? { padding: '24px 32px 60px', maxWidth: 780 } : { padding: '0 0 60px' }}>
      {!isDesktop && <BackHeader onBack={() => navigate(-1)} />}
      <div data-testid="import-log-body" style={isDesktop ? undefined : { padding: '16px 16px 0' }}>
      <div style={{ fontSize: 13, color: T.ink3 }}>
        {activeDeck?.name} {activeVersion?.versionLabel} · playing as {username}
      </div>
      {isDesktop && (
        <h1 style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.025em', margin: '4px 0 20px', color: T.ink }}>
          Import PTCG Live log
        </h1>
      )}

      <div style={{ background: T.surface, borderRadius: 16, boxShadow: T.shadow1, padding: isDesktop ? 20 : 14, display: 'flex', flexDirection: 'column', gap: 14, marginTop: isDesktop ? 0 : 12 }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 600, color: T.ink, marginBottom: 8 }}>Paste the log</div>
          <Textarea
            placeholder="Paste one game log, or all the logs of a best-of-three at once…"
            value={text}
            onChange={(e) => { setText(e.target.value); setInputs({}); setEndChoice(null); setOverride(null) }}
            rows={8}
            style={{ fontFamily: T.mono, fontSize: 12 }}
          />
          <p style={{ fontSize: 12, color: T.ink3, marginTop: 6 }}>
            In PTCG Live, open the match and copy the log. Games pasted together as “Log 1 / Log 2 / Log 3” are saved as one match.
          </p>
        </div>

        {games.length > 0 && (
          <>
            <div style={{ height: 1, background: T.hairline }} />

            {/* Opponent — shared across the games of a series */}
            <div>
              <div style={{ fontSize: 14, fontWeight: 600, color: T.ink, marginBottom: 8 }}>Opponent's deck</div>
              {suggestion && !opponentTouched && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, fontSize: 13, color: T.ink2 }}>
                  <ArchetypeSprite icons={suggestion.icons} name={suggestion.name} size={22} />
                  <span>Detected <strong style={{ color: T.ink }}>{suggestion.name}</strong> from their Pokémon</span>
                </div>
              )}
              <OpponentDeckField
                value={effectiveOpponentName}
                archetypeId={effectiveArchetypeId}
                onChange={(v, id) => { setOpponentTouched(true); setOpponentDeck(v); setOpponentArchetypeId(id) }}
                historyOpponents={[]}
              />
              <p style={{ fontSize: 12, color: T.ink3, marginTop: 6 }}>
                Their Pokémon: {games.flatMap(g => g.opponentPokemon).filter((v, i, a) => a.indexOf(v) === i).join(', ') || '—'}
              </p>
            </div>

            {/* The pasted games decide BO1 or BO3, so the plans offered follow them. */}
            <PlanPicker session={activeSession} bestOf={bestOf} value={planChoice} onChange={setPlanChoice} />

            <div style={{ height: 1, background: T.hairline }} />
          </>
        )}

        {games.map((g, i) => {
          const unseen = unseenPerGame[i]
          const critical = unseen.filter(c => c.isCritical)
          const input = inputs[i] ?? { setupQuality: null, brickLevel: null }
          return (
            <div key={i} style={{ background: '#FAF8F3', borderRadius: 12, padding: isDesktop ? 16 : 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <span style={{ fontFamily: T.mono, fontSize: 11, fontWeight: 700, color: T.ink3, letterSpacing: '0.1em' }}>
                  {games.length > 1 ? `GAME ${i + 1}` : 'GAME'}
                </span>
                <span style={{
                  fontFamily: T.mono, fontSize: 12, fontWeight: 700,
                  color: resultTone(g.result), background: resultTone(g.result) + '14',
                  borderRadius: 999, padding: '2px 10px',
                }}>
                  {g.result ? g.result.toUpperCase() : 'NO RESULT'}
                  {g.concededBy ? ` · ${g.concededBy === g.opponent ? 'they' : 'you'} conceded` : ''}
                </span>
              </div>

              <Row label="Coin flip">{g.firstOrSecond ? (g.firstOrSecond === 'first' ? 'You went first' : 'You went second') : '—'}</Row>
              <Row label="Turns">{g.turnCount}</Row>
              <Row label="Prizes">
                <span style={{ fontFamily: T.mono }}>{g.prizesTaken.me} – {g.prizesTaken.opponent}</span>
              </Row>
              <Row label="Opening hand">{g.openingHand.length ? `${g.openingHand.length} cards · ${g.openingHand.join(', ')}` : '—'}</Row>
              <Row label="Prizes you took">
                {g.prizeCardsRevealed.length ? g.prizeCardsRevealed.join(', ') : '— none revealed'}
              </Row>
              {deckCards.length > 0 && (
                <Row label="Never appeared">
                  {unseen.length === 0 ? 'every card showed up' : (
                    <span>
                      {unseen.slice(0, 8).map(c => `${c.quantity}x ${c.name}`).join(', ')}
                      {unseen.length > 8 ? ` +${unseen.length - 8} more` : ''}
                      {critical.length > 0 && (
                        <span style={{ display: 'block', color: T.warn, marginTop: 2 }}>
                          ⚠ {critical.length} marked critical: {critical.map(c => c.name).join(', ')}
                        </span>
                      )}
                    </span>
                  )}
                </Row>
              )}

              {g.warnings.length > 0 && (
                <div style={{ marginTop: 8, padding: '8px 10px', background: '#F4ECDB', borderRadius: 8, fontSize: 12, color: '#8A6A28' }}>
                  {g.warnings.map((w, k) => <div key={k}>· {w}</div>)}
                </div>
              )}

              {/* The two fields the log cannot know */}
              <div data-testid={`game-fields-${i}`} style={{ marginTop: 12, display: 'grid', gridTemplateColumns: isDesktop ? '1fr 1fr' : '1fr', gap: 14 }}>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: T.ink, marginBottom: 6 }}>Setup quality *</div>
                  <div style={{ display: 'flex', gap: 5 }}>
                    {[1, 2, 3, 4, 5].map(n => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setGameInput(i, { setupQuality: n as SetupQuality })}
                        style={{
                          flex: 1, padding: '9px 0', minHeight: isDesktop ? undefined : TOUCH_MIN, borderRadius: 8, cursor: 'pointer',
                          fontFamily: T.mono, fontSize: 13, fontWeight: 700,
                          background: input.setupQuality === n ? T.ink : '#FFFFFF',
                          color: input.setupQuality === n ? '#fff' : T.ink2,
                          border: `1px solid ${input.setupQuality === n ? T.ink : T.hairline}`,
                        }}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: T.ink, marginBottom: 6 }}>Brick level *</div>
                  <div data-testid={`brick-options-${i}`} style={{ display: 'grid', gridTemplateColumns: isDesktop ? 'repeat(4, 1fr)' : 'repeat(2, 1fr)', gap: 5 }}>
                    {(['none', 'mild', 'moderate', 'heavy'] as BrickLevel[]).map(b => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setGameInput(i, { brickLevel: b })}
                        style={{
                          padding: '9px 2px', minHeight: isDesktop ? undefined : TOUCH_MIN, borderRadius: 8, cursor: 'pointer', fontSize: isDesktop ? 11 : 13, fontWeight: 500,
                          background: input.brickLevel === b ? T.bg2 : '#FFFFFF',
                          color: input.brickLevel === b ? T.ink : T.ink2,
                          border: `1px solid ${input.brickLevel === b ? T.ink : T.hairline}`,
                          textTransform: 'capitalize',
                        }}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )
        })}

        {games.length > 0 && (
          <SeriesEndField
            bestOf={bestOf}
            games={results}
            value={endChoice}
            override={override}
            onChange={(next, nextOverride) => { setEndChoice(next); setOverride(nextOverride) }}
          />
        )}

        {needsCause && (
          <div style={{ display: 'grid', gridTemplateColumns: isDesktop ? '1fr 1fr' : '1fr', gap: 14 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 500, color: T.ink, marginBottom: 6 }}>Primary cause *</div>
              <Select value={primaryCause} onValueChange={setPrimaryCause}>
                <SelectTrigger className={isDesktop ? 'py-2 text-xs' : 'min-h-11 text-sm'}><SelectValue placeholder="Select…" /></SelectTrigger>
                <SelectContent>
                  {PRIMARY_CAUSES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 500, color: T.ink, marginBottom: 6 }}>Avoidable? *</div>
              <div style={{ display: 'flex', gap: 8 }}>
                {[{ label: 'YES', val: true }, { label: 'NO', val: false }].map(opt => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => setAvoidableLoss(opt.val)}
                    style={{
                      flex: 1, padding: '9px', minHeight: isDesktop ? undefined : TOUCH_MIN, borderRadius: 8, cursor: 'pointer',
                      fontFamily: T.mono, fontSize: 12, fontWeight: 600,
                      background: avoidableLoss === opt.val ? T.bg2 : '#FFFFFF',
                      color: avoidableLoss === opt.val ? T.ink : T.ink2,
                      border: `1px solid ${avoidableLoss === opt.val ? T.ink : T.hairline}`,
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <div
        data-testid="import-footer"
        style={{ display: 'flex', flexWrap: isDesktop ? 'nowrap' : 'wrap', gap: 10, marginTop: 18, justifyContent: 'flex-end', alignItems: 'center' }}
      >
        {games.length > 1 && (
          <span style={{ marginRight: 'auto', fontSize: 13, color: T.ink2, flexBasis: isDesktop ? undefined : '100%' }}>
            {games.length} games → one match, series {wins}–{losses}
          </span>
        )}
        <input
          type="number"
          min="1"
          placeholder="Round #"
          value={roundNumber}
          onChange={(e) => setRoundNumber(e.target.value)}
          style={{
            width: isDesktop ? 100 : undefined, flex: isDesktop ? undefined : '1 1 100%', minHeight: isDesktop ? undefined : TOUCH_MIN,
            padding: '11px 12px', borderRadius: 12, border: `1px solid ${T.hairline}`, fontSize: 14, fontFamily: 'inherit',
          }}
        />
        <button
          type="button"
          onClick={() => navigate(-1)}
          style={{ padding: '12px 20px', flex: isDesktop ? undefined : '1 1 0', minHeight: isDesktop ? undefined : TOUCH_MIN, borderRadius: 12, background: '#FFFFFF', color: T.ink2, border: `1px solid ${T.hairline}`, fontSize: 14, fontWeight: 500, cursor: 'pointer' }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={games.length === 0 || saving}
          style={{
            padding: '12px 22px', flex: isDesktop ? undefined : '2 1 0', minHeight: isDesktop ? undefined : TOUCH_MIN,
            borderRadius: 12, background: T.ink, color: '#fff', border: 'none',
            fontSize: 14, fontWeight: 600, cursor: games.length === 0 ? 'not-allowed' : 'pointer',
            opacity: games.length === 0 || saving ? 0.5 : 1,
          }}
        >
          {saving ? 'Saving…' : 'Review and save'}
        </button>
      </div>
      </div>
    </div>
  )
}
