import type { MatchResult } from '../types'

export interface ParsedGameLog {
  raw: string
  me: string | null
  opponent: string | null
  firstOrSecond: 'first' | 'second' | null
  result: MatchResult | null
  /** Set when the game ended by concession rather than prizes or deck-out. */
  concededBy: string | null
  turnCount: number
  prizesTaken: { me: number; opponent: number }
  openingHand: string[]
  /** Prize cards the log actually revealed — only the ones you picked up. */
  prizeCardsRevealed: string[]
  /** Pokémon the opponent put into play, in the order they appeared. */
  opponentPokemon: string[]
  /** Every card of yours the log named anywhere. */
  myCardsSeen: string[]
  /** What the parser could not establish, so the UI can say so instead of guessing. */
  warnings: string[]
}

const BULLET = /^\s*•\s*(.+)$/
const OPENING_HAND = /^(.+?) drew 7 cards for the opening hand\.$/
const TURN_HEADER = /^(.+?)'s Turn$/
const COIN_WINNER = /^(.+?) won the coin toss\.$/
const DECIDED = /^(.+?) decided to go (first|second)\.$/
const TOOK_PRIZES = /^(.+?) took (a|\d+) Prize cards?\.$/
const ADDED_TO_HAND = /^(.+?) was added to (.+?)'s hand\.$/
const WINS = /^(?:Opponent conceded\.\s*)?(.+?) wins\.$/
const CONCEDED_LINE = /conceded/i
const PLAYED_TO_BOARD = /^(.+?) played (.+?) to the (?:Active Spot|Bench)\.$/
const EVOLVED = /^(.+?) evolved (.+?) to (.+?) (?:on the Bench|in the Active Spot)\.$/
const USED_ATTACK = /^(.+?)'s (.+?) used /
const DREW_NAMED = /^(?:-\s*)?(.+?) drew (.+?)\.$/
const DISCARDED = /^(?:-\s*)?(.+?) discarded (.+?)\.$/
const ATTACHED = /^(?:-\s*)?(.+?) attached (.+?) to /
const PLAYED_ANY = /^(.+?) played (.+?)\.$/
const MULLIGAN = /mulligan|unable to play (?:a|any) Basic/i

/** PTCG Live labels each game of a series "Log 1", "Log 2"… */
export function splitGameLogs(text: string): string[] {
  const lines = text.split(/\r?\n/)
  const starts: number[] = []
  lines.forEach((line, i) => {
    if (/^Log \d+\b/.test(line.trim())) starts.push(i)
  })
  if (starts.length <= 1) return text.trim() ? [text.trim()] : []
  return starts
    .map((start, i) => lines.slice(start, starts[i + 1] ?? lines.length).join('\n').trim())
    .filter(Boolean)
}

function cardsFromBullet(line: string): string[] {
  const m = line.match(BULLET)
  if (!m) return []
  return m[1].split(',').map(c => c.trim()).filter(Boolean)
}

function detectPlayers(lines: string[]): string[] {
  const names: string[] = []
  for (const line of lines) {
    const m = line.match(OPENING_HAND)
    if (m && !names.includes(m[1])) names.push(m[1])
  }
  if (names.length >= 2) return names
  // Truncated logs may not include the setup block; fall back to turn headers.
  for (const line of lines) {
    const m = line.trim().match(TURN_HEADER)
    if (m && !names.includes(m[1])) names.push(m[1])
  }
  return names
}

/**
 * Reads one PTCG Live game log. Everything returned is taken literally from
 * the text — nothing is inferred — so a field is null when the log does not
 * say it. Unrecognised lines are skipped rather than failing the whole parse,
 * because pasted logs are frequently truncated mid-line.
 */
