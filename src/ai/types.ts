import type { ReviewOutput } from '../../shared/ai/reviewOutput.ts'
import type { ToolCallRecord } from '../../shared/ai/tools.ts'

/** Client row types for AI reviews. Personal data: stored in `pokemon-tracker`, synced with Dexie Cloud when enabled. */

export type ReviewTier = 'quick' | 'deep'

export interface FindingFeedback {
  verdict: 'agree' | 'disagree' | 'unsure'
  note?: string
  at: string
}

export interface AiReview {
  id: string
  /** M6 writes 'game' only; 'series' is the M7 synthesis and has no gameId. */
  kind: 'game' | 'series'
  gameId?: string
  seriesId: string
  /** Idempotency: sha256(parserVersion, promptVersion, model, cardDataVersion, input). */
  inputHash: string
  /** Staleness: sha256(parserVersion, input). */
  contentHash: string
  parserVersion: number
  promptVersion: string
  model: string
  tier: ReviewTier
  cardDataVersion: string
  output: ReviewOutput
  /** By finding id. */
  feedback: Record<string, FindingFeedback>
  toolCalls: ToolCallRecord[]
  usage: { inputTokens: number; outputTokens: number; rounds: number }
  droppedFindings: number
  clampedFindings: number
  createdAt: string
  updatedAt: string
}
