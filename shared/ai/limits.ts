/** Protocol and safety limits shared by the client and the server. The server enforces every cap. */
export const PROTOCOL_VERSION = 1
/** The start request carries exactly one game. */
export const MAX_GAMES_PER_REQUEST = 1
export const MAX_FINDINGS = 8
export const MAX_LOG_EVENTS = 1500
export const MAX_EVENT_TEXT_CHARS = 400
/** Model turns that may request tools. */
export const MAX_TOOL_ROUNDS = 4
/** MAX_TOOL_ROUNDS plus the answering turn. */
export const MAX_MODEL_CALLS = 5
export const MAX_TOOL_CALLS_PER_REVIEW = 12
export const MAX_TOOL_RESULT_BYTES = 24_000
export const DEFAULT_MAX_INPUT_BYTES = 300_000
/** Below Vercel's 4.5 MB request body limit. */
export const MAX_BODY_BYTES = 4_000_000
export const MAX_STATE_BYTES = 3_000_000
export const STATE_TTL_MS = 900_000
export const MAX_PRELOADED_CARDS = 40
/** Version of the consent sheet; a bump asks every device again. 2: the text corrected to what the code sends. */
export const CONSENT_VERSION = 2
