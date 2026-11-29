import { useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Separator } from '@/components/ui/separator'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useDecks } from '@/hooks/useDecks'
import { useActiveSession } from '@/store/useActiveSession'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { useMatches } from '@/hooks/useMatches'
import { useSeriesRows } from '@/hooks/useSeriesRows'
import { ArchetypeSprite } from '@/components/ArchetypeSprite'
import { DeckArchetypeField } from '@/components/meta/DeckArchetypeField'
import { PokemonIconsInput } from '@/components/PokemonIconsInput'
import { HypothesisVerdict, VerdictLabel } from '@/components/HypothesisVerdict'
import { useTestingPlans } from '@/hooks/useTestingPlans'
import { resolveDeckListLocal } from '@/services/localResolver'
import { parseDeckList } from '@/utils/parseDeckList'
import { computeDeckAnalysis } from '@/utils/deckStats'
import { groupIntoSeries } from '@/utils/series'
import type { MatchSeries } from '@/utils/series'
import { matchRecord, matchWinRate, needsAttentionText, selfAssessments, tieRate } from '@/stats/matchStats'
import { CARD_ROLES } from '@/constants/enums'
import type { CardRole, Deck, DeckCard, DeckVersion, HypothesisVerdict as HypothesisVerdictValue, PlanStatus, TestingPlan } from '@/types'

// ─── Helpers ─────────────────────────────────────────────────────────────────

function nextVersionLabel(current: string, existingLabels: string[]): string {
  const m = current.match(/^(.*?)(\d+)$/)
  if (m) {
    const prefix = m[1]
    let n = parseInt(m[2], 10) + 1
    while (existingLabels.includes(`${prefix}${n}`)) n++
    return `${prefix}${n}`
  }
  const dated = `${current} (${new Date().toLocaleDateString('en-CA')})`
  return existingLabels.includes(dated) ? `${current} (copy)` : dated
}


// ─── Version stats panel ──────────────────────────────────────────────────────

const ROLE_LABEL: Record<string, string> = {
  starter: 'Starter', engine: 'Engine', attacker: 'Attacker', recovery: 'Recovery',
  gust: 'Gust', stadium: 'Stadium', draw_search: 'Draw/Search', pivot: 'Pivot',
  tech: 'Tech', finisher: 'Finisher', energy: 'Energy', other: 'Other',
}

function pct(n: number): string { return `${Math.round(n * 100)}%` }

