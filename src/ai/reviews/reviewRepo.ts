import type { UpdateSpec } from 'dexie'
import { db } from '../../db/database'
import type { AiReview, FindingFeedback } from '../types'

/**
 * Repository for `aiReviews`, the only table this module writes to. Reviews
 * never touch match, series, session, deck or plan rows. Only completed
 * reviews are saved: a caller passes the final review, never a partial one.
 */

export type NewReview = Omit<AiReview, 'id' | 'feedback' | 'createdAt' | 'updatedAt'>

/**
 * Stores a completed review. Idempotency is best effort (spec 6.12): when a row
 * with the same inputHash already exists, that row is returned and nothing is
 * written. Concurrent saves on two devices can still both land.
 */
export async function saveReview(input: NewReview, now: string = new Date().toISOString()): Promise<AiReview> {
  return db.transaction('rw', db.aiReviews, async () => {
    const existing = await db.aiReviews.where('inputHash').equals(input.inputHash).first()
    if (existing) return existing
    const review: AiReview = { ...input, id: crypto.randomUUID(), feedback: {}, createdAt: now, updatedAt: now }
    await db.aiReviews.add(review)
    return review
  })
}

export function findByInputHash(hash: string): Promise<AiReview | undefined> {
  return db.aiReviews.where('inputHash').equals(hash).first()
}

/**
 * Reviews of one game, newest first. A review whose game no longer exists is
 * hidden, not deleted (the game may come back through an undo or a restore).
 */
export async function reviewsForGame(gameId: string): Promise<AiReview[]> {
  const game = await db.matchLogs.get(gameId)
  if (!game) return []
  const rows = await db.aiReviews.where('gameId').equals(gameId).toArray()
  return rows.sort((a, b) => (a.createdAt === b.createdAt ? 0 : a.createdAt < b.createdAt ? 1 : -1))
}

/** Dexie would read these as a nested key path, so they are written as part of the whole feedback object. */
function isPlainKey(findingId: string): boolean {
  return !findingId.includes('.') && findingId !== '__proto__'
}

/**
 * Sets (or with null removes) the feedback of one finding. A plain id is written
 * as the key path `feedback.<id>` so two devices editing different findings
 * merge per property; the content and the hashes are never touched.
 */
export async function setFindingFeedback(
  reviewId: string,
  findingId: string,
  feedback: Omit<FindingFeedback, 'at'> | null,
  now: string = new Date().toISOString(),
): Promise<void> {
  await db.transaction('rw', db.aiReviews, async () => {
    const review = await db.aiReviews.get(reviewId)
    if (!review) throw new Error('This review no longer exists.')
    if (!review.output.findings.some(f => f.id === findingId)) throw new Error('This review has no such finding.')
    const had = Object.hasOwn(review.feedback, findingId)
    if (feedback === null && !had) return
    const entry: FindingFeedback | undefined = feedback === null ? undefined : { ...feedback, at: now }
    if (isPlainKey(findingId)) {
      // Dexie reads a dotted key as a path; `undefined` deletes that one property.
      const changes: Record<string, FindingFeedback | string | undefined> = { [`feedback.${findingId}`]: entry, updatedAt: now }
      await db.aiReviews.update(reviewId, changes as UpdateSpec<AiReview>)
      return
    }
    const next: Record<string, FindingFeedback> = { ...review.feedback }
    if (entry) next[findingId] = entry
    else delete next[findingId]
    await db.aiReviews.update(reviewId, { feedback: next, updatedAt: now })
  })
}

/** Deletes one review and returns the row, so the caller can offer an undo. */
export async function deleteReview(id: string): Promise<AiReview | null> {
  return db.transaction('rw', db.aiReviews, async () => {
    const review = await db.aiReviews.get(id)
    if (!review) return null
    await db.aiReviews.delete(id)
    return review
  })
}

export async function restoreReview(review: AiReview): Promise<void> {
  await db.aiReviews.put(review)
}

/** Staleness is derived on read, never stored: stale when the game's current content hash differs from the one reviewed. */
export function isStale(review: Pick<AiReview, 'contentHash'>, currentContentHash: string): boolean {
  return review.contentHash !== currentContentHash
}

function time(at: string): number {
  const ms = Date.parse(at)
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms
}

/**
 * Restore merge: backup fields win, except feedback, which merges per finding.
 * The entry with the later `at` wins (the backup on a tie); entries only one side has are kept.
 */
export function mergeReview(local: AiReview, backup: AiReview): AiReview {
  const feedback: Record<string, FindingFeedback> = { ...local.feedback }
  for (const [findingId, entry] of Object.entries(backup.feedback)) {
    const mine = Object.hasOwn(feedback, findingId) ? feedback[findingId] : undefined
    if (!mine || time(entry.at) >= time(mine.at)) feedback[findingId] = entry
  }
  return { ...backup, feedback }
}
