import { v4 as uuidv4 } from 'uuid'
import { db } from '../db/database'
import { deletePlan } from '../db/testingPlanRepo'
import { contextFromGame } from './series'
import type {
  BrickLevel, Deck, DeckCard, DeckVersion, MatchLog, MatchResult, SeriesEnd, SeriesRow, Session, SetupQuality,
  TestingPlan,
} from '../types'

/**
 * Sample rows carry this prefix so they can be removed exactly, while the uuid
 * tail keeps every id globally unique — which Dexie Cloud requires.
 */
const PREFIX = 'sample-'
const sampleId = () => `${PREFIX}${uuidv4()}`

export function isSampleId(id: string): boolean {
  return id.startsWith(PREFIX)
}

function card(name: string, quantity: number, extra: Partial<DeckCard> = {}): DeckCard {
  return {
    pokewalletId: `sample-${name.toLowerCase().replace(/\s+/g, '-')}`,
    name,
    setCode: 'SV',
    setName: 'Scarlet & Violet',
    cardNumber: '1',
    quantity,
    ...extra,
  }
}

const GARDEVOIR_V1: DeckCard[] = [
  card('Ralts', 4, { cardType: 'Pokémon', role: 'starter' }),
  card('Kirlia', 4, { cardType: 'Pokémon', role: 'engine' }),
  card('Gardevoir ex', 3, { cardType: 'Pokémon', role: 'engine', isCritical: true }),
  card('Drifloon', 2, { cardType: 'Pokémon', role: 'attacker' }),
  card('Munkidori', 1, { cardType: 'Pokémon', role: 'tech', isCritical: true }),
  card('Ultra Ball', 4, { cardType: 'Trainer', role: 'draw_search' }),
  card('Rare Candy', 3, { cardType: 'Trainer', role: 'engine' }),
  card("Boss's Orders", 1, { cardType: 'Trainer', role: 'gust', isCritical: true }),
  card('Iono', 3, { cardType: 'Trainer', role: 'draw_search' }),
  card('Night Stretcher', 2, { cardType: 'Trainer', role: 'recovery' }),
  card('Super Rod', 1, { cardType: 'Trainer', role: 'recovery' }),
  card('Artazon', 2, { cardType: 'Trainer', role: 'stadium' }),
  card('Psychic Energy', 10, { cardType: 'Energy', role: 'energy' }),
  card('Basic Darkness Energy', 4, { cardType: 'Energy', role: 'energy' }),
]

// v1.1.0 is the change the analysis should be able to attribute: a second Boss
// and a second gust tech, at the cost of an Artazon and an energy.
const GARDEVOIR_V2: DeckCard[] = GARDEVOIR_V1.map(c => {
  if (c.name === "Boss's Orders") return { ...c, quantity: 2 }
  if (c.name === 'Artazon') return { ...c, quantity: 1 }
  if (c.name === 'Psychic Energy') return { ...c, quantity: 9 }
  return c
}).concat(card('Counter Catcher', 1, { cardType: 'Trainer', role: 'gust' }))

interface SampleGame {
  result: MatchResult
  firstOrSecond: 'first' | 'second'
  setupQuality: SetupQuality
  brickLevel: BrickLevel
}

interface SampleMatch {
  opponentDeck: string
  opponentArchetypeId: string
  version: 'v1.0.0' | 'v1.1.0'
  round: number
  games: SampleGame[]
  primaryCause?: string
  avoidableLoss?: boolean
  /** How the match ended; decided unless stated. */
  end?: SeriesEnd
  /** Logged into the sample testing plan. */
  inPlan?: boolean
}

const g = (
  result: MatchResult,
  firstOrSecond: 'first' | 'second',
  setupQuality: SetupQuality,
  brickLevel: BrickLevel,
): SampleGame => ({ result, firstOrSecond, setupQuality, brickLevel })

