import { findActorLeaks, findEmailLeaks } from '../../../shared/ai/anonymize.ts'
import { ReviewGameInputSchema, type ReviewGameInput } from '../../../shared/ai/gameInput.ts'
import type { DeckVersion, MatchLog, SeriesRow } from '../../types'
import { createScrubber, normalizeText } from './anonymizeLog'
import { detectPlayerNames, parseGameLogV2WithNames } from './parseGameLogV2'

export type BuildResult =
  | {
      ok: true
      input: ReviewGameInput
      /**
       * DEVICE ONLY. The real names this build replaced: both players, the
       * typed username and any other actor token the log held (3+ characters).
       * For scrubbing other text on this device (tool results). Never send,
       * store, log or persist them.
       */
      deviceOnlyNames: string[]
    }
  | { ok: false; reason: 'no_log' | 'username_missing' | 'username_not_in_log' | 'empty' | 'leak' }

const MAX_DECK_LIST = 60
const MAX_QUANTITY = 60
const ALIASES = ['player', 'opponent']

function clip(text: string, max: number): string {
  return Array.from(text).slice(0, max).join('')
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
 * Builds the one anonymized, bounded game the model reviews. Nothing from the
 * player's own diagnosis (cause, setup, brick, notes...), the location or the
 * session id is read; labels typed by the user are scrubbed of player names; a
 * final guard re-runs the shared schema and leak checks the server will run.
 */
export function buildReviewInput(args: {
  game: MatchLog
  seriesRow: SeriesRow | null
  deckVersion: DeckVersion | null
  myArchetypeId: string | null
  username: string
}): BuildResult {
  const { game, seriesRow, deckVersion, myArchetypeId } = args
  const username = args.username.trim()
  if (!game.gameLog || game.gameLog.trim() === '') return { ok: false, reason: 'no_log' }
  if (username === '') return { ok: false, reason: 'username_missing' }

  const { parsed, deviceOnlyNames } = parseGameLogV2WithNames(game.gameLog, username)
  if (!parsed.players.meFound) return { ok: false, reason: 'username_not_in_log' }
  if (parsed.events.length === 0) return { ok: false, reason: 'empty' }

  const names = detectPlayerNames(game.gameLog, username)
  const people = [names.me, names.opponent, username].filter((name): name is string => name !== null)
  const scrub = createScrubber(people)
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
        name: clip(scrub(game.myDeck || context?.myDeck || ''), 80),
        versionLabel: clip(scrub(game.myDeckVersion || deckVersion?.versionLabel || ''), 40),
      },
      opponent: {
        archetypeId: game.opponentArchetypeId ?? context?.opponentArchetypeId ?? null,
        name: clip(scrub(game.opponentDeck || context?.opponentDeck || ''), 80),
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
  if (!checked.success) return { ok: false, reason: 'leak' }
  const input = checked.data
  const lines = input.events.flatMap(event => event.text.split('\n'))
  const cardNames = [...new Set([...input.events.flatMap(event => event.cards), ...input.deckList.map(card => card.name)])]
  if (findActorLeaks(lines, { cardNames }).length > 0 || findEmailLeaks(input).length > 0) return { ok: false, reason: 'leak' }
  if (holdsName(input, people)) return { ok: false, reason: 'leak' }
  return { ok: true, input, deviceOnlyNames: [...new Set([...deviceOnlyNames, ...people.filter(name => name.length >= 3)])] }
}