function fragColor(idx: number): string {
  if (idx <= 25) return '#2F7D5C'
  if (idx <= 55) return '#C99A4A'
  return '#C2553B'
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function DeckVersionStats({ deckCards, series }: { deckCards: DeckCard[]; series: MatchSeries[] }) {
  const a = computeDeckAnalysis(deckCards)

  if (!a.hasRoles && series.length === 0) return null

  // Win rate counts matches; setup and brick are self-assessments, each answer counted once.
  const record = matchRecord(series)
  const estimate = matchWinRate(record)
  const ties = tieRate(record)
  const assessments = selfAssessments(series)
  const bricks = assessments.filter(m => m.brickLevel === 'heavy' || m.brickLevel === 'moderate').length
  const avgSetup = assessments.length > 0
    ? assessments.reduce((s, m) => s + (m.setupQuality ?? 0), 0) / assessments.length
    : null
  const assessmentUnit = assessments.every(m => m.unit === 'series')
    ? 'series'
    : assessments.every(m => m.unit === 'game') ? 'games' : 'answers'
  const notFinished = record.notFinalized > 0
    ? `${plural(record.notFinalized, 'match', 'matches')} not finished, excluded`
    : ''
  const attention = needsAttentionText(record)

  return (
    <details style={{ marginTop: 8 }}>
      <summary style={{ fontSize: 12, color: '#5A554C', cursor: 'pointer', userSelect: 'none' }}>
        Deck stats {record.n > 0 ? `· ${plural(record.n, 'match', 'matches')}` : ''}
      </summary>
      <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 10 }}>

        {/* Phase 4: Observed performance */}
        <div style={{ background: '#FAF8F3', borderRadius: 8, padding: '10px 12px', display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 12, color: '#8C857A', marginBottom: 2 }}>Win rate</div>
            {estimate === null ? (
              <div style={{ fontSize: 12, color: '#8C857A' }}>No data</div>
            ) : (
              <>
                <div style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 14, fontWeight: 700, color: estimate.rate >= 0.5 ? '#2F7D5C' : '#C2553B' }}>
                  {`${Math.round(estimate.rate * 100)}%`}
                </div>
                <div style={{ fontSize: 12, color: '#8C857A', fontFamily: "'JetBrains Mono',monospace" }}>
                  {record.wins}–{record.losses}{record.ties > 0 ? `–${record.ties}` : ''}
                </div>
                <div style={{ fontSize: 12, color: '#8C857A' }}>{plural(record.n, 'match', 'matches')}</div>
                {ties !== null && record.ties > 0 && (
                  <div style={{ fontSize: 12, color: '#8C857A' }}>{`${Math.round(ties * 100)}% ties`}</div>
                )}
              </>
            )}
          </div>
          {avgSetup !== null && (
            <div>
              <div style={{ fontSize: 12, color: '#8C857A', marginBottom: 2 }}>Avg setup</div>
              <div style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 14, fontWeight: 700, color: '#1A1814' }}>{avgSetup.toFixed(1)} / 5</div>
              <div style={{ fontSize: 12, color: '#8C857A' }}>over {assessments.length} {assessmentUnit}</div>
            </div>
          )}
          {bricks > 0 && (
            <div>
              <div style={{ fontSize: 12, color: '#8C857A', marginBottom: 2 }}>Brick rate</div>
              <div style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 14, fontWeight: 700, color: '#C2553B' }}>{Math.round((bricks / assessments.length) * 100)}%</div>
              <div style={{ fontSize: 12, color: '#8C857A' }}>{bricks} {assessmentUnit}</div>
            </div>
          )}
        </div>
        {notFinished && <div style={{ fontSize: 12, color: '#8C857A' }}>{notFinished}</div>}
        {attention && <div style={{ fontSize: 12, color: '#C2553B' }}>{attention}</div>}

        {/* Phase 3: Theoretical stats */}
        {a.hasRoles && (
          <>
            {/* Fragility + starter */}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 90, background: '#FAF8F3', borderRadius: 8, padding: '8px 10px' }}>
                <div style={{ fontSize: 10, color: '#8C857A', marginBottom: 4 }}>Fragility</div>
                <div style={{ height: 5, background: '#EFEBE3', borderRadius: 99, overflow: 'hidden', marginBottom: 4 }}>
                  <div style={{ height: '100%', width: `${a.fragilityIndex}%`, background: fragColor(a.fragilityIndex), borderRadius: 99 }} />
                </div>
                <div style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 600, color: fragColor(a.fragilityIndex) }}>{a.fragilityIndex} / 100</div>
              </div>
              {a.starterCopies > 0 && (
                <div style={{ flex: 1, minWidth: 90, background: '#FAF8F3', borderRadius: 8, padding: '8px 10px' }}>
                  <div style={{ fontSize: 10, color: '#8C857A', marginBottom: 2 }}>Starter ({a.starterCopies} copies)</div>
                  <div style={{ fontSize: 11, color: '#1A1814' }}>Open: <span style={{ fontFamily: "'JetBrains Mono',monospace", fontWeight: 700 }}>{pct(a.starterOpeningPct)}</span></div>
                  <div style={{ fontSize: 11, color: '#1A1814' }}>Prized: <span style={{ fontFamily: "'JetBrains Mono',monospace", fontWeight: 700, color: a.starterPrizePct > 0.15 ? '#C2553B' : '#8C857A' }}>{pct(a.starterPrizePct)}</span></div>
                </div>
              )}
            </div>

            {/* Role-based prize risk */}
            {a.roleStats.length > 0 && (
              <div>
                <div style={{ fontSize: 10, color: '#8C857A', marginBottom: 5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Prize risk by role</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                  {a.roleStats
                    .filter(r => r.role !== 'energy')
                    .sort((a, b) => b.prizePct - a.prizePct)
                    .map((r, i) => (
                      <div key={r.role} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', borderTop: i > 0 ? '1px solid rgba(20,18,14,0.05)' : 'none' }}>
                        <span style={{ fontSize: 11, color: '#5A554C', width: 80, flexShrink: 0 }}>{ROLE_LABEL[r.role] ?? r.role}</span>
                        <span style={{ fontSize: 10, color: '#8C857A', fontFamily: "'JetBrains Mono',monospace", width: 20 }}>{r.totalCopies}×</span>
                        <div style={{ flex: 1, height: 4, background: '#EFEBE3', borderRadius: 99, overflow: 'hidden' }}>
                          <div style={{ height: '100%', width: `${Math.round(r.prizePct * 100)}%`, background: r.prizePct > 0.25 ? '#C2553B' : r.prizePct > 0.12 ? '#C99A4A' : '#2F7D5C', borderRadius: 99 }} />
                        </div>
                        <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 600, color: r.prizePct > 0.25 ? '#C2553B' : r.prizePct > 0.12 ? '#C99A4A' : '#2F7D5C', width: 34, textAlign: 'right', flexShrink: 0 }}>{pct(r.prizePct)}</span>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {/* Critical cards */}
            {a.criticals.length > 0 && (
              <div>
                <div style={{ fontSize: 10, color: '#8C857A', marginBottom: 5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Critical cards ★</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                  {a.criticals.map((c, i) => (
                    <div key={c.name} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', borderTop: i > 0 ? '1px solid rgba(20,18,14,0.05)' : 'none' }}>
                      <span style={{ fontSize: 11, color: '#1A1814', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                      <span style={{ fontSize: 10, color: '#8C857A', fontFamily: "'JetBrains Mono',monospace", flexShrink: 0 }}>{c.copies}×</span>
                      <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 600, color: c.prizePct > 0.15 ? '#C2553B' : '#8C857A', flexShrink: 0 }}>prized {pct(c.prizePct)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </details>
  )
}

// ─── Touch targets (mobile) ───────────────────────────────────────────────────

const TOUCH_LINK: CSSProperties = { minHeight: 40, padding: '0 8px', display: 'inline-flex', alignItems: 'center', fontSize: 13, color: '#5A554C', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 500, fontFamily: 'inherit' }
const TOUCH_CONFIRM: CSSProperties = { minHeight: 40, padding: '0 14px', borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }

const PLAN_STATUS: Record<PlanStatus, string> = { active: 'Active', completed: 'Completed', archived: 'Archived' }

/**
 * A version's testing plans with their own verdicts, under the version verdict.
 * The two verdicts are independent (spec 13.2): this list only reads them.
 */
function VersionPlans({ version, plans }: { version: DeckVersion; plans: TestingPlan[] }) {
  if (plans.length === 0) return null
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ fontSize: 11, color: '#8C857A' }}>Testing plans</div>
      <ul aria-label={`Testing plans for ${version.versionLabel}`} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {plans.map(p => (
          <li key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
            <Link
              to={`/testing/${p.id}`}
              style={{ minHeight: 40, display: 'inline-flex', alignItems: 'center', flex: '1 1 auto', minWidth: 0, fontSize: 13, fontWeight: 500, color: '#1A1814', textDecoration: 'none', overflowWrap: 'anywhere' }}
            >
              {p.name}
            </Link>
            <span style={{ fontSize: 11, color: '#8C857A' }}>{PLAN_STATUS[p.status]}</span>
            <VerdictLabel verdict={p.verdict} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function CardRoleRow({
  card,
  meta,
  onRole,
  onToggleCritical,
}: {
  card: { quantity: number; name: string }
  meta: { role?: CardRole; isCritical?: boolean }
  onRole: (role: CardRole | undefined) => void
  onToggleCritical: () => void
}) {
  return (
    <div role="group" aria-label={card.name} className="flex flex-col gap-2 px-3 py-2">
      <div className="flex items-center gap-2">
        <span className="font-mono text-xs text-muted-foreground w-5 shrink-0">{card.quantity}×</span>
        <span className="flex-1 text-xs font-medium truncate">{card.name}</span>
      </div>
      <div className="flex items-center gap-2">
        <select
          aria-label={`Role for ${card.name}`}
          value={meta.role ?? ''}
          onChange={(e) => onRole(e.target.value ? (e.target.value as CardRole) : undefined)}
          className="flex-1 min-w-0 text-sm rounded border border-border bg-background px-2"
          style={{ minHeight: 40 }}
        >
          <option value="">No role</option>
          {CARD_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <button
          type="button"
          aria-pressed={!!meta.isCritical}
          onClick={onToggleCritical}
          style={{
            minHeight: 40, padding: '0 12px', display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0,
            fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', borderRadius: 8,
            color: meta.isCritical ? '#8A6420' : '#5A554C',
            background: meta.isCritical ? '#F4ECDB' : 'transparent',
            border: meta.isCritical ? '1px solid #C99A4A' : '1px solid rgba(20,18,14,0.12)',
          }}
        >
          <span aria-hidden style={{ color: '#C99A4A' }}>{meta.isCritical ? '★' : '☆'}</span>Critical
        </button>
      </div>
    </div>
  )
}

// ─── Deck row ─────────────────────────────────────────────────────────────────

function DeckRow({
  deck,
  versions,
  onNewVersion,
  onEditVersion,
  onViewImages: _onViewImages,
  onDeleteDeck,
  onSetVerdict,
  versionSeriesMap,
  versionPlans,
}: {
  deck: Deck
  versions: ReturnType<typeof useDecks>['versions']
  onNewVersion: (deckId: string) => void
  onEditVersion: (deckId: string, version: DeckVersion) => void
  onViewImages: (versionId: string) => void
  onDeleteDeck: (deckId: string) => void
  onSetVerdict: (versionId: string, verdict: HypothesisVerdictValue | undefined) => void
  versionSeriesMap: Record<string, MatchSeries[]>
  versionPlans: Record<string, TestingPlan[]>
}) {
  const [open, setOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const navigate = useNavigate()
  const deckVersions = versions.filter((v) => v.deckId === deck.id)

  return (
    <div style={{ background: '#FFFFFF', borderRadius: 14, boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)', overflow: 'hidden' }}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '14px 14px', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}
      >
        {deck.pokemon && deck.pokemon.length > 0 && <ArchetypeSprite icons={deck.pokemon} name={deck.name} size={30} />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 600, color: '#1A1814', letterSpacing: '-0.015em' }}>{deck.name}</div>
          <div style={{ fontSize: 12, color: '#8C857A', marginTop: 2 }}>{deck.archetype} · {deckVersions.length} version{deckVersions.length !== 1 ? 's' : ''}</div>
        </div>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8C857A" strokeWidth="2.4" strokeLinecap="round" style={{ transform: open ? 'rotate(90deg)' : 'rotate(0deg)', transition: 'transform .18s' }}>
          <path d="m9 6 6 6-6 6"/>
        </svg>
      </button>

      {open && (
        <div style={{ padding: '0 12px 12px' }}>
          <DeckArchetypeField kind="deck" deck={deck} />
          {deckVersions.map((v) => {
            const cardCount = v.deckCards?.reduce((s, c) => s + c.quantity, 0) ?? 0
            return (
              <div key={v.id} style={{ padding: '10px 0', borderTop: '1px solid rgba(20,18,14,0.05)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ padding: '2px 8px', borderRadius: 999, border: '1px solid rgba(20,18,14,0.08)', color: '#5A554C', fontSize: 11, fontWeight: 600 }}>{v.versionLabel}</span>
                  {cardCount > 0 && (
                    <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, color: cardCount === 60 ? '#2F7D5C' : '#C99A4A', background: cardCount === 60 ? '#E5F0E9' : '#F4ECDB', padding: '2px 7px', borderRadius: 999, fontWeight: 600 }}>{cardCount}</span>
                  )}
                  <div style={{ flex: 1 }}/>
                  {(v.deckCards?.length ?? 0) > 0 && (
                    <button type="button" onClick={() => navigate(`/deck-view/${v.id}`)} style={TOUCH_LINK}>Images →</button>
                  )}
                  <button type="button" onClick={() => onEditVersion(deck.id, v)} style={TOUCH_LINK}>Edit →</button>
                </div>
                <DeckArchetypeField kind="version" version={v} deck={deck} />
                {v.hypothesis && (
                  <HypothesisVerdict
                    hypothesis={v.hypothesis}
                    verdict={v.hypothesisVerdict}
                    onChange={(verdict) => onSetVerdict(v.id, verdict)}
                    size="touch"
                  />
                )}
                <VersionPlans version={v} plans={versionPlans[v.id] ?? []} />
                {v.intendedMeta && <div style={{ fontSize: 11, color: '#8C857A', marginTop: 4 }}>Meta: {v.intendedMeta}</div>}
                {v.deckCards && v.deckCards.length > 0 && (
                  <details style={{ marginTop: 6 }}>
                    <summary style={{ fontSize: 12, color: '#5A554C', cursor: 'pointer' }}>View decklist ({cardCount} cards)</summary>
                    <pre style={{ fontSize: 11, marginTop: 6, padding: '8px 10px', background: '#FAF8F3', borderRadius: 8, overflow: 'auto', maxHeight: 180, whiteSpace: 'pre-wrap', lineHeight: 1.6, fontFamily: "'JetBrains Mono',monospace" }}>
                      {v.deckCards.map(dc => `${dc.quantity} ${dc.name} ${dc.setCode.toUpperCase()} ${dc.cardNumber}`).join('\n')}
                    </pre>
                  </details>
                )}
                {v.cardList && !v.deckCards?.length && (
                  <details style={{ marginTop: 6 }}>
                    <summary style={{ fontSize: 12, color: '#5A554C', cursor: 'pointer' }}>View pasted list</summary>
                    <pre style={{ fontSize: 11, marginTop: 6, padding: '8px 10px', background: '#FAF8F3', borderRadius: 8, overflow: 'auto', maxHeight: 180, whiteSpace: 'pre-wrap', fontFamily: "'JetBrains Mono',monospace" }}>{v.cardList}</pre>
                  </details>
                )}
                {v.deckCards && v.deckCards.length > 0 && (
                  <DeckVersionStats
                    deckCards={v.deckCards}
                    series={versionSeriesMap[v.id] ?? []}
                  />
                )}
              </div>
            )
          })}
          {deckVersions.length === 0 && <p style={{ fontSize: 12, color: '#8C857A', padding: '8px 0' }}>No versions yet</p>}
          <button type="button" onClick={() => onNewVersion(deck.id)} style={{ width: '100%', minHeight: 40, marginTop: 10, padding: '9px 12px', background: 'transparent', border: '1px dashed rgba(20,18,14,0.08)', borderRadius: 10, color: '#5A554C', fontFamily: 'inherit', fontSize: 12, fontWeight: 500, cursor: 'pointer' }}>
            + New version
          </button>
          {confirmDelete ? (
            <div style={{ marginTop: 10, padding: '10px 12px', background: '#FFF5F3', border: '1px solid rgba(194,85,59,0.18)', borderRadius: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span style={{ fontSize: 12, color: '#C2553B' }}>Delete "{deck.name}" and its versions? Logged matches are kept.</span>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" onClick={() => setConfirmDelete(false)} style={{ ...TOUCH_CONFIRM, flex: 1, color: '#5A554C', background: '#FFFFFF', border: '1px solid rgba(20,18,14,0.12)' }}>Cancel</button>
                <button type="button" onClick={() => onDeleteDeck(deck.id)} style={{ ...TOUCH_CONFIRM, flex: 1, color: '#FFFFFF', background: '#C2553B', border: '1px solid #C2553B' }}>Delete</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} style={{ ...TOUCH_LINK, marginTop: 8, color: '#C2553B', opacity: 0.75 }}>
              Delete deck
            </button>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Desktop Deck row ─────────────────────────────────────────────────────────

function DesktopDeckRow({
  deck,
  versions,
  onNewVersion,
  onEditVersion,
  onViewImages: _onViewImages,
  currentVersionLabel,
  onDeleteDeck,
  onSetVerdict,
  versionSeriesMap,
  versionPlans,
}: {
  deck: Deck
  versions: ReturnType<typeof useDecks>['versions']
  onNewVersion: (deckId: string) => void
  onEditVersion: (deckId: string, version: DeckVersion) => void
  onViewImages: (versionId: string) => void
  currentVersionLabel: string | undefined
  onDeleteDeck: (deckId: string) => void
  onSetVerdict: (versionId: string, verdict: HypothesisVerdictValue | undefined) => void
  versionSeriesMap: Record<string, MatchSeries[]>
  versionPlans: Record<string, TestingPlan[]>
}) {
  const [open, setOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const navigate = useNavigate()
  const deckVersions = versions.filter((v) => v.deckId === deck.id)

  return (
    <div style={{ background: '#FFFFFF', borderRadius: 14, boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 0 0 1px rgba(20,18,14,0.04)', overflow: 'hidden' }}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '16px 20px', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}
      >
        {deck.pokemon && deck.pokemon.length > 0 && <ArchetypeSprite icons={deck.pokemon} name={deck.name} size={32} />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 17, fontWeight: 600, color: '#1A1814', letterSpacing: '-0.015em' }}>{deck.name}</div>
          <div style={{ fontSize: 12, color: '#8C857A', marginTop: 2 }}>{deck.archetype} · {deckVersions.length} version{deckVersions.length !== 1 ? 's' : ''}</div>
        </div>
        {currentVersionLabel && (
          <span style={{ padding: '2px 8px', borderRadius: 999, border: '1px solid rgba(20,18,14,0.08)', color: '#5A554C', fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' }}>
            Current: {currentVersionLabel}
          </span>
        )}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8C857A" strokeWidth="2.4" strokeLinecap="round" style={{ transform: open ? 'rotate(90deg)' : 'rotate(0deg)', transition: 'transform .18s' }}>
          <path d="m9 6 6 6-6 6"/>
        </svg>
      </button>

      {open && (
        <div style={{ padding: '0 20px 16px' }}>
          <DeckArchetypeField kind="deck" deck={deck} />
          {deckVersions.map((v) => {
            const cardCount = v.deckCards?.reduce((s, c) => s + c.quantity, 0) ?? 0
            const isCurrent = v.versionLabel === currentVersionLabel
            return (
              <div key={v.id} style={{ padding: '12px 0', borderTop: '1px solid rgba(20,18,14,0.05)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{
                    padding: '2px 9px', borderRadius: 999, fontSize: 11, fontWeight: 600,
                    border: isCurrent ? '1px solid #1A1814' : '1px solid rgba(20,18,14,0.08)',
                    color: isCurrent ? '#fff' : '#5A554C',
                    background: isCurrent ? '#1A1814' : 'transparent',
                  }}>{v.versionLabel}</span>
                  {isCurrent && (
                    <span style={{ padding: '2px 7px', borderRadius: 999, fontSize: 11, fontWeight: 600, color: '#2F7D5C', background: '#E5F0E9' }}>Current</span>
                  )}
                  {cardCount > 0 && (
                    <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, color: cardCount === 60 ? '#2F7D5C' : '#C99A4A', background: cardCount === 60 ? '#E5F0E9' : '#F4ECDB', padding: '2px 7px', borderRadius: 999, fontWeight: 600 }}>{cardCount}</span>
                  )}
                  <div style={{ flex: 1 }}/>
                  {(v.deckCards?.length ?? 0) > 0 && (
                    <button type="button" onClick={() => navigate(`/deck-view/${v.id}`)} style={{ fontSize: 13, color: '#5A554C', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 500, padding: 0 }}>Images →</button>
                  )}
                  <button type="button" onClick={() => onEditVersion(deck.id, v)} style={{ fontSize: 13, color: '#5A554C', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 500, padding: 0 }}>Edit →</button>
                </div>
                <DeckArchetypeField kind="version" version={v} deck={deck} />
                {v.hypothesis && (
                  <HypothesisVerdict
                    hypothesis={v.hypothesis}
                    verdict={v.hypothesisVerdict}
                    onChange={(verdict) => onSetVerdict(v.id, verdict)}
                  />
                )}
                <VersionPlans version={v} plans={versionPlans[v.id] ?? []} />
                {v.intendedMeta && <div style={{ fontSize: 12, color: '#8C857A', marginTop: 4 }}>Meta: {v.intendedMeta}</div>}
                {v.deckCards && v.deckCards.length > 0 && (
                  <details style={{ marginTop: 8 }}>
                    <summary style={{ fontSize: 13, color: '#5A554C', cursor: 'pointer' }}>View decklist ({cardCount} cards)</summary>
                    <pre style={{ fontSize: 11, marginTop: 6, padding: '8px 10px', background: '#FAF8F3', borderRadius: 8, overflow: 'auto', maxHeight: 200, whiteSpace: 'pre-wrap', lineHeight: 1.6, fontFamily: "'JetBrains Mono',monospace" }}>
                      {v.deckCards.map(dc => `${dc.quantity} ${dc.name} ${dc.setCode.toUpperCase()} ${dc.cardNumber}`).join('\n')}
                    </pre>
                  </details>
                )}
                {v.cardList && !v.deckCards?.length && (
                  <details style={{ marginTop: 8 }}>
                    <summary style={{ fontSize: 13, color: '#5A554C', cursor: 'pointer' }}>View pasted list</summary>
                    <pre style={{ fontSize: 11, marginTop: 6, padding: '8px 10px', background: '#FAF8F3', borderRadius: 8, overflow: 'auto', maxHeight: 200, whiteSpace: 'pre-wrap', fontFamily: "'JetBrains Mono',monospace" }}>{v.cardList}</pre>
                  </details>
                )}
                {v.deckCards && v.deckCards.length > 0 && (
                  <DeckVersionStats
                    deckCards={v.deckCards}
                    series={versionSeriesMap[v.id] ?? []}
                  />
                )}
              </div>
            )
          })}
          {deckVersions.length === 0 && <p style={{ fontSize: 13, color: '#8C857A', padding: '8px 0' }}>No versions yet</p>}
          <button type="button" onClick={() => onNewVersion(deck.id)} style={{ width: '100%', marginTop: 10, padding: '10px 12px', background: 'transparent', border: '1px dashed rgba(20,18,14,0.12)', borderRadius: 10, color: '#5A554C', fontFamily: 'inherit', fontSize: 13, fontWeight: 500, cursor: 'pointer' }}>
            + New version
          </button>
          {confirmDelete ? (
            <div style={{ marginTop: 10, padding: '12px 14px', background: '#FFF5F3', border: '1px solid rgba(194,85,59,0.18)', borderRadius: 10, display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ flex: 1, fontSize: 13, color: '#C2553B' }}>Delete "{deck.name}" and its versions? Logged matches are kept.</span>
              <button type="button" onClick={() => setConfirmDelete(false)} style={{ fontSize: 13, color: '#8C857A', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 500, padding: 0 }}>Cancel</button>
              <button type="button" onClick={() => onDeleteDeck(deck.id)} style={{ fontSize: 13, color: '#C2553B', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600, padding: 0 }}>Delete</button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} style={{ marginTop: 8, fontSize: 12, color: '#C2553B', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 500, padding: 0, opacity: 0.75 }}>
              Delete deck
            </button>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function DeckVersions() {
  const navigate = useNavigate()
  const { decks, versions, loading: decksLoading, createDeck, createVersion, updateVersion, deleteDeck } = useDecks()
  const { matches: allMatches } = useMatches()
  const { activeSession } = useActiveSession()

  async function handleSetVerdict(versionId: string, verdict: HypothesisVerdictValue | undefined) {
    await updateVersion(versionId, { hypothesisVerdict: verdict })
    toast.success(verdict ? 'Verdict saved' : 'Verdict cleared')
  }

  async function handleDeleteDeck(deckId: string) {
    if (activeSession?.myDeckId === deckId) {
      toast.error('This deck is in the active session. End the session first.')
      return
    }
    await deleteDeck(deckId)
    toast.success('Deck deleted. Your logged matches were kept.')
  }

  // A version is identified by its id: two decks can both have a "v1.0.0".
  const seriesRows = useSeriesRows()
  // Without the rows a verified or abandoned series would briefly count as legacy.
  const loading = decksLoading || seriesRows === undefined
  const versionSeriesMap: Record<string, MatchSeries[]> = {}
  for (const s of groupIntoSeries(allMatches, seriesRows ?? [])) {
    const versionId = s.row?.myDeckVersionId ?? s.lead?.myDeckVersionId
    if (versionId) (versionSeriesMap[versionId] ??= []).push(s)
  }

  const { plans } = useTestingPlans()
  const versionPlans: Record<string, TestingPlan[]> = {}
  for (const p of plans) (versionPlans[p.deckVersionId] ??= []).push(p)

  const [showDeckDialog, setShowDeckDialog] = useState(false)
  const [showVersionDialog, setShowVersionDialog] = useState(false)
  const [targetDeckId, setTargetDeckId] = useState('')
  const [editFromLabel, setEditFromLabel] = useState<string | null>(null)

  const [deckName, setDeckName] = useState('')
  const [deckArchetype, setDeckArchetype] = useState('')
  const [deckPokemon, setDeckPokemon] = useState<string[]>([])

  const [versionLabel, setVersionLabel] = useState('')
  const [versionHypothesis, setVersionHypothesis] = useState('')
  const [versionMeta, setVersionMeta] = useState('')
  const [versionNotes, setVersionNotes] = useState('')
  const [importRaw, setImportRaw] = useState('')
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null)
  // The ref blocks a second tap in the same render; the state drives the disabled button.
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const busy = !!importProgress || saving
  const [roleMap, setRoleMap] = useState<Record<string, { role?: CardRole; isCritical?: boolean }>>({})

  function openNewDeck() {
    setDeckName('')
    setDeckArchetype('')
    setDeckPokemon([])
    setEditFromLabel(null)
    setVersionLabel('v1.0.0')
    setVersionHypothesis('')
    setVersionMeta('')
    setVersionNotes('')
    setImportRaw('')
    setImportProgress(null)
    setRoleMap({})
    setShowDeckDialog(true)
  }

  function openNewVersion(deckId: string) {
    setTargetDeckId(deckId)
    setEditFromLabel(null)
    setVersionLabel('')
    setVersionHypothesis('')
    setVersionMeta('')
    setVersionNotes('')
    setImportRaw('')
    setImportProgress(null)
    setRoleMap({})
    setShowVersionDialog(true)
  }

  function openEditVersion(deckId: string, v: DeckVersion) {
    const deckVersionLabels = versions
      .filter((vv) => vv.deckId === deckId)
      .map((vv) => vv.versionLabel)

    setTargetDeckId(deckId)
    setEditFromLabel(v.versionLabel)
    setVersionLabel(nextVersionLabel(v.versionLabel, deckVersionLabels))
    setVersionHypothesis(v.hypothesis ?? '')
    setVersionMeta(v.intendedMeta ?? '')
    setVersionNotes(v.notes ?? '')
    setImportRaw(v.cardList ?? '')
    setImportProgress(null)
    const initialRoles: Record<string, { role?: CardRole; isCritical?: boolean }> = {}
    v.deckCards?.forEach((dc) => {
      if (dc.role !== undefined || dc.isCritical !== undefined) {
        initialRoles[`${dc.setCode.toUpperCase()}|${dc.cardNumber}`] = { role: dc.role, isCritical: dc.isCritical }
      }
    })
    setRoleMap(initialRoles)
    setShowVersionDialog(true)
  }

  async function resolveImport(): Promise<DeckCard[]> {
    const parsed = parseDeckList(importRaw)
    if (!parsed.length) return []
    setImportProgress({ done: 0, total: parsed.length })
    try {
      const results = await resolveDeckListLocal(parsed, (done, total) =>
        setImportProgress({ done, total }),
      )
      const notFound = results.filter((r) => r.error === 'not_found').length
      if (notFound > 0) {
        toast.warning(`${notFound} card${notFound > 1 ? 's' : ''} not in local database`)
      }
      return results.map((r) => {
        const { role, isCritical } = roleMap[`${r.setCode.toUpperCase()}|${r.cardNumber}`] ?? {}
        return {
          pokewalletId: r.card!.id,
          name: r.card!.card_info.name,
          setCode: r.card!.card_info.set_code,
          setName: r.card!.card_info.set_name,
          setId: r.card!.card_info.set_id || undefined,
          cardNumber: r.card!.card_info.card_number,
          quantity: r.quantity,
          cardType: r.card!.card_info.card_type || undefined,
          role,
          isCritical,
        }
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'unknown error'
      toast.error(`Import failed: ${msg}`)
      return []
    } finally {
      setImportProgress(null)
    }
  }

  async function runSave(save: () => Promise<void>) {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      await save()
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  function handleSaveDeck() {
    return runSave(async () => {
      if (!deckName.trim()) { toast.error('Deck name required'); return }
      const resolvedCards = importRaw.trim() ? await resolveImport() : []
      const deck = await createDeck({
        name: deckName.trim(),
        archetype: deckArchetype.trim(),
        pokemon: deckPokemon.length > 0 ? deckPokemon : undefined,
      })
      await createVersion({
        deckId: deck.id,
        versionLabel: versionLabel.trim() || 'v1.0.0',
        deckCards: resolvedCards.length > 0 ? resolvedCards : undefined,
        cardList: importRaw.trim() || undefined,
        hypothesis: versionHypothesis.trim() || undefined,
        intendedMeta: versionMeta.trim() || undefined,
        notes: versionNotes.trim() || undefined,
      })
      setShowDeckDialog(false)
      toast.success('Deck created')
    })
  }

  function handleSaveVersion() {
    return runSave(async () => {
      const resolvedCards = importRaw.trim() ? await resolveImport() : []
      await createVersion({
        deckId: targetDeckId,
        versionLabel: versionLabel.trim() || 'v1.0.0',
        deckCards: resolvedCards.length > 0 ? resolvedCards : undefined,
        cardList: importRaw.trim() || undefined,
        hypothesis: versionHypothesis.trim() || undefined,
        intendedMeta: versionMeta.trim() || undefined,
        notes: versionNotes.trim() || undefined,
      })
      setShowVersionDialog(false)
      toast.success(editFromLabel ? 'Saved as new version' : 'Version saved')
    })
  }

  const parsedCards = importRaw.trim() ? parseDeckList(importRaw) : []
  const parsedTotal = parsedCards.reduce((s, c) => s + c.quantity, 0)

  const isDesktop = useIsDesktop()

  if (isDesktop) {
    return (
      <div style={{ padding: '24px 32px 80px' }}>
        {/* Header row */}
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 6 }}>
          <h1 style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.025em', margin: 0, color: '#1A1814' }}>Decks</h1>
          <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 14, color: '#8C857A' }}>{decks.length} decks</span>
          <button
            type="button"
            onClick={openNewDeck}
            style={{ marginLeft: 'auto', padding: '10px 16px', borderRadius: 12, background: '#1A1814', color: '#fff', border: 'none', fontSize: 14, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: 'inherit' }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M12 5v14M5 12h14"/>
            </svg>
            New deck
          </button>
        </div>

        {/* Subheading */}
        <p style={{ fontSize: 14, color: '#8C857A', marginBottom: 24, maxWidth: 540 }}>
          Each deck holds an append-only history of versions. Editing any version saves a new snapshot — your past lists stay intact for analysis.
        </p>

        {/* Accordion */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {loading && <p style={{ color: '#8C857A', fontSize: 14, padding: '16px 0' }}>Loading…</p>}

          {!loading && decks.length === 0 && (
            <div style={{ textAlign: 'center', padding: '48px 0', color: '#8C857A' }}>
              <p style={{ marginBottom: 4, fontSize: 14 }}>No decks yet</p>
              <p style={{ fontSize: 12 }}>Create your first deck to get started</p>
            </div>
          )}

          {!loading && decks.map((deck) => {
            const deckVersions = versions.filter((v) => v.deckId === deck.id)
            const currentVersion = deckVersions[deckVersions.length - 1]
            return (
              <DesktopDeckRow
                key={deck.id}
                deck={deck}
                versions={versions}
                onNewVersion={openNewVersion}
                onEditVersion={openEditVersion}
                onViewImages={(versionId) => navigate(`/deck-view/${versionId}`)}
                currentVersionLabel={currentVersion?.versionLabel}
                onDeleteDeck={handleDeleteDeck}
                onSetVerdict={handleSetVerdict}
                versionSeriesMap={versionSeriesMap}
                versionPlans={versionPlans}
              />
            )
          })}
        </div>

        {/* Dialogs — identical to mobile */}
        <Dialog open={showDeckDialog} onOpenChange={setShowDeckDialog}>
          <DialogContent className="max-h-[90vh] flex flex-col overflow-hidden">
            <DialogHeader>
              <DialogTitle className="text-lg font-semibold tracking-tight">New Deck</DialogTitle>
            </DialogHeader>
            <div className="flex-1 overflow-y-auto min-h-0 px-1">
              <div className="flex flex-col gap-4 pt-2 pr-1">
                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground mb-1.5">Deck name <span className="text-destructive">*</span></p>
                  <Input placeholder="Name" value={deckName} onChange={(e) => setDeckName(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground mb-1.5">Archetype <span className="text-xs text-muted-foreground">(optional)</span></p>
                  <Input placeholder="Archetype" value={deckArchetype} onChange={(e) => setDeckArchetype(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground mb-1.5">Pokémon <span className="text-xs text-muted-foreground">(for the sprite, optional)</span></p>
                  <PokemonIconsInput key={String(showDeckDialog)} value={deckPokemon} onChange={setDeckPokemon} />
                </div>

                <Separator />

                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground mb-1.5">Version label</p>
                  <Input placeholder="v1.0.0" value={versionLabel} onChange={(e) => setVersionLabel(e.target.value)} />
                </div>

                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground mb-1.5">Hypothesis <span className="text-xs text-muted-foreground">(optional)</span></p>
                  <Input placeholder="What are you testing?" value={versionHypothesis} onChange={(e) => setVersionHypothesis(e.target.value)} />
                </div>

                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground mb-1.5">Intended meta <span className="text-xs text-muted-foreground">(optional)</span></p>
                  <Input placeholder="e.g. Miraidon, Charizard" value={versionMeta} onChange={(e) => setVersionMeta(e.target.value)} />
                </div>

                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium text-muted-foreground">Decklist</p>
                    {parsedTotal > 0 && (
                      <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 700, color: parsedTotal === 60 ? '#2F7D5C' : '#C99A4A', background: parsedTotal === 60 ? '#E5F0E9' : '#F4ECDB', borderRadius: 999, padding: '2px 8px' }}>{parsedTotal} / 60</span>
                    )}
                  </div>
                  <Textarea
                    placeholder="Paste a PTCG Live or Limitless deck export here"
                    value={importRaw}
                    onChange={(e) => { setImportRaw(e.target.value) }}
                    rows={8}
                    className="font-mono text-xs resize-none"
                  />
                </div>

                {parsedCards.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <p className="text-sm font-medium text-muted-foreground">Card roles <span className="text-xs text-muted-foreground">(optional)</span></p>
                    <div className="rounded-lg border border-border divide-y divide-border">
                      {parsedCards.map((c) => {
                        const key = `${c.setCode.toUpperCase()}|${c.cardNumber}`
                        const meta = roleMap[key] ?? {}
                        return (
                          <div key={key} className="flex items-center gap-2 px-3 py-2">
                            <span className="font-mono text-xs text-muted-foreground w-5 shrink-0">{c.quantity}×</span>
                            <span className="flex-1 text-xs font-medium truncate">{c.name}</span>
                            <select
                              value={meta.role ?? ''}
                              onChange={(e) => setRoleMap(prev => ({
                                ...prev,
                                [key]: { ...prev[key], role: e.target.value ? (e.target.value as CardRole) : undefined }
                              }))}
                              className="text-xs rounded border border-border bg-background px-1 py-0.5"
                            >
                              <option value="">—</option>
                              {CARD_ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                            </select>
                            <button
                              type="button"
                              onClick={() => setRoleMap(prev => ({
                                ...prev,
                                [key]: { ...prev[key], isCritical: !prev[key]?.isCritical }
                              }))}
                              title={meta.isCritical ? 'Critical' : 'Mark critical'}
                              style={{ fontSize: 15, opacity: meta.isCritical ? 1 : 0.25, background: 'none', border: 'none', cursor: 'pointer', padding: '0 2px', color: '#C99A4A' }}
                            >★</button>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground mb-1.5">Notes <span className="text-xs text-muted-foreground">(optional)</span></p>
                  <Textarea placeholder="Notes" value={versionNotes} onChange={(e) => setVersionNotes(e.target.value)} rows={2} />
                </div>
              </div>
            </div>
            <div className="px-1 pt-3 pb-1 border-t border-border">
              <button
                type="button"
                onClick={handleSaveDeck}
                disabled={busy}
                style={{ width: '100%', padding: '14px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 12, fontFamily: 'inherit', fontSize: 14, fontWeight: 600, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1 }}
              >
                {importProgress ? `Resolving ${importProgress.done} / ${importProgress.total}…` : saving ? 'Saving…' : 'Save Deck'}
              </button>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog open={showVersionDialog} onOpenChange={setShowVersionDialog}>
          <DialogContent className="max-h-[90vh] flex flex-col overflow-hidden">
            <DialogHeader>
              <DialogTitle className="text-lg font-semibold tracking-tight">
                {editFromLabel ? `New version from "${editFromLabel}"` : 'New Version'}
              </DialogTitle>
            </DialogHeader>
            <div className="flex-1 overflow-y-auto min-h-0 px-1">
              <div className="flex flex-col gap-4 pt-2 pr-1">
                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground mb-1.5">Version label <span className="text-xs text-muted-foreground">(defaults to v1.0.0)</span></p>
                  <Input placeholder="e.g. v1.1.0, Regionals build" value={versionLabel} onChange={(e) => setVersionLabel(e.target.value)} />
                </div>

                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground mb-1.5">Hypothesis <span className="text-xs text-muted-foreground">(optional)</span></p>
                  <Input placeholder="What are you testing?" value={versionHypothesis} onChange={(e) => setVersionHypothesis(e.target.value)} />
                </div>

                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground mb-1.5">Intended meta <span className="text-xs text-muted-foreground">(optional)</span></p>
                  <Input placeholder="e.g. Miraidon, Charizard" value={versionMeta} onChange={(e) => setVersionMeta(e.target.value)} />
                </div>

                <Separator />

                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium text-muted-foreground">Decklist</p>
                    {parsedTotal > 0 && (
                      <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 700, color: parsedTotal === 60 ? '#2F7D5C' : '#C99A4A', background: parsedTotal === 60 ? '#E5F0E9' : '#F4ECDB', borderRadius: 999, padding: '2px 8px' }}>{parsedTotal} / 60</span>
                    )}
                  </div>
                  <Textarea
                    placeholder="Paste a PTCG Live or Limitless deck export here"
                    value={importRaw}
                    onChange={(e) => { setImportRaw(e.target.value) }}
                    rows={8}
                    className="font-mono text-xs resize-none"
                  />
                </div>

                {parsedCards.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <p className="text-sm font-medium text-muted-foreground">Card roles <span className="text-xs text-muted-foreground">(optional)</span></p>
                    <div className="rounded-lg border border-border divide-y divide-border">
                      {parsedCards.map((c) => {
                        const key = `${c.setCode.toUpperCase()}|${c.cardNumber}`
                        const meta = roleMap[key] ?? {}
                        return (
                          <div key={key} className="flex items-center gap-2 px-3 py-2">
                            <span className="font-mono text-xs text-muted-foreground w-5 shrink-0">{c.quantity}×</span>
                            <span className="flex-1 text-xs font-medium truncate">{c.name}</span>
                            <select
                              value={meta.role ?? ''}
                              onChange={(e) => setRoleMap(prev => ({
                                ...prev,
                                [key]: { ...prev[key], role: e.target.value ? (e.target.value as CardRole) : undefined }
                              }))}
                              className="text-xs rounded border border-border bg-background px-1 py-0.5"
                            >
                              <option value="">—</option>
                              {CARD_ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                            </select>
                            <button
                              type="button"
                              onClick={() => setRoleMap(prev => ({
                                ...prev,
                                [key]: { ...prev[key], isCritical: !prev[key]?.isCritical }
                              }))}
                              title={meta.isCritical ? 'Critical' : 'Mark critical'}
                              style={{ fontSize: 15, opacity: meta.isCritical ? 1 : 0.25, background: 'none', border: 'none', cursor: 'pointer', padding: '0 2px', color: '#C99A4A' }}
                            >★</button>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground mb-1.5">Notes <span className="text-xs text-muted-foreground">(optional)</span></p>
                  <Textarea placeholder="Notes" value={versionNotes} onChange={(e) => setVersionNotes(e.target.value)} rows={2} />
                </div>
              </div>
            </div>
            <div className="px-1 pt-3 pb-1 border-t border-border">
              <button
                type="button"
                onClick={handleSaveVersion}
                disabled={busy}
                style={{ width: '100%', padding: '14px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 12, fontFamily: 'inherit', fontSize: 14, fontWeight: 600, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1 }}
              >
                {importProgress ? `Resolving ${importProgress.done} / ${importProgress.total}…` : saving ? 'Saving…' : editFromLabel ? 'Save as New Version' : 'Save Version'}
              </button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    )
  }

  return (
    <div className="min-h-svh flex flex-col bg-background">
      <header className="sticky top-0 z-10 bg-background px-4 pt-2.5 pb-3 flex items-center gap-3 border-b border-border">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="w-8 h-8 rounded-full flex items-center justify-center bg-card border border-border text-muted-foreground cursor-pointer hover:bg-muted/50 transition-colors"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="m15 18-6-6 6-6"/></svg>
        </button>
        <div className="flex-1 min-w-0">
          <h1 className="text-lg font-semibold tracking-tight text-foreground">Decks</h1>
          <p className="text-xs text-muted-foreground">{decks.length} archetypes · {versions.length} versions</p>
        </div>
        <button
          type="button"
          style={{ width: 32, height: 32, borderRadius: 999, background: '#FFFFFF', border: '1px solid rgba(20,18,14,0.08)', color: '#5A554C', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-3.5 py-1 pb-24 flex flex-col gap-2.5">
        {loading && <p className="text-muted-foreground text-sm py-4">Loading…</p>}

        {!loading && decks.length === 0 && (
          <div className="text-center py-12" style={{ color: '#8C857A' }}>
            <p className="mb-1" style={{ fontSize: 14 }}>No decks yet</p>
            <p style={{ fontSize: 12 }}>Create your first deck to get started</p>
          </div>
        )}

        {!loading && decks.map((deck) => (
          <DeckRow
            key={deck.id}
            deck={deck}
            versions={versions}
            onNewVersion={openNewVersion}
            onEditVersion={openEditVersion}
            onViewImages={(versionId) => navigate(`/deck-view/${versionId}`)}
            onDeleteDeck={handleDeleteDeck}
                onSetVerdict={handleSetVerdict}
            versionSeriesMap={versionSeriesMap}
            versionPlans={versionPlans}
          />
        ))}
      </div>

      <footer className="px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border bg-background">
        <button
          type="button"
          onClick={openNewDeck}
          style={{ width: '100%', padding: '15px 16px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 14, fontFamily: 'inherit', fontSize: 15, fontWeight: 600, cursor: 'pointer', letterSpacing: '-0.005em' }}
        >
          + New Deck
        </button>
      </footer>

      {/* New Deck dialog — includes first version import */}
      <Dialog open={showDeckDialog} onOpenChange={setShowDeckDialog}>
        <DialogContent className="max-h-[90vh] flex flex-col overflow-hidden">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold tracking-tight">New Deck</DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto min-h-0 px-1">
            <div className="flex flex-col gap-4 pt-2 pr-1">
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground mb-1.5">Deck name <span className="text-destructive">*</span></p>
                <Input placeholder="Name" value={deckName} onChange={(e) => setDeckName(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground mb-1.5">Archetype <span className="text-xs text-muted-foreground">(optional)</span></p>
                <Input placeholder="Archetype" value={deckArchetype} onChange={(e) => setDeckArchetype(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground mb-1.5">Pokémon <span className="text-xs text-muted-foreground">(for the sprite, optional)</span></p>
                <PokemonIconsInput key={String(showDeckDialog)} value={deckPokemon} onChange={setDeckPokemon} />
              </div>

              <Separator />

              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground mb-1.5">Version label</p>
                <Input placeholder="v1.0.0" value={versionLabel} onChange={(e) => setVersionLabel(e.target.value)} />
              </div>

              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground mb-1.5">Hypothesis <span className="text-xs text-muted-foreground">(optional)</span></p>
                <Input placeholder="What are you testing?" value={versionHypothesis} onChange={(e) => setVersionHypothesis(e.target.value)} />
              </div>

              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground mb-1.5">Intended meta <span className="text-xs text-muted-foreground">(optional)</span></p>
                <Input placeholder="e.g. Miraidon, Charizard" value={versionMeta} onChange={(e) => setVersionMeta(e.target.value)} />
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-muted-foreground">Decklist</p>
                  {parsedTotal > 0 && (
                    <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 700, color: parsedTotal === 60 ? '#2F7D5C' : '#C99A4A', background: parsedTotal === 60 ? '#E5F0E9' : '#F4ECDB', borderRadius: 999, padding: '2px 8px' }}>{parsedTotal} / 60</span>
                  )}
                </div>
                <Textarea
                  placeholder="Paste a PTCG Live or Limitless deck export here"
                  value={importRaw}
                  onChange={(e) => { setImportRaw(e.target.value) }}
                  rows={8}
                  className="font-mono text-xs resize-none"
                />
              </div>

              {parsedCards.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground">Card roles <span className="text-xs text-muted-foreground">(optional)</span></p>
                  <div className="rounded-lg border border-border divide-y divide-border">
                    {parsedCards.map((c) => {
                      const key = `${c.setCode.toUpperCase()}|${c.cardNumber}`
                      const meta = roleMap[key] ?? {}
                      return (
                        <CardRoleRow
                          key={key}
                          card={c}
                          meta={meta}
                          onRole={(role) => setRoleMap(prev => ({ ...prev, [key]: { ...prev[key], role } }))}
                          onToggleCritical={() => setRoleMap(prev => ({ ...prev, [key]: { ...prev[key], isCritical: !prev[key]?.isCritical } }))}
                        />
                      )
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground mb-1.5">Notes <span className="text-xs text-muted-foreground">(optional)</span></p>
                <Textarea placeholder="Notes" value={versionNotes} onChange={(e) => setVersionNotes(e.target.value)} rows={2} />
              </div>
            </div>
          </div>
          <div className="px-1 pt-3 pb-1 border-t border-border">
            <button
              type="button"
              onClick={handleSaveDeck}
              disabled={busy}
              style={{ width: '100%', padding: '14px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 12, fontFamily: 'inherit', fontSize: 14, fontWeight: 600, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1 }}
            >
              {importProgress ? `Resolving ${importProgress.done} / ${importProgress.total}…` : saving ? 'Saving…' : 'Save Deck'}
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Version dialog — new or edit (always saves as new version) */}
      <Dialog open={showVersionDialog} onOpenChange={setShowVersionDialog}>
        <DialogContent className="max-h-[90vh] flex flex-col overflow-hidden">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold tracking-tight">
              {editFromLabel ? `New version from "${editFromLabel}"` : 'New Version'}
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto min-h-0 px-1">
            <div className="flex flex-col gap-4 pt-2 pr-1">
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground mb-1.5">Version label <span className="text-xs text-muted-foreground">(defaults to v1.0.0)</span></p>
                <Input placeholder="e.g. v1.1.0, Regionals build" value={versionLabel} onChange={(e) => setVersionLabel(e.target.value)} />
              </div>

              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground mb-1.5">Hypothesis <span className="text-xs text-muted-foreground">(optional)</span></p>
                <Input placeholder="What are you testing?" value={versionHypothesis} onChange={(e) => setVersionHypothesis(e.target.value)} />
              </div>

              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground mb-1.5">Intended meta <span className="text-xs text-muted-foreground">(optional)</span></p>
                <Input placeholder="e.g. Miraidon, Charizard" value={versionMeta} onChange={(e) => setVersionMeta(e.target.value)} />
              </div>

              <Separator />

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-muted-foreground">Decklist</p>
                  {parsedTotal > 0 && (
                    <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 11, fontWeight: 700, color: parsedTotal === 60 ? '#2F7D5C' : '#C99A4A', background: parsedTotal === 60 ? '#E5F0E9' : '#F4ECDB', borderRadius: 999, padding: '2px 8px' }}>{parsedTotal} / 60</span>
                  )}
                </div>
                <Textarea
                  placeholder="Paste a PTCG Live or Limitless deck export here"
                  value={importRaw}
                  onChange={(e) => { setImportRaw(e.target.value) }}
                  rows={8}
                  className="font-mono text-xs resize-none"
                />
              </div>

              {parsedCards.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <p className="text-sm font-medium text-muted-foreground">Card roles <span className="text-xs text-muted-foreground">(optional)</span></p>
                  <div className="rounded-lg border border-border divide-y divide-border">
                    {parsedCards.map((c) => {
                      const key = `${c.setCode.toUpperCase()}|${c.cardNumber}`
                      const meta = roleMap[key] ?? {}
                      return (
                        <CardRoleRow
                          key={key}
                          card={c}
                          meta={meta}
                          onRole={(role) => setRoleMap(prev => ({ ...prev, [key]: { ...prev[key], role } }))}
                          onToggleCritical={() => setRoleMap(prev => ({ ...prev, [key]: { ...prev[key], isCritical: !prev[key]?.isCritical } }))}
                        />
                      )
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted-foreground mb-1.5">Notes <span className="text-xs text-muted-foreground">(optional)</span></p>
                <Textarea placeholder="Notes" value={versionNotes} onChange={(e) => setVersionNotes(e.target.value)} rows={2} />
              </div>
            </div>
          </div>
          <div className="px-1 pt-3 pb-1 border-t border-border">
            <button
              type="button"
              onClick={handleSaveVersion}
              disabled={busy}
              style={{ width: '100%', padding: '14px', background: '#1A1814', color: '#fff', border: 'none', borderRadius: 12, fontFamily: 'inherit', fontSize: 14, fontWeight: 600, cursor: busy ? 'not-allowed' : 'pointer', opacity: busy ? 0.6 : 1 }}
            >
              {importProgress ? `Resolving ${importProgress.done} / ${importProgress.total}…` : saving ? 'Saving…' : editFromLabel ? 'Save as New Version' : 'Save Version'}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