/** A believable fortnight of testing: some best-of-threes, some ladder games. */
const LEAGUE_MATCHES: SampleMatch[] = [
  { opponentDeck: 'Charizard ex', opponentArchetypeId: 'charizard-ex', version: 'v1.0.0', round: 1, games: [g('win', 'first', 4, 'none'), g('loss', 'second', 2, 'moderate'), g('win', 'first', 5, 'none')] },
  { opponentDeck: 'Raging Bolt ex', opponentArchetypeId: 'raging-bolt-ex', version: 'v1.0.0', round: 2, games: [g('loss', 'second', 2, 'heavy'), g('loss', 'second', 3, 'mild')], primaryCause: 'setup_brick', avoidableLoss: false },
  { opponentDeck: 'Dragapult ex', opponentArchetypeId: 'dragapult-ex', version: 'v1.0.0', round: 3, games: [g('win', 'first', 5, 'none'), g('win', 'first', 4, 'none')] },
  { opponentDeck: 'Gholdengo ex', opponentArchetypeId: 'gholdengo-ex', version: 'v1.0.0', round: 4, games: [g('loss', 'second', 4, 'none'), g('win', 'first', 4, 'mild'), g('loss', 'second', 3, 'mild')], primaryCause: 'prize_trade_lost', avoidableLoss: true },
  // Time was called in game 2 with the player a game up: a win by time.
  { opponentDeck: 'Charizard ex', opponentArchetypeId: 'charizard-ex', version: 'v1.0.0', round: 5, games: [g('win', 'second', 4, 'none'), g('tie', 'first', 3, 'mild')], end: 'time' },
]

const ONLINE_MATCHES: SampleMatch[] = [
  { opponentDeck: 'Lost Zone Box', opponentArchetypeId: 'lost-zone-box', version: 'v1.1.0', round: 1, games: [g('win', 'first', 4, 'none')] },
  { opponentDeck: 'Charizard ex', opponentArchetypeId: 'charizard-ex', version: 'v1.1.0', round: 2, inPlan: true, games: [g('win', 'first', 5, 'none')] },
  { opponentDeck: 'Charizard ex', opponentArchetypeId: 'charizard-ex', version: 'v1.1.0', round: 3, inPlan: true, games: [g('loss', 'second', 1, 'heavy')], primaryCause: 'setup_brick', avoidableLoss: false },
  { opponentDeck: 'Miraidon ex', opponentArchetypeId: 'miraidon-ex', version: 'v1.1.0', round: 4, inPlan: true, games: [g('loss', 'second', 3, 'mild')], primaryCause: 'outpaced', avoidableLoss: false },
  { opponentDeck: 'Dragapult ex', opponentArchetypeId: 'dragapult-ex', version: 'v1.1.0', round: 5, games: [g('win', 'first', 4, 'none')] },
  { opponentDeck: 'Raging Bolt ex', opponentArchetypeId: 'raging-bolt-ex', version: 'v1.1.0', round: 6, games: [g('win', 'second', 4, 'mild')] },
  { opponentDeck: 'Gholdengo ex', opponentArchetypeId: 'gholdengo-ex', version: 'v1.1.0', round: 7, inPlan: true, games: [g('loss', 'first', 4, 'none')], primaryCause: 'misplay', avoidableLoss: true },
]

export interface SampleDataCounts {
  decks: number
  versions: number
  sessions: number
  plans: number
  matches: number
  games: number
}

/**
 * Writes a believable testing history through Dexie, so that when cloud sync is
 * on these rows are queued for upload like any other match. Everything it
 * creates can be taken back out with removeSampleData().
 */
