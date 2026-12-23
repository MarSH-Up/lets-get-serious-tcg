import { useState, useEffect } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { db } from '@/db/database'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { SET_CODE_TO_EXPANSION_ID } from '@/data/cardSetMap'
import { parseDeckList } from '@/utils/parseDeckList'
import type { DeckCard, DeckVersion, Deck } from '@/types'

// ─── Image URL resolution ─────────────────────────────────────────────────────

function getCardImageUrl(setCode: string, cardNumber: string): string | null {
  const expansionId = SET_CODE_TO_EXPANSION_ID[setCode.toUpperCase()]
  if (!expansionId) return null
  return `https://images.scrydex.com/pokemon/${expansionId}-${cardNumber}/small`
}

// ─── Category ────────────────────────────────────────────────────────────────

const TRAINER_TYPES = new Set(['item', 'supporter', 'stadium', 'tool', 'pokémon tool', 'pokemon tool'])
const POKEMON_TYPES = new Set(['lightning', 'fire', 'water', 'grass', 'psychic', 'fighting', 'darkness', 'metal', 'dragon', 'colorless', 'fairy'])

function cardCategory(card: DeckCard): 'pokemon' | 'trainer' | 'energy' {
  const t = (card.cardType ?? '').toLowerCase().trim()
  if (TRAINER_TYPES.has(t)) return 'trainer'
  if (t.includes('energy')) return 'energy'
  if (POKEMON_TYPES.has(t)) return 'pokemon'
  if (card.name.toLowerCase().endsWith(' energy')) return 'energy'
  return 'pokemon'
}

// ─── Card tile ────────────────────────────────────────────────────────────────

function CardTile({ card }: { card: DeckCard }) {
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const src = getCardImageUrl(card.setCode, card.cardNumber)

  return (
    <div style={{ position: 'relative', aspectRatio: '5/7', borderRadius: 10, overflow: 'hidden', background: '#EFEBE3', boxShadow: '0 1px 2px rgba(20,18,14,0.04), 0 2px 8px rgba(20,18,14,0.06)' }}>
      {src && !failed ? (
        <>
          {!loaded && (
            <div style={{ position: 'absolute', inset: 0, background: '#EFEBE3', animation: 'lgsPulse 1.6s ease-out infinite' }} />
          )}
          <img
            src={src}
            alt={card.name}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
          />
        </>
      ) : (
        <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, padding: 8 }}>
          <span style={{ fontSize: 10, textAlign: 'center', color: '#8C857A', fontWeight: 500, lineHeight: 1.3, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {card.name}
          </span>
          <span style={{ fontSize: 9, color: '#B8B0A2' }}>
            {card.setCode.toUpperCase()} {card.cardNumber}
          </span>
        </div>
      )}
      {card.quantity > 1 && (
        <div style={{ position: 'absolute', top: 5, right: 5, background: 'rgba(20,18,14,0.65)', color: '#fff', fontFamily: "'JetBrains Mono',monospace", fontSize: 10, fontWeight: 700, borderRadius: 4, padding: '2px 5px', lineHeight: 1.2 }}>
          ×{card.quantity}
        </div>
      )}
    </div>
  )
}

// ─── Section ──────────────────────────────────────────────────────────────────

