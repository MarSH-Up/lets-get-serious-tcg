/**
 * Name anonymization for logs and free text. Real player names never leave the
 * device: log lines turn them into `Player` / `Opponent`, free text turns them
 * into `[name]`. Matching is whole-token, case-insensitive, unicode-aware and
 * tolerant of spacing, curly apostrophes and zero-width characters.
 */

export const LINE_REMOVED = '[line removed]'
/** Fixed text of an event whose line could not be read: the raw text of such a line is never kept. */
export const UNREAD_LINE = '[unread line]'
const SCRUB_PLACEHOLDER = '[name]'
const MIN_SCRUB_NAME_CHARS = 3
const FRAGMENT_CHARS = 4

export interface LogNames {
  me: string | null
  opponent: string | null
}

/** Every Unicode format character (zero-width, direction marks, soft hyphen...): the shared leak check treats the whole class alike. */
const FORMAT_MARKS = /\p{Cf}/gu
const WORD = String.raw`\p{L}\p{N}\p{M}_`
const BEFORE = `(?<![${WORD}])`
const AFTER = `(?![${WORD}])`

/**
 * NFC form where each format character becomes a space (then runs of spaces
 * collapse), so removing one can never glue a name to its neighbor. What every
 * comparison runs on.
 */
export function normalizeText(text: string): string {
  return text.normalize('NFC').replace(FORMAT_MARKS, ' ').replace(/ {2,}/g, ' ')
}

/** Comparison key: normalized, lowercase, one apostrophe, single spaces. */
export function nameKey(text: string): string {
  return normalizeText(text).toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ').trim()
}

function escapeChar(char: string): string {
  if (char === "'" || char === '’') return "['’]"
  return /[.*+?^${}()|[\]\\]/.test(char) ? `\\${char}` : char
}

/** Format characters may sit between any two characters of a name, or between its words. */
const MARKS_BETWEEN = String.raw`\p{Cf}*`
const GAP_BETWEEN_WORDS = String.raw`(?:\s|\p{Cf})+`

/** Regex source for one name: flexible spacing and apostrophes, tolerant of format marks inside it. */
function nameSource(name: string): string {
  return normalizeText(name)
    .trim()
    .split(/\s+/)
    .map(word => Array.from(word).map(escapeChar).join(MARKS_BETWEEN))
    .join(GAP_BETWEEN_WORDS)
}

/** Comparison key with the format marks deleted (not spaced): "He\u200Bro" and "Hero" are the same name. */
function foldKey(text: string): string {
  return text.normalize('NFC').replace(FORMAT_MARKS, '').toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ').trim()
}

/**
 * Comparison key with spaces and format marks deleted: how `aliasNames` tells
 * the two sides apart. Two players with the same key cannot be told apart.
 */
export function spacelessKey(text: string): string {
  return foldKey(text).replace(/ /g, '')
}

/** Longest first, so "Ash Ketchum" wins over "Ash". */
function alternation(names: readonly string[]): string {
  return [...names]
    .sort((a, b) => b.length - a.length)
    .map(nameSource)
    .join('|')
}

function usableNames(names: readonly (string | null)[], minChars: number): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const name of names) {
    if (name === null) continue
    const k = nameKey(name)
    if (k.length < minChars || seen.has(k)) continue
    seen.add(k)
    out.push(normalizeText(name).trim())
  }
  return out
}

/**
 * Replaces every case-insensitive whole-token occurrence of each name (also
 * with a trailing 's) by '[name]'. Names shorter than 3 characters are ignored.
 * For free text such as deck labels and hypotheses.
 */
export function createScrubber(names: readonly string[]): (text: string) => string {
  const usable = usableNames(names, MIN_SCRUB_NAME_CHARS)
  if (usable.length === 0) return text => text
  const re = new RegExp(`${BEFORE}(?:${alternation(usable)})(?:['’]s)?${AFTER}`, 'giu')
  return text => normalizeText(text.normalize('NFC').replace(re, SCRUB_PLACEHOLDER))
}

/**
 * me becomes Player and opponent becomes Opponent, whole token, possessive kept
 * ("Player's"). One pass, so swapped names such as me = "Opponent" are safe.
 */
