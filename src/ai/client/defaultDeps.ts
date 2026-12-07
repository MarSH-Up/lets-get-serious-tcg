import { db } from '../../db/database'
import { APP_VERSION } from '../../constants/version'
import type { AiStatus } from '../../../shared/ai/protocol.ts'
import { getPtcgLiveUsername } from '../../services/ptcgLive'
import { effectiveArchetypeId } from '../../stats/benchmark'
import { createScrubber } from '../parser/anonymizeLog'
import { buildReviewInput } from '../parser/buildReviewInput'
import { createToolContext } from '../tools/context'
import { executeToolCall } from '../tools/executor'
import { postReview } from './apiClient'
import { cloudTokenSource, getAccessToken } from './authToken'
import { hasCurrentConsent } from './consent'
import type { RunDeps } from './runReview'

/** Reads one game with its series row, deck version and the deck version's archetype. Null when the game is not on this device. */
export const loadGame: RunDeps['loadGame'] = async gameId => {
  const game = await db.matchLogs.get(gameId)
  if (game === undefined) return null
  const seriesRow = game.seriesId ? ((await db.series.get(game.seriesId)) ?? null) : null
  const deckVersion = game.myDeckVersionId ? ((await db.deckVersions.get(game.myDeckVersionId)) ?? null) : null
  const deck = deckVersion ? await db.decks.get(deckVersion.deckId) : undefined
  const myArchetypeId = deckVersion ? effectiveArchetypeId(deckVersion, deck ? [deck] : []) : null
  return { game, seriesRow, deckVersion, myArchetypeId }
}

/** The local part of a run (no status, no network): enough to read a game and build its anonymized input. */
export const localRunDeps: Pick<RunDeps, 'loadGame' | 'username' | 'build'> = {
  loadGame,
  username: getPtcgLiveUsername,
  build: buildReviewInput,
}

/** The production wiring of the review runner. */
export function defaultRunDeps(status: AiStatus): RunDeps {
  return {
    status,
    ...localRunDeps,
    executeTool: executeToolCall,
    createContext: createToolContext,
    scrubber: createScrubber,
    getToken: force => getAccessToken({ source: cloudTokenSource, now: Date.now, forceRefresh: force, devMock: status.devMock }),
    post: (body, token, signal) => postReview(body, { fetch: globalThis.fetch.bind(globalThis), token, signal }),
    hasConsent: hasCurrentConsent,
    now: () => new Date(),
    appVersion: APP_VERSION,
  }
}
