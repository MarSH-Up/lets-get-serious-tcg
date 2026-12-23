import { BUILT_IN_CARD_OWNERS, findActorLeaks, findEmailLeaks } from '../../../shared/ai/anonymize.ts'
import {
  HIDDEN_INFORMATION,
  type Actor,
  type Certainty,
  type GameFacts,
  type LogEvent,
  type ReviewGameInput,
} from '../../../shared/ai/gameInput.ts'
import { MAX_EVENT_TEXT_CHARS, MAX_LOG_EVENTS } from '../../../shared/ai/limits.ts'
import {
  aliasNames,
  hasNameFragment,
  LINE_REMOVED,
  nameKey,
  normalizeText,
  spacelessKey,
  UNREAD_LINE,
  type LogNames,
} from './anonymizeLog'

export const PARSER_VERSION = 2

export interface ParseOptions {
  /**
   * Card names the caller can vouch for (the user's deck list, card data). Only
   * these may keep a possessive ("Tester's Plan") in event text or card lists;
   * card names read from the log itself never vouch for themselves.
   */
  knownCardNames?: readonly string[]
}

export interface ParsedGameV2 {
  parserVersion: 2
  players: { meFound: boolean; opponentFound: boolean }
  events: LogEvent[]
  facts: GameFacts
  hiddenInformation: (typeof HIDDEN_INFORMATION)[number][]
  stats: ReviewGameInput['stats']
  warnings: string[]
}

type EventType = LogEvent['type']
type PatternId =
  | 'decided'
  | 'opening_hand'
  | 'turn_header'
  | 'turn_header_mangled'
  | 'prize'
  | 'mulligan'
  | 'wins'
  | 'conceded'

export interface LinePattern {
  id: PatternId | null
  type: EventType
  re: RegExp
  /** Capture group holding the acting (or owning) player; null when the line names none. */
  actor: number | null
  /** Capture groups holding card names. */
  cards: readonly number[]
  /** Capture group holding a count: digits, "a" or "an". */
  count: number | null
  /** A count that is true by the shape of the line ("drew Testmon" is one card). */
  fixedCount: number | null
  /** Active-voice verb: when the actor is unreadable it can only be the turn owner. */
  active: boolean
}

interface PatternOptions {
  id?: PatternId
  count?: number
  fixed?: number
  active?: boolean
}

function pattern(
  type: EventType,
  re: RegExp,
  actor: number | null,
  cards: readonly number[] = [],
  options: PatternOptions = {},
): LinePattern {
  return {
    id: options.id ?? null,
    type,
    re,
    actor,
    cards,
    count: options.count ?? null,
    fixedCount: options.fixed ?? null,
    active: options.active ?? false,
  }
}

const ACTIVE = { active: true }

/**
 * The line classifier, tried in order against a line whose player names are
 * already Player / Opponent. Actor tokens are `\S+` so a mangled token can
 * never swallow a verb. Started from parser v1's regexes.
 */
