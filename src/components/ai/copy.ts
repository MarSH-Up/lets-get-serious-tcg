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
 * Failures raised before a model step could have run: on this device, or refused by the server before it called the
 * provider. Anything else may follow a request that was sent, so its step may already have been charged.
 */
const BEFORE_ANY_STEP: ReadonlySet<RunFailure> = new Set<RunFailure>([
  'no_consent',
  'not_ready',
  'sign_in_again',
  'unauthorized',
  'auth_unavailable',
  'game_not_found',
  'no_log',
  'username_missing',
  'username_not_in_log',
  'opponent_not_found',
  'name_too_short',
  'name_conflicts_with_log_words',
  'invalid_game',
  'empty',
  'leak',
  'disabled',
  'not_configured',
  'forbidden',
  'bad_request',
  'payload_too_large',
  'not_anonymized',
  'state_too_large',
  'busy',
  'spend_limit',
])

/** True when the failure can only have happened before anything was sent (and no earlier step was paid). */
export function failedBeforeAnyStep(reason: RunFailure, earlierTurnsPaid: boolean): boolean {
  return !earlierTurnsPaid && BEFORE_ANY_STEP.has(reason)
}

const EARLIER_CHARGED = 'Earlier steps of this review were already charged.'
const STEP_MAY_BE_CHARGED = 'This step may already have been charged.'

/** The overrides keep the runner's reasons but state what the screen must (15 minute lifetime, spending limit or no credit). */
const TEXT_OVERRIDE: Partial<Record<RunFailure, string>> = {
  spend_limit: 'The AI spending limit is reached, or the provider account has no credit left.',
  state_expired: 'The review took too long and expired: a review stays open for 15 minutes. Start it again.',
  state_invalid:
    'The review lost its place on the server: a review stays open for 15 minutes, and a change in the server settings also ends it. Start it again.',
}

/**
 * The failure sentence. It comes from the runner's `describeRunFailure`, so the two can never drift, plus a
 * sentence about charges whenever one could apply: earlier steps that were paid, or a step that may have been sent.
 */
export function failureText(reason: RunFailure, earlierTurnsPaid = false): string {
  const base = TEXT_OVERRIDE[reason] ?? describeRunFailure(reason, earlierTurnsPaid)
  if (reason === 'save_failed' || reason === 'cancelled') return base
  if (earlierTurnsPaid) return base.includes(EARLIER_CHARGED) ? base : `${base} ${EARLIER_CHARGED}`
  return BEFORE_ANY_STEP.has(reason) ? base : `${base} ${STEP_MAY_BE_CHARGED}`
}

/** The runner's sentence for a cancel after a paid step (its describeRunFailure has no cost sentence for `cancelled`). */
export const CANCELLED_AFTER_PAID_TEXT = 'The review was cancelled. Nothing was saved. Earlier steps of this review were already charged.'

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

/**
 * The informed-consent points, in plain words. They describe what the code really does (see buildReviewInput and the
 * tool context). Changing the facts here means bumping CONSENT_VERSION in shared/ai/limits.ts.
 */
export const CONSENT_POINTS: string[] = [
  'What is sent about the game you review: its anonymized log, your deck list, and the game\'s own facts: the date, the format, the type of session, best-of and game number, the recorded result, your deck\'s name and the opponent deck\'s name.',
  'What is sent when the reviewer asks: your match records, testing plans, deck versions and the meta data you downloaded.',
  'What is replaced: the two player names of the game become "Player" and "Opponent", and tournament players become aliases.',
  'E-mail addresses and links are removed from the data the reviewer asks for. In the game itself, a deck or opponent label that contains an e-mail address is removed whole, a log line that contains one stops the review, and links in the game\'s labels, log lines and deck list are NOT removed.',
  'A log line the app cannot read is sent only as a placeholder, never its text.',
  'What is sent exactly as you typed it, after those replacements: your own deck\'s name, a free-text opponent deck name, the names you gave to custom opponent decks and custom archetypes, plan names and hypotheses, deck version labels and hypotheses, and card names from a pasted list.',
  'The limits of the replacement: web addresses without a prefix and addresses written out in words are not detected, and a name inside your own labels is only removed when it is one of the names in this game\'s log.',
  'What is never sent: your PTCG Live name, your opponent\'s player name, your notes, your loss causes and other self-assessment, the location, the session\'s goal and notes, and logs of other games.',
  'Who receives it: this app\'s own server passes it on, keeps no copy and logs only technical metadata. The model provider receives it to produce the review and may keep requests for a limited time for abuse monitoring, under its own policy.',
  'Tournament results are public data, and a placing can identify a player.',
  'A review costs money on the owner\'s provider account. The app never starts a review again on its own, but if the model provider fails in the middle of a step, the server may send that one step again once. A review that is cancelled or fails can still have been charged for the steps already made.',
  'This choice is kept on this device only. You can turn it off any time in Settings.',
]

/** One extra plain sentence under some availability texts. */
export const AVAILABILITY_HELP: Partial<Record<AiAvailability['state'], string>> = {
  unavailable: 'If you are offline or the server did not answer, the status could not be read. Check your connection and check again.',
  verification_pending: 'The owner has not yet confirmed the sign-in check for this deployment.',
}

export const CONSENT_INTRO = 'Read this before you agree. No game data is sent until you start a review.'

export const PAUSED_TEXT = 'AI review is paused.'
