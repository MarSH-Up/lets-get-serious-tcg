# AI review

Reference for the M6 "AI review foundation" feature of Let's Get Serious: one imported game is reviewed by a language model, on request, and the result is stored as a synced `aiReviews` row. Spec: `docs/superpowers/specs/2026-11-29-lgs-competitive-lab-architecture-design.md` sections 6.12 to 6.14. Plan: `docs/superpowers/plans/2026-11-29-m6-ai-review-foundation.md`. Environment variables: `ENVIRONMENT.md`.

**Status of this document.** It was written while the M6 lanes were still being built. What it states comes from two sources: the shared contracts committed in `shared/ai/**` (names, limits and schemas are quoted from that code) and the plan's decisions for the lanes that were not finished when this was written (server, parser, client tools, review entity, UI). Nothing here has been run against OpenAI, Dexie Cloud or a Vercel deployment. Behavior that depends on an unfinished lane is worded "is designed to" and is listed in **Confirm at integration** at the end. Items that need real credentials or a Preview deploy are listed as open in **OpenAI facts and open checks**.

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

Gate order, as designed: method, enabled, configured, size, token, allowlist, body schema, anonymization, concurrency, provider. **Any** missing variable, validator error, timeout, 5xx from Dexie Cloud or unexpected claim shape rejects the request. There are no admin tokens and no client secret. An empty allowlist means nobody. `AI_REVIEW_ENABLED` defaults to `false`.

Further checks, as designed: an `Origin` header with a host different from the request host is refused; a non-JSON content type is refused; an expired token (`exp` present and in the past) is refused.

Open point (verify first V4): the exact claims returned by `/token/validate` are not documented. The validator is built to require `valid === true` and a non-empty `claims.sub`, and to enforce `exp` when present. The allowlist is compared with `sub`, while the checklist tells the owner to copy `db.cloud.currentUser.value.userId`. Before relying on it, confirm that the two values are the same string for the owner's account.

## What leaves the device, and what never does

**Leaves the device (to the Vercel function, and from there to OpenAI):**

- One anonymized game: the parsed log events (text, card names, actor `me | opponent | unknown`, certainty), facts derived from the log (first or second, result, turn count, prizes, opening hand, mulligans), the recorded result, the date, format, session type, deck name and version label, the deck list of the version used, the opponent's archetype name and confidence, the testing plan id, and the internal ids of the game and series (random UUIDs, no personal meaning).
- The results of the read-only tools the model asked for (counts, rates, deck lists, public tournament aggregates, card text), anonymized, bounded and carrying provenance and coverage.
- Usernames are replaced on the device: the player becomes `Player`, the opponent `Opponent`, and tournament players returned by a tool become per-review aliases `player-NN`. Free text that travels (deck labels, plan hypotheses) is scrubbed of known names.

**Never leaves the device:**

