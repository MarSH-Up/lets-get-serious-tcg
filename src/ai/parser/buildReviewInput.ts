import { byteLength, findActorLeaks, findEmailLeaks } from '../../../shared/ai/anonymize.ts'
import { ReviewGameInputSchema, type ReviewGameInput } from '../../../shared/ai/gameInput.ts'
import type { DeckVersion, MatchLog, SeriesRow } from '../../types'
import { createScrubber, customIdHoldsName, hasNameFragment, nameKey, normalizeText } from './anonymizeLog'
import { parseGameLogV2WithNames } from './parseGameLogV2'
import { conflictsWithLogWords } from './reservedNames'

export type BuildFailure =
  | 'no_log'
  | 'username_missing'
  | 'username_not_in_log'
  /** The opponent is not confirmed: no second name, more than two names, a name without its own turn header, or a third actor. */
  | 'opponent_not_found'
  /** A player name or the username has a word shorter than MIN_NAME_CHARS characters. */
  | 'name_too_short'
  /** A player name equals a log word, an output value, a built-in card owner, a card of the log or of the deck. */
  | 'name_conflicts_with_log_words'
  /** The game data does not fit the shared schema (bad date, unknown session type...). */
  | 'invalid_game'
  /** No event is left: the byte budget (maxBytes) has no room for even one. */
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
      /** Events left out to respect the byte budget (not anonymization removals, which are stats.removed). Always set by buildReviewInput; optional so existing mocks of the result keep compiling. */
      droppedForSize?: number
    }
  | { ok: false; reason: BuildFailure }

/** Every word of a player name needs this many characters: the fragment and glue checks cannot protect a shorter one. */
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

