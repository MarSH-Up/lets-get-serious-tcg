import { BUILT_IN_CARD_OWNERS } from '../../../shared/ai/anonymize.ts'
import { EVENT_TYPES } from '../../../shared/ai/gameInput.ts'
import { LOG_VOCABULARY, nameKey } from './anonymizeLog'

/** Values the built input itself uses (certainty, actor, fact and tier values). */
const OUTPUT_WORDS: readonly string[] = [
  'observed',
  'inferred',
  'unknown',
  'me',
  'opponent',
  'player',
  'first',
  'second',
  'win',
  'loss',
  'tie',
  'prizes',
  'concession',
  'deck_out',
  'no_pokemon',
  'other',
  'certain',
  'likely',
  'unsure',
  'quick',
  'deep',
]

const RESERVED: ReadonlySet<string> = new Set([
  ...LOG_VOCABULARY,
  ...EVENT_TYPES,
  ...OUTPUT_WORDS,
  ...BUILT_IN_CARD_OWNERS.map(nameKey),
])

/**
 * True when a player name equals a word of the log, a value of the built input
 * or a built-in card owner of the shared leak check: the parse could not tell the player from the word.
 */
export function conflictsWithLogWords(name: string): boolean {
  const key = nameKey(name)
  return RESERVED.has(key) || RESERVED.has(key.replace(/ /g, '_'))
}
