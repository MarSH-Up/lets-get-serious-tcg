import type { ReviewGameInput } from './gameInput.ts'

/**
 * Leak checks run on the server before anything reaches the model (and by the
 * client parser as a last sweep). The client aliases actors; these functions
 * only detect what slipped through, so a caller rejects the request
 * (not_anonymized) or removes the line instead of repairing it.
 *
 * Every check runs on a normalized line (NFC, invisible and bidi characters
 * turned into spaces, apostrophe variants folded, unicode spaces collapsed),
 * split into sentences. All work is linear in the input size.
 *
 * Known limits, by design: a name in plain object position with no possessive
 * ("Player drew xXAshXx.") and a line with no player verb, possessive or turn
 * header ("Good game xXAshXx") pass, since no line shape marks them as a
 * player. The client aliases names before this check runs.
 */

export const ACTOR_ALIASES = ['Player', 'Opponent'] as const

/**
 * Verb phrases whose subject is a player in PTCG Live logs. Multi-word phrases
 * come first so that "will take" or "was unable to play" is matched as a whole.
 * Only the full phrase "unable to play" names a player: a Pokemon "is unable to
 * retreat" or "was unable to attack".
 */
const PLAYER_VERB_PHRASES = [
  'will take',
  'had to take',
  'has to take',
  'have to take',
  'was unable to play',
  'is unable to play',
  'drew',
  'played',
  'attached',
  'evolved',
  'retreated',
  'discarded',
  'shuffled',
  'took',
  'take',
  'chose',
  'won',
  'wins',
  'decided',
  'ended',
  'conceded',
  'put',
  'moved',
  'switched',
  'flipped',
  'revealed',
  'searched',
  'placed',
]
const PLAYER_VERBS = PLAYER_VERB_PHRASES.join('|')

/**
 * Each pattern's capture group 1 is the acting player as written in a
 * normalized sentence (an optional "Turn # N - " or "- " prefix is skipped); a
 * capture other than an alias is a leak. The subject pattern stops at a
 * passive clause ("2 cards were discarded", "1 damage counter was placed"),
 * whose subject is not a player. findActorLeaks also checks the token before
 * every player verb and every possessive owner in a sentence.
 */
const PREFIX = String.raw`^(?:Turn # \d+ - )?(?:- )?`
export const ACTOR_PATTERNS: readonly RegExp[] = [
  new RegExp(String.raw`${PREFIX}(.+?)'s Turn$`),
  new RegExp(String.raw`${PREFIX}((?:(?! (?:was|were|is|are|been) ).)+?) (?:${PLAYER_VERBS})\b`),
  /added to (\S+)'s hand/,
  new RegExp(String.raw`${PREFIX}(\S+)'s \S.*? (?:used|is now|was Knocked Out|was switched)`),
]

/**
 * Trainers whose name prefixes real card names ("N's Zoroark ex", "Boss's
 * Orders", "Black Belt's Training"). Such a possessive passes only when the
 * next word is capitalized and is not a log keyword ("Boss's Orders" passes,
 * "Boss's xXAshXx", "Boss's Turn" and "N's hand" do not), and never in the
 * turn header or subject position. A player whose handle equals one of these
 * names cannot be told apart from the card by this function alone ("on
 * Misty's Starmie"), so the client parser refuses to build a review when a
 * player's name equals one of them.
 */
export const BUILT_IN_CARD_OWNERS = [
  'N',
  'Boss',
  'Professor',
  'Black Belt',
  'Janine',
  'Lillie',
  'Iono',
  'Arven',
  'Ethan',
  'Cynthia',
  'Hop',
  'Marnie',
  'Steven',
  'Team Rocket',
  'Misty',
  'Erika',
  'Larry',
  'Sada',
  'Turo',
  'Colress',
  'Ciphermaniac',
  'Explorer',
  'Bianca',
  'Morty',
  'Jasmine',
  'Brock',
  'Trainer',
] as const