export async function loadSampleData(now = new Date()): Promise<SampleDataCounts> {
  const deckId = sampleId()
  const v1Id = sampleId()
  const v2Id = sampleId()
  const iso = (daysAgo: number, minute: number) => {
    const d = new Date(now)
    d.setDate(d.getDate() - daysAgo)
    d.setHours(14, minute, 0, 0)
    return d.toISOString()
  }
  const day = (daysAgo: number) => iso(daysAgo, 0).split('T')[0]

  const deck: Deck = {
    id: deckId,
    name: 'Gardevoir ex (sample)',
    archetype: 'Gardevoir ex',
    pokemon: ['gardevoir', 'munkidori'],
    createdAt: iso(21, 0),
  }

  const versions: DeckVersion[] = [
    {
      id: v1Id,
      deckId,
      versionLabel: 'v1.0.0',
      deckCards: GARDEVOIR_V1,
      hypothesis: 'One Boss is enough with Kirlia draw to find it',
      hypothesisVerdict: 'rejected',
      hypothesisNotes: 'Lost two prize trades where the second gust would have closed it',
      intendedMeta: 'Charizard, Raging Bolt',
      createdAt: iso(21, 0),
    },
    {
      id: v2Id,
      deckId,
      versionLabel: 'v1.1.0',
      deckCards: GARDEVOIR_V2,
      hypothesis: 'A second Boss plus Counter Catcher fixes the prize trade',
      intendedMeta: 'Charizard, Gholdengo',
      createdAt: iso(7, 0),
    },
  ]

  const leagueSession: Session = {
    id: sampleId(),
    type: 'league_cup',
    location: 'Local League Cup (sample)',
    sessionDate: day(14),
    myDeckId: deckId,
    myDeckVersionId: v1Id,
    bestOf: 3,
    goal: 'See whether one Boss is enough',
    isActive: false,
    createdAt: iso(14, 0),
  }

  const onlineSession: Session = {
    id: sampleId(),
    type: 'online',
    location: 'PTCG Live ladder (sample)',
    sessionDate: day(3),
    myDeckId: deckId,
    myDeckVersionId: v2Id,
    bestOf: 1,
    goal: 'Test the second Boss',
    isActive: false,
    createdAt: iso(3, 0),
  }

  // Plan targets are Charizard and Gholdengo; the plan also holds one Miraidon match, which is off-plan.
  const plan: TestingPlan = {
    id: sampleId(),
    name: 'Second Boss test (sample)',
    deckId,
    deckVersionId: v2Id,
    deckName: deck.name,
    versionLabel: 'v1.1.0',
    baselineVersionId: v1Id,
    baselineVersionLabel: 'v1.0.0',
    hypothesis: 'A second Boss plus Counter Catcher fixes the prize trade against Charizard and Gholdengo',
    format: 'bo1',
    targets: [
      { archetypeId: 'charizard-ex', archetypeName: 'Charizard ex', targetMatches: 4 },
      { archetypeId: 'gholdengo-ex', archetypeName: 'Gholdengo ex', targetMatches: 2, targetWinRate: 50 },
    ],
    skillObjectives: [],
    origin: { kind: 'manual' },
    revisions: [],
    status: 'active',
    createdAt: iso(3, 0),
    updatedAt: iso(3, 0),
  }

  const rows: MatchLog[] = []
  const seriesRows: SeriesRow[] = []
  const build = (session: Session, list: SampleMatch[], daysAgo: number) => {
    list.forEach((m, matchIndex) => {
      const seriesId = sampleId()
      const seriesWins = m.games.filter(x => x.result === 'win').length
      const seriesLosses = m.games.filter(x => x.result === 'loss').length
      const seriesLost = seriesWins <= seriesLosses
      const firstGame = rows.length
      m.games.forEach((game, gameIndex) => {
        rows.push({
          id: sampleId(),
          seriesId,
          sessionId: session.id,
          sessionDate: session.sessionDate,
          sessionType: session.type,
          location: session.location,
          myDeck: deck.name,
          myDeckVersion: m.version,
          bestOf: session.bestOf,
          opponentDeck: m.opponentDeck,
          opponentArchetypeId: m.opponentArchetypeId,
          opponentDeckConfidence: 'certain',
          result: game.result,
          firstOrSecond: game.firstOrSecond,
          setupQuality: game.setupQuality,
          brickLevel: game.brickLevel,
          primaryCause: seriesLost ? (m.primaryCause ?? 'correct_loss') : '',
          avoidableLoss: seriesLost ? (m.avoidableLoss ?? false) : undefined,
          roundNumber: m.round,
          gameNumber: session.bestOf === 3 ? gameIndex + 1 : undefined,
          format: 'standard',
          createdAt: iso(daysAgo, matchIndex * 30 + gameIndex * 8),
        })
      })
      const lead = rows[firstGame]
      seriesRows.push({
        id: seriesId,
        sessionId: session.id,
        myDeckId: session.myDeckId,
        myDeckVersionId: session.myDeckVersionId,
        bestOf: session.bestOf,
        verification: 'verified',
        end: m.end ?? 'decided',
        ...(m.inPlan ? { testingPlanId: plan.id } : {}),
        context: contextFromGame(lead),
        createdAt: lead.createdAt,
        updatedAt: lead.createdAt,
      })
    })
  }

  build(leagueSession, LEAGUE_MATCHES, 14)
  build(onlineSession, ONLINE_MATCHES, 3)

  await db.decks.put(deck)
  await db.deckVersions.bulkPut(versions)
  await db.sessions.bulkPut([leagueSession, onlineSession])
  await db.transaction('rw', db.matchLogs, db.series, db.testingPlans, async () => {
    await db.testingPlans.put(plan)
    await db.matchLogs.bulkPut(rows)
    await db.series.bulkPut(seriesRows)
  })

  return {
    decks: 1,
    versions: versions.length,
    sessions: 2,
    plans: 1,
    matches: LEAGUE_MATCHES.length + ONLINE_MATCHES.length,
    games: rows.length,
  }
}

