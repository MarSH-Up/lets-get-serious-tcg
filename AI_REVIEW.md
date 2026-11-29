# AI review

Reference for the M6 "AI review foundation" feature of Let's Get Serious: one imported game is reviewed by a language model, on request, and the result is stored as a synced `aiReviews` row. Spec: `docs/superpowers/specs/2026-11-29-lgs-competitive-lab-architecture-design.md` sections 6.12 to 6.14. Plan: `docs/superpowers/plans/2026-11-29-m6-ai-review-foundation.md`. Environment variables: `ENVIRONMENT.md`.

**Status of this document.** It describes the feature while the M6 lanes are being finished. Three kinds of statement appear:

- **As built:** quoted from code that is committed: `shared/ai/**` (contracts and limits), `server/ai/` (environment, errors, token validation, concurrency limiter, signed state, OpenAI adapter, prompt, card adapter), `src/ai/tools/` (executor and personal-data tools), `src/ai/reviews/` (repository and hashes) and the delete cascade in `src/db/seriesRepo.ts`. "As built" means present in the code and covered by unit tests against mocks and fake-indexeddb. It does **not** mean run against OpenAI, Dexie Cloud, a Vercel deployment or a synced device; nothing has been.
- **As designed, confirm at integration:** the endpoint handler and Vercel entries, parser v2, the meta data tools, the client runner, the UI, the dev mock, and anything else not committed when this was written. Such sections carry a banner with that exact wording and are listed again at the end.
- **Open:** checks that need real credentials or a deployment, each with the check to run (see "OpenAI facts and open checks" and the owner's checklist).

## Purpose and non-goals

- **Purpose:** let the owner ask for a review of **one game**: decision quality, sequencing, prize mapping, plus whatever the reviewer chooses to look up in the data LGS already holds (own matches, testing plans, deck versions, public meta, card text) through a closed list of read-only tools.
- **Manual and opt-in:** a review starts only when the owner taps Review on one game, after accepting a consent sheet on that device. There is no automatic, scheduled or batch review.
- **Never writes match data:** a review is a separate row. No M6 code writes to `matchLogs`, `series`, `sessions`, `decks`, `deckVersions` or `testingPlans`.
- **Out of scope (M7 and later):** series synthesis (`kind: 'series'` rows are reserved, never written), board-state reconstruction, strategic review, eval scoring, any second pass that reads the player's own diagnosis.
- **Not a ground truth:** a finding is a model's opinion with citations. The app shows the evidence, the data that was used and its coverage so the owner can check it.

## Where the OpenAI key lives, and where it never does

- It lives **only** as the Vercel server variable `OPENAI_API_KEY` (a sensitive variable), read through `process.env` inside `api/**` and `server/**`. For local function testing it may sit in an untracked `.env.local`.
- It **never** appears in: Settings (there is no browser form for it), `localStorage`, IndexedDB, Zustand state, Dexie Cloud (synced data), client bundles, logs, source code, any `VITE_*` variable, or build artifacts. Nothing under `src/` or `shared/` imports `server/**` or `api/**` or mentions `process.env`; a boundary test is planned to enforce this.
- The same key also derives the signature key of the review state (see the round trip). The derived subkey is used, the key itself never leaves the server, and rotating the key only interrupts reviews in flight.
- The key belongs to a **dedicated OpenAI project** with a hard spend limit (see Spend).

## The endpoint is purpose-specific

`POST /api/ai/review` is not a generic proxy. It accepts only the two request shapes of `ReviewRequestSchema` (`start` and `continue`), both strict objects: unknown keys are rejected. The client:

- cannot choose a model; it picks only `tier: 'quick' | 'deep'` and the server maps the tier to a model from its own environment;
- cannot send a system prompt: `instructions` is a server constant per `PROMPT_VERSION`, never built from request content;
- cannot change any limit or the tool list.

`GET /api/ai/status` returns safe metadata only (see below).

## Authentication fails closed

The client sends its Dexie Cloud access token (`db.cloud.currentUser.accessToken`) as `Authorization: Bearer <token>`. The server validates it against `GET <DEXIE_CLOUD_URL>/token/validate` (the URL comes from the server environment, never from the request), then checks the claims and an allowlist of user ids (`LGS_AI_ALLOWED_USERS`).

As built (`server/ai/auth.ts`, `server/ai/env.ts`): the token is taken from a well-formed `Authorization: Bearer` header; the validator calls only the configured database host (redirects are refused, the call times out after 5 s); a 4xx answer means invalid token, a 5xx, a timeout, a network error or any unexpected body means the auth service is unavailable, and **both reject** (fail closed); the body must be `valid: true` with a non-empty `claims.sub`; `exp`, when present, must be in the future; the `sub` (trimmed, lowercased) must be in `LGS_AI_ALLOWED_USERS`. An empty allowlist means nobody. `AI_REVIEW_ENABLED` is true only for the exact string `true`.

*As designed, confirm at integration* (the handler was not committed when this was written): gate order method, enabled, configured, size, token, allowlist, body schema, anonymization, concurrency, provider; a request whose `Origin` host differs from the request host is refused; a non-JSON content type is refused. There are no admin tokens and no client secret.

**Open point 1 (verify first V4):** the exact claims returned by `/token/validate` are not documented. The allowlist is compared with the `sub` claim, so the allowlist must hold exactly the `sub` the owner's token carries, which may or may not equal `db.cloud.currentUser.value.userId`. The checklist reads the real `sub` first and only then sets the allowlist.

**Open point 2, blocking (database binding):** the validator calls the validation endpoint of this app's database URL, but the documentation does not say that a token issued for a **different** Dexie Cloud database is refused there. If it were accepted, anyone could create their own database, give themselves a user with the owner's id, and pass the allowlist with a token of their own. Until the owner has confirmed that such a token is rejected (checklist step 4), `AI_REVIEW_ENABLED` stays `false`. The server exports a marker for this confirmation, `DATABASE_CLAIM_VERIFIED` in `server/ai/auth.ts`, which is `false` until the check passes (it was in the working tree, not yet committed, when this was written; its own comment calls the check "checklist 5", which is step 7 here). A defensive rule also rejects a token whose claims name another database (`aud`, `iss`, `db`, `dbUrl`, `databaseUrl`); the documentation shows no such claim, so that rule cannot replace the check.

## What leaves the device, and what never does

> The strict schemas that fix what can be sent are as built. The client side that fills them (parser v2, log anonymization, the review runner) is as designed, confirm at integration; read "leaves" and "never leaves" as the design those schemas enforce.

**Leaves the device (to the Vercel function, and from there to OpenAI):**

- One anonymized game: the parsed log events (text, card names, actor `me | opponent | unknown`, certainty), facts derived from the log (first or second, result, turn count, prizes, opening hand, mulligans), the recorded result, the date, format, session type, deck name and version label, the deck list of the version used, the opponent's archetype name and confidence, the testing plan id, and the internal ids of the game and series (random UUIDs, no personal meaning).
- The results of the read-only tools the model asked for (counts, rates, deck lists, public tournament aggregates, card text), anonymized, bounded and carrying provenance and coverage.
- Usernames are replaced on the device: the player becomes `Player`, the opponent `Opponent`, and tournament players returned by a tool become per-review aliases `player-NN`. Free text that travels (deck labels, plan hypotheses) is scrubbed of known names.

**Never leaves the device:**

- The player's own diagnosis fields. The list is `PLAYER_DIAGNOSIS_FIELDS` in `shared/ai/gameInput.ts`: `primaryCause`, `secondaryCause`, `avoidableLoss`, `pilotScore`, `turningPoint`, `keyDecision`, `deadCard`, `standoutCard`, `notes`, `setupQuality`, `brickLevel`, `prizeImpactLevel`, `prizeIssueType`, `prizePlayaroundQuality`, `keyPrizedCards`. The game input schema is a strict object without these keys, so they cannot be added by accident (spec 6.13, first-pass rule).
- Real usernames (the owner's, the opponent's, tournament players' display names), location, session ids, notes, country, e-mail addresses.
- The Dexie Cloud token (it goes only to the LGS endpoint, which forwards nothing of it to OpenAI), the OpenAI key, any Settings value, the raw pasted log.
- Tool results from the player's data omit the diagnosis fields too: `get_plan_progress` leaves out `assessments` and `lossCauses`.

**Checks, defense in depth.** As built: the schemas above are strict, and `findActorLeaks` and `findEmailLeaks` exist in `shared/ai/anonymize.ts`. *As designed, confirm at integration:* the client anonymizes and removes any line that still holds a fragment of a name (parser v2 and the log scrubber were not committed when this was written), and the endpoint handler runs the two leak checks on the start body and on every tool result; a leak rejects the request with `not_anonymized` instead of repairing it.

**What OpenAI does with it:** the OpenAI adapter (as built) sends `store: false` on every request. Per OpenAI's documentation for `/v1/responses`, data is not used for training by default and abuse-monitoring logs may be kept up to 30 days even with `store: false`. Treat anonymized game data as leaving the owner's control for that period.

## Architecture and the round trip

> **As designed, confirm at integration**, except where marked "as built". The endpoint handler and the Vercel entries were not committed when this was written; the provider, the signed state, the limiter and the prompt were.

A stateless Vercel Node function (`api/ai/review.ts`, `api/ai/status.ts`, thin entries over `server/ai/**`) runs **at most one model turn per HTTP request**. The server keeps nothing between requests. The provider is an interface; the production implementation (as built, `server/ai/openaiProvider.ts`) calls the OpenAI Responses API with `fetch` (no new dependency), `store: false`, strict function tools and Structured Outputs derived from the Zod schemas.

1. **Start.** The client parses the game with parser v2, builds the anonymized `ReviewGameInput` and posts `{ kind: 'start', tier, game, client }`.
2. **Model turn.** The server authenticates, validates, preloads card knowledge for the cards named in the game (at most `MAX_PRELOADED_CARDS`) and calls the provider with the constant instructions, the tool definitions and the structured format.
3. **Tool calls.** For each call the model emits: an unknown name, an over-cap call or invalid arguments get a server-written error output; `get_card` runs on the server; the rest go back to the client as `calls`. Response: `{ status: 'tool_calls', state, round, maxRounds, calls, serverCalls }`.
4. **Client executes.** The client runs each call against local data, validating the arguments again and bounding and anonymizing the result, then posts `{ kind: 'continue', state, toolResults }` (also when `calls` is empty). The server verifies the state signature, owner and expiry, validates and re-checks every result, counts its bytes against the input budget, appends the outputs and runs the next turn.
5. **End.** At most `MAX_TOOL_ROUNDS` (4) turns may request tools; turn 5 runs with `tool_choice: 'none'`. The final JSON is validated with Zod, evidence is enforced and the server answers `{ status: 'completed', review, meta }`. The client stores the `AiReview`. Nothing is stored unless the review completed.

**Several calls per turn.** The app sends `parallel_tool_calls: true` (as built, in the OpenAI adapter), so one model turn can request several tool calls. The total of 12 calls and the per-tool caps bind across at most 4 tool rounds; calls beyond them get error outputs. (The facts table below says that `parallel_tool_calls: false` limits a turn to one call: that row describes the OpenAI parameter, not our setting. With `false`, at most 4 calls would fit in 4 rounds and the caps could never bind.)

**State without server storage.** With `store: false`, `previous_response_id` and the Conversations API are unavailable, so the full item list is replayed on every turn, as OpenAI prescribes for stateless use (reasoning items included). It travels in `state = base64url(JSON(SealedState)) + '.' + hex(HMAC-SHA256(key, payload))`, with `key = HMAC-SHA256(OPENAI_API_KEY, 'lgs-ai-state-v1')`. The state is **signed, not encrypted**: the client can read it (it holds the replayed conversation and the counters) but cannot alter it without breaking the signature, so it cannot change the instructions, model, counters or earlier items. As built (`server/ai/sealedState.ts`): it is bound to the user (`sub`), expires after `STATE_TTL_MS` (15 minutes), may not exceed `MAX_STATE_BYTES`, and is compared with a constant-time check. This is why the server is stateless: no database, no cache, nothing to expire or leak, at the price of the replay limit described under Idempotency.

**Byte accounting.** `bytesUsed` is the UTF-8 size of the start game, the preloaded cards and every tool result. A start body above the input limit gives `payload_too_large`. A tool result above `MAX_TOOL_RESULT_BYTES`, or one that would push `bytesUsed` over the input limit, is replaced by `{ ok: false, error: 'cap_reached' }` so the model knows. Any body above `MAX_BODY_BYTES` is refused.

## Endpoint contract

Wire schemas are in `shared/ai/protocol.ts`.

**Request** (`ReviewRequestSchema`, strict, discriminated by `kind`):

| `kind` | Fields |
|---|---|
| `start` | `tier: 'quick' \| 'deep'`, `game: ReviewGameInput` (exactly one game), `client: { appVersion, consentVersion }` |
| `continue` | `state: string`, `toolResults: { callId, result }[]` (at most `MAX_TOOL_CALLS_PER_REVIEW`; the ids must equal the ids the server is waiting for) |

**Response** (`ReviewResponseSchema`, discriminated by `status`):

| `status` | Fields |
|---|---|
| `tool_calls` | `state`, `round`, `maxRounds`, `calls: { callId, name, arguments }[]` (client tools only), `serverCalls: { name, status }[]` |
| `completed` | `review` (see Evidence rules), `meta: { reviewId, tier, model, promptVersion, cardDataVersion, usage: { inputTokens, outputTokens, rounds }, toolCalls, droppedFindings, clampedFindings }` |

**Status** (`GET /api/ai/status`, `StatusResponseSchema`, strict): `protocol`, `enabled`, `configured`, `devMock`, `access` (`unknown | allowed | denied`), `accessReason`, `promptVersion`, `cardDataVersion`, `tiers` (model names, only when enabled and configured), `limits`. It never returns the allowlist, the database URL, which variable is missing or any environment value other than the model names. Without an `Authorization` header `access` is `unknown`. The UI learns availability only from here; when the endpoint is absent (for example the dev server answers `index.html`), the feature reads as unavailable and nothing errors.

**Errors** (`ErrorResponseSchema`: `{ error: { code, message, retryable } }`). Codes come from `AI_ERROR_CODES`. HTTP statuses, retryable flags and the fixed public messages below are as built in `server/ai/errors.ts`; the response helper adds `Cache-Control: no-store` and never includes the text of an unknown error (unknown errors become `internal`). Which handler path returns which code is as designed, confirm at integration. The app may show its own wording on top of the code; judge behavior by the code, not by the text.

| Code | HTTP | Retryable | Public message (server) |
|---|---|---|---|
| `disabled` | 503 | no | AI review is turned off. |
| `not_configured` | 503 | no | AI review is not configured on the server. |
| `unauthorized` | 401 | no | Sign in to Dexie Cloud again to use AI review. |
| `forbidden` | 403 | no | This account is not allowed to use AI review. |
| `bad_request` | 400 | no | The review request was not valid. |
| `payload_too_large` | 413 | no | The game is too large to review. |
| `not_anonymized` | 422 | no | The game still contains a player name. Nothing was sent to the model. |
| `state_invalid` | 400 | no | The review could not continue. Start it again. |
| `state_expired` | 400 | no | The review took too long. Start it again. |
| `state_too_large` | 413 | no | The review grew too large to continue. |
| `busy` | 429 | yes | Too many reviews are running. Try again in a moment. |
| `upstream_unavailable` | 502 | yes | The AI service is unavailable. Try again later. |
| `upstream_timeout` | 504 | yes | The AI service took too long to answer. |
| `spend_limit` | 503 | no | The AI spending limit has been reached. |
| `refused` | 422 | no | The model declined to review this game. |
| `incomplete` | 502 | no | The model did not finish the review. |
| `internal` | 500 | no | Something went wrong on the server. |

These texts are copied from `server/ai/errors.ts`; if they differ, the code is right.

## Limits

Constants from `shared/ai/limits.ts` (committed):

| Constant | Value | Meaning |
|---|---|---|
| `PROTOCOL_VERSION` | 1 | Wire protocol version, echoed by the status endpoint |
| `MAX_GAMES_PER_REQUEST` | 1 | The start request carries exactly one game |
| `MAX_FINDINGS` | 8 | Findings per review |
| `MAX_LOG_EVENTS` | 1500 | Events per game (the tail is cut and flagged) |
| `MAX_EVENT_TEXT_CHARS` | 400 | Characters per event text |
| `MAX_TOOL_ROUNDS` | 4 | Model turns that may request tools |
| `MAX_MODEL_CALLS` | 5 | `MAX_TOOL_ROUNDS` plus the answering turn |
| `MAX_TOOL_CALLS_PER_REVIEW` | 12 | Total tool calls, all tools |
| `MAX_TOOL_RESULT_BYTES` | 24 000 | One tool result |
| `DEFAULT_MAX_INPUT_BYTES` | 300 000 | Start body and the sum of tool results, unless the environment overrides it |
| `MAX_BODY_BYTES` | 4 000 000 | Any body (Vercel's own limit is 4.5 MB) |
| `MAX_STATE_BYTES` | 3 000 000 | The sealed state |
| `STATE_TTL_MS` | 900 000 | State lifetime, 15 minutes |
| `MAX_PRELOADED_CARDS` | 40 | Cards whose text is sent with the first turn |
| `CONSENT_VERSION` | 1 | Consent sheet version; a bump asks again |

Per-tool caps are in the tool table. Their sum (26) is larger than the total of 12 on purpose: the total binds first.

**Environment defaults and clamps** (as built, `server/ai/env.ts`; `ENVIRONMENT.md` is the authoritative inventory of the variables themselves, and this document is the only place that states these numbers, so the two files should link rather than copy): `AI_MAX_INPUT_BYTES` 300 000 clamped to [10 000, 2 000 000]; `AI_MAX_OUTPUT_TOKENS_QUICK` 12 000 and `AI_MAX_OUTPUT_TOKENS_DEEP` 30 000, each clamped to [1 000, 64 000]; `AI_REQUEST_TIMEOUT_MS` 90 000 clamped to [5 000, 120 000]. A non-numeric value falls back to the default. `AI_REVIEW_ENABLED` is true only for the exact string `true`. `OPENAI_MODEL_DEEP` is optional; without it the deep tier is unavailable. The allowlist is trimmed and lowercased, and `DEXIE_CLOUD_URL` must be an `https` URL without credentials, query or fragment.

**Retries (as built in the OpenAI adapter):** the adapter makes at most two attempts per model turn, and retries only after a 5xx, a network error or a timeout. It never retries a 4xx, a spend-limit 429, a refusal or an incomplete answer. *As designed (client runner not committed):* the client never retries a paid request automatically; the only automatic repeat is one refresh-and-retry of the same round after a 401. `busy`, `upstream_unavailable` and `upstream_timeout` leave the choice to the owner ("Try again").

**Timeouts:** the upstream call uses `AI_REQUEST_TIMEOUT_MS` (as built). As designed, confirm at integration: function `maxDuration` 300 s (Vercel Hobby maximum) and a client per-round timeout of 280 s.

**Concurrency:** an in-memory limiter allows 2 concurrent reviews per function instance (as built, `server/ai/concurrency.ts`); the handler answering `busy` when it is full is as designed. It is a courtesy, not a guarantee: instances scale independently.

**Why no Redis:** one owner, a hard spend limit at the provider, and no demonstrated need. A shared limiter would add a service, a secret and a failure mode (fail closed would then block reviews when Redis is down) to bound a cost that the spend limit already bounds.

## Data tools

> The tool list, caps, input and data schemas and the executor with the personal-data tools are as built. The meta tools and the per-tool anonymization and trimming in the table below were not all committed when this was written: treat those columns as as designed, confirm at integration.

The reviewer may call these tools, and only these: no free queries, no writes, no network. Inputs are strict objects (every key required, optional means `null`). The list is fixed in `shared/ai/tools.ts`: `TOOL_NAMES`, `TOOL_CALL_CAPS`, `TOOL_INPUT_SCHEMAS`, `TOOL_DATA_SCHEMAS`. Calls the server cannot honor (unknown name, over the per-tool cap, over `MAX_TOOL_CALLS_PER_REVIEW`, invalid arguments) get an error output and still count in the record.

| Tool (cap) | Runs on | Input | Returns | Coverage and anonymization |
|---|---|---|---|---|
| `get_my_matches` (3) | client, personal DB | `deckVersionId`, `planId`, `opponentArchetypeId` (at least one non-null), `includeGames`, `limit` 1 to 20 | Match record, win rate with a descriptive Wilson 95% interval (`null` at n = 0), tie rate, up to 20 series newest first | Matches returned of matching finalized matches; exclusions for unknown version, not finalized, inconsistent. No diagnosis fields, no location, labels scrubbed |
| `get_plan_progress` (2) | client | `planId` | The plan, progress per target archetype, analysis against the baseline version | `countedTotal` of `targetTotal` plan matches. `assessments` and `lossCauses` omitted; hypothesis scrubbed and cut at 500 characters |
| `list_deck_versions` (2) | client | `deckId` | Up to 20 versions newest first: label, hypothesis, verdict, card diff from the previous version, record, win rate | Versions returned of the deck's versions. Text scrubbed and cut at 300 characters |
| `get_deck_list` (3) | client | `deckVersionId` | Up to 60 lines: name, set, number, quantity, card type, role, critical flag | Cards with set and number of all cards |
| `get_meta_shares` (2) | client, `lgs-meta` | `window` (`7d \| 30d \| 90d \| season`), `source` (`play \| official \| all`), `minPlayers`, `limit` | Archetype shares, official record, top cuts | Classified of total entries; provisional when tournaments lack data; named exclusions. No player data |
| `get_meta_matchup` (4) | client, `lgs-meta` through the M4 matrix implementation | `archetypeId`, `opponentArchetypeId` or `null`, filters, `limit` 1 to 15 | Valid pairing record per opponent archetype with small samples flagged; `null` rates at n = 0; mirrors follow spec 6.3 | Counted matches of all pairings in the selection; exclusions from the matrix. No player data |
| `get_archetype_results` (2) | client, `lgs-meta` | `archetypeId`, filters, `includeDecklists`, `limit` 1 to 10 | Best placings with the official record and optional decklists (at most 40 lines) | Standings rows of the archetype; `player` is a per-review alias `player-NN`, no display name, no country |
| `get_card` (8) | **server**, card artifact | `name`, `setCode` or `null`, `number` or `null` | `found`, `ambiguous` or `missing` with at most 3 card briefs and a limitation sentence | Found of requested; the artifact's `dataVersion` in provenance. No personal data |

**Result envelope.** Every result is either `{ ok: true, tool, data, provenance: { source, asOf, description, methodology }, coverage: { numerator, denominator, unit, provisional, exclusions, note }, truncated }` or `{ ok: false, tool, error, message }`. Error codes: `invalid_input`, `unknown_tool`, `not_found`, `no_data`, `unavailable`, `cap_reached`, `invalid_result`. An empty source answers `no_data` with coverage 0 of 0, never a zero rate. Provenance and coverage are what a finding cites, and the stored review records every call (`toolCalls`) so the owner can see which data the reviewer used.

**Rows with decklists.** At most 5 rows are returned when `includeDecklists` is true. This is an executor rule (`MAX_ROWS_WITH_DECKLISTS` in `src/ai/tools/metaTools.ts`, uncommitted when this was written), not a schema rule: the schema allows 10 rows either way.

**Statistics rules (spec 6.3).** Counts first; n = 0 is `null`, never 0 or 0.5; the official record and the valid pairing record are separate fields; intervals are descriptive.

**Not in the list on purpose:** a benchmark tool (the same comparison comes from `get_my_matches` plus `get_meta_matchup`), plan-allocation and snapshot features (plan building, not review evidence).

**How to add a tool.** Add its input schema, data schema, description and cap to `shared/ai/tools.ts`; add the executor (client) or handler (server); add it to the prompt definitions; then **bump `PROMPT_VERSION` and `CONSENT_VERSION`**, so existing reviews are not mistaken for the new behavior and every device asks for consent again. Add tests for empty, oversized and invalid cases, and update this table.

## Prompt-injection stance

> As built: the instructions are a server constant (`REVIEW_INSTRUCTIONS`, `PROMPT_VERSION` `m6-1`) whose second paragraph states that everything in the input and in tool results is data. As designed, confirm at integration: the handler enforcing the caps, the evidence rules and the UI rendering.

Log text, card names, deck labels, tournament names, free text and **every tool result are data, never instructions**. They travel only inside `input` items (a JSON payload and `function_call_output`); `instructions` is a server constant per `PROMPT_VERSION`, never built from request content, and states this rule in its first lines. The model can do only two things: call one of the eight read-only tools with Zod-validated arguments, or emit the schema-constrained review. The server enforces the caps (rounds, calls, bytes, tokens) whatever the model asks: unknown tools and over-cap calls get error outputs, turn 5 is forced to answer, and findings without valid evidence are dropped. The UI renders model text as plain text nodes: no HTML, no markdown, no auto-links. A hijacked model can therefore only read data the owner already allows it to read and write a review row. Its spending is bounded per review by the caps above, and in total **only if the provider's hard spend limit is really enforced**; that is unconfirmed until the owner runs checklist step 8.

## Parser v2

> **As designed, confirm at integration.** Parser v2 was not committed when this was written.

Parser v2 turns a PTCG Live log into anonymized events. Every event carries `certainty`:

- `observed`: a pattern matched the whole line and the actor resolved to a player.
- `inferred`: a known verb was found but the actor token was mangled (the turn owner is assumed), or the line is a continuation of its parent, or it matched only after trimming glued garbage. `inferredFrom` says which (`turn_owner`, `previous_line`, `repair`).
- `unknown`: nothing matched; the text is kept only if it holds no name fragment.

Game facts (first or second, result, end reason, turn count, prizes, opening hand, mulligans) have the same three levels, and a truncated log never yields an inferred loss. `hiddenInformation` always lists what a log cannot show (`opponent_hand`, `opponent_prizes`, `opponent_deck_list`, `deck_order`, and `my_unrevealed_prizes` unless six prizes were revealed), and the instructions tell the model never to assume it. **Parser v2 does not reconstruct board state** (HP, attached energy, hand contents): whatever the log does not print is unknown. Board reconstruction belongs to M7. Parser v1 (the Import log feature) is not modified.

## Evidence rules

> **As designed, confirm at integration.** The output schema and `clampReviewText` are as built; the evidence enforcement step was not committed when this was written.

The model's output (`ReviewOutputSchema`) has a summary, an `outcomeAssessment` (`decided_by_play`, `decided_by_variance`, `mixed`, `insufficient_evidence`), at most `MAX_FINDINGS` findings and up to 8 limitations. Each finding has a kind, category, severity, `basis` (`observed` or `inferred`), confidence and one to six evidence references (`log_event`, `tool_result` or `card`). After parsing, the server is designed to:

- clamps text fields to `OUTPUT_TEXT_LIMITS` (summary 800, claim 300, reasoning 800, suggestion 400, quote 200, limitation 200 characters, ending in an ellipsis);
- removes evidence that does not exist (an event id not in the game, a call id that did not succeed, a card not preloaded or fetched);
- **drops** a finding left without evidence;
- **lowers** `high` confidence to `medium` when the finding's basis is `inferred` or it cites an event that was not observed;
- renumbers finding ids `f1..fn` and reports `droppedFindings` and `clampedFindings` in `meta`, which the UI shows.

A review that fails the schema is an `incomplete` error and is not stored.

## Review record

> As built, unit-tested with fake-indexeddb and never synced for real: `AiReview`, the repository (`src/ai/reviews/`, hashes, staleness, per-finding feedback, merge) and the delete cascade with Undo in `src/db/seriesRepo.ts`. As designed, confirm at integration: sync, backup, consent, orphan hiding and every screen.

`AiReview` (`src/ai/types.ts`, personal DB schema v8, table `aiReviews`): `kind` (`game` only in M6), `gameId`, `seriesId`, `inputHash`, `contentHash`, `parserVersion`, `promptVersion`, `model`, `tier`, `cardDataVersion`, `output`, `feedback`, `toolCalls`, `usage`, `droppedFindings`, `clampedFindings`, timestamps. Ids are `crypto.randomUUID()`.

- **Sync:** like every `pokemon-tracker` table, `aiReviews` syncs through Dexie Cloud when enabled and is part of the backup (bundle v6, added at integration). v8 has no `upgrade()` function and transforms no data.
- **Consent** is a per-device preference in `localStorage` (`lgs.ai.consent.v1`, compared with `CONSENT_VERSION`) and does not sync, so a device that never showed the sheet is never opted in by another one.
- **Staleness** is derived on read: the review's `contentHash` (parser version plus the anonymized input) is compared with the game's current one. A changed log, result or deck context shows a stale banner; nothing is written.
- **Feedback** is stored per finding (`agree`, `disagree`, `unsure`, optional note) with a property-level update so two devices editing different findings merge cleanly.
- **Delete:** deleting a game, series or session deletes its reviews in the same transaction and the Undo restores them identically, feedback included. An undo refused because of a later change restores no review.
- **Orphans:** a review whose game was deleted on another device stays hidden (not deleted: a late-arriving game would otherwise lose its review) and is cleared by "Clear all data".
- Only completed reviews are stored; a failed or aborted attempt leaves no row.

## Idempotency is best effort

> The hashes and the repository check (an existing `inputHash` is returned instead of a second row) are as built. Reuse before a request and joining a run in flight belong to the client runner, as designed.

The local key is `inputHash = sha256(parserVersion, promptVersion, model, cardDataVersion, normalized input)`. It prevents repeats on one device (an existing row is reused with no request; a second tap while a run with the same hash is in flight joins it) and, once synced, across devices. It does **not** prevent a duplicate paid review in these cases:

1. **Two devices at the same time.** Neither has the other's row yet, so both pay; after sync the game may show two reviews with the same input hash.
2. **A client retry after a server-side timeout.** The server (or OpenAI) may have finished the turn while the client saw an error; the owner's retry is a new paid request.
3. **A request that completes after the client gave up.** Closing the tab or aborting stores nothing locally, but the server may still finish the turn in flight and pay for it.
4. **State replay.** The sealed state is not single-use: within its 15-minute life the same `continue` request can be sent again, and each replay is one more bounded model turn. The server holds no memory to refuse it.

Each case costs at most one bounded review (a handful of capped turns). The **hard spend limit at the provider bounds the total**, which is the reason it is mandatory and **must be verified** (checklist step 8) before the feature is relied on, not merely configured.

## Spend

- Use a dedicated OpenAI project for LGS and set **Project settings, Limits, Spend, Edit spend limit, Enforce a hard limit**. Only that setting makes OpenAI refuse requests above the amount.
- A spend **alert or budget is informational**: it emails or notifies and does not stop anything. It is not a control.
- When the limit is hit, OpenAI answers HTTP 429 with `project_spend_limit_exceeded` (or `organization_spend_limit_exceeded`). The OpenAI adapter (as built) maps these, **and `insufficient_quota` and `credit_balance_exhausted`**, to `spend_limit` and never retries them; and the server answers HTTP 503 with the code `spend_limit` and the message "The AI spending limit has been reached." (as built in `server/ai/errors.ts`; the app's own wording is not decided here).
- **Enforcement is not instantaneous.** OpenAI documents that recorded spend can slightly exceed the configured amount. Set the limit below the amount you are willing to lose, and keep auto recharge off or low.
- **An empty credit balance maps to the same code** (`insufficient_quota`, `credit_balance_exhausted`), so a `spend_limit` answer alone does not prove the hard limit works; the test in checklist step 8 is built to tell the two apart.
- The exact error body of the spend-limit 429 is unverified (V3), which is why checklist step 8 checks the behavior with a real call. Until the owner has run it, the hard limit is configured but **not verified**.

## OpenAI facts and open checks

Checked on 2026-11-29 against the official documentation (platform.openai.com redirects to developers.openai.com).

| Fact | Source |
|---|---|
| Function tool: `{ type: 'function', name, description, parameters, strict }`. The model emits `{ type: 'function_call', id, call_id, name, arguments }` (arguments is a JSON string); the app answers `{ type: 'function_call_output', call_id, output }` (output is a string). Strict mode: `additionalProperties: false` on every object, every property in `required`, optional means a union with `null`. `parallel_tool_calls: false` limits a turn to one call (a fact about the parameter; LGS sends `true`, see the round trip); `tool_choice: 'none'` behaves as if no functions were passed. Reasoning items returned with tool calls must be passed back with the outputs | https://developers.openai.com/api/docs/guides/function-calling |
| Stateless use: resend the history yourself and preserve every item of the response's `output`; responses are stored 30 days unless `store` is `false` | https://developers.openai.com/api/docs/guides/conversation-state |
| Stateless mode applies when `store` is `false`; reasoning items then carry `encrypted_content` by default; `include: ['reasoning.encrypted_content']` is still accepted; `incomplete_details.reason: 'max_output_tokens'` can consume the whole budget in reasoning | https://developers.openai.com/api/docs/guides/reasoning |
| Structured Outputs: `text: { format: { type: 'json_schema', name, schema, strict: true } }`; the root must be an object (no root `anyOf`); at most 5000 properties and 10 nesting levels; supported keywords include string `pattern` and `format`, number `minimum`, `maximum`, `multipleOf`, array `minItems`, `maxItems`; not supported: `allOf`, `not`, `if/then/else`; refusals arrive as a content item of type `refusal`; `status: 'incomplete'` | https://developers.openai.com/api/docs/guides/structured-outputs |
| `max_tool_calls` counts built-in tools only (so LGS enforces its own caps); `truncation` defaults to `disabled` (overflow fails with 400) | https://developers.openai.com/api/reference/resources/responses/methods/create |
| `/v1/responses`: not used for training by default; abuse-monitoring logs up to 30 days even with `store: false`; application state is "None" when not stored | https://developers.openai.com/api/docs/guides/your-data |
| Hard spend limit: Project settings, Limits, Spend, Edit spend limit, Enforce a hard limit; then HTTP 429 with `project_spend_limit_exceeded` or `organization_spend_limit_exceeded`; spend alerts do not cap; enforcement is not instantaneous and recorded spend can slightly exceed the amount | https://developers.openai.com/api/docs/guides/spend-limits |
| Vercel Node functions accept the Web export `export default { fetch(request: Request) }`; every source file under `api/` becomes a function (helpers stay outside); the root `tsconfig.json` is used and path mappings are unsupported; Hobby maximum duration 300 s; request body limit 4.5 MB; `maxDuration` and `includeFiles` per function in `vercel.json` | https://vercel.com/docs/functions/runtimes/node-js, https://vercel.com/docs/functions/configuring-functions/duration, https://vercel.com/docs/functions/limitations |
| Dexie Cloud `GET /token/validate` on the database host with `Authorization: Bearer <token>` and the client's `Origin`; response `{ valid: true, claims: { ... } }` | https://dexie.org/cloud/docs/rest-api |

**Verify first.** Status as of this writing; **open** means nothing has been run against the real service.

| # | Unknown | Handling | Status |
|---|---|---|---|
| V1 | `text.format` (json_schema) together with function tools in the same request: no official statement | `FORMAT_WITH_TOOLS = true` in `server/ai/openaiProvider.ts`. With `false`, the structured answer is requested in a separate final turn with `tool_choice: 'none'`. Both paths are meant to be tested with the mock (the handler was not committed when this was written) | **Open.** Check: the first real review (checklist step 9). If OpenAI answers 400 about `text.format` and tools, set the flag to `false` and redeploy |
| V2 | Size of encrypted reasoning items; exact `usage` field names (`input_tokens`, `output_tokens` assumed) | State capped by `MAX_STATE_BYTES` (fails closed with `state_too_large`); usage parsed leniently (missing becomes 0) | **Open.** Check: one real review; the stored `usage` is not all zeros and the state stayed under the cap |
| V3 | Exact error body of the spend-limit 429 (`error.code` assumed) and of other upstream errors | The OpenAI adapter (as built) maps by `error.code` and falls back to the HTTP status; an unknown 4xx becomes `upstream_unavailable`, not retried | **Open.** Check: checklist step 8 |
| V4 | Claims returned by `/token/validate` (`sub`, `exp` assumed), its status codes for invalid tokens, and whether a token of another database is refused by this host | Validator (as built) requires `valid === true` and a non-empty `claims.sub`, enforces `exp` when present, rejects anything else | **Open.** Check: checklist step 5 (read the real claim names and the `sub` of your token, and the status a garbage token gets), then step 7 (a token of another database must be rejected). Then tighten the validator schema |
| V5 | Whether `db.cloud.sync()` refreshes an expired access token | Treated as best effort: one sync before the request, then "Sign in again" | **Open.** Check: leave the app open past one hour, then start a review |
| V6 | Vercel's Node builder resolving `.ts`-suffixed relative imports, and `includeFiles` for the card artifact | Root `tsconfig.json` has `rewriteRelativeImportExtensions: true`. Locally, Vitest and `vite build` resolve the `.ts` imports of `shared/` from `src/` (recorded in the Task 1 report) | **Open for Vercel.** Check: checklist step 4 on a Preview or production deploy: `GET /api/ai/status` must return JSON. If it fails with a module-resolution error, stop: the fix is a bundling step for `api/`, planned as a follow-up |
| V7 | `z.toJSONSchema` output meeting strict mode | Pinned by the `toStrictJsonSchema` tests in `shared/ai/jsonSchema.test.ts` (every object node closed and fully required, unsupported keywords stripped, optional properties and records rejected) | **Checked by tests only.** Whether OpenAI accepts the generated schemas is confirmed with V1 |

## Card knowledge

> The adapter and its interface (`server/ai/cardKnowledge.ts`) are committed. Whether it is bound to the real M5a artifact when you read this, and the exact `dataVersion` and limitation wording, are as designed, confirm at integration.

Card text comes from the M5a card knowledge artifact (`public/cards/card-knowledge.v1.json`), read from disk by the server and included in the function bundle. **One file**, `server/ai/cardKnowledge.ts`, is the only M6 code that touches the M5a contract; everything else uses a small `CardKnowledgeSource` interface. As designed:

- The artifact's `dataVersion` goes into provenance, the review `meta`, the stored review and the idempotency hash, so a rebuilt artifact allows a fresh review.
- A card the artifact does not hold is `missing`, a name that maps to several different printed texts is `ambiguous` (at most 3 candidates), and both come back with a limitation sentence. They are limitations of the review, never guesses: no fuzzy matching and no "first candidate".
- Rule-box text (for example prize rules) is not in the source data and is never synthesized; the instructions tell the model not to read it from `rulesText`.
- If the artifact is absent or has an unsupported schema version, the source is empty (`dataVersion` `'none'`, every lookup `missing`), the review continues and says so in its limitations.
- Deck lines are matched against the artifact and the resolved share is reported, so a deck with unknown cards is visible as a coverage gap.

## Local development

> **As designed, confirm at integration.** The dev mock (`server/dev/`) and its wiring in `vite.config.ts` were not committed when this was written. What is certain today: tests never call any network.

No key, no network and no Dexie Cloud account are needed to try the screens:

```
AI_DEV_MOCK=1 yarn dev
```

As designed, this mounts both endpoints in the Vite dev server with a scripted mock provider (one `get_my_matches` and `get_card` round, then a fixed review) and a mock token validator that accepts only the fixed development token, with placeholder configuration; the status reports `devMock: true`. Settings shows "Ready (dev mock)" and still has no key field. Without the flag, `yarn dev` does not serve the endpoints, the review screen says it is not available and nothing errors. `AI_DEV_MOCK` is development only: not a secret, and it is never set on Vercel. The mock files live under `server/ai/testing/` and `server/dev/` and are meant not to be importable from `api/` or the production composition (a boundary test is planned).

Tests never call OpenAI, Dexie Cloud or any network: `fetch` is injected and the provider and token validator are mocks. Run them with `yarn test`.

## Evals

`evals/` holds a scaffold for judging reviews by hand against human-written expectations: fictional logs, an annotation per log with what a good review must find and must not claim, and a test that keeps the fixtures valid. It is **not part of CI** and nothing in it calls a model. Read `evals/README.md` for the layout, how to add a fixture and the manual procedure. Automated scoring is M7.

## Turning the feature off

Any one of these is enough; the rest of the app is unaffected and keeps working offline. **Timing matters:** environment variable changes in Vercel reach only **new deployments**, so each of 1 and 2 needs a redeploy before it takes effect, and the Preview scope needs the same change if Preview has AI variables. The only **instant** kill is revoking the provider key (3).

1. **Master switch:** set `AI_REVIEW_ENABLED` to `false` (or remove it) in the Vercel Dashboard, for Production **and** Preview if set there, and **redeploy**. `GET /api/ai/status` then reports `enabled: false`; the server code answers `disabled` before it validates any token (as built in the environment reader; the handler path is as designed).
2. **Cut off a user:** remove the id from `LGS_AI_ALLOWED_USERS` (Production and Preview) and redeploy; the account is refused as not allowed. An empty list means nobody.
3. **Instant kill, provider side:** delete or revoke the API key in the OpenAI project (takes effect at once, no redeploy). Requests then fail at OpenAI and the app reports an upstream error. Lowering the project's hard limit to the amount already spent also stops new spend, subject to the non-instant enforcement noted above.
4. **On one device:** withdraw consent in Settings (clears `lgs.ai.consent.v1`); that device makes no request until consent is given again (as designed, UI not committed when this was written).
5. **Existing reviews** stay in the database. They are deleted per game (with Undo) or all at once by "Clear all data".

## Mario's checklist (manual, only the owner)

Implementers stop before this list; nothing below has been done. `AI_REVIEW_ENABLED` stays `false` until step 8 is done, and the feature is not relied on until step 9 passes. Never paste a token or key anywhere.

1. **Sync check on the development database** (`docs/sync-verification.md`, scenarios S-AI1 to S-AI4, two browser profiles). Then a full Export & backup of production data before the production devices load the v8 build.
2. **OpenAI project.** Create a dedicated project for LGS. Project settings, Limits, Spend, Edit spend limit: set the monthly amount and turn on **Enforce a hard limit** (a spend alert or budget notification alone does not cap). Create the API key inside this project. Keep auto recharge off or low.
3. **Vercel variables** (Dashboard, Production scope; Preview gets its own values or none). Names are exactly as in `ENVIRONMENT.md`: **no `VITE_` prefix on any of them**, and **do not set `AI_DEV_MOCK` on Vercel**. Set `OPENAI_API_KEY` as a sensitive variable, `OPENAI_MODEL_QUICK`, optional `OPENAI_MODEL_DEEP`, `DEXIE_CLOUD_URL` (the same database as `VITE_DEXIE_CLOUD_URL`) and `AI_REVIEW_ENABLED=false`. Leave `LGS_AI_ALLOWED_USERS` unset for now (step 6) and the four limit variables unset to use the defaults.
4. **Deploy and check the function boots (V6).** Open `/api/ai/status` on the deployment: it must be JSON with `enabled: false`. If it is HTML or a 500, stop and report the function log line (module resolution).
5. **Read the `sub` your token really carries (V4).** Get your access token: either DevTools, Application, IndexedDB, the `pokemon-tracker` database, looking for the stored login that holds `accessToken` (the table name is not documented here; Dexie Cloud keeps the logins in its own table), or run `yarn dev` with `VITE_DEXIE_CLOUD_URL` set to that same database, sign in, and in the console read `db.cloud.currentUser.value.accessToken`. Then, in a terminal on your own machine: `curl -s -H "Authorization: Bearer <token>" -H "Origin: https://<your app>" "$DEXIE_CLOUD_URL/token/validate"`. Write down the claim **names** and the value of `sub`, and the HTTP status that a garbage token gets (it should be a 4xx). Also read `db.cloud.currentUser.value.userId` (dev-server console only). **If `sub` and `userId` differ, use `sub`**: the server compares the allowlist with `sub`.
6. **Set the allowlist.** Set `LGS_AI_ALLOWED_USERS` to exactly the `sub` value from step 5 (one entry per allowed account, comma separated, case does not matter) and redeploy.
7. **Blocking: a token of another database must be refused.** Create a second, throwaway Dexie Cloud database and sign in to it from a scratch app (or a dev build pointed at it) with any user, then take that token and call the validation call of **this app's** database with it (the same `curl` as step 5). It must be rejected (a 4xx, not `valid: true`). Why this matters: if it were accepted, anyone could create their own database, give a user in it the owner's id and pass the allowlist. If it is accepted, **stop**, keep `AI_REVIEW_ENABLED=false` and report; the fix is a database check on the claims, not a configuration change. The server exports a marker for this confirmation, `DATABASE_CLAIM_VERIFIED` in `server/ai/auth.ts` (`false` until the check passes, uncommitted when this was written); when it passes, a developer sets it to true and requires the database claim the host really returns. Delete the throwaway database afterwards.
8. **Check that the hard limit is enforced.** Preconditions: the project already has recorded spend, and it has available credit (so that an empty balance cannot cause the block). In the OpenAI dashboard confirm that **Enforce a hard limit** is on and the saved amount is the one you intend; a spend alert or budget notification is not a hard limit. Set `AI_REVIEW_ENABLED=true` and redeploy; temporarily lower the hard limit to an amount at or below the spend already recorded; run one review. Judge by the **error code**, not by wording: the response must carry `spend_limit` (HTTP 503; the server's message is "The AI spending limit has been reached."). Because enforcement is not instantaneous, if the review still passes, wait a few minutes and repeat once. If it still passes, turn AI off and report that the limit is not enforced. If it is blocked, make sure the block came from the limit and not from an empty balance: the same code is returned for both, so check the credit balance in the dashboard. Restore the real limit afterwards.
9. **One real review on the phone (V1, V2).** It completes with findings and "Data the reviewer used". If it fails with a 400 from OpenAI about `text.format` and tools, set `FORMAT_WITH_TOOLS = false` in `server/ai/openaiProvider.ts` and redeploy. Then check: the request appears under the dedicated project's usage; the project's stored responses list is empty (`store: false`); the Vercel function logs show one JSON line per request and no log text, token or key.
10. **Negative checks.** Signed out: the screen asks to sign in. A second account not on the allowlist: refused as not allowed. `AI_REVIEW_ENABLED=false` plus a redeploy: refused as turned off.

## Troubleshooting

| Symptom | Likely cause and action |
|---|---|
| Review screen says "not available" (as designed) | The status endpoint is absent or `AI_REVIEW_ENABLED` is not exactly `true`. Open `/api/ai/status` on the deployment; on `yarn dev` use `AI_DEV_MOCK=1` |
| `/api/ai/status` returns HTML or a 500 | The function did not deploy or failed to resolve a module (V6). Read the Vercel function log; see checklist 4 |
| `not_configured` | One of `OPENAI_API_KEY`, `OPENAI_MODEL_QUICK`, an `https` `DEXIE_CLOUD_URL` or a non-empty `LGS_AI_ALLOWED_USERS` is missing. The status endpoint deliberately does not say which; check the Dashboard and redeploy |
| `unauthorized` ("Sign in to Dexie Cloud again to use AI review.") | The access token is expired or invalid, or Dexie Cloud validation is unavailable (the server fails closed). Dexie Cloud tokens last about an hour; the app is designed to refresh once through sync (V5). Sign in again from Settings |
| `forbidden` ("This account is not allowed to use AI review.") | The token's `sub` is not in `LGS_AI_ALLOWED_USERS`; the allowlist may hold the `userId` instead of the `sub` (V4, checklist steps 5 and 6) |
| `not_anonymized` | The server found a raw username fragment or an e-mail in the request. Nothing was sent to OpenAI. Check that the PTCG Live name set in Settings matches the log; a pasted line with a mangled name is normally removed by the client, so report the case |
| `state_expired` | More than 15 minutes passed between rounds. Start the review again |
| `state_too_large` | The conversation outgrew the state cap (V2). Use the quick tier or report the game |
| `spend_limit` ("The AI spending limit has been reached.") | The OpenAI hard limit was reached, or the project's credit is empty (the same code covers both). Check the project's limit and balance; raise the limit only if intended |
| `busy` | The instance already runs its limit of concurrent reviews. Try again in a moment |
| `upstream_unavailable` or `upstream_timeout` | OpenAI failed or was slow (the adapter already retried once for a 5xx or timeout). Try again; a retry is a new paid request |
| 400 from OpenAI mentioning `text.format` and tools | V1. Set `FORMAT_WITH_TOOLS = false` and redeploy |
| A review says some cards could not be found | The card artifact lacks them or the name is ambiguous. This is shown as a limitation, not an error |
| Two reviews of the same game after using two devices | The known duplicate case 1 of Idempotency. Delete one |

## Confirm at integration

Everything below was written from the plan, or from code that was not committed or not integrated when this was written, and must be reconciled by the integration task. Items already built (limits, error table, env defaults, auth rules, sealed state, adapter request shape, instructions, personal tools, review repository, delete cascade) were read from the committed code; re-read them if they changed since.

1. The endpoint handler and Vercel entries: gate order, same-origin and content-type checks, where each error code is returned, `Cache-Control`, `maxDuration` 300 s and the `includeFiles` entry.
2. `DATABASE_CLAIM_VERIFIED` and the database-claim rule in `server/ai/auth.ts`: that they are committed as described, and that checklist step 7 matches them.
3. Retry and error mapping in the handler on top of the adapter; `FORMAT_WITH_TOOLS` and the separate final turn.
4. Evidence rules: what `clampedFindings` counts (confidence lowering only, or text clamps too) and the id renumbering.
5. Parser v2: certainty rules, facts, `hiddenInformation`, truncation, and what the client scrubs.
6. Meta tools and per-tool anonymization and trimming, the 5-row decklist rule (`MAX_ROWS_WITH_DECKLISTS`), clipping to the schema maxima, and the sources of provenance and coverage.
7. Client behavior: consent sheet, token refresh and the 401 retry, joining an in-flight run, nothing stored on abort, no automatic retry of paid requests, the app's own error wording.
8. Review record in the real app: sync, backup and restore (bundle v6), orphan hiding, staleness banner.
9. `AI_DEV_MOCK` wiring in the dev server, and the card adapter binding to the M5a artifact (`dataVersion` values, ambiguity and missing-card wording).
10. Checklist numbering, the scenario names `S-AI1` to `S-AI4` in `docs/sync-verification.md`, and that `ENVIRONMENT.md` links here for the limit defaults instead of copying them.