/** Capitalized words the log uses for zones and headers, never the start of a card name after a trainer's possessive. */
const LOG_KEYWORDS: ReadonlySet<string> = new Set([
  'Turn',
  'Active',
  'Bench',
  'Prize',
  'Prizes',
  'Spot',
  'Hand',
  'Deck',
  'Discard',
  'Stadium',
  'Checkup',
  'Pile',
  'Zone',
  'Lost',
])

/** Tokens that sit before a verb without being its subject: auxiliaries of passive counts and joined clauses. */
const NON_SUBJECTS: ReadonlySet<string> = new Set(['was', 'were', 'is', 'are', 'been', 'be', 'being', 'has', 'have', 'had', 'will', 'to', 'and'])

const ALIASES: readonly string[] = ACTOR_ALIASES
const OWNERS: readonly string[] = BUILT_IN_CARD_OWNERS
const MAX_CARD_NAME_CHARS = 80
/** Owners of card possessives span at most this many words ("Team Rocket's"). */
const MAX_OWNER_WORDS = 3
/** Soft hyphen, zero-width and joiner characters, bidi marks, embeddings and isolates, word joiners, BOM. */
const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g
const APOSTROPHES = /[\u2018\u2019\u201b\u02b9\u02bc\u2032\u0060\u00b4\u275c\uff07]/g
const SPACES = /\s+/g
const LEADING_MARKS = /^(?:Turn # \d+ - )?(?:[-•] ?)*/
const TURN_END = / ?Turn$/
const SENTENCE_BREAK = /(?<=[.!?]) /
const VERB_RE = new RegExp(String.raw`(?<![^ ])(?:${PLAYER_VERBS})(?![^ .,!?;:])`, 'g')
const UPPERCASE_START = /^\p{Lu}/u
const WORD_END = /[ .,!?;:)]/

/** NFC, invisible characters as spaces, one apostrophe, single ASCII spaces, trimmed. */
function normalize(line: string): string {
  return line.normalize('NFC').replace(INVISIBLE, ' ').replace(APOSTROPHES, "'").replace(SPACES, ' ').trim()
}

function sentencesOf(line: string): string[] {
  return normalize(line)
    .split(SENTENCE_BREAK)
    .map(sentence => sentence.replace(LEADING_MARKS, '').trim())
    .filter(sentence => sentence.length > 0)
}

export interface ActorLeakOptions {
  /**
   * Card names whose possessive is not a player ("Tester's Plan"). Only the
   * exact name passes, never its owner alone.
   *
   * Trust rule: pass only names you can vouch for from a source other than
   * the text being checked: on the server, its own card data; on the client,
   * the user's own deck list and loaded card data. Never pass names taken from
   * the lines under check or from the request that carries them (event card
   * groups, a client-sent deck list): a name such as "xXAshXx's Zekrom" would
   * then whitelist the username it contains.
   */
  cardNames?: readonly string[]
}

/** Card names sharing one text up to and including the "'s" (or "s'"), and the longest of them. */
interface CardGroup {
  names: Set<string>
  maxLength: number
}

/** Card names with a possessive, indexed by their text up to and including the possessive. */
interface CardIndex {
  byPrefix: ReadonlyMap<string, CardGroup>
}

function possessiveEnd(name: string): number {
  const at = name.indexOf("'s")
  if (at > 0) return at + 2
  const plural = name.indexOf("s'")
  return plural > 0 ? plural + 2 : -1
}

function buildCardIndex(cardNames: readonly string[] | undefined): CardIndex | null {
  if (cardNames === undefined || cardNames.length === 0) return null
  const byPrefix = new Map<string, CardGroup>()
  for (const raw of new Set(cardNames)) {
    const name = normalize(raw)
    if (name.length === 0 || name.length > MAX_CARD_NAME_CHARS) continue
    const end = possessiveEnd(name)
    if (end === -1) continue
    const prefix = name.slice(0, end)
    const group = byPrefix.get(prefix) ?? { names: new Set<string>(), maxLength: 0 }
    group.names.add(name)
    group.maxLength = Math.max(group.maxLength, name.length)
    byPrefix.set(prefix, group)
  }
  return byPrefix.size > 0 ? { byPrefix } : null
}

