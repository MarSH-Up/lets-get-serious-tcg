import type { Coverage, ToolName } from '../../../shared/ai/tools.ts'
import type { ReviewOutput } from '../../../shared/ai/reviewOutput.ts'
import type { AiAvailability } from '@/ai/client/useAiStatus'
import { VERIFICATION_PENDING_TEXT } from '@/ai/client/useAiStatus'
import type { RunFailure } from '@/ai/client/runReview'

/** Every fixed user-facing text of the AI review screens. Model text never goes through here. */

export const AVAILABILITY_TEXT: Record<AiAvailability['state'], string> = {
  loading: 'Checking whether AI review is available',
  unavailable: 'AI review is not available on this deployment',
  disabled: 'AI review is turned off on this deployment',
  not_configured: 'AI review is not set up on the server yet',
  verification_pending: VERIFICATION_PENDING_TEXT,
  sign_in_required: 'Sign in to use AI review',
  denied: 'AI review is not enabled for your account',
  ready: 'AI review is available',
}

export const RUN_FAILURE_TEXT: Record<RunFailure, string> = {
  no_consent: 'Turn on AI review first. Nothing was sent.',
  not_ready: 'AI review is not ready right now. Nothing was sent.',
  sign_in_again: 'Sign in again to use AI review.',
  unauthorized: 'Sign in again to use AI review.',
  auth_unavailable: 'Sign-in could not be checked right now. Try again later.',
  game_not_found: 'This game could not be found on this device.',
  no_log: 'This game has no imported log. Reviews need a PTCG Live log.',
  username_missing: 'Set your PTCG Live name in Settings first, so the log can tell which player is you.',
  username_not_in_log: 'Your PTCG Live name was not found in this log. Check it in Settings.',
  opponent_not_found: 'The two players of this log could not be told apart, so nothing was sent.',
  name_too_short: 'A player name in this log is too short to be replaced safely, so nothing was sent.',
  name_conflicts_with_log_words: 'A player name in this log looks like a word the log itself uses, so it cannot be replaced safely and nothing was sent.',
  invalid_game: 'This game has data that could not be prepared for review, so nothing was sent.',
  empty: 'No game events could be read from this log.',
  leak: 'This log could not be anonymized safely, so nothing was sent.',
  cancelled: 'The review was cancelled. Nothing was saved.',
  save_failed: 'The review finished but could not be saved on this device.',
  too_many_rounds: 'The reviewer asked for more steps than allowed, so the review was stopped.',
  network: 'Could not reach the server. Check your connection and try again.',
  unavailable: 'AI review is not available right now. Try again later.',
  protocol: 'The server sent an answer this app does not understand. Try again later.',
  disabled: 'AI review is turned off.',
  not_configured: 'AI review is not set up on the server yet.',
  forbidden: 'AI review is not enabled for your account.',
  bad_request: 'The request was not accepted. Try again later.',
  payload_too_large: 'This game is too large to review.',
  not_anonymized: 'The server found data that was not anonymized, so the review was refused.',
  state_invalid: 'The review lost its place on the server, which happens after 15 minutes. Start it again.',
  state_expired: 'The review took too long and expired after 15 minutes. Start it again.',
  state_too_large: 'This review grew too large to continue. Start it again.',
  busy: 'The reviewer is busy right now. Try again in a moment.',
  upstream_unavailable: 'The AI service is not answering. Try again later.',
  upstream_timeout: 'The AI service took too long. Try again.',
  spend_limit: 'The AI budget for this month is used up.',
  refused: 'The AI declined to review this game.',
  incomplete: 'The AI did not finish a complete review. Try again.',
  internal: 'Something went wrong on the server. Try again later.',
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
