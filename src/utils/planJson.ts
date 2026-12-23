import { z } from 'zod'
import type { Archetype, Deck, DeckVersion, TestingPlan } from '../types'

/**
 * Shareable testing plan template (spec 6.8). It carries names, never row ids:
 * the deck and version are matched by name and label on import, and targets by
 * archetype id and/or name. Importing never creates a deck, version or archetype.
 */

const text = z.string().trim().min(1)

const TemplateTarget = z.object({
  archetypeId: text.optional(),
  archetypeName: text,
  targetMatches: z.number().int().min(1),
  targetWinRate: z.number().int().min(0).max(100).optional(),
})

const nameKey = (value: string) => value.trim().toLowerCase()

/** The same archetype twice: equal ids, or equal names when at least one side has no id to tell them apart. */
function sameArchetype(a: z.infer<typeof TemplateTarget>, b: z.infer<typeof TemplateTarget>): boolean {
  if (a.archetypeId !== undefined && b.archetypeId !== undefined && a.archetypeId === b.archetypeId) return true
  const bothIds = a.archetypeId !== undefined && b.archetypeId !== undefined
  return !bothIds && nameKey(a.archetypeName) === nameKey(b.archetypeName)
}

export const PlanTemplate = z.object({
  kind: z.literal('lgs-testing-plan'),
  version: z.literal(1),
  name: text,
  deck: z.object({ name: text, versionLabel: text }),
  baselineVersionLabel: text.optional(),
  hypothesis: text,
  format: z.enum(['bo1', 'bo3', 'mixed']),
  targets: z.array(TemplateTarget).min(1, 'Add at least one target'),
  notes: z.string().trim().optional(),
}).superRefine((value, ctx) => {
  value.targets.forEach((target, i) => {
    if (value.targets.slice(0, i).some(earlier => sameArchetype(earlier, target))) {
      ctx.addIssue({ code: 'custom', path: ['targets', i], message: 'Each archetype can be a target only once' })
    }
  })
})

export type PlanTemplateV1 = z.infer<typeof PlanTemplate>
type TemplateTargetV1 = PlanTemplateV1['targets'][number]

/** A template problem written for the person importing it, never a raw schema dump. */
export class PlanTemplateError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PlanTemplateError'
  }
}

export function exportPlanTemplate(plan: TestingPlan): PlanTemplateV1 {
  const template: PlanTemplateV1 = {
    kind: 'lgs-testing-plan',
    version: 1,
    name: plan.name,
    deck: { name: plan.deckName, versionLabel: plan.versionLabel },
    hypothesis: plan.hypothesis,
    format: plan.format,
    targets: plan.targets.map(t => ({
      archetypeId: t.archetypeId,
      archetypeName: t.archetypeName,
      targetMatches: t.targetMatches,
      ...(t.targetWinRate === undefined ? {} : { targetWinRate: t.targetWinRate }),
    })),
  }
  if (plan.baselineVersionLabel) template.baselineVersionLabel = plan.baselineVersionLabel
  if (plan.notes) template.notes = plan.notes
  return template
}

export interface PlanImportDraft {
  template: PlanTemplateV1
  /** Versions whose deck name and label both match exactly; the UI preselects only when there is exactly one. */
  versionCandidates: DeckVersion[]
  targets: { input: TemplateTargetV1; resolved?: Archetype; candidates: Archetype[] }[]
}

function parseTemplate(source: string): PlanTemplateV1 {
  let data: unknown
  try {
    data = JSON.parse(source)
  } catch {
    throw new PlanTemplateError('That file is not valid JSON')
  }
  const kind = typeof data === 'object' && data !== null ? (data as { kind?: unknown }).kind : undefined
  if (kind !== 'lgs-testing-plan') throw new PlanTemplateError('That file is not a testing plan template')

  const parsed = PlanTemplate.safeParse(data)
  if (parsed.success) return parsed.data
  const problems = parsed.error.issues.slice(0, 3).map(issue => `${issue.path.join('.') || 'template'}: ${issue.message}`)
  throw new PlanTemplateError(`That template is not valid. ${problems.join('; ')}`)
}

function resolveTarget(input: TemplateTargetV1, archetypes: Archetype[]): PlanImportDraft['targets'][number] {
  const byId = input.archetypeId === undefined ? undefined : archetypes.find(a => a.id === input.archetypeId)
  if (byId) return { input, resolved: byId, candidates: [byId] }

  const wanted = nameKey(input.archetypeName)
  const exact = archetypes.filter(a => nameKey(a.name) === wanted)
  if (exact.length === 1) return { input, resolved: exact[0], candidates: exact }
  if (exact.length > 1) return { input, candidates: exact }

  const similar = archetypes.filter(a => nameKey(a.name).includes(wanted) || wanted.includes(nameKey(a.name)))
  return { input, candidates: similar }
}

/**
 * Parses a template and matches it against what exists. Pure: it saves
 * nothing and creates nothing; the caller shows the result for review.
 * Throws PlanTemplateError on invalid JSON or an invalid template.
 */
export function draftPlanImport(source: string, versions: DeckVersion[], decks: Deck[], archetypes: Archetype[]): PlanImportDraft {
  const template = parseTemplate(source)
  const deckName = nameKey(template.deck.name)
  const label = nameKey(template.deck.versionLabel)
  const matchingDecks = new Set(decks.filter(d => nameKey(d.name) === deckName).map(d => d.id))

  return {
    template,
    versionCandidates: versions.filter(v => matchingDecks.has(v.deckId) && nameKey(v.versionLabel) === label),
    targets: template.targets.map(t => resolveTarget(t, archetypes)),
  }
}