/** A possessive found in a sentence: the owner token and where the possessive ends. */
interface Possessive {
  ownerStart: number
  owner: string
  end: number
}

/** Every "X's" and plural "Xs'" in the sentence, in one left-to-right pass. */
function possessivesOf(sentence: string): Possessive[] {
  const found: Possessive[] = []
  for (let at = sentence.indexOf("'"); at !== -1; at = sentence.indexOf("'", at + 1)) {
    const next = sentence[at + 1]
    const pluralForm = sentence[at - 1] === 's' && (next === undefined || WORD_END.test(next))
    if (next !== 's' && !pluralForm) continue
    const ownerStart = sentence.lastIndexOf(' ', at - 1) + 1
    const end = next === 's' ? at + 2 : at + 1
    found.push({ ownerStart, owner: sentence.slice(ownerStart, at), end })
  }
  return found
}

/** Start indices of up to MAX_OWNER_WORDS tokens ending at ownerStart. */
function candidateStarts(sentence: string, ownerStart: number): number[] {
  const starts = [ownerStart]
  let at = ownerStart
  while (starts.length < MAX_OWNER_WORDS && at > 1) {
    const previous = sentence.lastIndexOf(' ', at - 2) + 1
    starts.push(previous)
    at = previous
  }
  return starts
}

/** The possessive belongs to an exact allowlisted card name that starts at a word and ends at a word boundary. */
function inCardName(sentence: string, possessive: Possessive, index: CardIndex): boolean {
  for (const start of candidateStarts(sentence, possessive.ownerStart)) {
    const group = index.byPrefix.get(sentence.slice(start, possessive.end))
    if (group === undefined) continue
    const limit = Math.min(sentence.length, start + group.maxLength)
    for (let end = possessive.end; end <= limit; end++) {
      if (end < sentence.length && !WORD_END.test(sentence[end])) continue
      if (group.names.has(sentence.slice(start, end))) return true
    }
  }
  return false
}

/** A built-in trainer owner, followed by a capitalized word that is not a log keyword. */
function isBuiltInCard(sentence: string, possessive: Possessive): boolean {
  const before = sentence.slice(Math.max(0, possessive.ownerStart - 20), possessive.ownerStart) + possessive.owner
  if (!OWNERS.some(owner => before === owner || before.endsWith(` ${owner}`))) return false
  const rest = sentence.slice(possessive.end + 1, possessive.end + 1 + MAX_CARD_NAME_CHARS)
  const word = rest.split(/[ .,!?;:]/, 1)[0] ?? ''
  return UPPERCASE_START.test(word) && !LOG_KEYWORDS.has(word)
}

/** Every possessive owner is an alias, a built-in card owner before a card word, or inside an allowlisted card name. */
function possessivesLeak(sentence: string, index: CardIndex | null): boolean {
  if (!sentence.includes("'")) return false
  for (const possessive of possessivesOf(sentence)) {
    if (ALIASES.includes(possessive.owner)) continue
    if (index !== null && inCardName(sentence, possessive, index)) continue
    if (isBuiltInCard(sentence, possessive)) continue
    return true
  }
  return false
}

/** The token right before every player verb is an alias, unless it is an auxiliary or joins a clause. */
function verbSubjectsLeak(sentence: string): boolean {
  for (const match of sentence.matchAll(VERB_RE)) {
    const before = sentence.slice(Math.max(0, match.index - MAX_CARD_NAME_CHARS), match.index).trimEnd()
    if (before.length === 0) continue
    const token = before.slice(before.lastIndexOf(' ') + 1)
    if (NON_SUBJECTS.has(token) || ALIASES.includes(token)) continue
    return true
  }
  return false
}

