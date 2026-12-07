import { byteLength, findActorLeaks, findEmailLeaks } from '../../../shared/ai/anonymize.ts'
import { ReviewGameInputSchema, type ReviewGameInput } from '../../../shared/ai/gameInput.ts'
import type { DeckVersion, MatchLog, SeriesRow } from '../../types'
import { createScrubber, hasNameFragment, nameKey, normalizeText } from './anonymizeLog'
import { parseGameLogV2WithNames } from './parseGameLogV2'
import { conflictsWithLogWords } from './reservedNames'

export type BuildFailure =
  | 'no_log'
  | 'username_missing'
  | 'username_not_in_log'
  /** No second player name, more than two names, or a third actor in the log. */
  | 'opponent_not_found'
  /** A player name or the username has fewer than MIN_NAME_CHARS characters. */
  | 'name_too_short'
  /** A player name equals a log word, an output value, a built-in card owner, a card of the log or of the deck. */
  | 'name_conflicts_with_log_words'
  /** The game data does not fit the shared schema (bad date, unknown session type...). */
  | 'invalid_game'
  /** No event survived. */
  | 'empty'
  /** The final guard found a name, an actor or an e-mail address. */
  | 'leak'

export type BuildResult =
  | {
      ok: true
      input: ReviewGameInput
      /**
       * DEVICE ONLY. Every real name this build replaced, whatever its length:
       * both players, the typed username and any other actor token the log
       * held. For scrubbing other text on this device (tool results). Never
       * send, store, log or persist them.
       */
      deviceOnlyNames: string[]
    }
  | { ok: false; reason: BuildFailure }

/** The fragment and glue checks cannot protect a shorter name. */
export const MIN_NAME_CHARS = 4
/** Two thirds of DEFAULT_MAX_INPUT_BYTES: the game leaves room for card data and tool results. */
export const MAX_GAME_INPUT_BYTES = 200_000

const MAX_DECK_LIST = 60
const MAX_QUANTITY = 60
const ALIASES = ['player', 'opponent']
const LABEL_REMOVED = '[label removed]'

function clip(text: string, max: number): string {
  return Array.from(text).slice(0, max).join('')
}

function nameLength(name: string): number {
  return Array.from(nameKey(name)).length
}

function deckList(version: DeckVersion | null): ReviewGameInput['deckList'] {
  const cards = version?.deckCards ?? []
  return cards
    .filter(card => Math.trunc(card.quantity) >= 1)
    .slice(0, MAX_DECK_LIST)
    .map(card => ({
      name: clip(card.name, 80),
      setCode: card.setCode ? clip(card.setCode, 10) : null,
      number: card.cardNumber ? clip(card.cardNumber, 10) : null,
      quantity: Math.min(Math.trunc(card.quantity), MAX_QUANTITY),
    }))
}

/** Text a name could hide in: events, facts and the typed labels. Ids and the public deck list are not scanned. */
function textValues(input: ReviewGameInput): string[] {
  const out: string[] = []
  const visit = (node: unknown): void => {
    if (typeof node === 'string') out.push(node)
    else if (Array.isArray(node)) node.forEach(visit)
    else if (typeof node === 'object' && node !== null) Object.values(node).forEach(visit)
  }
  const { myDeck, opponent } = input.context
  visit([input.events, input.facts, myDeck.name, myDeck.versionLabel, opponent.name])
  return out
}

/** The raw names of this review must not survive anywhere in the input. */
function holdsName(input: ReviewGameInput, names: readonly string[]): boolean {
  const risky = names.filter(name => !ALIASES.includes(name.trim().toLowerCase()))
  if (risky.length === 0) return false
  const scrub = createScrubber(risky)
  return textValues(input).some(value => scrub(value) !== normalizeText(value))
}

/**
 * Keeps the game under the byte budget: events of unreadable lines go first,
 * then the tail. Leftovers are counted in stats.removed and flagged truncated;
 * facts were computed on the whole log and stay as they are.
 */
function fitToBudget(input: ReviewGameInput): ReviewGameInput {
  if (byteLength(input) <= MAX_GAME_INPUT_BYTES) return input
  const sizes = input.events.map(event => byteLength(event) + 1)
  let total = byteLength({ ...input, events: [] }) + sizes.reduce((sum, size) => sum + size, 0)
  const dropped = new Set<number>()
  const drop = (index: number): void => {
    if (dropped.has(index) || total <= MAX_GAME_INPUT_BYTES) return
    dropped.add(index)
    total -= sizes[index]
  }
  for (let i = input.events.length - 1; i >= 0; i--) if (input.events[i].certainty === 'unknown') drop(i)
  for (let i = input.events.length - 1; i >= 0; i--) drop(i)
  const goneIds = new Set([...dropped].map(index => input.events[index].id))
  const events = input.events
    .filter((_, index) => !dropped.has(index))
    .map(event => (event.parentId !== null && goneIds.has(event.parentId) ? { ...event, parentId: null } : event))
  const count = (certainty: 'observed' | 'inferred' | 'unknown'): number => events.filter(e => e.certainty === certainty).length
  return {
    ...input,
    events,
    stats: {
      ...input.stats,
      observed: count('observed'),
      inferred: count('inferred'),
      unknown: count('unknown'),
      removed: input.stats.removed + dropped.size,
      truncated: true,
    },
  }
}

