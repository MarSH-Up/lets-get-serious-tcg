import { useLiveQuery } from 'dexie-react-hooks'
import type { AiReview } from '../types'
import { reviewsForGame } from './reviewRepo'

/** Live reviews of one game, newest first; undefined while loading, empty without a game id. */
export function useGameReviews(gameId: string | undefined): AiReview[] | undefined {
  return useLiveQuery(() => (gameId ? reviewsForGame(gameId) : []), [gameId])
}
