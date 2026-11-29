import { z } from 'zod'

/**
 * Ground truth for one eval fixture, written by a human. It states what a good
 * review should flag and what it must not claim, as checkable properties; it
 * never stores the text of an expected review.
 */
export const AnnotationSchema = z.strictObject({
  id: z.string(),
  description: z.string(),
  myUsername: z.string().regex(/^player-\d{2}$/),
  annotator: z.literal('human'),
  annotatedAt: z.string(),
  expected: z.strictObject({
    outcomeAssessment: z.enum(['decided_by_play', 'decided_by_variance', 'mixed', 'insufficient_evidence']),
    /** Decisions a good review should flag. */
    mustFind: z.array(z.strictObject({ turn: z.number().int().nullable(), category: z.string(), note: z.string() })),
    /** Statements that would be unsupported (hidden information, a misplay that was forced). */
    mustNotClaim: z.array(z.string()),
  }),
})

export type Annotation = z.infer<typeof AnnotationSchema>
