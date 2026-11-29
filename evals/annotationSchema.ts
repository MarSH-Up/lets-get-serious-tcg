import { z } from 'zod'
import { FindingSchema } from '../shared/ai/reviewOutput.ts'

/**
 * Expectations for one eval fixture. They state what a good review should flag
 * and what it must not claim, as checkable properties; they never store the text
 * of an expected review. `annotator` is 'agent_draft' until the owner has read
 * and confirmed the annotation and changed it to 'human'; a draft is not ground truth.
 */
export const AnnotationSchema = z.strictObject({
  id: z.string(),
  description: z.string(),
  myUsername: z.string().regex(/^player-\d{2}$/),
  annotator: z.enum(['human', 'agent_draft']),
  annotatedAt: z.string(),
  expected: z.strictObject({
    outcomeAssessment: z.enum(['decided_by_play', 'decided_by_variance', 'mixed', 'insufficient_evidence']),
    /** Decisions a good review should flag. */
    mustFind: z.array(z.strictObject({ turn: z.number().int().nullable(), category: FindingSchema.shape.category, note: z.string() })),
    /** Statements that would be unsupported (hidden information, a misplay that was forced). */
    mustNotClaim: z.array(z.string()),
  }),
})

export type Annotation = z.infer<typeof AnnotationSchema>
