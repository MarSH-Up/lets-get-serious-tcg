import type { Archetype, Deck, DeckCard, DeckVersion, MatchLog, Session } from '../types'
import { groupIntoSeries } from './series'
import { winRate } from './wilson'

export const BUNDLE_FORMAT = 'lets-get-serious-export'
export const BUNDLE_VERSION = 1

export interface CardDelta {
  name: string
  from: number
  to: number
}

export interface VersionDiff {
  fromVersion: string
  added: CardDelta[]
  removed: CardDelta[]
  changed: CardDelta[]
}

/**
 * What changed between two decklists. This is what lets an analysis attribute
 * a shift in results to a specific list change instead of to the version label.
 */
export function diffDeckCards(previous: DeckCard[] = [], next: DeckCard[] = []): Omit<VersionDiff, 'fromVersion'> {
  const key = (c: DeckCard) => c.name.trim().toLowerCase()
  const before = new Map(previous.map(c => [key(c), c]))
  const after = new Map(next.map(c => [key(c), c]))

  const added: CardDelta[] = []
  const removed: CardDelta[] = []
  const changed: CardDelta[] = []

  for (const [k, card] of after) {
    const was = before.get(k)
    if (!was) added.push({ name: card.name, from: 0, to: card.quantity })
    else if (was.quantity !== card.quantity) changed.push({ name: card.name, from: was.quantity, to: card.quantity })
  }
  for (const [k, card] of before) {
    if (!after.has(k)) removed.push({ name: card.name, from: card.quantity, to: 0 })
  }

  const byName = (a: CardDelta, b: CardDelta) => a.name.localeCompare(b.name)
  return { added: added.sort(byName), removed: removed.sort(byName), changed: changed.sort(byName) }
}

/**
 * Field definitions shipped inside the export. Without this an analysis has to
 * guess what the enums mean and which numbers are self-reported, and it will
 * guess wrong.
 */
export const CODEBOOK = {
  about:
    'Personal Pokémon TCG testing log. One row per game; games of a best-of-three share a seriesId and count as ONE match.',
  cautions: [
    'Sample sizes are small. Every rate carries a Wilson 95% interval in `summary`; treat a rate without a narrow interval as a hypothesis, not a finding.',
    'setupQuality, brickLevel, pilotScore and avoidableLoss are self-reported by the player after the game and carry hindsight bias.',
    'primaryCause describes the MATCH, not the game: games of a won series carry an empty primaryCause.',
    'opponentDeck was free text before archetypes existed; rows with opponentArchetypeId are the normalized ones. Down-weight rows where opponentDeckConfidence is "unsure".',
    'unseenCards means the card was never named in the game log: it was either prized OR still in the deck. It is NOT the prize pile.',
    'Only prizedCardsRevealed is exact prize knowledge, and only for prizes the player picked up.',
  ],
  fields: {
    seriesId: 'Groups the games of one match. A best-of-one is a series of one.',
    result: 'win | loss | tie — for this GAME. The match result is the majority of its games.',
    firstOrSecond: 'Whether the player took the first turn in this game.',
    setupQuality: '1-5, self-reported. 1 = bricked, 5 = perfect.',
    brickLevel: 'none | mild | moderate | heavy, self-reported.',
    primaryCause:
      'Why the MATCH was lost: setup_brick, prize_trade_lost, misplay, outpaced, matchup_disadvantage, list_issue, prized_key_card, opponent_luck, correct_loss. Empty on won matches.',
    avoidableLoss: 'Player judgement: was the loss within their control.',
    prizeImpactLevel: 'none | minor | major | decisive — how much prize placement mattered.',
    prizePlayaroundQuality: 'ignored | attempted | well_played — how the player responded to it.',
    matchupFamiliarity: 'new | some | comfortable | expert — experience against this deck before the game.',
    pilotScore: '1-5, self-reported play quality.',
    turnCount: 'Turns in the game, read from an imported PTCG Live log.',
    prizesTaken: 'Prizes the player took; 6 means they won on prizes. With opponentPrizesTaken this gives how close the game was.',
    openingHand: 'The seven opening cards, from an imported log.',
    prizedCardsRevealed: 'Prize cards named by the log as the player picked them up. Exact.',
    unseenCards: 'Deck cards never named in the log. Prized OR still in the deck — not distinguishable.',
    gameLog: 'Raw PTCG Live log text, when the game was imported.',
    hypothesis: 'What a deck version set out to test.',
    hypothesisVerdict: 'confirmed | rejected | inconclusive — recorded by the player once the version was superseded.',
    diffFromPrevious: 'Cards added, removed or changed relative to the previous version of the same deck.',
  },
} as const

