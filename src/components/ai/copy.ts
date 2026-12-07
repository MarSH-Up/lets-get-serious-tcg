import type { Coverage, ToolName } from '../../../shared/ai/tools.ts'
import type { ReviewOutput } from '../../../shared/ai/reviewOutput.ts'
import type { AiAvailability } from '@/ai/client/useAiStatus'
import { ACCESS_UNCHECKED_TEXT, VERIFICATION_PENDING_TEXT } from '@/ai/client/useAiStatus'
import { describeRunFailure, type RunFailure } from '@/ai/client/runReview'

/** Every fixed user-facing text of the AI review screens. Model text never goes through here. */

export const AVAILABILITY_TEXT: Record<AiAvailability['state'], string> = {
  loading: 'Checking whether AI review is available',
  unavailable: 'AI review is not available on this deployment',
  disabled: 'AI review is turned off on this deployment',
  not_configured: 'AI review is not set up on the server yet',
  verification_pending: VERIFICATION_PENDING_TEXT,
  access_unchecked: ACCESS_UNCHECKED_TEXT,
  sign_in_required: 'Sign in to use AI review',
  denied: 'AI review is not enabled for your account',
  ready: 'AI review is available',
}

/**
 * The failure sentence. It comes from the runner's `describeRunFailure`, so the two can never drift, and it carries
 * the "Nothing was charged." / "Earlier steps ... already charged." sentence for the reasons that have one. The one
 * override is the monthly budget, worded for the owner's limit.
 */
export function failureText(reason: RunFailure, earlierTurnsPaid = false): string {
  if (reason === 'spend_limit') return 'The AI budget for this month is used up.'
  return describeRunFailure(reason, earlierTurnsPaid)
}

/** Failures after which a new, deliberate paid run may help. The server's own `retryable` flag adds to this list. */
export const RETRY_REASONS: ReadonlySet<RunFailure> = new Set<RunFailure>([
  'busy',
  'network',
  'auth_unavailable',
  'upstream_unavailable',
  'upstream_timeout',
  'state_invalid',
  'state_expired',
  'state_too_large',
  'incomplete',
])

export const SIGN_IN_REASONS: ReadonlySet<RunFailure> = new Set<RunFailure>(['sign_in_again', 'unauthorized'])
export const SETTINGS_REASONS: ReadonlySet<RunFailure> = new Set<RunFailure>(['username_missing', 'username_not_in_log'])

export const TOOL_LABEL: Record<ToolName, string> = {
  get_my_matches: 'Looking at your matches against this archetype',
  get_plan_progress: 'Checking the progress of your testing plan',
  list_deck_versions: 'Comparing your deck versions',
  get_deck_list: 'Reading a deck list',
  get_meta_shares: 'Checking the share of each archetype in the meta',
  get_meta_matchup: 'Checking a matchup in tournament results',
  get_archetype_results: 'Looking at recent tournament placings',
  get_card: 'Looking up a card',
}

const FALLBACK_TOOL_LABEL = 'Looking at your data'

/** Tool names in a stored review are plain strings: an unknown one gets a neutral label. */
export function toolLabel(name: string): string {
  return Object.hasOwn(TOOL_LABEL, name) ? TOOL_LABEL[name as ToolName] : FALLBACK_TOOL_LABEL
}

const TOOL_ERROR_TEXT: Record<string, string> = {
  no_data: 'No data',
  cap_reached: 'Limit reached',
  not_found: 'Not found',
  invalid_input: 'Request not valid',
  unknown_tool: 'Unknown request',
  unavailable: 'Not available',
  invalid_result: 'Result not valid',
}

export function toolErrorText(code: string | null): string {
  return code !== null && Object.hasOwn(TOOL_ERROR_TEXT, code) ? TOOL_ERROR_TEXT[code] : 'No data'
}

/** "412 of 600 pairings": always with its denominator. */
export function coverageText(coverage: Coverage): string {
  return `${coverage.numerator} of ${coverage.denominator} ${coverage.unit}`
}

export const OUTCOME_LABEL: Record<ReviewOutput['outcomeAssessment'], string> = {
  decided_by_play: 'Decided by play',
  decided_by_variance: 'Decided by variance',
  mixed: 'Mixed',
  insufficient_evidence: 'Not enough evidence',
}

export const KIND_LABEL: Record<ReviewOutput['findings'][number]['kind'], string> = {
  mistake: 'Mistake',
  good_play: 'Good play',
  alternative_line: 'Alternative line',
  observation: 'Observation',
}

export const SEVERITY_LABEL: Record<ReviewOutput['findings'][number]['severity'], string> = {
  major: 'Major',
  moderate: 'Moderate',
  minor: 'Minor',
}

export const CONFIDENCE_LABEL: Record<ReviewOutput['findings'][number]['confidence'], string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
}

/** The informed-consent points, in plain words. Changing the facts here means bumping CONSENT_VERSION. */
export const CONSENT_POINTS: string[] = [
  'What is sent: the anonymized log of the game you review and your deck list. When the reviewer asks, it also gets your match records, testing plans, deck versions and the meta data you downloaded.',
  'What is replaced: the two player names of the game become "Player" and "Opponent", tournament players become aliases, and e-mail addresses and links are removed.',
  'What is sent exactly as you typed it, after those replacements: the names you gave to custom opponent decks and custom archetypes, plan names and hypotheses, deck version labels and hypotheses, and card names from a pasted list.',
  'The limits of the replacement: web addresses without a prefix and addresses written out in words are not detected. A name inside your own labels is only removed when it is one of the names in this game\'s log.',
  'What is never sent: your PTCG Live name, your notes, your loss causes and other self-assessment, locations, session details, and raw logs outside this game.',
  'Who receives it: the model provider configured on the server, through this app\'s own server, which stores nothing.',
  'Tournament results are public data, and a placing can identify a player.',
  'A review costs money on the owner\'s provider account. It is never repeated automatically.',
  'This choice is kept on this device only. You can turn it off any time in Settings.',
]