export const LINE_PATTERNS: readonly LinePattern[] = [
  pattern('other', /^Log \d+\s+Setup$/d, null),
  pattern('other', /^Pokémon Checkup$/d, null),
  pattern('other', /^Damage breakdown:$/d, null),
  pattern('other', /^\d+ drawn cards\.$/d, null),
  pattern('other', /^(.+?) was activated\.$/d, null, [1]),
  pattern('coin', /^(\S+) chose (?:heads|tails) for the opening coin flip\.$/d, 1, [], ACTIVE),
  pattern('coin', /^(\S+) won the coin toss\.$/d, 1, [], ACTIVE),
  pattern('coin', /^(\S+) decided to go (first|second)\.$/d, 1, [], { id: 'decided', active: true }),
  pattern('opening_hand', /^(\S+) drew (\d+) cards for the opening hand\.$/d, 1, [], {
    id: 'opening_hand',
    count: 2,
    active: true,
  }),
  pattern('mulligan', /^(\S+) (?:took|will take|had to take) (?:a|an|\d+) mulligans?\b.*$/d, 1, [], {
    id: 'mulligan',
    active: true,
  }),
  pattern('other', /^(\S+) (?:is|was) unable to play (?:a|any) Basic\b.*$/d, 1),
  pattern('turn_start', /^(\S+?)'s Turn$/d, 1, [], { id: 'turn_header' }),
  pattern('turn_start', /^(\S+?)s Turn$/d, 1, [], { id: 'turn_header_mangled' }),
  pattern('turn_end', /^(\S+) ended their turn\.$/d, 1, [], ACTIVE),
  pattern('prize', /^(\S+) took (a|\d+) Prize cards?\.$/d, 1, [], { id: 'prize', count: 2, active: true }),
  pattern('to_hand', /^(.+?) was added to (\S+?)'s hand\.$/d, 2, [1]),
  pattern('draw', /^(\S+) drew (a|an|\d+) cards?\.$/d, 1, [], { count: 2, active: true }),
  pattern('draw', /^(\S+) drew (.+?)\.$/d, 1, [2], { fixed: 1, active: true }),
  pattern('discard', /^(\S+) discarded (a|an|\d+) cards?\.$/d, 1, [], { count: 2, active: true }),
  pattern('discard', /^(\S+) discarded (.+?)\.$/d, 1, [2], { fixed: 1, active: true }),
  pattern('discard', /^(\d+) cards? (?:was|were) discarded from (\S+?)'s (.+?)\.$/d, 2, [3], { count: 1 }),
  pattern('shuffle', /^(\S+) shuffled their deck\.$/d, 1, [], ACTIVE),
  pattern('shuffle', /^(\S+) shuffled (a|an|\d+) cards? into their deck\.$/d, 1, [], { count: 2, active: true }),
  pattern('play_pokemon', /^(\S+) played (.+?) to the (?:Active Spot|Bench)\.$/d, 1, [2], ACTIVE),
  pattern('play_trainer', /^(\S+) played (.+?) to the Stadium spot\.$/d, 1, [2], ACTIVE),
  pattern('play_trainer', /^(\S+) played (.+?)\.$/d, 1, [2], ACTIVE),
  pattern('attach', /^(\S+) attached (.+?) to (.+?)(?: on the Bench| in the Active Spot)?\.$/d, 1, [2, 3], ACTIVE),
  pattern('evolve', /^(\S+) evolved (.+?) to (.+?) (?:on the Bench|in the Active Spot)\.$/d, 1, [2, 3], ACTIVE),
  pattern('retreat', /^(\S+) retreated (.+?) to the Bench\.$/d, 1, [2], ACTIVE),
  pattern('switch', /^(\S+?)'s (.+?) is now in the Active Spot\.$/d, 1, [2]),
  pattern('switch', /^(\S+?)'s (.+?) was switched with (\S+?)'s (.+?) to become the Active Pokémon\.$/d, 1, [2, 4]),
  pattern('use', /^(\S+?)'s (.+?) used (.+?) on (\S+?)'s (.+?) for (\d+) damage\.$/d, 1, [2, 5], {
    count: 6,
    active: true,
  }),
  pattern('use', /^(\S+?)'s (.+?) used (.+?)\.$/d, 1, [2], ACTIVE),
  pattern('knockout', /^(\S+?)'s (.+?) was Knocked Out!$/d, 1, [2]),
  pattern('damage', /^(\S+) put (\d+) damage counters? on (\S+?)'s (.+?)\.$/d, 1, [4], { count: 2, active: true }),
  pattern('damage', /^(\S+) moved (\d+) damage counters? from (\S+?)'s (.+?) to (\S+?)'s (.+?)\.$/d, 1, [4, 6], {
    count: 2,
    active: true,
  }),
  pattern(
    'damage',
    /^(\d+) damage counters? (?:was|were) placed on (\S+?)'s (.+?) for the Special Condition (.+?)\.$/d,
    2,
    [3],
    { count: 1 },
  ),
  pattern('other', /^(\S+?)'s (.+?) is now (?:Poisoned|Burned|Asleep|Confused|Paralyzed)\.$/d, 1, [2]),
  pattern('result', /^(\S+) conceded\.$/d, 1, [], { id: 'conceded' }),
  pattern('result', /^(\S+) wins\.$/d, 1, [], { id: 'wins' }),
  pattern('other', /^(\S+) chose (.+)$/d, 1, [], ACTIVE),
]

const ALIAS_ME = 'Player'
const ALIAS_OPPONENT = 'Opponent'
const MAX_LINE_CHARS = 600
const MAX_BULLET_CHARS = 2000
const MAX_CARD_CHARS = 80
const MAX_CARDS_PER_EVENT = 20
const MAX_OPENING_HAND = 8
const MAX_REPAIR_DEPTH = 3
const PRIZES_TO_WIN = 6
const MAX_RULE_CHARS = 40

const BULLET = /^•\s*(.*)$/
const SUB_LINE = /^-\s+(.*)$/
const TURN_PREFIX = /^Turn # \d+ - /
const OPENING_HAND_RAW = /^(.+?) drew 7 cards for the opening hand\.$/
const TURN_HEADER_RAW = /^(.+?)'s Turn$/
const CONCEDED_THEN_WINS = /^(\S+ conceded\.)\s+(\S+ wins\.)$/

export interface PlayerDetection {
  me: string | null
  /** Null when there is no second name or when more than two names appear. */
  opponent: string | null
  /** More than two distinct names on opening-hand lines and turn headers: nobody can tell who the opponent is. */
  ambiguous: boolean
  /** Every distinct player name found (raw, device only). */
  names: string[]
  /**
   * Exactly two names, and each of them owns a well-formed turn header
   * ("<name>'s Turn"). A second name that only appears in an opening-hand line,
   * or a log with a single header in total, is not confirmed. Neither are two
   * names that only differ by spaces or format marks ("Rival catty" and
   * "Rivalcatty"): the aliases could not tell them apart.
   */
  confirmed: boolean
}

function normalizeLine(line: string): string {
  return normalizeText(line).replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').trim().replace(TURN_PREFIX, '')
}

/**
 * Who the players are: the names on opening-hand lines and turn headers. More
 * than two distinct names (a junk line, a third name on a header) is ambiguous
 * and leaves the opponent unset. Raw names: never put them in output.
 */
export function detectPlayers(text: string, myUsername: string): PlayerDetection {
  const lines = text.split(/\r?\n/).map(normalizeLine)
  const names: string[] = []
  const add = (name: string): void => {
    const key = nameKey(name)
    if (key !== '' && !names.some(known => nameKey(known) === key)) names.push(name.trim())
  }
  for (const line of lines) {
    const m = OPENING_HAND_RAW.exec(line)
    if (m) add(m[1])
  }
  const headerKeys = new Set<string>()
  for (const line of lines) {
    const m = TURN_HEADER_RAW.exec(line)
    if (m) {
      add(m[1])
      headerKeys.add(nameKey(m[1]))
    }
  }
  const wanted = nameKey(myUsername)
  const me = wanted === '' ? null : (names.find(name => nameKey(name) === wanted) ?? null)
  const ambiguous = names.length > 2
  const opponent = ambiguous ? null : (names.find(name => name !== me) ?? null)
  const confirmed =
    me !== null &&
    opponent !== null &&
    !ambiguous &&
    spacelessKey(me) !== spacelessKey(opponent) &&
    [me, opponent].every(name => headerKeys.has(nameKey(name)))
  return { me, opponent, ambiguous, names, confirmed }
}

/** The two players as raw names (device only). */
export function detectPlayerNames(text: string, myUsername: string): LogNames {
  const { me, opponent } = detectPlayers(text, myUsername)
  return { me, opponent }
}

type Side = 'me' | 'opponent'

interface Located {
  pattern: LinePattern
  match: RegExpExecArray
}

function sideOf(token: string | null): Side | null {
  if (token === ALIAS_ME) return 'me'
  if (token === ALIAS_OPPONENT) return 'opponent'
  return null
}

function aliasOf(actor: Actor): string | null {
  if (actor === 'me') return ALIAS_ME
  if (actor === 'opponent') return ALIAS_OPPONENT
  return null
}

function other(actor: Actor): Actor {
  if (actor === 'me') return 'opponent'
  if (actor === 'opponent') return 'me'
  return 'unknown'
}

/** First pattern whose actor resolves; else the first one that matched with an unreadable actor. */
function locate(body: string): Located | null {
  let unreadable: Located | null = null
  for (const candidate of LINE_PATTERNS) {
    const match = candidate.re.exec(body)
    if (match === null) continue
    const token = candidate.actor === null ? null : match[candidate.actor]
    if (candidate.actor === null || sideOf(token) !== null) return { pattern: candidate, match }
    unreadable ??= { pattern: candidate, match }
  }
  return unreadable
}

function isGlueBoundary(body: string, i: number): boolean {
  return /[A-Z]/.test(body[i]) && /[a-z.!]/.test(body[i - 1])
}

/**
 * A line glued to the next one ("...on the BenchOne's X used Y."): the longest
 * prefix that is a complete known line, and what was glued after it.
 */
function splitGlued(body: string): { prefix: string; rest: string } | null {
  if (body.length > MAX_EVENT_TEXT_CHARS) return null
  for (let i = body.length - 1; i >= 8; i--) {
    if (!isGlueBoundary(body, i)) continue
    const head = body.slice(0, i)
    const prefixes = /[.!]$/.test(head) ? [head] : [`${head}.`, head]
    const prefix = prefixes.find(candidate => locate(candidate) !== null)
    if (prefix !== undefined) return { prefix, rest: body.slice(i) }
  }
  return null
}

function clipText(text: string): string {
  return text.length > MAX_EVENT_TEXT_CHARS ? `${text.slice(0, MAX_EVENT_TEXT_CHARS - 1)}…` : text
}

function cleanCards(raw: readonly (string | undefined)[], names: LogNames): string[] {
  const cards: string[] = []
  for (const value of raw) {
    const name = (value ?? '').trim().slice(0, MAX_CARD_CHARS)
    if (name === '' || /^an? cards?$/i.test(name)) continue
    if (hasNameFragment(name, names)) continue
    cards.push(name)
    if (cards.length >= MAX_CARDS_PER_EVENT) break
  }
  return cards
}

function parseCount(token: string | undefined): number | null {
  if (token === undefined) return null
  if (token === 'a' || token === 'an') return 1
  const n = Number.parseInt(token, 10)
  return Number.isFinite(n) ? n : null
}

function unknownFacts(): GameFacts {
  const unknown = { value: null, certainty: 'unknown' as const, rule: null }
  return {
    firstOrSecond: unknown,
    result: unknown,
    endReason: unknown,
    turnCount: unknown,
    prizesTakenMe: unknown,
    prizesTakenOpponent: unknown,
    openingHand: unknown,
    mulligansMe: unknown,
    mulligansOpponent: unknown,
  }
}

interface Tally {
  n: number
  inferred: boolean
}

interface Draft {
  actor: Actor
  type: EventType
  cards: string[]
  count: number | null
  text: string
  certainty: Certainty
  inferredFrom: LogEvent['inferredFrom']
}

function emptyResult(lines: number, warnings: string[], meFound: boolean, opponentFound: boolean): ParsedGameV2 {
  return {
    parserVersion: 2,
    players: { meFound, opponentFound },
    events: [],
    facts: unknownFacts(),
    hiddenInformation: [...HIDDEN_INFORMATION],
    stats: { lines, observed: 0, inferred: 0, unknown: 0, removed: 0, truncated: true },
    warnings,
  }
}

/**
 * Reads one PTCG Live game log for the AI review. Every event says how sure the
 * parse is (observed, inferred with the rule named, or unknown), player names
 * become Player / Opponent before anything else happens, and board state is
 * not reconstructed: what the log does not print stays unknown.
 */
export function parseGameLogV2(text: string, myUsername: string, options: ParseOptions = {}): ParsedGameV2 {
  return parseGameLogV2WithNames(text, myUsername, options).parsed
}

export interface ParseWithNames {
  parsed: ParsedGameV2
  /**
   * DEVICE ONLY. Every real name the log held, whatever its length: both
   * players and each other actor token that could not be resolved. For
   * scrubbing other text on this device; never send, store or log.
   */
  deviceOnlyNames: string[]
  /** Raw detection result (device only). */
  detected: PlayerDetection
  /** Actor tokens in readable lines that look like neither player (a third name). */
  foreignActors: string[]
  /** A player name equals a card name in the log (a card mention was read as the player). */
  nameAsCard: boolean
}

/** Same parse, plus what the builder needs to refuse a log it cannot anonymize. */
export function parseGameLogV2WithNames(
  text: string,
  myUsername: string,
  options: ParseOptions = {},
): ParseWithNames {
  const detected = detectPlayers(text, myUsername)
  const found: Found = { otherActors: new Set<string>(), foreignActors: new Set<string>(), nameAsCard: false }
  const parsed = parseLog(text, detected, options, found)
  return {
    parsed,
    deviceOnlyNames: [...new Set([...detected.names, ...found.otherActors])],
    detected,
    foreignActors: [...found.foreignActors],
    nameAsCard: found.nameAsCard,
  }
}

interface Found {
  otherActors: Set<string>
  foreignActors: Set<string>
  nameAsCard: boolean
}

const POSSESSIVE = /(?<![\p{L}\p{N}_])([^\s'’]+)['’]s(?=\s)/gu
const ALIAS_AS_CARD = /(?<![\p{L}\p{N}_])(?:Player|Opponent)(?![\p{L}\p{N}_])/u

function sharesFragment(a: string, b: string): boolean {
  for (let i = 0; i + 3 <= a.length; i++) if (b.includes(a.slice(i, i + 3))) return true
  return false
}

function parseLog(text: string, detected: PlayerDetection, options: ParseOptions, seen: Found): ParsedGameV2 {
  const rawLines = text.split(/\r?\n/).map(line => line.trim())
  const nonEmpty = rawLines.filter(line => line !== '')
  const names: LogNames = { me: detected.me, opponent: detected.opponent }
  const knownKeys = [names.me, names.opponent].filter((n): n is string => n !== null).map(nameKey)

  if (names.me === null) {
    const warning = nonEmpty.length === 0 ? 'The log is empty' : 'The username does not match any player in this log'
    return emptyResult(nonEmpty.length, [warning], false, names.opponent !== null)
  }

  const warnings: string[] = []
  if (detected.ambiguous) warnings.push('More than two player names appear in this log')
  else if (names.opponent === null) warnings.push('Could not find the opponent in this log')

  const events: LogEvent[] = []
  let turn = 0
  let turnPlayer: Actor = 'unknown'
  let lastTop: LogEvent | null = null
  let capped = false
  let linesRead = 0

  let observedHeaders = 0
  let repairedHeaders = 0
  let firstTurnOwner: Actor = 'unknown'
  let decided: { side: Side; choice: string } | null = null
  let winner: Side | null = null
  let resultLineSeen = false
  let conceded = false
  let openingHandEventId: string | null = null
  const prizes: Record<Side, Tally> = { me: { n: 0, inferred: false }, opponent: { n: 0, inferred: false } }
  const mulligans: Record<Side, Tally> = { me: { n: 0, inferred: false }, opponent: { n: 0, inferred: false } }

  const emit = (draft: Draft, sub: boolean): LogEvent | null => {
    if (events.length >= MAX_LOG_EVENTS) {
      capped = true
      return null
    }
    const event: LogEvent = {
      id: `e${events.length + 1}`,
      parentId: sub && lastTop !== null ? lastTop.id : null,
      turn,
      turnPlayer,
      actor: draft.actor,
      type: draft.type,
      cards: draft.cards,
      count: draft.count,
      text: clipText(draft.text),
      certainty: draft.certainty,
      inferredFrom: draft.inferredFrom,
    }
    events.push(event)
    if (event.parentId === null) lastTop = event
    return event
  }

  const unknownDraft = (): Draft => ({
    actor: 'unknown',
    type: 'other',
    cards: [],
    count: null,
    text: UNREAD_LINE,
    certainty: 'unknown',
    inferredFrom: null,
  })

  const draftFor = (found: Located, body: string, sub: boolean, repaired: boolean, fromGlue: boolean): Draft => {
    const { pattern: p, match } = found
    const token = p.actor === null ? null : match[p.actor]
    const side = sideOf(token)
    const readable = p.actor === null || side !== null
    const parentActor: Actor = lastTop?.actor ?? 'unknown'

    let actor: Actor
    let certainty: Certainty = 'observed'
    let inferredFrom: LogEvent['inferredFrom'] = null
    let text = body

    if (p.actor === null) {
      actor = 'unknown'
      if (sub && parentActor !== 'unknown') {
        actor = parentActor
        certainty = 'inferred'
        inferredFrom = 'previous_line'
      }
    } else if (side !== null) {
      actor = side
    } else if (p.active && turnPlayer !== 'unknown' && !fromGlue) {
      const alias = aliasOf(turnPlayer) ?? ALIAS_ME
      const span = match.indices?.[p.actor]
      actor = turnPlayer
      certainty = 'inferred'
      inferredFrom = 'turn_owner'
      if (span !== undefined) text = `${body.slice(0, span[0])}${alias}${body.slice(span[1])}`
    } else {
      return unknownDraft()
    }

    if (repaired && certainty === 'observed') {
      certainty = 'inferred'
      inferredFrom = 'repair'
    } else if (repaired && inferredFrom === 'turn_owner') {
      inferredFrom = 'repair'
    }
    if (!readable && actor === 'unknown') return unknownDraft()

    const removed = hasNameFragment(text, names)
    const countGroup = p.count === null ? undefined : match[p.count]
    const cards = removed ? [] : cleanCards(p.cards.map(group => match[group]), names)
    if (cards.some(card => ALIAS_AS_CARD.test(card))) seen.nameAsCard = true
    return {
      actor,
      type: p.type,
      cards,
      count: p.fixedCount ?? parseCount(countGroup),
      text: removed ? LINE_REMOVED : text,
      certainty,
      inferredFrom,
    }
  }

  const headerDraft = (found: Located, body: string, repaired: boolean): Draft => {
    const { pattern: p, match } = found
    const side = sideOf(match[1])
    let owner: Actor
    let certainty: Certainty
    let inferredFrom: LogEvent['inferredFrom'] = null
    if (p.id === 'turn_header' && side !== null && !repaired) {
      owner = side
      certainty = 'observed'
    } else {
      owner = side ?? other(turnPlayer)
      certainty = owner === 'unknown' ? 'unknown' : 'inferred'
      inferredFrom = owner === 'unknown' ? null : 'repair'
    }
    turn += 1
    turnPlayer = owner
    if (certainty === 'observed') observedHeaders += 1
    else repairedHeaders += 1
    if (turn === 1) firstTurnOwner = owner
    const alias = aliasOf(owner)
    const readable =
      certainty === 'observed'
        ? (hasNameFragment(body, names) ? LINE_REMOVED : body)
        : alias === null
          ? 'Turn header unreadable'
          : `${alias}'s Turn`
    return { actor: owner, type: 'turn_start', cards: [], count: null, text: readable, certainty, inferredFrom }
  }

  const record = (found: Located, event: LogEvent): void => {
    const id = found.pattern.id
    const side = event.actor === 'me' ? 'me' : event.actor === 'opponent' ? 'opponent' : null
    if (id === 'decided' && side !== null && event.certainty === 'observed') {
      decided = { side, choice: found.match[2] }
    } else if (id === 'opening_hand' && side === 'me' && event.certainty === 'observed' && openingHandEventId === null) {
      openingHandEventId = event.id
    } else if (id === 'prize' && side !== null) {
      prizes[side].n += event.count ?? 1
      if (event.certainty !== 'observed') prizes[side].inferred = true
    } else if (id === 'mulligan' && side !== null) {
      mulligans[side].n += 1
      if (event.certainty !== 'observed') mulligans[side].inferred = true
    } else if (id === 'wins' && side !== null) {
      resultLineSeen = true
      if (event.certainty === 'observed' && winner === null) winner = side
    } else if (id === 'conceded' && side !== null) {
      conceded = true
    }
  }

  const vouchedOwners = new Set(
    (options.knownCardNames ?? []).flatMap(card => [...card.matchAll(POSSESSIVE)].map(m => nameKey(m[1]))),
  )

  /**
   * An owner of a possessive in a readable line that is no alias, built-in
   * trainer or vouched card owner may be a person's name: the line is swept
   * anyway, and the owner is reported (device only) so later scrubbing knows it.
   */
  const notePossessiveOwners = (body: string): void => {
    for (const m of body.matchAll(POSSESSIVE)) {
      const owner = m[1]
      if (owner === ALIAS_ME || owner === ALIAS_OPPONENT) continue
      const through = body.slice(0, (m.index ?? 0) + owner.length)
      if (BUILT_IN_CARD_OWNERS.some(builtIn => through === builtIn || through.endsWith(` ${builtIn}`))) continue
      if (vouchedOwners.has(nameKey(owner))) continue
      seen.otherActors.add(owner.slice(0, 80))
    }
  }

  const noteActorToken = (found: Located, repaired: boolean): void => {
    if (found.pattern.actor === null || found.pattern.id?.startsWith('turn_header')) return
    const token = found.match[found.pattern.actor]
    if (sideOf(token) !== null) return
    seen.otherActors.add(token.slice(0, 80))
    const key = nameKey(token)
    if (!repaired && !knownKeys.some(known => sharesFragment(key, known))) seen.foreignActors.add(token.slice(0, 80))
  }

  const processBody = (body: string, sub: boolean, repaired: boolean, depth: number, fromGlue = false): void => {
    if (capped) return
    const found = locate(body)
    if (found !== null) {
      noteActorToken(found, repaired)
      notePossessiveOwners(body)
    }
    if (found === null) {
      const glued = depth < MAX_REPAIR_DEPTH ? splitGlued(body) : null
      if (glued !== null) {
        processBody(glued.prefix, sub, true, depth + 1, fromGlue)
        processBody(aliasNames(glued.rest, names), false, true, depth + 1, true)
        return
      }
      emit(unknownDraft(), sub)
      return
    }
    const isHeader = found.pattern.id === 'turn_header' || found.pattern.id === 'turn_header_mangled'
    const draft = isHeader ? headerDraft(found, body, repaired) : draftFor(found, body, sub, repaired, fromGlue)
    const event = emit(draft, sub)
    if (event !== null && !isHeader && draft.certainty !== 'unknown') record(found, event)
  }

  const appendBullet = (body: string): void => {
    const previous = events[events.length - 1]
    const listed = BULLET.exec(body)?.[1] ?? ''
    if (previous === undefined) {
      emit(unknownDraft(), false)
      return
    }
    // A bullet under an unread line is unread too: nothing is attached to it.
    if (previous.certainty === 'unknown') return
    notePossessiveOwners(body)
    const removed = hasNameFragment(body, names)
    const line = removed ? LINE_REMOVED : `• ${listed}`
    previous.text = clipText(`${previous.text}\n${line}`)
    if (removed) return
    const room = MAX_CARDS_PER_EVENT - previous.cards.length
    const cards = cleanCards(listed.split(','), names)
    if (cards.some(card => ALIAS_AS_CARD.test(card))) seen.nameAsCard = true
    previous.cards.push(...cards.slice(0, Math.max(room, 0)))
  }

  for (const raw of rawLines) {
    if (raw === '') continue
    linesRead += 1
    if (capped) continue
    const aliased = aliasNames(raw, names).replace(/[‘’ʼ]/g, "'")
    if (BULLET.test(aliased)) {
      appendBullet(aliased.slice(0, MAX_BULLET_CHARS))
      continue
    }
    const clipped = aliased.slice(0, MAX_LINE_CHARS)
    const withoutTurn = clipped.replace(TURN_PREFIX, '')
    const subMatch = SUB_LINE.exec(withoutTurn)
    const sub = subMatch !== null && lastTop !== null
    const body = subMatch === null ? withoutTurn : subMatch[1]
    const pieces = CONCEDED_THEN_WINS.exec(body)
    if (pieces === null) processBody(body, sub, false, 0)
    else {
      processBody(pieces[1], sub, false, 0)
      processBody(pieces[2], false, false, 0)
    }
  }

  const sweep = sweepLeaks(events, options.knownCardNames ?? [])
  if (capped) warnings.push(`The log is longer than ${MAX_LOG_EVENTS} events; the end was cut`)

  const unreadableHeaders = repairedHeaders
  if (unreadableHeaders > 0) warnings.push(`${unreadableHeaders} turn header(s) could not be read cleanly`)

  const stats: ReviewGameInput['stats'] = {
    lines: linesRead,
    observed: events.filter(e => e.certainty === 'observed').length,
    inferred: events.filter(e => e.certainty === 'inferred').length,
    unknown: events.filter(e => e.certainty === 'unknown').length,
    removed: sweep,
    truncated: capped || !resultLineSeen,
  }
  if (stats.unknown > 0) warnings.push(`${stats.unknown} line(s) could not be classified`)
  if (stats.removed > 0) warnings.push(`${stats.removed} line(s) were removed because they held part of a player name`)
  if (!resultLineSeen) warnings.push('No result line found')

  // A count is observed only if every line that could change it was read.
  const unread = stats.unknown > 0 || events.some(e => e.inferredFrom === 'repair')
  const doubtful = unread || stats.truncated
  const ruleOf = (parts: (string | null)[]): string | null => {
    const rule = parts.filter((part): part is string => part !== null).join('+')
    return rule === '' ? null : rule.slice(0, MAX_RULE_CHARS)
  }
  const countFact = (tally: Tally): GameFacts['prizesTakenMe'] => ({
    value: tally.n,
    certainty: tally.inferred || doubtful ? 'inferred' : 'observed',
    rule: ruleOf([tally.inferred ? 'inferred_lines' : null, unread ? 'unread_lines' : null, stats.truncated ? 'lower_bound' : null]),
  })
  // The mulligan wording is a guess: no matching line means unknown, never "observed zero".
  const mulliganFact = (tally: Tally): GameFacts['mulligansMe'] =>
    tally.n === 0
      ? { value: null, certainty: 'unknown', rule: 'wording_unverified' }
      : {
          value: tally.n,
          certainty: 'inferred',
          rule: ruleOf(['wording_unverified', unread ? 'unread_lines' : null, stats.truncated ? 'lower_bound' : null]),
        }
  const turnsRepaired = repairedHeaders > 0

  const facts: GameFacts = {
    firstOrSecond: firstOrSecondFact(decided, firstTurnOwner),
    result: resultFact(winner, prizes),
    endReason: endReasonFact(conceded, prizes),
    turnCount: {
      value: observedHeaders + repairedHeaders,
      certainty: turnsRepaired || doubtful ? 'inferred' : 'observed',
      rule: ruleOf([turnsRepaired ? 'repaired_header' : null, unread ? 'unread_lines' : null, stats.truncated ? 'lower_bound' : null]),
    },
    prizesTakenMe: countFact(prizes.me),
    prizesTakenOpponent: countFact(prizes.opponent),
    openingHand: openingHandFact(events, openingHandEventId),
    mulligansMe: mulliganFact(mulligans.me),
    mulligansOpponent: mulliganFact(mulligans.opponent),
  }

  return {
    parserVersion: 2,
    players: { meFound: true, opponentFound: names.opponent !== null },
    events,
    facts,
    hiddenInformation: HIDDEN_INFORMATION.filter(h => h !== 'my_unrevealed_prizes' || prizes.me.n < PRIZES_TO_WIN),
    stats,
    warnings,
  }
}

function firstOrSecondFact(
  decided: { side: Side; choice: string } | null,
  firstTurnOwner: Actor,
): GameFacts['firstOrSecond'] {
  if (decided !== null && (decided.choice === 'first' || decided.choice === 'second')) {
    const mine = decided.side === 'me' ? decided.choice : decided.choice === 'first' ? 'second' : 'first'
    return { value: mine, certainty: 'observed', rule: null }
  }
  if (firstTurnOwner === 'me' || firstTurnOwner === 'opponent') {
    return { value: firstTurnOwner === 'me' ? 'first' : 'second', certainty: 'inferred', rule: 'first_turn_owner' }
  }
  return { value: null, certainty: 'unknown', rule: null }
}

function resultFact(winner: Side | null, prizes: Record<Side, Tally>): GameFacts['result'] {
  if (winner !== null) return { value: winner === 'me' ? 'win' : 'loss', certainty: 'observed', rule: null }
  const mine = prizes.me.n >= PRIZES_TO_WIN
  const theirs = prizes.opponent.n >= PRIZES_TO_WIN
  if (mine !== theirs) return { value: mine ? 'win' : 'loss', certainty: 'inferred', rule: 'six_prizes' }
  return { value: null, certainty: 'unknown', rule: null }
}

function endReasonFact(conceded: boolean, prizes: Record<Side, Tally>): GameFacts['endReason'] {
  if (conceded) return { value: 'concession', certainty: 'observed', rule: null }
  if (prizes.me.n >= PRIZES_TO_WIN || prizes.opponent.n >= PRIZES_TO_WIN) {
    return { value: 'prizes', certainty: 'inferred', rule: 'six_prizes' }
  }
  return { value: null, certainty: 'unknown', rule: null }
}

function openingHandFact(events: readonly LogEvent[], eventId: string | null): GameFacts['openingHand'] {
  if (eventId !== null) {
    const listed = events.find(e => e.parentId === eventId && e.cards.length > 0)
    if (listed !== undefined) return { value: listed.cards.slice(0, MAX_OPENING_HAND), certainty: 'observed', rule: null }
  }
  return { value: null, certainty: 'unknown', rule: null }
}

/**
 * Last line of defence: any text line the shared leak checks would flag (a raw
 * actor, an e-mail address, a possessive owner that is neither an alias nor a
 * trainer from the shared list nor a vouched card) is replaced, and so is any
 * card name that fails the same rule. Names read from the log never vouch for
 * themselves. Returns how many lines are removed.
 */
function sweepLeaks(events: LogEvent[], cardNames: readonly string[]): number {
  let removed = 0
  for (const event of events) {
    const lines = event.text.split('\n')
    const flagged = new Set([
      ...findActorLeaks(lines, { cardNames }),
      ...lines.flatMap((line, i) => (findEmailLeaks(line).length > 0 ? [i] : [])),
    ])
    if (flagged.size > 0) {
      event.text = lines.map((line, i) => (flagged.has(i) ? LINE_REMOVED : line)).join('\n')
      event.cards = []
    } else {
      event.cards = event.cards.filter(card => findActorLeaks([card], { cardNames }).length === 0 && findEmailLeaks(card).length === 0)
    }
    removed += event.text.split('\n').filter(line => line === LINE_REMOVED).length
  }
  return removed
}