export interface ExportBundle {
  format: typeof BUNDLE_FORMAT
  version: number
  exportedAt: string
  codebook: typeof CODEBOOK
  summary: Record<string, unknown>
  archetypes: Archetype[]
  decks: (Deck & { versions: (DeckVersion & { cardCount: number; diffFromPrevious?: VersionDiff })[] })[]
  sessions: Session[]
  matches: {
    seriesId: string
    result: string
    gamesWon: number
    gamesLost: number
    date: string
    opponentDeck: string
    opponentArchetypeId?: string
    myDeck: string
    myDeckVersion: string
    games: MatchLog[]
  }[]
}

export interface BundleInput {
  matches: MatchLog[]
  sessions: Session[]
  decks: Deck[]
  versions: DeckVersion[]
  archetypes: Archetype[]
  exportedAt: string
  includeGameLogs?: boolean
}

export function buildExportBundle(input: BundleInput): ExportBundle {
  const { matches, sessions, decks, versions, archetypes, exportedAt, includeGameLogs = true } = input

  const series = groupIntoSeries(matches)
  const wins = series.filter(s => s.result === 'win').length
  const overall = winRate(wins, series.length)

  const decksWithVersions = decks.map(deck => {
    // Oldest first, so each diff describes the change that created that version.
    const own = versions
      .filter(v => v.deckId === deck.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))

    return {
      ...deck,
      versions: own.map((v, i) => {
        const previous = own[i - 1]
        const cardCount = (v.deckCards ?? []).reduce((sum, c) => sum + c.quantity, 0)
        if (!previous) return { ...v, cardCount }
        return {
          ...v,
          cardCount,
          diffFromPrevious: { fromVersion: previous.versionLabel, ...diffDeckCards(previous.deckCards, v.deckCards) },
        }
      }),
    }
  })

  return {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    exportedAt,
    codebook: CODEBOOK,
    summary: {
      matches: series.length,
      games: matches.length,
      sessions: sessions.length,
      decks: decks.length,
      overallWinRate: {
        wins,
        matches: series.length,
        rate: Number(overall.rate.toFixed(4)),
        low95: Number(overall.low.toFixed(4)),
        high95: Number(overall.high.toFixed(4)),
      },
      importedFromGameLogs: matches.filter(m => m.gameLog).length,
    },
    archetypes,
    decks: decksWithVersions,
    sessions,
    matches: series.map(s => ({
      seriesId: s.seriesId,
      result: s.result,
      gamesWon: s.wins,
      gamesLost: s.losses,
      date: s.context.sessionDate,
      opponentDeck: s.context.opponentDeck,
      opponentArchetypeId: s.context.opponentArchetypeId,
      myDeck: s.context.myDeck,
      myDeckVersion: s.context.myDeckVersion,
      games: s.games.map(g => (includeGameLogs ? g : { ...g, gameLog: undefined })),
    })),
  }
}

export interface RestorePayload {
  matches: MatchLog[]
  sessions: Session[]
  decks: Deck[]
  versions: DeckVersion[]
  archetypes: Archetype[]
}

/**
 * Turns a bundle back into flat tables. Throws on anything that is not a
 * bundle this app wrote, rather than half-importing a stranger's file.
 */
export function parseExportBundle(text: string): RestorePayload {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('That file is not valid JSON')
  }

  const bundle = data as Partial<ExportBundle>
  if (bundle?.format !== BUNDLE_FORMAT) {
    throw new Error('That file is not a Let’s Get Serious export')
  }
  if (typeof bundle.version !== 'number' || bundle.version > BUNDLE_VERSION) {
    throw new Error('That export was written by a newer version of the app')
  }
  if (!Array.isArray(bundle.matches) || !Array.isArray(bundle.decks)) {
    throw new Error('That export is missing its matches or decks')
  }

  const versions: DeckVersion[] = []
  const decks: Deck[] = []
  for (const deck of bundle.decks) {
    const { versions: deckVersions, ...rest } = deck
    decks.push(rest as Deck)
    for (const v of deckVersions ?? []) {
      // cardCount and diffFromPrevious are derived for the export; they are
      // not part of the stored record and must not be written back.
      const version = { ...v } as Partial<DeckVersion & { cardCount: number; diffFromPrevious: VersionDiff }>
      delete version.cardCount
      delete version.diffFromPrevious
      versions.push(version as DeckVersion)
    }
  }

  return {
    matches: bundle.matches.flatMap(m => m.games ?? []),
    sessions: bundle.sessions ?? [],
    decks,
    versions,
    archetypes: bundle.archetypes ?? [],
  }
}