/** A turn header is exactly "<alias>'s Turn"; anything else ending in "Turn" (glued "Pl-01s Turn") leaks. */
function turnHeaderLeaks(sentence: string): boolean {
  if (!TURN_END.test(sentence)) return false
  return !ALIASES.some(alias => sentence === `${alias}'s Turn`)
}

function patternsLeak(sentence: string): boolean {
  return ACTOR_PATTERNS.some(pattern => {
    const match = pattern.exec(sentence)
    return match !== null && !ALIASES.includes(match[1])
  })
}

/** Fixed log sentences that name no player although a player verb is in them. The whole sentence must match. */
const NEUTRAL_SENTENCES: readonly RegExp[] = [/^Cards revealed from Mulligan \d+[.:]?$/]

function sentenceLeaks(sentence: string, index: CardIndex | null): boolean {
  if (NEUTRAL_SENTENCES.some(shape => shape.test(sentence))) return false
  return turnHeaderLeaks(sentence) || patternsLeak(sentence) || verbSubjectsLeak(sentence) || possessivesLeak(sentence, index)
}

/** Indices of lines where any sentence names an actor or possessive owner other than ACTOR_ALIASES. */
export function findActorLeaks(lines: readonly string[], options: ActorLeakOptions = {}): number[] {
  const index = buildCardIndex(options.cardNames)
  const leaks: number[] = []
  lines.forEach((line, i) => {
    if (sentencesOf(line).some(sentence => sentenceLeaks(sentence, index))) leaks.push(i)
  })
  return leaks
}

/**
 * Every text of a start input that the actor check reads, on the server and on
 * the client alike: each event text whole and line by line, every card name the
 * input carries (deck list, event cards, opening hand), the ids, the typed
 * labels and the fact rules. Each side passes its own vouched card names.
 */
export function startCheckLines(game: ReviewGameInput): string[] {
  const { context, facts } = game
  const eventLines = game.events.flatMap(event => {
    const parts = event.text.split('\n')
    return parts.length > 1 ? [event.text, ...parts] : [event.text]
  })
  const cardNames = [
    ...new Set([
      ...game.deckList.map(entry => entry.name),
      ...game.events.flatMap(event => event.cards),
      ...(facts.openingHand.value ?? []),
    ]),
  ]
  return [
    ...eventLines,
    ...cardNames,
    context.gameId,
    context.seriesId,
    context.myDeck.deckId,
    context.myDeck.deckVersionId,
    context.myDeck.archetypeId,
    context.myDeck.name,
    context.myDeck.versionLabel,
    context.opponent.archetypeId,
    context.opponent.name,
    context.testingPlanId,
    ...Object.values(facts).map(fact => fact.rule),
  ].filter((line): line is string => line !== null)
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/

/**
 * JSON paths (`events[3].text`, '' for the root) of every string value, and
 * of every object key, that contains an e-mail address.
 */
export function findEmailLeaks(value: unknown): string[] {
  const found: string[] = []
  const visit = (node: unknown, path: string): void => {
    if (typeof node === 'string') {
      if (EMAIL_RE.test(node)) found.push(path)
      return
    }
    if (Array.isArray(node)) {
      node.forEach((item, i) => visit(item, `${path}[${i}]`))
      return
    }
    if (typeof node === 'object' && node !== null) {
      for (const [key, child] of Object.entries(node)) {
        const childPath = path === '' ? key : `${path}.${key}`
        if (EMAIL_RE.test(key)) found.push(childPath)
        visit(child, childPath)
      }
    }
  }
  visit(value, '')
  return found
}

/** UTF-8 bytes of JSON.stringify(value); 0 when the value has no JSON form. */
export function byteLength(value: unknown): number {
  const text = JSON.stringify(value)
  return text === undefined ? 0 : new TextEncoder().encode(text).length
}
