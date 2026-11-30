/**
 * Leak checks run on the server before anything reaches the model (and by the
 * client parser as a last sweep). The client aliases actors; these functions
 * only detect what slipped through, so a caller rejects the request
 * (not_anonymized) or removes the line instead of repairing it.
 *
 * Every check runs on a normalized line (NFC, invisible characters removed,
 * curly apostrophes and unicode spaces folded, spaces collapsed), split into
 * sentences. All work is linear in the line length.
 */

export const ACTOR_ALIASES = ['Player', 'Opponent'] as const

/** Verbs whose sentence subject is a player in PTCG Live logs. */
const PLAYER_VERBS = [
  'drew',
  'played',
  'attached',
  'evolved',
  'retreated',
  'discarded',
  'shuffled',
  'took',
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
].join('|')

/**
 * Each pattern's capture group 1 is the acting player as written in a
 * normalized sentence (an optional "Turn # N - " or "- " prefix is skipped) (see findActorLeaks); a capture other than an alias is a
 * leak. The subject pattern stops at a passive clause ("2 cards were
 * discarded", "1 damage counter was placed"), whose subject is not a player.
 * Possessive owners anywhere in a sentence are checked separately.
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
 * Orders", "Black Belt's Training"). A possessive owned by one of them is a
 * card, never a player, except in the turn header and the subject position,
 * which the patterns above check without this list.
 */
const CARD_OWNERS: readonly string[] = [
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
]

const ALIASES: readonly string[] = ACTOR_ALIASES
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g
const APOSTROPHES = /[\u2018\u2019\u02bc\u2032\u0060\u00b4\uff07]/g
const SPACES = /\s+/g
const LEADING_MARKS = /^(?:Turn # \d+ - )?(?:[-•] ?)*/
const TURN_END = / ?Turn$/
const SENTENCE_BREAK = /(?<=[.!?]) /

/** NFC, no invisible characters, one apostrophe, single ASCII spaces, trimmed. */
function normalize(line: string): string {
  return line.normalize('NFC').replace(INVISIBLE, '').replace(APOSTROPHES, "'").replace(SPACES, ' ').trim()
}

function sentencesOf(line: string): string[] {
  return normalize(line)
    .split(SENTENCE_BREAK)
    .map(sentence => sentence.replace(LEADING_MARKS, '').trim())
    .filter(sentence => sentence.length > 0)
}

export interface ActorLeakOptions {
  /**
   * Card names the caller knows (deck list, event cards, card knowledge). A
   * possessive inside one of them ("Tester's Plan") is not a player. Only the
   * exact name is allowed, never its owner alone.
   */
  cardNames?: readonly string[]
}

/** Start indices of every "'s" that sits inside an allowlisted card name. */
function allowedPossessives(sentence: string, cardNames: readonly string[]): Set<number> {
  const allowed = new Set<number>()
  for (const name of cardNames) {
    const inner = name.indexOf("'s")
    if (inner <= 0) continue
    for (let at = sentence.indexOf(name); at !== -1; at = sentence.indexOf(name, at + 1)) {
      const boundaryBefore = at === 0 || sentence[at - 1] === ' '
      if (boundaryBefore) allowed.add(at + inner)
    }
  }
  return allowed
}

function isCardOwner(before: string): boolean {
  return CARD_OWNERS.some(owner => before === owner || before.endsWith(` ${owner}`))
}

/** Every possessive owner in the sentence is an alias, a card owner or part of an allowlisted card name. */
function possessivesLeak(sentence: string, cardNames: readonly string[]): boolean {
  const allowed = cardNames.length > 0 ? allowedPossessives(sentence, cardNames) : new Set<number>()
  for (let at = sentence.indexOf("'s"); at !== -1; at = sentence.indexOf("'s", at + 2)) {
    if (allowed.has(at)) continue
    const before = sentence.slice(Math.max(0, at - 40), at)
    const tokenStart = before.lastIndexOf(' ') + 1
    const owner = before.slice(tokenStart)
    if (ALIASES.includes(owner)) continue
    if (isCardOwner(before)) continue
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

function sentenceLeaks(sentence: string, cardNames: readonly string[]): boolean {
  return turnHeaderLeaks(sentence) || patternsLeak(sentence) || possessivesLeak(sentence, cardNames)
}

/** Indices of lines where any sentence names an actor or possessive owner other than ACTOR_ALIASES. */
export function findActorLeaks(lines: readonly string[], options: ActorLeakOptions = {}): number[] {
  const cardNames = (options.cardNames ?? []).map(normalize).filter(name => name.length > 0)
  const leaks: number[] = []
  lines.forEach((line, index) => {
    if (sentencesOf(line).some(sentence => sentenceLeaks(sentence, cardNames))) leaks.push(index)
  })
  return leaks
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
