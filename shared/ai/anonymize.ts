/**
 * Leak checks run on the server before anything reaches the model. The client
 * aliases actors; these functions only detect what slipped through, so a
 * caller rejects the request (not_anonymized) instead of repairing it.
 */

export const ACTOR_ALIASES = ['Player', 'Opponent'] as const

/** Optional leading whitespace, PTCG Live's "Turn # N - " header and a "- " sub-line marker. */
const PREFIX = String.raw`^\s*(?:Turn # \d+ - )?(?:- )?`
const VERBS = [
  'drew',
  'played',
  'attached',
  'evolved',
  'retreated',
  'discarded',
  'shuffled',
  'took',
  'chose',
  'won the coin toss',
  'decided to go',
  'ended their turn',
  'conceded',
].join('|')

/** Each pattern's capture group 1 is the acting player as written in the line. */
export const ACTOR_PATTERNS: readonly RegExp[] = [
  new RegExp(`${PREFIX}(.+?)'s Turn\\b`),
  new RegExp(`${PREFIX}(.+?) (?:${VERBS})\\b`),
  /added to (.+?)'s hand/,
  new RegExp(`${PREFIX}(.+?) wins\\.`),
  new RegExp(`${PREFIX}(.+?)'s .+? (?:used|is now in|was Knocked Out)`),
]

const ALIASES: readonly string[] = ACTOR_ALIASES

/** "X's Testmon" acting is X acting: keep only the owner before the first possessive. */
function ownerOf(captured: string): string {
  const at = captured.indexOf("'s ")
  return (at === -1 ? captured : captured.slice(0, at)).trim()
}

/** Indices of lines where a pattern captures an actor other than ACTOR_ALIASES. */
export function findActorLeaks(lines: readonly string[]): number[] {
  const leaks: number[] = []
  lines.forEach((line, index) => {
    const leaked = ACTOR_PATTERNS.some(pattern => {
      const match = pattern.exec(line)
      return match !== null && !ALIASES.includes(ownerOf(match[1]))
    })
    if (leaked) leaks.push(index)
  })
  return leaks
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/

/** JSON paths (`events[3].text`, '' for the root) of every string that contains an e-mail address. */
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
      for (const [key, child] of Object.entries(node)) visit(child, path === '' ? key : `${path}.${key}`)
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