function CardSection({ title, cards, size = 'mobile' }: { title: string; cards: DeckCard[]; size?: 'mobile' | 'desktop' }) {
  if (!cards.length) return null
  const total = cards.reduce((s, c) => s + c.quantity, 0)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: size === 'desktop' ? 12 : 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: size === 'desktop' ? 4 : 0 }}>
        {size === 'desktop' ? (
          <>
            <span style={{ fontSize: 15, fontWeight: 600, color: '#1A1814' }}>{title}</span>
            <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 12, color: '#8C857A' }}>· {total}</span>
          </>
        ) : (
          <>
            <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 10, fontWeight: 700, color: '#8C857A', letterSpacing: '0.18em', textTransform: 'uppercase' }}>{title}</span>
            <span style={{ fontFamily: "'JetBrains Mono',monospace", fontSize: 10, color: '#B8B0A2', letterSpacing: '0.06em' }}>· {total}</span>
          </>
        )}
      </div>
      <div style={{
        display: 'grid',
        gridTemplateColumns: size === 'desktop' ? 'repeat(8, 1fr)' : 'repeat(3, 1fr)',
        gap: size === 'desktop' ? 12 : 10,
      }}>
        {cards.map((card) => (
          <CardTile key={card.pokewalletId} card={card} />
        ))}
      </div>
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function DeckImageView() {
  const { versionId } = useParams<{ versionId: string }>()
  const navigate = useNavigate()
  const isDesktop = useIsDesktop()
  const [version, setVersion] = useState<DeckVersion | null>(null)
  const [deck, setDeck] = useState<Deck | null>(null)

  useEffect(() => {
    if (!versionId) return
    db.deckVersions.get(versionId).then(async (v) => {
      if (!v) return
      setVersion(v)
      const d = await db.decks.get(v.deckId)
      setDeck(d ?? null)
    })
  }, [versionId])

  if (!version) {
    return (
      <div className={isDesktop ? undefined : 'min-h-svh'} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F5F2EC' }}>
        <div style={{ width: 8, height: 8, borderRadius: 4, background: '#D9B36A', animation: 'lgsPulse 1.6s ease-out infinite' }}/>
      </div>
    )
  }

  const resolvedCards: DeckCard[] = version.deckCards?.length
    ? version.deckCards
    : parseDeckList(version.cardList ?? '').map((p) => ({
        pokewalletId: `${p.setCode}-${p.cardNumber}`,
        name: p.name,
        setCode: p.setCode,
        setName: '',
        cardNumber: p.cardNumber,
        quantity: p.quantity,
      }))

  const cards = resolvedCards
  const pokemon = cards.filter((c) => cardCategory(c) === 'pokemon')
  const trainer = cards.filter((c) => cardCategory(c) === 'trainer')
  const energy = cards.filter((c) => cardCategory(c) === 'energy')
  const hasCategoryData = cards.some((c) => !!c.cardType)
  const totalCards = cards.reduce((s, c) => s + c.quantity, 0)

  if (isDesktop) {
    return (
      <div style={{ padding: '28px 32px 80px', background: '#F5F2EC', minHeight: '100%' }}>
        <button
          type="button"
          onClick={() => navigate(-1)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', color: '#8C857A', fontSize: 13, fontWeight: 500, fontFamily: 'inherit', padding: 0, marginBottom: 20 }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="m15 18-6-6 6-6"/></svg>
          Decks
        </button>

        <div style={{ marginBottom: 28 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
            <h1 style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.025em', margin: 0, color: '#1A1814' }}>{deck?.name ?? 'Deck'}</h1>
            <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 13, color: '#8C857A' }}>{version.versionLabel}</span>
          </div>
          <p style={{ fontSize: 13, color: '#8C857A', marginTop: 4 }}>{totalCards} cards</p>
        </div>

        {cards.length === 0 ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '80px 0', textAlign: 'center' }}>
            <div>
              <p style={{ color: '#8C857A', fontSize: 14 }}>No card data for this version.</p>
              <p style={{ color: '#B8B0A2', fontSize: 12, marginTop: 6 }}>Import using the "Import list" tab to enable image view.</p>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 36 }}>
            {hasCategoryData ? (
              <>
                <CardSection title="Pokémon" cards={pokemon} size="desktop" />
                <CardSection title="Trainer" cards={trainer} size="desktop" />
                <CardSection title="Energy" cards={energy} size="desktop" />
              </>
            ) : (
              <CardSection title="Cards" cards={cards} size="desktop" />
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="min-h-svh flex flex-col" style={{ background: '#F5F2EC' }}>
      <header className="sticky top-0 z-10 bg-background px-4 pt-2.5 pb-3 flex items-center gap-3 border-b border-border">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="w-8 h-8 rounded-full flex items-center justify-center bg-card border border-border text-muted-foreground cursor-pointer hover:bg-muted/50 transition-colors"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="m15 18-6-6 6-6"/></svg>
        </button>
        <div className="flex-1 min-w-0">
          <h1 className="text-lg font-semibold tracking-tight text-foreground">{deck?.name ?? 'Deck'}</h1>
          <p className="text-xs text-muted-foreground">{version.versionLabel} · {totalCards} cards</p>
        </div>
      </header>

      {cards.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-center px-6">
          <div>
            <p style={{ color: '#8C857A', fontSize: 14 }}>No card data for this version.</p>
            <p style={{ color: '#B8B0A2', fontSize: 12, marginTop: 6 }}>Import using the "Import list" tab to enable image view.</p>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-auto px-4 py-4 flex flex-col gap-8">
          {hasCategoryData ? (
            <>
              <CardSection title="Pokémon" cards={pokemon} />
              <CardSection title="Trainer" cards={trainer} />
              <CardSection title="Energy" cards={energy} />
            </>
          ) : (
            <CardSection title="Cards" cards={cards} />
          )}
        </div>
      )}
    </div>
  )
}
