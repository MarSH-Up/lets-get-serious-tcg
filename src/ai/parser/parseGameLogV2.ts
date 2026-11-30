import { findActorLeaks, findEmailLeaks } from '../../../shared/ai/anonymize.ts'
import {
  HIDDEN_INFORMATION,
  type Actor,
  type Certainty,
  type GameFacts,
  type LogEvent,
  type ReviewGameInput,
} from '../../../shared/ai/gameInput.ts'
import { MAX_EVENT_TEXT_CHARS, MAX_LOG_EVENTS } from '../../../shared/ai/limits.ts'
import { aliasNames, hasNameFragment, LINE_REMOVED, type LogNames } from './anonymizeLog'

export const PARSER_VERSION = 2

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

const BULLET = /^•\s*(.*)$/
const SUB_LINE = /^-\s+(.*)$/
const TURN_PREFIX = /^Turn # \d+ - /
const OPENING_HAND_RAW = /^(.+?) drew 7 cards for the opening hand\.$/
const TURN_HEADER_RAW = /^(.+?)'s Turn$/
const CONCEDED_THEN_WINS = /^(\S+ conceded\.)\s+(\S+ wins\.)$/

/** Who the two players are, read like parser v1 (opening hands, then turn headers). Raw names: never put them in output. */
export function detectPlayerNames(text: string, myUsername: string): LogNames {
  const lines = text.split(/\r?\n/).map(line => line.trim().replace(TURN_PREFIX, ''))
  const names: string[] = []
  for (const line of lines) {
    const m = OPENING_HAND_RAW.exec(line)
    if (m && !names.includes(m[1])) names.push(m[1])
  }
  if (names.length < 2) {
    for (const line of lines) {
      const m = TURN_HEADER_RAW.exec(line)
      if (m && !names.includes(m[1])) names.push(m[1])
    }
  }
  const wanted = myUsername.trim().toLowerCase()
  const me = wanted === '' ? null : (names.find(name => name.toLowerCase() === wanted) ?? null)
  const opponent = names.find(name => name !== me && name.toLowerCase() !== me?.toLowerCase()) ?? null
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
export function parseGameLogV2(text: string, myUsername: string): ParsedGameV2 {
  return parseGameLogV2WithNames(text, myUsername).parsed
}

/**
 * Same parse, plus the real names the log held: both players and every other
 * actor token that could not be resolved. DEVICE ONLY: used to scrub other
 * text on this device, never to be sent, stored or logged.
 */
export function parseGameLogV2WithNames(
  text: string,
  myUsername: string,
): { parsed: ParsedGameV2; deviceOnlyNames: string[] } {
  const otherActors = new Set<string>()
  const parsed = parseLog(text, myUsername, otherActors)
  const detected = detectPlayerNames(text, myUsername)
  const deviceOnlyNames = [detected.me, detected.opponent, ...otherActors].filter(
    (name): name is string => name !== null && name.trim().length >= 3,
  )
  return { parsed, deviceOnlyNames: [...new Set(deviceOnlyNames)] }
}

function parseLog(text: string, myUsername: string, otherActors: Set<string>): ParsedGameV2 {
  const rawLines = text.split(/\r?\n/).map(line => line.trim())
  const nonEmpty = rawLines.filter(line => line !== '')
  const names = detectPlayerNames(text, myUsername)

  if (names.me === null) {
    const warning = nonEmpty.length === 0 ? 'The log is empty' : 'The username does not match any player in this log'
    return emptyResult(nonEmpty.length, [warning], false, names.opponent !== null)
  }

  const warnings: string[] = []
  if (names.opponent === null) warnings.push('Could not find the opponent in this log')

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

  const unknownDraft = (body: string): Draft => ({
    actor: 'unknown',
    type: 'other',
    cards: [],
    count: null,
    text: guardText(body),
    certainty: 'unknown',
    inferredFrom: null,
  })

  /** A fragment of a name left in the text: the line is replaced, never kept. */
  function guardText(body: string): string {
    return hasNameFragment(body, names) ? LINE_REMOVED : body
  }

  const draftFor = (found: Located, body: string, sub: boolean, repaired: boolean): Draft => {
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
    } else if (p.active && turnPlayer !== 'unknown') {
      const alias = aliasOf(turnPlayer) ?? ALIAS_ME
      const span = match.indices?.[p.actor]
      actor = turnPlayer
      certainty = 'inferred'
      inferredFrom = 'turn_owner'
      if (span !== undefined) text = `${body.slice(0, span[0])}${alias}${body.slice(span[1])}`
    } else {
      return unknownDraft(body)
    }

    if (repaired && certainty === 'observed') {
      certainty = 'inferred'
      inferredFrom = 'repair'
    } else if (repaired && inferredFrom === 'turn_owner') {
      inferredFrom = 'repair'
    }
    if (!readable && actor === 'unknown') return unknownDraft(body)

    const removed = hasNameFragment(text, names)
    const countGroup = p.count === null ? undefined : match[p.count]
    return {
      actor,
      type: p.type,
      cards: removed ? [] : cleanCards(p.cards.map(group => match[group]), names),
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
    const readable = certainty === 'observed' ? guardText(body) : `${alias === null ? 'Turn header unreadable' : `${alias}'s Turn`}`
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

  const processBody = (body: string, sub: boolean, repaired: boolean, depth: number): void => {
    if (capped) return
    const found = locate(body)
    if (found !== null && found.pattern.actor !== null) {
      const token = found.match[found.pattern.actor]
      if (sideOf(token) === null && !found.pattern.id?.startsWith('turn_header')) otherActors.add(token.slice(0, 80))
    }
    if (found === null) {
      const glued = depth < MAX_REPAIR_DEPTH ? splitGlued(body) : null
      if (glued !== null) {
        processBody(glued.prefix, sub, true, depth + 1)
        processBody(glued.rest, false, true, depth + 1)
        return
      }
      emit(unknownDraft(body), sub)
      return
    }
    const isHeader = found.pattern.id === 'turn_header' || found.pattern.id === 'turn_header_mangled'
    const draft = isHeader ? headerDraft(found, body, repaired) : draftFor(found, body, sub, repaired)
    const event = emit(draft, sub)
    if (event !== null && !isHeader && draft.certainty !== 'unknown') record(found, event)
  }

  const appendBullet = (body: string): void => {
    const previous = events[events.length - 1]
    const listed = BULLET.exec(body)?.[1] ?? ''
    if (previous === undefined) {
      emit(unknownDraft(body), false)
      return
    }
    const removed = hasNameFragment(body, names)
    const line = removed ? LINE_REMOVED : `• ${listed}`
    previous.text = clipText(`${previous.text}\n${line}`)
    if (removed) return
    const room = MAX_CARDS_PER_EVENT - previous.cards.length
    previous.cards.push(...cleanCards(listed.split(','), names).slice(0, Math.max(room, 0)))
  }

  for (const raw of rawLines) {
    if (raw === '') continue
    linesRead += 1
    if (capped) continue
    const aliased = aliasNames(raw, names)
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

  const sweep = sweepLeaks(events)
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

  const countFact = (tally: Tally, extra?: string): GameFacts['prizesTakenMe'] => {
    const rules = [tally.inferred ? 'includes_inferred_lines' : null, extra ?? null, stats.truncated ? 'lower_bound' : null]
    const rule = rules.filter((r): r is string => r !== null).join('+')
    return { value: tally.n, certainty: tally.inferred ? 'inferred' : 'observed', rule: rule === '' ? null : rule }
  }

  const facts: GameFacts = {
    firstOrSecond: firstOrSecondFact(decided, firstTurnOwner),
    result: resultFact(winner, prizes),
    endReason: endReasonFact(conceded, prizes),
    turnCount: {
      value: observedHeaders + repairedHeaders,
      certainty: repairedHeaders > 0 ? 'inferred' : 'observed',
      rule: [repairedHeaders > 0 ? 'includes_repaired_header' : null, stats.truncated ? 'lower_bound' : null]
        .filter((r): r is string => r !== null)
        .join('+') || null,
    },
    prizesTakenMe: countFact(prizes.me),
    prizesTakenOpponent: countFact(prizes.opponent),
    openingHand: openingHandFact(events, openingHandEventId),
    mulligansMe: countFact(mulligans.me),
    mulligansOpponent: countFact(mulligans.opponent),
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
 * actor, an e-mail address) is replaced. Card names the log itself printed
 * ("Tester's Plan") are allowed as possessives, as the shared check documents.
 * Returns how many lines are removed.
 */
function sweepLeaks(events: LogEvent[]): number {
  let removed = 0
  const cardNames = [...new Set(events.flatMap(event => event.cards))]
  for (const event of events) {
    const lines = event.text.split('\n')
    const flagged = new Set([
      ...findActorLeaks(lines, { cardNames }),
      ...lines.flatMap((line, i) => (findEmailLeaks(line).length > 0 ? [i] : [])),
    ])
    if (flagged.size > 0) {
      event.text = lines.map((line, i) => (flagged.has(i) ? LINE_REMOVED : line)).join('\n')
      event.cards = []
    }
    removed += event.text.split('\n').filter(line => line === LINE_REMOVED).length
  }
  return removed
}