export function parseGameLog(text: string, myUsername: string): ParsedGameLog {
  const lines = text.split(/\r?\n/)
  const warnings: string[] = []

  const players = detectPlayers(lines)
  const me = players.find(p => p.toLowerCase() === myUsername.trim().toLowerCase()) ?? null
  const opponent = players.find(p => p !== me) ?? null

  if (!me) {
    warnings.push(
      players.length > 0
        ? `Log is between ${players.join(' and ')} — none matches your PTCG Live name`
        : 'Could not find the players in this log',
    )
  }
  if (me && !opponent) warnings.push('Could not find the opponent in this log')

  const result: { value: MatchResult | null } = { value: null }
  let concededBy: string | null = null
  let firstOrSecond: 'first' | 'second' | null = null
  let coinWinner: string | null = null
  let turnCount = 0
  const prizesTaken = { me: 0, opponent: 0 }
  const openingHand: string[] = []
  const prizeCardsRevealed: string[] = []
  const opponentPokemon: string[] = []
  const myCardsSeen = new Set<string>()
  let mulligans = 0

  const seeMine = (card: string) => {
    const name = card.trim()
    if (name && name !== 'a card' && name !== 'A card') myCardsSeen.add(name)
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue

    if (TURN_HEADER.test(line)) turnCount += 1
    if (MULLIGAN.test(line)) mulligans += 1

    const coin = line.match(COIN_WINNER)
    if (coin) coinWinner = coin[1]

    const decided = line.match(DECIDED)
    if (decided && me) {
      const decider = decided[1]
      const choice = decided[2] as 'first' | 'second'
      firstOrSecond = decider === me ? choice : (choice === 'first' ? 'second' : 'first')
    }

    const win = line.match(WINS)
    if (win && me) {
      result.value = win[1] === me ? 'win' : 'loss'
      if (CONCEDED_LINE.test(line)) concededBy = win[1] === me ? opponent : me
    }

    // My opening hand: the bullet list that follows my "drew 7 cards" line.
    const hand = line.match(OPENING_HAND)
    if (hand && me && hand[1] === me && openingHand.length === 0) {
      for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        const cards = cardsFromBullet(lines[j])
        if (cards.length) {
          openingHand.push(...cards)
          cards.forEach(seeMine)
          break
        }
      }
    }

    // Prizes. The cards revealed on pickup are the lines right after.
    const prize = line.match(TOOK_PRIZES)
    if (prize && me) {
      const who = prize[1]
      const n = prize[2] === 'a' ? 1 : parseInt(prize[2], 10)
      if (who === me) {
        prizesTaken.me += n
        for (let j = i + 1; j <= i + n && j < lines.length; j++) {
          const added = lines[j].trim().match(ADDED_TO_HAND)
          if (!added || added[2] !== me) break
          if (added[1].toLowerCase() === 'a card') continue
          prizeCardsRevealed.push(added[1])
          seeMine(added[1])
        }
      } else {
        prizesTaken.opponent += n
      }
      continue
    }

    if (!me) continue

    // Board state: who played or evolved what.
    const played = line.match(PLAYED_TO_BOARD)
    if (played) {
      if (played[1] === me) seeMine(played[2])
      else if (played[1] === opponent && !opponentPokemon.includes(played[2])) {
        opponentPokemon.push(played[2])
      }
      continue
    }

    const evolved = line.match(EVOLVED)
    if (evolved) {
      if (evolved[1] === me) { seeMine(evolved[2]); seeMine(evolved[3]) }
      else if (evolved[1] === opponent && !opponentPokemon.includes(evolved[3])) {
        opponentPokemon.push(evolved[3])
      }
      continue
    }

    const attacked = line.match(USED_ATTACK)
    if (attacked) {
      if (attacked[1] === me) seeMine(attacked[2])
      else if (attacked[1] === opponent && !opponentPokemon.includes(attacked[2])) {
        opponentPokemon.push(attacked[2])
      }
      continue
    }

    // Cards of mine the log names anywhere else.
    const bullet = cardsFromBullet(lines[i])
    if (bullet.length) {
      // Bullets belong to whichever player the preceding line names.
      const owner = lines.slice(0, i).reverse().find(l => l.includes(me) || (opponent && l.includes(opponent)))
      if (owner && owner.includes(me) && !(opponent && owner.includes(opponent))) bullet.forEach(seeMine)
      continue
    }

    const drew = line.match(DREW_NAMED)
    if (drew && drew[1] === me && !/^\d+ cards?$/.test(drew[2]) && drew[2] !== 'a card') {
      seeMine(drew[2])
      continue
    }

    const discarded = line.match(DISCARDED)
    if (discarded && discarded[1] === me) { seeMine(discarded[2]); continue }

    const attached = line.match(ATTACHED)
    if (attached && attached[1] === me) { seeMine(attached[2]); continue }

    const added = line.match(ADDED_TO_HAND)
    if (added && added[2] === me) { seeMine(added[1]); continue }

    const anyPlay = line.match(PLAYED_ANY)
    if (anyPlay && anyPlay[1] === me) seeMine(anyPlay[2])
  }

  if (!firstOrSecond && me) warnings.push('Coin flip not found — set first or second yourself')
  if (!result.value && me) warnings.push('No result line found — pick the result yourself')
  if (coinWinner && !firstOrSecond) warnings.push(`${coinWinner} won the flip but the choice line is missing`)
  if (mulligans > 0) warnings.push(`${mulligans} mulligan line${mulligans > 1 ? 's' : ''} detected`)

  return {
    raw: text,
    me,
    opponent,
    firstOrSecond,
    result: result.value,
    concededBy,
    turnCount,
    prizesTaken,
    openingHand,
    prizeCardsRevealed,
    opponentPokemon,
    myCardsSeen: Array.from(myCardsSeen),
    warnings,
  }
}

function normalizeCardName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Cards from your list that the log never mentioned. This is NOT the prize
 * pile: an unseen card was either prized or still in the deck. It is only a
 * candidate set, and useful mostly in aggregate across many games.
 */
export function unseenFromDeck(
  seen: string[],
  deckCards: { name: string; quantity: number; isCritical?: boolean }[],
): { name: string; quantity: number; isCritical: boolean }[] {
  const seenSet = new Set(seen.map(normalizeCardName))
  return deckCards
    .filter(c => !seenSet.has(normalizeCardName(c.name)))
    .map(c => ({ name: c.name, quantity: c.quantity, isCritical: c.isCritical === true }))
}

/** "Mega Scrafty ex" → "scrafty": drop the mechanic suffixes and prefixes. */
export function basePokemonName(name: string): string {
  return name
    .replace(/\b(ex|EX|GX|V|VSTAR|VMAX|V-UNION)\b/g, ' ')
    .replace(/^\s*(Mega|M)\s+/i, '')
    .replace(/^[^\s]+'s\s+/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * Picks the archetype whose sprites best match the Pokémon the opponent played.
 * Returns null rather than a weak guess when nothing lines up, so the user is
 * asked instead of being given a wrong archetype.
 */
export function suggestArchetype<T extends { id: string; name: string; icons: string[] }>(
  opponentPokemon: string[],
  archetypes: T[],
): T | null {
  const seen = new Set(opponentPokemon.map(basePokemonName).filter(Boolean))
  if (seen.size === 0) return null

  let best: { archetype: T; score: number } | null = null
  for (const a of archetypes) {
    const iconHits = a.icons.filter(icon => seen.has(basePokemonName(icon))).length
    const nameHits = a.name
      .split(/\s+/)
      .map(basePokemonName)
      .filter(part => part.length > 2 && seen.has(part)).length
    const score = iconHits * 2 + nameHits
    if (score > 0 && (!best || score > best.score)) best = { archetype: a, score }
  }
  return best?.archetype ?? null
}