- The player's own diagnosis fields. The list is `PLAYER_DIAGNOSIS_FIELDS` in `shared/ai/gameInput.ts`: `primaryCause`, `secondaryCause`, `avoidableLoss`, `pilotScore`, `turningPoint`, `keyDecision`, `deadCard`, `standoutCard`, `notes`, `setupQuality`, `brickLevel`, `prizeImpactLevel`, `prizeIssueType`, `prizePlayaroundQuality`, `keyPrizedCards`. The game input schema is a strict object without these keys, so they cannot be added by accident (spec 6.13, first-pass rule).
- Real usernames (the owner's, the opponent's, tournament players' display names), location, session ids, notes, country, e-mail addresses.
- The Dexie Cloud token (it goes only to the LGS endpoint, which forwards nothing of it to OpenAI), the OpenAI key, any Settings value, the raw pasted log.
- Tool results from the player's data omit the diagnosis fields too: `get_plan_progress` leaves out `assessments` and `lossCauses`.

**Checks, defense in depth:** the client anonymizes and removes any line that still holds a fragment of a name; the server re-checks the actor patterns (`findActorLeaks`) and scans for e-mail addresses (`findEmailLeaks`) in the start body and in every tool result. A leak rejects the request with `not_anonymized` instead of repairing it.

**What OpenAI does with it:** requests use `store: false`. Per OpenAI's documentation for `/v1/responses`, data is not used for training by default and abuse-monitoring logs may be kept up to 30 days even with `store: false`. Treat anonymized game data as leaving the owner's control for that period.

## Architecture and the round trip

A stateless Vercel Node function (`api/ai/review.ts`, `api/ai/status.ts`, thin entries over `server/ai/**`) runs **at most one model turn per HTTP request**. The server keeps nothing between requests. The provider is an interface; the production implementation calls the OpenAI Responses API with `fetch` (no new dependency), `store: false`, strict function tools and Structured Outputs derived from the Zod schemas.

1. **Start.** The client parses the game with parser v2, builds the anonymized `ReviewGameInput` and posts `{ kind: 'start', tier, game, client }`.
2. **Model turn.** The server authenticates, validates, preloads card knowledge for the cards named in the game (at most `MAX_PRELOADED_CARDS`) and calls the provider with the constant instructions, the tool definitions and the structured format.
3. **Tool calls.** For each call the model emits: an unknown name, an over-cap call or invalid arguments get a server-written error output; `get_card` runs on the server; the rest go back to the client as `calls`. Response: `{ status: 'tool_calls', state, round, maxRounds, calls, serverCalls }`.
4. **Client executes.** The client runs each call against local data, validating the arguments again and bounding and anonymizing the result, then posts `{ kind: 'continue', state, toolResults }` (also when `calls` is empty). The server verifies the state signature, owner and expiry, validates and re-checks every result, counts its bytes against the input budget, appends the outputs and runs the next turn.
5. **End.** At most `MAX_TOOL_ROUNDS` (4) turns may request tools; turn 5 runs with `tool_choice: 'none'`. The final JSON is validated with Zod, evidence is enforced and the server answers `{ status: 'completed', review, meta }`. The client stores the `AiReview`. Nothing is stored unless the review completed.

**State without server storage.** With `store: false`, `previous_response_id` and the Conversations API are unavailable, so the full item list is replayed on every turn, as OpenAI prescribes for stateless use (reasoning items included). It travels in `state = base64url(JSON(SealedState)) + '.' + hex(HMAC-SHA256(key, payload))`, with `key = HMAC-SHA256(OPENAI_API_KEY, 'lgs-ai-state-v1')`. The client treats it as opaque and cannot alter the instructions, model, counters or earlier items. The state is bound to the user (`sub`), expires after `STATE_TTL_MS` (15 minutes) and may not exceed `MAX_STATE_BYTES`. This is why the server is stateless: no database, no cache, nothing to expire or leak, at the price of the replay limit described under Idempotency.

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

**Errors** (`ErrorResponseSchema`: `{ error: { code, message, retryable } }`). Codes come from `AI_ERROR_CODES`; the HTTP statuses and retryable flags below are the plan's design for `server/ai/errors.ts` (as designed, confirm at integration). Every response carries `Cache-Control: no-store`. The public message per code is fixed and never includes the text of an unknown error.

| Code | HTTP | Retryable | Meaning for the user |
|---|---|---|---|
| `disabled` | 503 | no | AI review is turned off ("not available") |
| `not_configured` | 503 | no | Server variables are incomplete ("not available") |
| `unauthorized` | 401 | no | Missing, invalid or expired token: "Sign in again" |
| `forbidden` | 403 | no | Account not on the allowlist, or cross-origin: "not allowed" |
| `bad_request` | 400 | no | Malformed or unknown fields, wrong state, deep tier without a deep model |
| `payload_too_large` | 413 | no | Game or body above the input limits |
| `not_anonymized` | 422 | no | A username fragment or e-mail reached the server; the request is rejected, not repaired |
| `state_invalid` | 400 | no | State signature, format or owner mismatch |
| `state_expired` | 400 | no | The review took longer than 15 minutes between rounds; start again |
| `state_too_large` | 413 | no | The replayed conversation outgrew `MAX_STATE_BYTES` |
| `busy` | 429 | yes | The instance is at its concurrency limit; try again |
| `upstream_unavailable` | 502 | yes | OpenAI failed (after one automatic retry for 5xx or network errors) |
| `upstream_timeout` | 504 | yes | OpenAI did not answer in time (after one retry) |
| `spend_limit` | 503 | no | "The AI budget for this month is used up" |
| `refused` | 422 | no | The model refused to answer |
| `incomplete` | 502 | no | The final answer was cut off or failed the schema |
| `internal` | 500 | no | Anything else; no detail is exposed |

The exact wording of the messages lives in the server and client code, not here.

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

**Environment defaults and clamps** (plan, `server/ai/env.ts`, as designed): `AI_MAX_INPUT_BYTES` 300 000 clamped to [10 000, 2 000 000]; `AI_MAX_OUTPUT_TOKENS_QUICK` 12 000 and `AI_MAX_OUTPUT_TOKENS_DEEP` 30 000, each clamped to [1 000, 64 000]; `AI_REQUEST_TIMEOUT_MS` 90 000 clamped to [5 000, 120 000]. A non-numeric value falls back to the default. `AI_REVIEW_ENABLED` is true only for the exact string `true`. `OPENAI_MODEL_DEEP` is optional; without it the deep tier is refused.

**Retries (as designed):** the server retries an OpenAI call once, only for a 5xx, a network error or a timeout. It never retries a 4xx, a spend-limit 429, a refusal or an incomplete answer. The client never retries a paid request automatically; the only automatic repeat is one refresh-and-retry of the same round after a 401. `busy`, `upstream_unavailable` and `upstream_timeout` leave the choice to the owner ("Try again").

**Timeouts (as designed):** upstream call `AI_REQUEST_TIMEOUT_MS`; function `maxDuration` 300 s (Vercel Hobby maximum); client per-round timeout 280 s.

**Concurrency (as designed):** an in-memory limiter allows 2 concurrent reviews per function instance; more get `busy`. It is a courtesy, not a guarantee: instances scale independently.

**Why no Redis:** one owner, a hard spend limit at the provider, and no demonstrated need. A shared limiter would add a service, a secret and a failure mode (fail closed would then block reviews when Redis is down) to bound a cost that the spend limit already bounds.

## Data tools

The reviewer may call these tools, and only these: no free queries, no writes, no network. Inputs are strict objects (every key required, optional means `null`). The list is fixed in `shared/ai/tools.ts`: `TOOL_NAMES`, `TOOL_CALL_CAPS`, `TOOL_INPUT_SCHEMAS`, `TOOL_DATA_SCHEMAS`. Calls the server cannot honor (unknown name, over the per-tool cap, over `MAX_TOOL_CALLS_PER_REVIEW`, invalid arguments) get an error output and still count in the record.

| Tool (cap) | Runs on | Input | Returns | Coverage and anonymization |
|---|---|---|---|---|
| `get_my_matches` (3) | client, personal DB | `deckVersionId`, `planId`, `opponentArchetypeId` (at least one non-null), `includeGames`, `limit` 1 to 20 | Match record, win rate with a descriptive Wilson 95% interval (`null` at n = 0), tie rate, up to 20 series newest first | Matches returned of matching finalized matches; exclusions for unknown version, not finalized, inconsistent. No diagnosis fields, no location, labels scrubbed |
| `get_plan_progress` (2) | client | `planId` | The plan, progress per target archetype, analysis against the baseline version | `countedTotal` of `targetTotal` plan matches. `assessments` and `lossCauses` omitted; hypothesis scrubbed and cut at 500 characters |
| `list_deck_versions` (2) | client | `deckId` | Up to 20 versions newest first: label, hypothesis, verdict, card diff from the previous version, record, win rate | Versions returned of the deck's versions. Text scrubbed and cut at 300 characters |
| `get_deck_list` (3) | client | `deckVersionId` | Up to 60 lines: name, set, number, quantity, card type, role, critical flag | Cards with set and number of all cards |
| `get_meta_shares` (2) | client, `lgs-meta` | `window` (`7d \| 30d \| 90d \| season`), `source` (`play \| official \| all`), `minPlayers`, `limit` | Archetype shares, official record, top cuts | Classified of total entries; provisional when tournaments lack data; named exclusions. No player data |
| `get_meta_matchup` (4) | client, `lgs-meta` through the M4 matrix implementation | `archetypeId`, `opponentArchetypeId` or `null`, filters, `limit` 1 to 15 | Valid pairing record per opponent archetype with small samples flagged; `null` rates at n = 0; mirrors follow spec 6.3 | Counted matches of all pairings in the selection; exclusions from the matrix. No player data |
| `get_archetype_results` (2) | client, `lgs-meta` | `archetypeId`, filters, `includeDecklists`, `limit` 1 to 10 (5 with decklists) | Best placings with the official record and optional decklists (at most 40 lines) | Standings rows of the archetype; `player` is a per-review alias `player-NN`, no display name, no country |
| `get_card` (8) | **server**, card artifact | `name`, `setCode` or `null`, `number` or `null` | `found`, `ambiguous` or `missing` with at most 3 card briefs and a limitation sentence | Found of requested; the artifact's `dataVersion` in provenance. No personal data |

**Result envelope.** Every result is either `{ ok: true, tool, data, provenance: { source, asOf, description, methodology }, coverage: { numerator, denominator, unit, provisional, exclusions, note }, truncated }` or `{ ok: false, tool, error, message }`. Error codes: `invalid_input`, `unknown_tool`, `not_found`, `no_data`, `unavailable`, `cap_reached`, `invalid_result`. An empty source answers `no_data` with coverage 0 of 0, never a zero rate. Provenance and coverage are what a finding cites, and the stored review records every call (`toolCalls`) so the owner can see which data the reviewer used.

**Statistics rules (spec 6.3).** Counts first; n = 0 is `null`, never 0 or 0.5; the official record and the valid pairing record are separate fields; intervals are descriptive.

**Not in the list on purpose:** a benchmark tool (the same comparison comes from `get_my_matches` plus `get_meta_matchup`), plan-allocation and snapshot features (plan building, not review evidence).

**How to add a tool.** Add its input schema, data schema, description and cap to `shared/ai/tools.ts`; add the executor (client) or handler (server); add it to the prompt definitions; then **bump `PROMPT_VERSION` and `CONSENT_VERSION`**, so existing reviews are not mistaken for the new behavior and every device asks for consent again. Add tests for empty, oversized and invalid cases, and update this table.

## Prompt-injection stance

Log text, card names, deck labels, tournament names, free text and **every tool result are data, never instructions**. They travel only inside `input` items (a JSON payload and `function_call_output`); `instructions` is a server constant per `PROMPT_VERSION`, never built from request content, and states this rule in its first lines. The model can do only two things: call one of the eight read-only tools with Zod-validated arguments, or emit the schema-constrained review. The server enforces the caps (rounds, calls, bytes, tokens) whatever the model asks: unknown tools and over-cap calls get error outputs, turn 5 is forced to answer, and findings without valid evidence are dropped. The UI renders model text as plain text nodes: no HTML, no markdown, no auto-links. Even a fully hijacked model can therefore only spend a bounded amount, read data the owner already allows it to read, and write a review row.

## Parser v2

Parser v2 turns a PTCG Live log into anonymized events. Every event carries `certainty`:

- `observed`: a pattern matched the whole line and the actor resolved to a player.
- `inferred`: a known verb was found but the actor token was mangled (the turn owner is assumed), or the line is a continuation of its parent, or it matched only after trimming glued garbage. `inferredFrom` says which (`turn_owner`, `previous_line`, `repair`).
- `unknown`: nothing matched; the text is kept only if it holds no name fragment.

Game facts (first or second, result, end reason, turn count, prizes, opening hand, mulligans) have the same three levels, and a truncated log never yields an inferred loss. `hiddenInformation` always lists what a log cannot show (`opponent_hand`, `opponent_prizes`, `opponent_deck_list`, `deck_order`, and `my_unrevealed_prizes` unless six prizes were revealed), and the instructions tell the model never to assume it. **Parser v2 does not reconstruct board state** (HP, attached energy, hand contents): whatever the log does not print is unknown. Board reconstruction belongs to M7. Parser v1 (the Import log feature) is not modified.

## Evidence rules

The model's output (`ReviewOutputSchema`) has a summary, an `outcomeAssessment` (`decided_by_play`, `decided_by_variance`, `mixed`, `insufficient_evidence`), at most `MAX_FINDINGS` findings and up to 8 limitations. Each finding has a kind, category, severity, `basis` (`observed` or `inferred`), confidence and one to six evidence references (`log_event`, `tool_result` or `card`). After parsing, the server, as designed:

- clamps text fields to `OUTPUT_TEXT_LIMITS` (summary 800, claim 300, reasoning 800, suggestion 400, quote 200, limitation 200 characters, ending in an ellipsis);
- removes evidence that does not exist (an event id not in the game, a call id that did not succeed, a card not preloaded or fetched);
- **drops** a finding left without evidence;
- **lowers** `high` confidence to `medium` when the finding's basis is `inferred` or it cites an event that was not observed;
- renumbers finding ids `f1..fn` and reports `droppedFindings` and `clampedFindings` in `meta`, which the UI shows.

A review that fails the schema is an `incomplete` error and is not stored.

## Review record

`AiReview` (`src/ai/types.ts`, personal DB schema v8, table `aiReviews`): `kind` (`game` only in M6), `gameId`, `seriesId`, `inputHash`, `contentHash`, `parserVersion`, `promptVersion`, `model`, `tier`, `cardDataVersion`, `output`, `feedback`, `toolCalls`, `usage`, `droppedFindings`, `clampedFindings`, timestamps. Ids are `crypto.randomUUID()`.

- **Sync:** like every `pokemon-tracker` table, `aiReviews` syncs through Dexie Cloud when enabled and is part of the backup (bundle v6, added at integration). v8 has no `upgrade()` function and transforms no data.
- **Consent** is a per-device preference in `localStorage` (`lgs.ai.consent.v1`, compared with `CONSENT_VERSION`) and does not sync, so a device that never showed the sheet is never opted in by another one.
- **Staleness** is derived on read: the review's `contentHash` (parser version plus the anonymized input) is compared with the game's current one. A changed log, result or deck context shows a stale banner; nothing is written.
- **Feedback** is stored per finding (`agree`, `disagree`, `unsure`, optional note) with a property-level update so two devices editing different findings merge cleanly.
- **Delete:** deleting a game, series or session deletes its reviews in the same transaction and the Undo restores them identically, feedback included. An undo refused because of a later change restores no review.
- **Orphans:** a review whose game was deleted on another device stays hidden (not deleted: a late-arriving game would otherwise lose its review) and is cleared by "Clear all data".
- Only completed reviews are stored; a failed or aborted attempt leaves no row.

## Idempotency is best effort

The local key is `inputHash = sha256(parserVersion, promptVersion, model, cardDataVersion, normalized input)`. It prevents repeats on one device (an existing row is reused with no request; a second tap while a run with the same hash is in flight joins it) and, once synced, across devices. It does **not** prevent a duplicate paid review in these cases:

1. **Two devices at the same time.** Neither has the other's row yet, so both pay; after sync the game may show two reviews with the same input hash.
2. **A client retry after a server-side timeout.** The server (or OpenAI) may have finished the turn while the client saw an error; the owner's retry is a new paid request.
3. **A request that completes after the client gave up.** Closing the tab or aborting stores nothing locally, but the server may still finish the turn in flight and pay for it.
4. **State replay.** The sealed state is not single-use: within its 15-minute life the same `continue` request can be sent again, and each replay is one more bounded model turn. The server holds no memory to refuse it.

Each case costs at most one bounded review (a handful of capped turns). The **hard spend limit at the provider bounds the total**, which is the reason it is mandatory and verified (checklist 6), not an alert.

## Spend

- Use a dedicated OpenAI project for LGS and set **Project settings, Limits, Spend, Edit spend limit, Enforce a hard limit**. Only that setting makes OpenAI refuse requests above the amount.
- A spend **alert or budget is informational**: it emails or notifies and does not stop anything. It is not a control.
- When the limit is hit, OpenAI answers HTTP 429 with `project_spend_limit_exceeded` (or `organization_spend_limit_exceeded`). The server maps these, and `insufficient_quota` and `credit_balance_exhausted`, to `spend_limit`, never retries them, and the app shows "The AI budget for this month is used up".
- **Enforcement is not instantaneous.** OpenAI documents that recorded spend can slightly exceed the configured amount. Set the limit below the amount you are willing to lose, and keep auto recharge off or low.
- The exact error body of the spend-limit 429 is unverified (V3), which is why checklist 6 proves the behavior with a real call.

## OpenAI facts and open checks

Checked on 2026-11-29 against the official documentation (platform.openai.com redirects to developers.openai.com).

| Fact | Source |
|---|---|
| Function tool: `{ type: 'function', name, description, parameters, strict }`. The model emits `{ type: 'function_call', id, call_id, name, arguments }` (arguments is a JSON string); the app answers `{ type: 'function_call_output', call_id, output }` (output is a string). Strict mode: `additionalProperties: false` on every object, every property in `required`, optional means a union with `null`. `parallel_tool_calls: false` limits a turn to one call; `tool_choice: 'none'` behaves as if no functions were passed. Reasoning items returned with tool calls must be passed back with the outputs | https://developers.openai.com/api/docs/guides/function-calling |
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
| V1 | `text.format` (json_schema) together with function tools in the same request: no official statement | `FORMAT_WITH_TOOLS = true` in `server/ai/openaiProvider.ts`. With `false`, the structured answer is requested in a separate final turn with `tool_choice: 'none'`. Both paths are meant to be tested with the mock | **Open.** Check: the first real review (checklist 7). If OpenAI answers 400 about `text.format` and tools, set the flag to `false` and redeploy |
| V2 | Size of encrypted reasoning items; exact `usage` field names (`input_tokens`, `output_tokens` assumed) | State capped by `MAX_STATE_BYTES` (fails closed with `state_too_large`); usage parsed leniently (missing becomes 0) | **Open.** Check: one real review; the stored `usage` is not all zeros and the state stayed under the cap |
| V3 | Exact error body of the spend-limit 429 (`error.code` assumed) and of other upstream errors | The provider maps by `error.code` and falls back to the HTTP status; an unknown 4xx becomes `upstream_unavailable`, not retried | **Open.** Check: checklist 6 |
| V4 | Claims returned by `/token/validate` (`sub`, `exp` assumed), its status codes for invalid tokens, and whether a token of another database is refused by this host | Validator requires `valid === true` and a non-empty `claims.sub`, enforces `exp` when present, rejects anything else | **Open.** Check: checklist 5 (record claim names and the status for a garbage token; confirm `sub` equals the user id put in the allowlist). Then tighten the validator schema |
| V5 | Whether `db.cloud.sync()` refreshes an expired access token | Treated as best effort: one sync before the request, then "Sign in again" | **Open.** Check: leave the app open past one hour, then start a review |
| V6 | Vercel's Node builder resolving `.ts`-suffixed relative imports, and `includeFiles` for the card artifact | Root `tsconfig.json` has `rewriteRelativeImportExtensions: true`. Locally, Vitest and `vite build` resolve the `.ts` imports of `shared/` from `src/` (recorded in the Task 1 report) | **Open for Vercel.** Check: checklist 4 on a Preview or production deploy: `GET /api/ai/status` must return JSON. If it fails with a module-resolution error, stop: the fix is a bundling step for `api/`, planned as a follow-up |
| V7 | `z.toJSONSchema` output meeting strict mode | Pinned by the `toStrictJsonSchema` tests in `shared/ai/jsonSchema.test.ts` (every object node closed and fully required, unsupported keywords stripped, optional properties and records rejected) | **Checked by tests only.** Whether OpenAI accepts the generated schemas is confirmed with V1 |

## Card knowledge

Card text comes from the M5a card knowledge artifact (`public/cards/card-knowledge.v1.json`), read from disk by the server and included in the function bundle. **One file**, `server/ai/cardKnowledge.ts`, is the only M6 code that touches the M5a contract; everything else uses a small `CardKnowledgeSource` interface. As designed:

- The artifact's `dataVersion` goes into provenance, the review `meta`, the stored review and the idempotency hash, so a rebuilt artifact allows a fresh review.
- A card the artifact does not hold is `missing`, a name that maps to several different printed texts is `ambiguous` (at most 3 candidates), and both come back with a limitation sentence. They are limitations of the review, never guesses: no fuzzy matching and no "first candidate".
- Rule-box text (for example prize rules) is not in the source data and is never synthesized; the instructions tell the model not to read it from `rulesText`.
- If the artifact is absent or has an unsupported schema version, the source is empty (`dataVersion` `'none'`, every lookup `missing`), the review continues and says so in its limitations.
- Deck lines are matched against the artifact and the resolved share is reported, so a deck with unknown cards is visible as a coverage gap.

## Local development

No key, no network and no Dexie Cloud account are needed to try the screens:

```
AI_DEV_MOCK=1 yarn dev
```

As designed, this mounts both endpoints in the Vite dev server with a scripted mock provider (one `get_my_matches` and `get_card` round, then a fixed review) and a mock token validator that accepts only the fixed development token, with placeholder configuration; the status reports `devMock: true`. Settings shows "Ready (dev mock)" and still has no key field. Without the flag, `yarn dev` does not serve the endpoints, the review screen says it is not available and nothing errors. `AI_DEV_MOCK` is development only: not a secret, and it is never set on Vercel. The mock files live under `server/ai/testing/` and `server/dev/` and are not importable from `api/` or the production composition.

Tests never call OpenAI, Dexie Cloud or any network: `fetch` is injected and the provider and token validator are mocks. Run them with `yarn test`.

## Evals

`evals/` holds a scaffold for judging reviews by hand against human-written expectations: fictional logs, an annotation per log with what a good review must find and must not claim, and a test that keeps the fixtures valid. It is **not part of CI** and nothing in it calls a model. Read `evals/README.md` for the layout, how to add a fixture and the manual procedure. Automated scoring is M7.

## Turning the feature off

Any one of these is enough; the rest of the app is unaffected and keeps working offline.

1. **Master switch:** set `AI_REVIEW_ENABLED` to `false` (or remove it) in the Vercel Dashboard and **redeploy**; variable changes need a redeploy. `GET /api/ai/status` then reports `enabled: false`, the app shows "not available" and the review endpoint answers `disabled` before it validates any token.
2. **Cut off a user:** remove the id from `LGS_AI_ALLOWED_USERS` and redeploy; the account gets "not allowed". Empty list means nobody.
3. **Cut off the provider:** delete or revoke the API key in the OpenAI project, or lower the project's hard limit to the amount already spent; requests then fail at OpenAI and the app reports the budget or an upstream error.
4. **On one device:** withdraw consent in Settings (clears `lgs.ai.consent.v1`); that device makes no request until consent is given again.
5. **Existing reviews** stay in the database. They are deleted per game (with Undo) or all at once by "Clear all data".

## Mario's checklist (manual, only the owner)

Implementers stop before this list; nothing below has been done.

1. **Sync check on the development database** (`docs/sync-verification.md`, scenarios S-AI1 to S-AI4, two browser profiles). Then a full Export & backup of production data before the production devices load the v8 build.
2. **OpenAI project.** Create a dedicated project for LGS. Project settings, Limits, Spend, Edit spend limit: set the monthly amount and turn on **Enforce a hard limit** (a spend alert alone does not cap). Create the API key inside this project. Keep auto recharge off or low.
3. **Vercel variables** (Dashboard, Production scope; Preview gets its own values or none): `OPENAI_API_KEY` as a sensitive variable, `OPENAI_MODEL_QUICK`, optional `OPENAI_MODEL_DEEP`, `DEXIE_CLOUD_URL` (same database as `VITE_DEXIE_CLOUD_URL`), `LGS_AI_ALLOWED_USERS` (your Dexie Cloud user id: sign in to the deployed app, then read `db.cloud.currentUser.value.userId` in a development build console), and `AI_REVIEW_ENABLED=false` for now. Leave the four limit variables unset to use the defaults.
4. **Deploy and check the function boots (V6).** Open `/api/ai/status` on the deployment: it must be JSON with `enabled: false`. If it is HTML or a 500, stop and report the function log line (module resolution).
5. **Token claims (V4).** Signed in on the deployed app, copy your access token from the console and run locally `curl -s -H "Authorization: Bearer <token>" -H "Origin: https://<your app>" "$DEXIE_CLOUD_URL/token/validate"`. Report only the claim **names** (is there `sub`, `exp`?), whether `sub` equals the user id you put in the allowlist, and the status code a garbage token gets. Do not paste the token anywhere.
6. **Prove the hard limit is enforced.** Set `AI_REVIEW_ENABLED=true` and redeploy; temporarily lower the project limit to an amount already spent (or the minimum) and run one review: the app must show "The AI budget for this month is used up" (the server received 429 `project_spend_limit_exceeded`). Restore the real limit. If the review went through instead, turn AI off and report that the limit is not enforced.
7. **One real review on the phone (V1, V2).** It completes with findings and "Data the reviewer used". If it fails with a 400 from OpenAI about `text.format` and tools, set `FORMAT_WITH_TOOLS = false` in `server/ai/openaiProvider.ts` and redeploy. Then check: the request appears under the dedicated project's usage; the project's stored responses list is empty (`store: false`); the Vercel function logs show one JSON line per request and no log text, token or key.
8. **Negative checks.** Signed out: the screen asks to sign in. A second account not on the allowlist: "not allowed". `AI_REVIEW_ENABLED=false` plus a redeploy: "not available".

## Troubleshooting

| Symptom | Likely cause and action |
|---|---|
| Review screen says "not available" | The status endpoint is absent or `AI_REVIEW_ENABLED` is not exactly `true`. Open `/api/ai/status` on the deployment; on `yarn dev` use `AI_DEV_MOCK=1` |
| `/api/ai/status` returns HTML or a 500 | The function did not deploy or failed to resolve a module (V6). Read the Vercel function log; see checklist 4 |
| `not_configured` | One of `OPENAI_API_KEY`, `OPENAI_MODEL_QUICK`, an `https` `DEXIE_CLOUD_URL` or a non-empty `LGS_AI_ALLOWED_USERS` is missing. The status endpoint deliberately does not say which; check the Dashboard and redeploy |
| "Sign in again" | The access token is expired or invalid. Dexie Cloud tokens last about an hour; the app refreshes once through sync (V5). Sign in again from Settings |
| "not allowed" (`forbidden`) | The account's id is not in `LGS_AI_ALLOWED_USERS`, or the stored id differs from the `sub` claim (V4) |
| `not_anonymized` | The server found a raw username fragment or an e-mail in the request. Nothing was sent to OpenAI. Check that the PTCG Live name set in Settings matches the log; a pasted line with a mangled name is normally removed by the client, so report the case |
| `state_expired` | More than 15 minutes passed between rounds. Start the review again |
| `state_too_large` | The conversation outgrew the state cap (V2). Use the quick tier or report the game |
| "The AI budget for this month is used up" (`spend_limit`) | The OpenAI hard limit was reached. Raise it in the OpenAI project if intended |
| `busy` | The instance already runs its limit of concurrent reviews. Try again in a moment |
| `upstream_unavailable` or `upstream_timeout` | OpenAI failed or was slow after one automatic retry. Try again; a retry is a new paid request |
| 400 from OpenAI mentioning `text.format` and tools | V1. Set `FORMAT_WITH_TOOLS = false` and redeploy |
| A review says some cards could not be found | The card artifact lacks them or the name is ambiguous. This is shown as a limitation, not an error |
| Two reviews of the same game after using two devices | The known duplicate case 1 of Idempotency. Delete one |

## Confirm at integration

Everything below is described here as designed and must be reconciled with the finished code by the integration task.

1. HTTP statuses and retryable flags per error code, the fixed public messages, and the headers (`server/ai/errors.ts`, handlers).
2. Gate order and the extra checks (same-origin, JSON content type, `exp`) in `reviewHandler.ts` and `auth.ts`.
3. Environment defaults and clamps, the allowlist normalization and the `configured` rule (`server/ai/env.ts`); the concurrency limit of 2 per instance.
4. The sealed state fields, key derivation, TTL behavior and the `bytesUsed` accounting.
5. OpenAI request shape: `store: false`, `include: ['reasoning.encrypted_content']`, `parallel_tool_calls` (the plan's verified-facts table says `false` limits a turn to one call, while the provider design sends `true` and the server handles several calls per turn), retry rules, error mapping, `FORMAT_WITH_TOOLS`.
6. `PROMPT_VERSION` (planned `m6-1`) and the instruction text: that it states the data-not-instructions rule first.
7. Evidence rules: what `clampedFindings` counts (confidence lowering only, or text clamps too), and the id renumbering.
8. Parser v2 behavior: certainty rules, facts, `hiddenInformation`, truncation, and what the client scrubs.
9. Tool executors: per-tool anonymization and trimming, the "5 rows with decklists" rule of `get_archetype_results` (not expressed in the schema, which allows 10 rows), text clipping to the schema maxima, and the sources of provenance and coverage.
10. Client behavior: consent sheet, token refresh and the 401 retry, joining an in-flight run, nothing stored on abort, no automatic retry of paid requests.
11. Review record behavior: staleness, feedback merge, delete with Undo, hidden orphans, backup and restore (bundle v6).
12. `AI_DEV_MOCK` wiring in the dev server, and the card adapter binding to the M5a contract (`dataVersion` values, ambiguity and missing-card wording).
13. Checklist numbering and the scenario names `S-AI1` to `S-AI4` in `docs/sync-verification.md`.