/**
 * Builds the one anonymized, bounded game the model reviews. Nothing from the
 * player's own diagnosis (cause, setup, brick, notes...), the location or the
 * session id is read. It fails closed when the names cannot be protected: no
 * opponent found, a name too short or equal to a word of the log, a third
 * actor. Labels typed by the user are scrubbed of player names (whole token,
 * fragment and glued forms); a final guard re-runs the shared schema and leak
 * checks the server will run. Possessives such as "Tester's Plan" survive only
 * for built-in trainer cards, the deck list or `knownCardNames`.
 */
export function buildReviewInput(args: {
  game: MatchLog
  seriesRow: SeriesRow | null
  deckVersion: DeckVersion | null
  myArchetypeId: string | null
  username: string
  /** Card names the caller can vouch for (card data); the deck list is always included. */
  knownCardNames?: readonly string[]
}): BuildResult {
  const { game, seriesRow, deckVersion, myArchetypeId } = args
  const username = normalizeText(args.username).trim()
  if (!game.gameLog || game.gameLog.trim() === '') return { ok: false, reason: 'no_log' }
  if (username === '') return { ok: false, reason: 'username_missing' }
  if (conflictsWithLogWords(username)) return { ok: false, reason: 'name_conflicts_with_log_words' }
  if (nameLength(username) < MIN_NAME_CHARS) return { ok: false, reason: 'name_too_short' }

  const vouched = [
    ...new Set([...(deckVersion?.deckCards ?? []).map(card => card.name), ...(args.knownCardNames ?? [])]),
  ]
  const { parsed, deviceOnlyNames, detected, foreignActors, nameAsCard } = parseGameLogV2WithNames(
    game.gameLog,
    username,
    { knownCardNames: vouched },
  )
  if (!parsed.players.meFound || detected.me === null) return { ok: false, reason: 'username_not_in_log' }
  if (detected.ambiguous || detected.opponent === null || foreignActors.length > 0) {
    return { ok: false, reason: 'opponent_not_found' }
  }

  const players = [detected.me, detected.opponent]
  const vouchedKeys = new Set(vouched.map(nameKey))
  if (nameAsCard || players.some(name => conflictsWithLogWords(name) || vouchedKeys.has(nameKey(name)))) {
    return { ok: false, reason: 'name_conflicts_with_log_words' }
  }
  if (players.some(name => nameLength(name) < MIN_NAME_CHARS)) return { ok: false, reason: 'name_too_short' }
  if (parsed.events.length === 0) return { ok: false, reason: 'empty' }

  const people = [...players, username]
  const scrubWords = createScrubber(people)
  const scrubLabel = (label: string): string => {
    const scrubbed = scrubWords(label)
    const fragment = hasNameFragment(scrubbed, { me: detected.me, opponent: detected.opponent }) ||
      hasNameFragment(scrubbed, { me: username, opponent: null })
    return fragment || findEmailLeaks(label).length > 0 ? LABEL_REMOVED : scrubbed
  }
  const context = seriesRow?.context

  const candidate: ReviewGameInput = {
    parserVersion: 2,
    context: {
      gameId: clip(game.id, 64),
      seriesId: clip(seriesRow?.id ?? game.seriesId ?? game.id, 64),
      gameNumber: game.gameNumber ?? null,
      bestOf: game.bestOf ?? seriesRow?.bestOf ?? null,
      sessionType: game.sessionType,
      date: game.sessionDate.slice(0, 10),
      format: game.format ?? context?.format ?? null,
      myDeck: {
        deckId: game.myDeckId ?? seriesRow?.myDeckId ?? deckVersion?.deckId ?? null,
        deckVersionId: game.myDeckVersionId ?? seriesRow?.myDeckVersionId ?? deckVersion?.id ?? null,
        archetypeId: myArchetypeId,
        name: clip(scrubLabel(game.myDeck || context?.myDeck || ''), 80),
        versionLabel: clip(scrubLabel(game.myDeckVersion || deckVersion?.versionLabel || ''), 40),
      },
      opponent: {
        archetypeId: game.opponentArchetypeId ?? context?.opponentArchetypeId ?? null,
        name: clip(scrubLabel(game.opponentDeck || context?.opponentDeck || ''), 80),
        confidence: game.opponentDeckConfidence,
      },
      testingPlanId: seriesRow?.testingPlanId ?? null,
      recorded: { result: game.result, firstOrSecond: game.firstOrSecond },
    },
    deckList: deckList(deckVersion),
    events: parsed.events,
    facts: parsed.facts,
    hiddenInformation: parsed.hiddenInformation,
    stats: parsed.stats,
  }

  const checked = ReviewGameInputSchema.safeParse(candidate)
  if (!checked.success) return { ok: false, reason: 'invalid_game' }
  const input = fitToBudget(checked.data)
  if (input.events.length === 0) return { ok: false, reason: 'empty' }

  const lines = input.events.flatMap(event => event.text.split('\n'))
  const cardNames = [...vouched, ...input.deckList.map(card => card.name)]
  if (findActorLeaks(lines, { cardNames }).length > 0 || findEmailLeaks(input).length > 0) {
    return { ok: false, reason: 'leak' }
  }
  if (holdsName(input, people)) return { ok: false, reason: 'leak' }
  return { ok: true, input, deviceOnlyNames: [...new Set([...deviceOnlyNames, ...people])] }
}