/**
 * Removes only what loadSampleData created, leaving real data untouched. One transaction: a failure part way removes
 * nothing.
 */
export async function removeSampleData(): Promise<SampleDataCounts> {
  const tables = [db.testingPlans, db.series, db.sessions, db.matchLogs, db.deckVersions, db.decks, db.aiReviews]
  return db.transaction('rw', tables, async () => {
    // Through the repository, so a real match that joined a sample plan is released, not deleted.
    const plans = await db.testingPlans.filter(p => isSampleId(p.id)).toArray()
    for (const plan of plans) await deletePlan(plan.id)

    const [matches, seriesRows, sessions, versions, decks] = await Promise.all([
      db.matchLogs.filter(m => isSampleId(m.id)).toArray(),
      db.series.filter(r => isSampleId(r.id)).toArray(),
      db.sessions.filter(s => isSampleId(s.id)).toArray(),
      db.deckVersions.filter(v => isSampleId(v.id)).toArray(),
      db.decks.filter(d => isSampleId(d.id)).toArray(),
    ])

    // Reviews of the removed games and series go with them, so no orphan review keeps syncing; so do sample reviews
    // whose game or series was already gone.
    const removedSeries = [...new Set([...seriesRows.map(r => r.id), ...matches.flatMap(m => (m.seriesId ? [m.seriesId] : []))])]
    const reviews = await Promise.all([
      db.aiReviews.where('gameId').anyOf(matches.map(m => m.id)).primaryKeys(),
      db.aiReviews.where('seriesId').anyOf(removedSeries).primaryKeys(),
      db.aiReviews.filter(r => (r.gameId !== undefined && isSampleId(r.gameId)) || isSampleId(r.seriesId)).primaryKeys(),
    ])
    await db.aiReviews.bulkDelete([...new Set(reviews.flat())])
    await db.matchLogs.bulkDelete(matches.map(m => m.id))
    await db.series.bulkDelete(seriesRows.map(r => r.id))
    await db.sessions.bulkDelete(sessions.map(s => s.id))
    await db.deckVersions.bulkDelete(versions.map(v => v.id))
    await db.decks.bulkDelete(decks.map(d => d.id))

    return {
      decks: decks.length,
      versions: versions.length,
      sessions: sessions.length,
      plans: plans.length,
      matches: new Set(matches.map(m => m.seriesId)).size,
      games: matches.length,
    }
  })
}
