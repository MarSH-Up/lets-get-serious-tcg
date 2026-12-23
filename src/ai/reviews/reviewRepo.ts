import type { UpdateSpec } from 'dexie'
import { FINDING_ID_RE } from '../../../shared/ai/reviewOutput.ts'
import { db } from '../../db/database'
import type { AiReview, FindingFeedback } from '../types'

/**
 * Repository for `aiReviews`, the only table this module writes to. Reviews
 * never touch match, series, session, deck or plan rows. Only completed
 * reviews are saved: a caller passes the final review, never a partial one.
 */

export type NewReview = Omit<AiReview, 'id' | 'feedback' | 'createdAt' | 'updatedAt'>

/** Finding ids come from the model; only the shared contract's pattern is safe as a feedback key. */
export { FINDING_ID_RE }

/** The pattern also matches "__proto__", which would be read as a prototype write, so it is refused explicitly. */
export function isSafeFindingId(id: string): boolean {
  return FINDING_ID_RE.test(id) && id !== '__proto__'
}

function assertFindingIds(review: NewReview): void {
  const seen = new Set<string>()
  for (const finding of review.output.findings) {
    if (!isSafeFindingId(finding.id)) throw new Error('This review has a finding with an unsafe id.')
    if (seen.has(finding.id)) throw new Error('This review has two findings with the same id.')
    seen.add(finding.id)
  }
}

/** crypto.randomUUID, or a v4 UUID from getRandomValues; never Math.random. Both need a secure context. */
function newReviewId(): string {
  const c = globalThis.crypto as Crypto | undefined
  if (typeof c?.randomUUID === 'function') return c.randomUUID()
  if (typeof c?.getRandomValues !== 'function') throw new Error('Saving a review needs a secure context (https or localhost)')
  const bytes = c.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * Stores a completed review. Throws, storing nothing, when a finding id is unsafe or repeated.
 * Idempotency is best effort (spec 6.12): when a row with the same inputHash already exists,
 * that row is returned and nothing is written. Concurrent saves on two devices can still both land.
 */
export async function saveReview(input: NewReview, now: string = new Date().toISOString()): Promise<AiReview> {
  assertFindingIds(input)
  return db.transaction('rw', db.aiReviews, async () => {
    const existing = await db.aiReviews.where('inputHash').equals(input.inputHash).first()
    if (existing) return existing
    const review: AiReview = { ...input, id: newReviewId(), feedback: {}, createdAt: now, updatedAt: now }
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

/** The feedback of one finding. Reads own entries only, so ids such as "constructor" or "toString" never reach Object.prototype. */
export function feedbackFor(review: Pick<AiReview, 'feedback'>, findingId: string): FindingFeedback | undefined {
  const feedback: Record<string, FindingFeedback> | undefined = review.feedback
  return feedback && Object.hasOwn(feedback, findingId) ? feedback[findingId] : undefined
}

/**
 * Sets (or with null removes) the feedback of one finding. Always the key path `feedback.<id>`, so two
 * devices editing different findings merge per property; the content and the hashes are never touched.
 * Ids outside the safe charset throw, because they would break the key path.
 */
export async function setFindingFeedback(
  reviewId: string,
  findingId: string,
  feedback: Omit<FindingFeedback, 'at'> | null,
  now: string = new Date().toISOString(),
): Promise<void> {
  if (!isSafeFindingId(findingId)) throw new Error('Unsafe finding id: a letter or digit, then letters, digits, "_" or "-" (1 to 40).')
  await db.transaction('rw', db.aiReviews, async () => {
    const review = await db.aiReviews.get(reviewId)
    if (!review) throw new Error('This review no longer exists.')
    if (!review.output.findings.some(f => f.id === findingId)) throw new Error('This review has no such finding.')
    if (feedback === null && !feedbackFor(review, findingId)) return
    const entry: FindingFeedback | undefined = feedback === null ? undefined : { ...feedback, at: now }
    // Dexie deletes a property whose value is `undefined`.
    const changes: Record<string, FindingFeedback | string | undefined> = { [`feedback.${findingId}`]: entry, updatedAt: now }
    await db.aiReviews.update(reviewId, changes as UpdateSpec<AiReview>)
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
 * Restore merge of the same review from a backup: backup fields win, except `feedback` (merged per
 * finding, the entry with the later `at` wins, the backup on a tie, entries only one side has are kept)
 * and `updatedAt` (the later of both). It cannot know about deletions: the caller must apply it only to
 * ids present on both sides and must not re-add reviews the user deleted locally. Throws for two ids.
 */
export function mergeReview(local: AiReview, backup: AiReview): AiReview {
  if (local.id !== backup.id) throw new Error('mergeReview needs the same review on both sides.')
  const entries = new Map<string, FindingFeedback>(Object.entries(local.feedback ?? {}))
  for (const [findingId, entry] of Object.entries(backup.feedback ?? {})) {
    const mine = entries.get(findingId)
    if (!mine || time(entry.at) >= time(mine.at)) entries.set(findingId, entry)
  }
  const updatedAt = time(local.updatedAt) > time(backup.updatedAt) ? local.updatedAt : backup.updatedAt
  return { ...backup, updatedAt, feedback: Object.fromEntries(entries) }
}