/** True when any word of the name is shorter than MIN_NAME_CHARS (length counted without spaces). */
function nameTooShort(name: string): boolean {
  return nameKey(name)
    .split(' ')
    .some(word => Array.from(word).length < MIN_NAME_CHARS)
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

/** Text a name could hide in: events, facts, the typed labels and the archetype ids. Other ids and the public deck list are not scanned. */
function textValues(input: ReviewGameInput): string[] {
  const out: string[] = []
  const visit = (node: unknown): void => {
    if (typeof node === 'string') out.push(node)
    else if (Array.isArray(node)) node.forEach(visit)
    else if (typeof node === 'object' && node !== null) Object.values(node).forEach(visit)
  }
  const { myDeck, opponent } = input.context
  visit([input.events, input.facts, myDeck.name, myDeck.versionLabel, opponent.name, myDeck.archetypeId, opponent.archetypeId])
  return out
}

/** The raw names of this review must not survive anywhere in the input. */
function holdsName(input: ReviewGameInput, names: readonly string[]): boolean {
  const risky = names.filter(name => !ALIASES.includes(name.trim().toLowerCase()))
  if (risky.length === 0) return false
  const scrub = createScrubber(risky)
  const { myDeck, opponent } = input.context
  const ids = [myDeck.archetypeId, opponent.archetypeId].filter((id): id is string => id !== null && id.startsWith('custom-'))
  return textValues(input).some(value => scrub(value) !== normalizeText(value)) || ids.some(id => customIdHoldsName(id, risky))
}

const MAX_RULE_CHARS = 40
/** Room kept for the longer rule strings of the downgraded counts. */
const FACT_RESERVE_BYTES = 400

/** A count the dropped events may have changed is no longer observed, and the cause is named. */
function downgrade(fact: ReviewGameInput['facts']['turnCount']): ReviewGameInput['facts']['turnCount'] {
  if (fact.certainty === 'unknown') return fact
  const rule = [fact.rule, 'events_dropped'].filter((part): part is string => part !== null).join('+')
  return { ...fact, certainty: 'inferred', rule: rule.slice(0, MAX_RULE_CHARS) }
}

/**
 * Keeps the game under the byte budget: events of unreadable lines go first,
 * then the tail. Counts of dropped events are returned apart from the
 * anonymization removals (stats.removed); the turn and prize counts stop being
 * observed and the game is flagged truncated.
 */
function fitToBudget(input: ReviewGameInput, maxBytes: number): { input: ReviewGameInput; dropped: number } {
  if (byteLength(input) <= maxBytes) return { input, dropped: 0 }
  const target = maxBytes - FACT_RESERVE_BYTES
  const sizes = input.events.map(event => byteLength(event) + 1)
  let total = byteLength({ ...input, events: [] }) + sizes.reduce((sum, size) => sum + size, 0)
  const dropped = new Set<number>()
  const drop = (index: number): void => {
    if (dropped.has(index) || total <= target) return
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
    dropped: dropped.size,
    input: {
      ...input,
      events,
      facts: {
        ...input.facts,
        turnCount: downgrade(input.facts.turnCount),
        prizesTakenMe: downgrade(input.facts.prizesTakenMe),
        prizesTakenOpponent: downgrade(input.facts.prizesTakenOpponent),
      },
      stats: { ...input.stats, observed: count('observed'), inferred: count('inferred'), unknown: count('unknown'), truncated: true },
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
 * for built-in trainer cards, the deck list (unless `vouchDeckList` is false) or `knownCardNames`.
 */
export function buildReviewInput(args: {
  game: MatchLog
  seriesRow: SeriesRow | null
  deckVersion: DeckVersion | null
  myArchetypeId: string | null
  username: string
  /** Card names the caller can vouch for (card data). */
  knownCardNames?: readonly string[]
  /**
   * Whether the deck list vouches for its possessive card names (default true). Pass false when the server has no
   * card data: it would refuse what only the deck list vouches for, so those log lines are removed on the device and
   * such deck list entries are left out.
   */
  vouchDeckList?: boolean
  /** Byte budget of the built game (default MAX_GAME_INPUT_BYTES); pass the server's lower cap when it has one. */
  maxBytes?: number
}): BuildResult {
  const { game, seriesRow, deckVersion, myArchetypeId } = args
  const vouchDeckList = args.vouchDeckList ?? true
  const username = normalizeText(args.username).trim()
  if (!game.gameLog || game.gameLog.trim() === '') return { ok: false, reason: 'no_log' }
  if (username === '') return { ok: false, reason: 'username_missing' }
  if (conflictsWithLogWords(username)) return { ok: false, reason: 'name_conflicts_with_log_words' }
  if (nameTooShort(username)) return { ok: false, reason: 'name_too_short' }

  const deckNames = vouchDeckList ? (deckVersion?.deckCards ?? []).map(card => card.name) : []
  const vouched = [...new Set([...deckNames, ...(args.knownCardNames ?? [])])]
  const { parsed, deviceOnlyNames, detected, foreignActors, nameAsCard } = parseGameLogV2WithNames(
    game.gameLog,
    username,
    { knownCardNames: vouched },
  )
  if (!parsed.players.meFound || detected.me === null) return { ok: false, reason: 'username_not_in_log' }
  if (!detected.confirmed || detected.opponent === null || foreignActors.length > 0) {
    return { ok: false, reason: 'opponent_not_found' }
  }

  const players = [detected.me, detected.opponent]
  const vouchedKeys = new Set(vouched.map(nameKey))
  if (nameAsCard || players.some(name => conflictsWithLogWords(name) || vouchedKeys.has(nameKey(name)))) {
    return { ok: false, reason: 'name_conflicts_with_log_words' }
  }
  if (players.some(nameTooShort)) return { ok: false, reason: 'name_too_short' }
  if (parsed.events.length === 0) return { ok: false, reason: 'empty' }

  const people = [...players, username]
  const scrubWords = createScrubber(people)
  const scrubLabel = (label: string): string => {
    const scrubbed = scrubWords(label)
    const fragment = hasNameFragment(scrubbed, { me: detected.me, opponent: detected.opponent }) ||
      hasNameFragment(scrubbed, { me: username, opponent: null })
    return fragment || findEmailLeaks(label).length > 0 ? LABEL_REMOVED : scrubbed
  }
  /** A `custom-` id is a slug of typed text: one that holds a name is sent as no archetype at all. */
  const archetypeId = (id: string | null): string | null =>
    id !== null && id.startsWith('custom-') && customIdHoldsName(id, people) ? null : id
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
        archetypeId: archetypeId(myArchetypeId),
        name: clip(scrubLabel(game.myDeck || context?.myDeck || ''), 80),
        versionLabel: clip(scrubLabel(game.myDeckVersion || deckVersion?.versionLabel || ''), 40),
      },
      opponent: {
        archetypeId: archetypeId(game.opponentArchetypeId ?? context?.opponentArchetypeId ?? null),
        name: clip(scrubLabel(game.opponentDeck || context?.opponentDeck || ''), 80),
        confidence: game.opponentDeckConfidence,
      },
      testingPlanId: seriesRow?.testingPlanId ?? null,
      recorded: { result: game.result, firstOrSecond: game.firstOrSecond },
    },
    // Without deck list vouching, an entry whose own name reads as a player's possessive is left out.
    deckList: deckList(deckVersion).filter(card => vouchDeckList || findActorLeaks([card.name], { cardNames: vouched }).length === 0),
    events: parsed.events,
    facts: parsed.facts,
    hiddenInformation: parsed.hiddenInformation,
    stats: parsed.stats,
  }

  const checked = ReviewGameInputSchema.safeParse(candidate)
  if (!checked.success) return { ok: false, reason: 'invalid_game' }
  const { input, dropped } = fitToBudget(checked.data, args.maxBytes ?? MAX_GAME_INPUT_BYTES)
  if (input.events.length === 0) return { ok: false, reason: 'empty' }

  const lines = input.events.flatMap(event => event.text.split('\n'))
  const cardNames = vouchDeckList ? [...vouched, ...input.deckList.map(card => card.name)] : vouched
  if (findActorLeaks(lines, { cardNames }).length > 0 || findEmailLeaks(input).length > 0) {
    return { ok: false, reason: 'leak' }
  }
  if (holdsName(input, people)) return { ok: false, reason: 'leak' }
  return { ok: true, input, deviceOnlyNames: [...new Set([...deviceOnlyNames, ...people])], droppedForSize: dropped }
}