export function aliasNames(line: string, names: LogNames): string {
  const text = line.normalize('NFC')
  const mine = names.me === null ? '' : foldKey(names.me)
  const theirs = names.opponent === null ? '' : foldKey(names.opponent)
  const pairs: { name: string; alias: string }[] = []
  if (mine !== '') pairs.push({ name: normalizeText(names.me ?? '').trim(), alias: 'Player' })
  if (theirs !== '' && theirs !== mine) pairs.push({ name: normalizeText(names.opponent ?? '').trim(), alias: 'Opponent' })
  if (pairs.length === 0) return normalizeText(text)
  const re = new RegExp(`${BEFORE}(${alternation(pairs.map(p => p.name))})(['’]s)?${AFTER}`, 'giu')
  return normalizeText(
    text.replace(re, (_match, name: string, possessive: string | undefined) => {
      const alias = spacelessKey(name) === spacelessKey(mine) ? 'Player' : 'Opponent'
      return `${alias}${possessive ?? ''}`
    }),
  )
}

/** Words the log itself uses everywhere: they say nothing about a name, so they are ignored by the fragment test. */
export const LOG_VOCABULARY: ReadonlySet<string> = new Set(
  (
    'player opponent drew played attached evolved retreated discarded shuffled took chose won coin toss decided go first ' +
    'second ended their turn conceded wins prize prizes card cards hand deck added to the active spot bench stadium used ' +
    'on for damage knocked out was is now in opening flip heads tails and from with put counters counter moved switched ' +
    'become pokémon pokemon checkup special condition placed drawn into activated mulligan setup log an a of at by its ' +
    'basic energy poisoned burned asleep confused paralyzed breakdown unable will had mulligans damage counters'
  ).split(' '),
)

const TOKEN = /[\p{L}\p{N}\p{M}_]+(?:['’-][\p{L}\p{N}\p{M}_]+)*/gu

function withoutVocabulary(text: string): string {
  return text.replace(TOKEN, token => {
    const bare = token.replace(/['’]s$/, '')
    return LOG_VOCABULARY.has(token) || LOG_VOCABULARY.has(bare) ? ' ' : token
  })
}

/**
 * True when the text still holds a piece of a name: any 4 consecutive
 * characters of one of its words (case-insensitive; a window that spans a space
 * would match ordinary text such as "Slash on"), ignoring the log's own vocabulary
 * (a name such as player-01 shares "play" with "played") and the aliases.
 */
export function hasNameFragment(text: string, names: LogNames): boolean {
  const fragments: string[] = []
  for (const name of [names.me, names.opponent]) {
    if (name === null) continue
    for (const word of nameKey(name).split(' ')) {
      for (let i = 0; i + FRAGMENT_CHARS <= word.length; i++) fragments.push(word.slice(i, i + FRAGMENT_CHARS))
    }
  }
  if (fragments.length === 0) return false
  const forms = [text, text.replace(FORMAT_MARKS, '')]
  return forms.some(form => {
    const haystack = nameKey(withoutVocabulary(nameKey(form)))
    return fragments.some(fragment => haystack.includes(fragment))
  })
}

const ALIAS_KEYS: ReadonlySet<string> = new Set(['player', 'opponent'])
/** What a slug turns into a separator: every run of characters that is not a letter, digit or mark. */
const SLUG_SEPARATORS = /[^\p{L}\p{N}\p{M}]+/gu

/**
 * True when an archetype id (a `custom-<slug>` built from typed text) holds a
 * name. Its separators are read as spaces, and so are the names' own, so a
 * hyphen-joined "two-words" slug is matched whole (scrubber) and by fragment.
 * The fixed `custom-` prefix is not typed text and is not read. Missing names
 * and the aliases are ignored.
 */
export function customIdHoldsName(id: string, names: readonly (string | null)[]): boolean {
  const usable = names.filter((name): name is string => name !== null && !ALIAS_KEYS.has(nameKey(name)) && nameKey(name) !== '')
  if (usable.length === 0) return false
  const spaced = (text: string): string => normalizeText(text).replace(SLUG_SEPARATORS, ' ').trim()
  const words = spaced(id.replace(/^custom-/, ''))
  const forms = [...usable, ...usable.map(spaced)].filter(name => !ALIAS_KEYS.has(nameKey(name)))
  if (createScrubber(forms)(words) !== normalizeText(words)) return true
  return usable.some(name => hasNameFragment(words, { me: name, opponent: null }))
}

/**
 * Aliases both players and removes the whole line when a fragment of a name
 * survives (a mangled name the whole-token pass could not see).
 */
export function anonymizeLine(line: string, names: LogNames): { text: string; removed: boolean } {
  const text = aliasNames(line, names)
  if (hasNameFragment(text, names)) return { text: LINE_REMOVED, removed: true }
  return { text, removed: false }
}
