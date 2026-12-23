# AI review

Reference for the M6 "AI review foundation" feature of Let's Get Serious: one imported game is reviewed by a language model, on request, and the result is stored as a synced `aiReviews` row. Spec: `docs/superpowers/specs/2026-11-29-lgs-competitive-lab-architecture-design.md` sections 6.12 to 6.14. Plan: `docs/superpowers/plans/2026-11-29-m6-ai-review-foundation.md`. Environment variables: `ENVIRONMENT.md`.

**Status of this document.** Reconciled with the finished code at integration (v1.10.0). Every statement describes code that is committed and covered by unit tests against mocks and fake-indexeddb: `shared/ai/**` (contracts and limits), `server/ai/**` and `api/ai/**` (the two functions), `server/dev/` (dev mock), `src/ai/**` (parser v2, data tools, reviews, client runner), `src/pages/ai/` and `src/components/ai/` (screens), and the wiring in History, Settings, the backup and the delete cascade. **Nothing has been run against OpenAI, Dexie Cloud, a Vercel deployment or a synced device.** What only a real service can confirm is marked **Open**, with the check to run (see "OpenAI facts and open checks" and the owner's checklist).

**Off until the owner says otherwise.** Every real review is refused until the owner's database binding check passes and `DATABASE_CLAIM_VERIFIED` in `server/ai/auth.ts` is set to `true` in a commit: the status endpoint answers access `denied` with `accessReason: 'verification_pending'`, and the review endpoint answers HTTP 503 `not_configured` before it reads a token. Only the dev mock runs reviews today.

## Purpose and non-goals

- **Purpose:** let the owner ask for a review of **one game**: decision quality, sequencing, prize mapping, plus whatever the reviewer chooses to look up in the data LGS already holds (own matches, testing plans, deck versions, public meta, card text) through a closed list of read-only tools.
- **Manual and opt-in:** a review starts only when the owner taps **Review with AI** on one game (History, games with an imported log) and then **Review this game** on its screen, after accepting a consent sheet on that device. There is no automatic, scheduled or batch review.
- **Never writes match data:** a review is a separate row. No M6 code writes to `matchLogs`, `series`, `sessions`, `decks`, `deckVersions` or `testingPlans`.
- **Out of scope (M7 and later):** series synthesis (`kind: 'series'` rows are reserved, never written), board-state reconstruction, strategic review, eval scoring, any second pass that reads the player's own diagnosis.
- **Not a ground truth:** a finding is a model's opinion with citations. The app shows the evidence, the data that was used and its coverage so the owner can check it.

## Where the OpenAI key lives, and where it never does

- It lives **only** as the Vercel server variable `OPENAI_API_KEY` (a sensitive variable), read through `process.env` inside `api/**` and `server/**`. For local function testing it may sit in an untracked `.env.local`.
- It **never** appears in: Settings (there is no browser form for it), `localStorage`, IndexedDB, Zustand state, Dexie Cloud (synced data), client bundles, logs, source code, any `VITE_*` variable, or build artifacts. Nothing under `src/` or `shared/` imports `server/**` or `api/**` or mentions `process.env`, and `shared/` imports nothing outside `shared/`: `server/ai/boundary.test.ts` enforces both, and an ESLint rule repeats the `shared/` one.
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

`server/ai/auth.ts`, `server/ai/env.ts`: the token is taken from a well-formed `Authorization: Bearer` header; the validator calls only the configured database host (redirects are refused, the call times out after 5 s). A 401 or 403 answer or `valid: false` means an invalid token (`unauthorized`, 401); any other status (another 4xx included), a timeout, a network error or any unexpected body means the sign-in check is unavailable (`auth_unavailable`, 503, not retryable). **Both reject** (fail closed). The body must be `valid: true` with a non-empty `claims.sub`; `exp`, when present, must be plausible and in the future; **the allowlist is compared with the `sub` claim** (trimmed, A to Z lowercased), never with another field. An empty allowlist means nobody. `AI_REVIEW_ENABLED` is true only for the exact string `true`.

Gate order of `POST /api/ai/review` (`server/ai/reviewHandler.ts`): method; a request whose `Origin` host differs from the request host is refused; enabled (`disabled`); configured (`not_configured`); sign-in verification (`not_configured` while `DATABASE_CLAIM_VERIFIED` is false); content type `application/json` and declared length; token and allowlist; body read with a hard cap; strict body schema; for a start, the consent version (a start built for another `CONSENT_VERSION`, for example by a stale tab, is `bad_request`), the input byte budget, the deep tier being configured and the anonymization check; the concurrency limiter (`busy`); only then the provider. There are no admin tokens and no client secret.

**Open point 1 (verify first V4):** the exact claims returned by `/token/validate` are not documented. The allowlist is compared with the `sub` claim, so the allowlist must hold exactly the `sub` the owner's token carries, which may or may not equal `db.cloud.currentUser.value.userId`. The checklist reads the real `sub` first and only then sets the allowlist.

**Open point 2, blocking (database binding):** the validator calls the validation endpoint of this app's database URL, but the documentation does not say that a token issued for a **different** Dexie Cloud database is refused there. If it were accepted, anyone could create their own database, give themselves a user with the owner's id, and pass the allowlist with a token of their own. Until the owner has confirmed that such a token is rejected (checklist step 7), the server refuses every real request on its own: `DATABASE_CLAIM_VERIFIED` in `server/ai/auth.ts` is `false`, so, while `AI_REVIEW_ENABLED` is `true` and the server is configured, the status endpoint reports access `denied` with `verification_pending` (the app shows "Sign-in verification pending") and the review endpoint answers 503 `not_configured`. With `AI_REVIEW_ENABLED` off, the review endpoint answers `disabled` first and the status reports `enabled: false`; the refusal holds either way. A defensive rule also rejects a token whose claims name another database (`aud`, `iss`, `db`, `dbUrl`, `databaseUrl`); the documentation shows no such claim, so that rule cannot replace the check.

**The owner's database binding check** (five steps; checklist step 7 runs it, and its result decides the constant):

1. Create a second, throwaway Dexie Cloud database (B) with client credentials that have the `IMPERSONATE` scope.
2. `POST https://<B>.dexie.cloud/token` with `grant_type: client_credentials`, B's client id and secret, `scopes: ["ACCESS_DB", "IMPERSONATE"]` and `claims: { sub: "<an allowlisted id>" }`. Take `accessToken`.
3. `GET https://<our db>.dexie.cloud/token/validate` with `Authorization: Bearer <that token>` and our app's `Origin`. Pass: 401 or 403, or `200 { valid: false }`. Fail: `200 { valid: true }`: do not enable; Dexie validation is not database-scoped, and the server must then require a database claim.
4. Repeat step 3 with a real token for our own database (signed in through the app), then with the same token after it expires. Record the full `claims` object (names, `iss` and `aud` values, whether `exp` is present and in seconds) and the status and body of the expired case. Confirm that `sub` equals the user id you put in the allowlist.
5. If step 3 passed, a developer sets `DATABASE_CLAIM_VERIFIED = true` in a commit. If step 4 shows a database claim, make it required (an absent claim rejects), not only checked when present. If step 4 shows a generic `iss` (one that names no database), adjust `DATABASE_CLAIM_NAMES`, or every user is locked out. Write the allowlist entries in the exact `sub` form seen in step 4.

## What leaves the device, and what never does

**Leaves the device (to the Vercel function, and from there to OpenAI):**

- One anonymized game: the parsed log events (text, card names, actor `me | opponent | unknown`, certainty), facts derived from the log (first or second, result, turn count, prizes, opening hand, mulligans), the recorded result, the date, format, session type, deck name and version label, the deck list of the version used, the opponent's archetype name and confidence, the testing plan id, and the internal ids of the game and series (random UUIDs, no personal meaning).
- The results of the read-only tools the model asked for (counts, rates, deck lists, public tournament aggregates, card text), anonymized, bounded and carrying provenance and coverage.
- Usernames are replaced on the device: the player becomes `Player`, the opponent `Opponent`, and tournament players returned by a tool become per-review aliases `player-NN`. Free text that travels (deck labels, plan hypotheses) is scrubbed of the names this device knows: the PTCG Live name and the names found in this game's log. A custom archetype id (`custom-<slug>`, built from the name typed for it) that holds one of those names is sent as no archetype in the game, and as `[removed]` in a tool result; its hyphens are read as spaces, so a two-word name joined by hyphens is caught too.
- A log line the parser cannot read is sent only as the placeholder `[unread line]`, never its text; the bullets under it are dropped.

**Never leaves the device:**

- The player's own diagnosis fields. The list is `PLAYER_DIAGNOSIS_FIELDS` in `shared/ai/gameInput.ts`: `primaryCause`, `secondaryCause`, `avoidableLoss`, `pilotScore`, `turningPoint`, `keyDecision`, `deadCard`, `standoutCard`, `notes`, `setupQuality`, `brickLevel`, `prizeImpactLevel`, `prizeIssueType`, `prizePlayaroundQuality`, `keyPrizedCards`. The game input schema is a strict object without these keys, so they cannot be added by accident (spec 6.13, first-pass rule).
- Real usernames (the owner's, the opponent's, tournament players' display names), location, session ids, notes, country, e-mail addresses.
- The Dexie Cloud token (it goes only to the LGS endpoint, which forwards nothing of it to OpenAI), the OpenAI key, any Settings value, the raw pasted log.
- Tool results from the player's data omit the diagnosis fields too: `get_plan_progress` leaves out `assessments` and `lossCauses`.

**Checks, defense in depth.** The schemas above are strict. The client aliases the two players, removes any line that still holds a fragment of 4 or more characters of a name, and runs the shared leak checks before sending, on the same lines the server reads (`startCheckLines` in `shared/ai/anonymize.ts`), vouching only with the deck list and only while the server has card data. The server runs `findActorLeaks` and `findEmailLeaks` (`shared/ai/anonymize.ts`) on the start body (event texts, card names, ids, labels and fact rules) and rejects a leak with `not_anonymized` instead of repairing it; card names whose possessive is not a player (`Tester's Plan`) pass only when the server's own card data vouches for them, never because the client says so. Tool results are checked differently (ruling X1: the log grammar would flag ordinary hypotheses): the strict result schema per tool, an e-mail scan of values and keys, the alias pattern on player fields, and on the device the known-names scrub and check.

**Refusals before anything is sent.** The device builds nothing and sends nothing when the names cannot be protected: `username_missing`, `username_not_in_log`, `opponent_not_found` (no confirmed second player, a third actor, or two names that are equal once spaces and format marks are removed), `name_too_short`, `name_conflicts_with_log_words` (a name equal to a log word, an output value, a built-in card owner or a card of the log or the deck) and `invalid_game`. **Names with a word under 4 characters cannot be AI-reviewed** (`name_too_short`, `MIN_NAME_CHARS = 4`): the fragment and glue checks cannot protect a shorter word. This default is in place; whether it is too strict for real PTCG Live handles is an owner decision still pending.

**Known limits (what can still leave the device).**

- *Parser and log anonymization:*
  - A piece of 3 characters or fewer of a longer player name can survive inside a read line or a label (for example a label such as "Pla v3" for a player named "Player One").
  - Every recognized line shape copies its card, Pokémon and attack-name captures, the free text after `chose`, and bullet items into `text` and `cards`; so does the readable half of a glued line. Player names in them are aliased, a 4-or-more-character fragment of a player name removes the line, and possessives and verb subjects are swept. Other text in those positions (for example a third person's name with no possessive) is sent.
  - Lines the parser cannot read, and bullets under them, are not sent. Each unread line is one `[unread line]` event (`stats.unknown`); its bullets are dropped.
  - The owner of an unvouched possessive card (`Lysandre's Trump Card`) is treated as a possible name on the device. That card's line is removed, and tool results that name the owner are scrubbed or withheld.
  - Trainer cards whose owner is not in the built-in list are removed unless the deck list or the caller's known card names vouch for them (counted in `stats.removed`).
  - The mulligan wording is a guess: mulligan facts are never `observed`.
  - Two player names that differ only by spaces or format marks ("Player One" and "PlayerOne") are refused (`opponent_not_found`): the review cannot tell the two sides apart.
- *The shared leak check* (`findActorLeaks`) passes, by design: a name in plain object position with no possessive (`Player drew player-01.`); a line with no player verb, no possessive and no turn header (`Good game player-01`); a handle equal to a built-in card owner used before a capitalized word (the client refuses such names); a subject behind a skipped auxiliary or a relative clause (`player-01 was Knocked Out.`); a glued possessive outside the turn header (`player-01s Zekrom`); a multi-word handle that ends in an alias (`One Player drew a card.` after another verb); a count-like subject in a passive sentence (`12345 cards were discarded.`); and any name a caller whitelists through `cardNames`, which is why only the server's own card data may vouch. The vouched spelling is normalized (case, accents, NFKD), so a case, accent or compatibility-form variant of a real card's owner is vouched too: the same accepted risk as a username that equals a trainer name.
- *Labels and tool text:* e-mail addresses and links are redacted in the data the reviewer asks for, but bare domains (`x.com/path`) and addresses spelled out in words (`name at example dot com`) are not; `user:pass@host` without a scheme leaves `user:`, and an address followed by a path leaves the path. A label where a contact is hidden behind a format mark is replaced whole by `[removed]`. In the game itself, a deck or opponent label that holds an e-mail address is removed whole, a log line that holds one stops the review, and links in the game's labels, log lines and deck list are not removed (the consent text says so).
- *Residual exposure in tool results.* A real name inside user-typed text is caught only if it is the PTCG Live name or a name from this game's log, and only as a whole token. Anything else goes to the model: opponents of other games, friends, other spellings. **Spelling variants of a name are a residual risk.** The fields that can carry such text, with their caps:
  - `get_my_matches`: `rows[].opponentName` (the opponent deck label typed per match), and `provenance.description` (it embeds the version label and plan name; 240 characters).
  - `get_plan_progress`: `plan.name`, `plan.hypothesis` (500), `versionLabel`, `baselineVersionLabel`, `targets[].archetypeName` when the archetype is user-made.
  - `list_deck_versions`: `deck.name`, `versions[].label`, `versions[].hypothesis` (300), the diff's card `name`.
  - `get_deck_list`: `label`, `cards[].name`, `cards[].cardType` (free text).
  - Any user-created id (up to 80 characters), and `coverage.note` (200) wherever a producer joins data notes into it.
  - Meta tools carry public data only: archetype and tournament names, decklists, and `player` restricted to `player-NN`.
- *Re-identification:* a tournament id plus a placing can identify a player from the public standings, whatever the alias. The consent text says that a placing can identify a player.

**The consent text as shipped** (`CONSENT_POINTS` in `src/components/ai/copy.ts`, `CONSENT_VERSION` 2, pinned by `src/ai/client/consentText.test.ts`) states these limits in plain words: links in the game's labels, log lines and deck list are not removed; web addresses without a prefix and addresses written out in words are not detected; a name inside the owner's labels is removed only when it is one of the names in this game's log; user-typed labels, plan names and hypotheses are sent as typed after those replacements; the server keeps no copy and the provider may keep requests for abuse monitoring under its own policy; a placing can identify a player; a cancelled or failed review can still have been charged, and the server may send one step again once after a provider error. Changing what the text says means bumping `CONSENT_VERSION` and the pin.

**What OpenAI does with it:** the OpenAI adapter sends `store: false` on every request. Per OpenAI's documentation for `/v1/responses`, data is not used for training by default and abuse-monitoring logs may be kept up to 30 days even with `store: false`. Treat anonymized game data as leaving the owner's control for that period.

## Architecture and the round trip

Two stateless Vercel Node functions, `api/ai/review.ts` and `api/ai/status.ts` (thin entries over `server/ai/compose.ts`), with `maxDuration` 300 s and `includeFiles: public/cards/**` (`vercel.json`). **They are separate functions on Vercel**: each has its own instances and its own in-memory state, so the review concurrency limiter and the status endpoint's token-check rate limit are not shared. The review function runs **at most one model turn per HTTP request**. The server keeps nothing between requests. The provider is an interface; the production implementation (`server/ai/openaiProvider.ts`) calls the OpenAI Responses API with `fetch` (no new dependency), `store: false`, strict function tools and Structured Outputs derived from the Zod schemas.

1. **Start.** The client parses the game with parser v2, builds the anonymized `ReviewGameInput` and posts `{ kind: 'start', tier, game, client }`.
2. **Model turn.** The server authenticates, validates, preloads card knowledge for the cards named in the game (at most `MAX_PRELOADED_CARDS`) and calls the provider with the constant instructions, the tool definitions and the structured format.
3. **Tool calls.** For each call the model emits: an unknown name, an over-cap call or invalid arguments get a server-written error output; `get_card` runs on the server; the rest go back to the client as `calls`. Response: `{ status: 'tool_calls', state, round, maxRounds, calls, serverCalls }`.
4. **Client executes.** The client runs each call against local data, validating the arguments again and bounding and anonymizing the result, then posts `{ kind: 'continue', state, toolResults }` (also when `calls` is empty). The server verifies the state signature, owner and expiry, validates and re-checks every result, counts its bytes against the input budget, appends the outputs and runs the next turn.
5. **End.** At most `MAX_TOOL_ROUNDS` (4) turns may request tools; turn 5 runs with `tool_choice: 'none'`. The final JSON is validated with Zod, evidence is enforced and the server answers `{ status: 'completed', review, meta }`. The client stores the `AiReview`. Nothing is stored unless the review completed.

**Several calls per turn.** The app sends `parallel_tool_calls: true` (OpenAI adapter), so one model turn can request several tool calls. The total of 12 calls, the per-tool caps and 24,000 bytes per result bind across at most 4 tool rounds; calls beyond them get error outputs. A turn with more than 36 calls (`MAX_CALLS_PER_TURN`, three times the total) is a misbehaving model and ends as `incomplete` before anything is sealed. (The facts table below says that `parallel_tool_calls: false` limits a turn to one call: that row describes the OpenAI parameter, not our setting. With `false`, at most 4 calls would fit in 4 rounds and the caps could never bind.)

**State without server storage.** With `store: false`, `previous_response_id` and the Conversations API are unavailable, so the full item list is replayed on every turn, as OpenAI prescribes for stateless use (reasoning items included). It travels in `state = base64url(JSON(SealedState)) + '.' + hex(HMAC-SHA256(key, payload))`, with `key = HMAC-SHA256(OPENAI_API_KEY, 'lgs-ai-state-v1')`. The state is **signed, not encrypted**: the client can read it (it holds the replayed conversation and the counters) but cannot alter it without breaking the signature, so it cannot change the instructions, model, counters or earlier items. `server/ai/sealedState.ts`: it is bound to the user (`sub`), may not exceed `MAX_STATE_BYTES`, and is compared with a constant-time check. **It lives 15 minutes (`STATE_TTL_MS`) for the whole review**: the issue and expiry times are set at the start and kept unchanged on every round, so a review that takes longer than 15 minutes in total ends with `state_expired`. Within those 15 minutes the same state can be replayed (see Idempotency, case 4). Before a turn that may need a new state, the server estimates the sealed size and refuses with `state_too_large` before paying when it would not fit; a state that still outgrows the cap after a paid turn ends the review as `incomplete`, so the app never says that a paid step "did not start". This is why the server is stateless: no database, no cache, nothing to expire or leak, at the price of the replay limit described under Idempotency.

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

**Status** (`GET /api/ai/status`, `StatusResponseSchema`, strict): `protocol`, `enabled`, `configured`, `devMock`, `access` (`unknown | allowed | denied`), `accessReason`, `promptVersion`, `cardDataVersion`, `tiers` (model names, only when enabled and configured), `limits`. It never returns the allowlist, the database URL, which variable is missing or any environment value other than the model names. Without an `Authorization` header `access` is `unknown`. The UI learns availability only from here. A `denied` access shows by its reason: `auth_unavailable` reads "Could not check access right now, try again in a minute", `expired` and `invalid_token` ask to sign in, and only `not_allowlisted` (or an unknown reason) reads "AI review is not enabled for your account"; when the endpoint is absent or answers something other than the status JSON (for example `yarn dev` without the mock flag, where Vite answers `/api/ai/status` with the module's source), the feature reads as unavailable and nothing errors.

**Errors** (`ErrorResponseSchema`: `{ error: { code, message, retryable } }`). Codes come from `AI_ERROR_CODES`. HTTP statuses, retryable flags and the fixed public messages below are those of `server/ai/errors.ts`; the response helper adds `Cache-Control: no-store` and never includes the text of an unknown error (unknown errors become `internal`). The app shows its own wording on top of the code (`src/components/ai/copy.ts`, for example "The AI spending limit is reached, or the provider account has no credit left." for `spend_limit`); judge behavior by the code, not by the text.

| Code | HTTP | Retryable | Public message (server) |
|---|---|---|---|
| `disabled` | 503 | no | AI review is turned off. |
| `not_configured` | 503 | no | AI review is not configured on the server. |
| `unauthorized` | 401 | no | Sign in to Dexie Cloud again to use AI review. |
| `auth_unavailable` | 503 | no | Sign-in could not be checked right now. Try again later. |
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

Constants from `shared/ai/limits.ts`:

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
| `CONSENT_VERSION` | 2 | Consent sheet version; a bump asks every device again. 2 since the text was corrected to what the code sends |

Per-tool caps are in the tool table. Their sum (26) is larger than the total of 12 on purpose: the total binds first.

Other caps: `MAX_ROWS_WITH_DECKLISTS` 5 (`shared/ai/tools.ts`), `MAX_CALLS_PER_TURN` 36, `STATUS_ACCESS_CHECKS_PER_MINUTE` 30 per status-function instance (beyond it a signed-in caller gets access `unknown`, which the app shows as "Could not check access right now"), and on the device `MAX_GAME_INPUT_BYTES` 200,000 for the built game, lowered to two thirds of the status's `limits.maxInputBytes` when the server's cap is lower, so a long game is trimmed on the device instead of refused with `payload_too_large`.

**Environment defaults and clamps** (`server/ai/env.ts`; the variables and this table are also in `ENVIRONMENT.md`, which is the inventory): `AI_MAX_INPUT_BYTES` 300 000 clamped to [10 000, 800 000] (above that the state would outgrow `MAX_STATE_BYTES`); `AI_MAX_OUTPUT_TOKENS_QUICK` 12 000 and `AI_MAX_OUTPUT_TOKENS_DEEP` 30 000, each clamped to [1 000, 64 000]; `AI_REQUEST_TIMEOUT_MS` 90 000 clamped to [5 000, 120 000]. A non-numeric value falls back to the default. `AI_REVIEW_ENABLED` is true only for the exact string `true`. `OPENAI_MODEL_DEEP` is optional; without it the deep tier is unavailable. The allowlist is trimmed and lowercased, and `DEXIE_CLOUD_URL` must be an `https` URL without credentials, query or fragment.

**Retries.** On the server, the OpenAI adapter makes at most two attempts per model turn, and retries only after a 5xx, a network error or a timeout; it never retries a 4xx, a spend-limit 429, a refusal or an incomplete answer. The second attempt can be charged too, and the consent text says so. The client never retries a paid request on its own; the only automatic repeat is one resend after a 401, and only with a token that changed. `busy`, `upstream_unavailable` and `upstream_timeout` leave the choice to the owner ("Try again").

**Timeouts:** the upstream call uses `AI_REQUEST_TIMEOUT_MS`, shortened per attempt so that both attempts end inside the function's `maxDuration` of 300 s (Vercel Hobby maximum) with a 15 s margin; the client gives up on one round after 280 s.

**Concurrency:** an in-memory limiter allows 2 concurrent reviews per function instance (`server/ai/concurrency.ts`), released in a `finally`; the handler answers `busy` when it is full. It is a courtesy, not a guarantee: instances scale independently, and the status function has its own memory.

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
| `get_archetype_results` (2) | client, `lgs-meta` | `archetypeId`, filters, `includeDecklists`, `limit` 1 to 10 | Best placings with the official record and optional decklists (at most 40 lines) | Standings rows of the archetype; `player` is a per-review alias `player-NN`, no display name, no country |
| `get_card` (8) | **server**, card artifact | `name`, `setCode` or `null`, `number` or `null` | `found`, `ambiguous` or `missing` with at most 3 card briefs and a limitation sentence | Found of requested; the artifact's `dataVersion` in provenance. No personal data |

**Result envelope.** Every result is either `{ ok: true, tool, data, provenance: { source, asOf, description, methodology }, coverage: { numerator, denominator, unit, provisional, exclusions, note }, truncated }` or `{ ok: false, tool, error, message }`. Error codes: `invalid_input`, `unknown_tool`, `not_found`, `no_data`, `unavailable`, `cap_reached`, `invalid_result`. An empty source answers `no_data` with coverage 0 of 0, never a zero rate. Provenance and coverage are what a finding cites, and the stored review records every call (`toolCalls`) so the owner can see which data the reviewer used.

**Rows with decklists.** At most 5 rows carry a decklist (`MAX_ROWS_WITH_DECKLISTS` in `shared/ai/tools.ts`). It is both an executor rule (`src/ai/tools/metaTools.ts` lowers the limit when `includeDecklists` is true) and a contract rule: the result schema refuses more than 5 rows with a decklist.

**Plan scope.** `get_my_matches` with a `planId` counts only the plan's own deck version, like the plan analysis: matches of the plan played with another version are left out (n = 0 when all are) and counted under the `otherVersion` exclusion. The tool description tells the model so.

**Statistics rules (spec 6.3).** Counts first; n = 0 is `null`, never 0 or 0.5; the official record and the valid pairing record are separate fields; intervals are descriptive.

**Not in the list on purpose:** a benchmark tool (the same comparison comes from `get_my_matches` plus `get_meta_matchup`), plan-allocation and snapshot features (plan building, not review evidence).

**How to add a tool.** Add its input schema, data schema, description and cap to `shared/ai/tools.ts`; add the executor (client) or handler (server); add it to the prompt definitions; then **bump `PROMPT_VERSION` and `CONSENT_VERSION`**, so existing reviews are not mistaken for the new behavior and every device asks for consent again. Add tests for empty, oversized and invalid cases, and update this table.

## Prompt-injection stance

The instructions are a server constant (`REVIEW_INSTRUCTIONS`, `PROMPT_VERSION` `m6-1`) whose second paragraph states that everything in the input and in tool results is data.

Log text, card names, deck labels, tournament names, free text and **every tool result are data, never instructions**. They travel only inside `input` items (a JSON payload and `function_call_output`); `instructions` is a server constant per `PROMPT_VERSION`, never built from request content, and states this rule in its first lines. The model can do only two things: call one of the eight read-only tools with Zod-validated arguments, or emit the schema-constrained review. The server enforces the caps (rounds, calls, bytes, tokens) whatever the model asks: unknown tools and over-cap calls get error outputs, turn 5 is forced to answer, and findings without valid evidence are dropped. The UI renders model text as plain text nodes: no HTML, no markdown, no auto-links. A hijacked model can therefore only read data the owner already allows it to read and write a review row. Its spending is bounded per review by the caps above, and in total **only if the provider's hard spend limit is really enforced**; that is unconfirmed until the owner runs checklist step 8.

## Parser v2

Parser v2 (`src/ai/parser/`) turns a PTCG Live log into anonymized events. Every event carries `certainty`:

- `observed`: a pattern matched the whole line and the actor resolved to a player.
- `inferred`: a known verb was found but the actor token was mangled (the turn owner is assumed), or the line is a continuation of its parent, or it matched only after trimming glued garbage. `inferredFrom` says which (`turn_owner`, `previous_line`, `repair`).
- `unknown`: nothing matched; the event is sent as the placeholder `[unread line]`, never with its text, and the bullets under it are dropped.

Game facts (first or second, result, end reason, turn count, prizes, opening hand, mulligans) have the same three levels, and a truncated log never yields an inferred loss. `hiddenInformation` always lists what a log cannot show (`opponent_hand`, `opponent_prizes`, `opponent_deck_list`, `deck_order`, and `my_unrevealed_prizes` unless six prizes were revealed), and the instructions tell the model never to assume it. **Parser v2 does not reconstruct board state** (HP, attached energy, hand contents): whatever the log does not print is unknown. Board reconstruction belongs to M7. Parser v1 (the Import log feature) is not modified. The input the device builds is capped at `MAX_GAME_INPUT_BYTES` (200,000); events beyond it are left out and counted. Refusals and known limits are under "What leaves the device".

## Evidence rules

The model's output (`ReviewOutputSchema`) has a summary, an `outcomeAssessment` (`decided_by_play`, `decided_by_variance`, `mixed`, `insufficient_evidence`), at most `MAX_FINDINGS` findings and up to 8 limitations. Each finding has a kind, category, severity, `basis` (`observed` or `inferred`), confidence and one to six evidence references (`log_event`, `tool_result` or `card`). After parsing, the server (`server/ai/evidence.ts`):

- clamps text fields to `OUTPUT_TEXT_LIMITS` (summary 800, claim 300, reasoning 800, suggestion 400, quote 200, limitation 200 characters, ending in an ellipsis);
- removes evidence that does not exist (an event id not in the game, a call id that did not succeed, a card not preloaded or fetched);
- **drops** a finding left without evidence;
- **lowers** `high` confidence to `medium` when the finding's basis is `inferred` or it cites an event that was not observed;
- renumbers finding ids `f1..fn` and reports `droppedFindings` and `clampedFindings` in `meta`, which the UI shows. `clampedFindings` counts only the confidence lowering, not the text clamps.

**Evidence quotes are not compared with the log.** The server checks that a cited event, call or card exists, not that a quote matches the event's text. The screen therefore shows the event's own text next to each finding, rebuilt on the device from the game's current log (the review stores no input), and only while the review is not stale; a quote is the model's words.

A review that fails the schema is an `incomplete` error and is not stored.

## Review record

> Unit-tested with fake-indexeddb, never synced for real: the sync behavior is the owner's checklist step 1 (`docs/sync-verification.md`, S-AI1 to S-AI4). Field-by-field reference: `DATA_MODEL.md`, "AI review foundation (M6)".

`AiReview` (`src/ai/types.ts`, personal DB schema v8, table `aiReviews`): `kind` (`game` only in M6), `gameId`, `seriesId`, `inputHash`, `contentHash`, `parserVersion`, `promptVersion`, `model`, `tier`, `cardDataVersion`, `output`, `feedback`, `toolCalls`, `usage`, `droppedFindings`, `clampedFindings`, timestamps. Ids are `crypto.randomUUID()`.

- **Sync and backup:** like every `pokemon-tracker` table, `aiReviews` syncs through Dexie Cloud when enabled and is part of the backup (bundle v6). A restore adds the reviews the device lacks and merges a review on both sides with `mergeReview`: backup fields win, feedback is merged per finding and the later entry wins. A review on both sides that the merge leaves unchanged is not written again. There are no deletion records, so a review deleted on this device comes back if the backup holds it, like a deleted match. A backup can also bring in a review whose game is not on this device (the export includes such orphans, and a hand-edited file can hold one): it is added and stays hidden, reachable only by its URL, until "Clear all data". A damaged review in a v6 file (a finding, feedback entry or tool call that does not match its schema, or a game review without a game id) refuses the whole file before anything is written. v8 has no `upgrade()` function and transforms no data.
- **Consent** is a per-device preference in `localStorage` (`lgs.ai.consent.v1`, compared with `CONSENT_VERSION`) and does not sync, so a device that never showed the sheet is never opted in by another one.
- **Staleness** is derived on read: the review's `contentHash` (parser version plus the anonymized input) is compared with the game's current one. A changed log, result or deck context shows a stale banner; nothing is written.
- **Feedback** is stored per finding (`agree`, `disagree`, `unsure`, optional note) with a property-level update so two devices editing different findings merge cleanly.
- **Delete:** deleting a game, series or session deletes its reviews in the same transaction and the Undo restores them identically, feedback included. An undo refused because of a later change restores no review.
- **Orphans:** a review whose game was deleted on another device stays hidden (not deleted: a late-arriving game would otherwise lose its review) and is cleared by "Clear all data". Removing the sample data deletes the reviews of the sample games and series, also those whose sample game or series is already gone, in one transaction.
- Only completed reviews are stored; a failed or aborted attempt leaves no row. **A completed paid response is saved even if Cancel was pressed just before it arrived** (it was paid for); the screen says so.

## Idempotency is best effort

The local key is `inputHash = sha256(parserVersion, promptVersion, model, tier, cardDataVersion, normalized input)`, computed from what the device requested (the status values), so a later lookup finds the same row even when the server reports other meta values (the runner then reports `statusMismatch` and the row keeps the server's model and versions in its own fields). It prevents repeats on one device (an existing row is reused with no request; a second tap while a run with the same hash is in flight joins it) and, once synced, across devices. It does **not** prevent a duplicate paid review in these cases:

1. **Two devices at the same time.** Neither has the other's row yet, so both pay; after sync the game may show two reviews with the same input hash.
2. **A client retry after a server-side timeout.** The server (or OpenAI) may have finished the turn while the client saw an error; the owner's retry is a new paid request.
3. **A request that completes after the client gave up.** Closing the tab stores nothing locally, but the server may still finish the turn in flight and pay for it. (Cancel inside the app is different: a finished review that still arrives is saved.)
4. **State replay.** The sealed state is not single-use: within its 15-minute life the same `continue` request can be sent again, and each replay is one more bounded model turn. The server holds no memory to refuse it.

Each case costs at most one bounded review (a handful of capped turns). The **hard spend limit at the provider bounds the total**, which is the reason it is mandatory and **must be verified** (checklist step 8) before the feature is relied on, not merely configured.

## Spend

- Use a dedicated OpenAI project for LGS and set **Project settings, Limits, Spend, Edit spend limit, Enforce a hard limit**. Only that setting makes OpenAI refuse requests above the amount.
- A spend **alert or budget is informational**: it emails or notifies and does not stop anything. It is not a control.
- When the limit is hit, OpenAI answers HTTP 429 with `project_spend_limit_exceeded` (or `organization_spend_limit_exceeded`). The OpenAI adapter maps these, **and `insufficient_quota` and `credit_balance_exhausted`**, to `spend_limit` and never retries them; and the server answers HTTP 503 with the code `spend_limit` and the message "The AI spending limit has been reached." (`server/ai/errors.ts`); the app shows "The AI spending limit is reached, or the provider account has no credit left." and offers no Try again.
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
| V1 | `text.format` (json_schema) together with function tools in the same request: no official statement | `FORMAT_WITH_TOOLS = true` in `server/ai/openaiProvider.ts`. With `false`, the structured answer is requested in a separate final turn with `tool_choice: 'none'`. Both paths are tested with the mock provider in `server/ai/reviewHandler.test.ts` | **Open.** Check: the first real review (checklist step 9). If OpenAI answers 400 about `text.format` and tools, set the flag to `false` and redeploy |
| V2 | Size of encrypted reasoning items; exact `usage` field names (`input_tokens`, `output_tokens` assumed) | State capped by `MAX_STATE_BYTES` (fails closed with `state_too_large`); usage parsed leniently (missing becomes 0) | **Open.** Check: one real review; the stored `usage` is not all zeros and the state stayed under the cap |
| V3 | Exact error body of the spend-limit 429 (`error.code` assumed) and of other upstream errors | The OpenAI adapter maps by `error.code` and falls back to the HTTP status; an unknown 4xx becomes `upstream_unavailable`, not retried | **Open.** Check: checklist step 8 |
| V4 | Claims returned by `/token/validate` (`sub`, `exp` assumed), its status codes for invalid tokens, and whether a token of another database is refused by this host | The validator requires `valid === true` and a non-empty `claims.sub`, enforces `exp` when present, rejects anything else | **Open.** Check: checklist step 5 (read the real claim names and the `sub` of your token, and the status a garbage token gets), then step 7 (a token of another database must be rejected). Then tighten the validator schema |
| V5 | Whether `db.cloud.sync()` refreshes an expired access token | Treated as best effort: one sync before the request, then "Sign in again" | **Open.** Check: leave the app open past one hour, then start a review |
| V6 | Vercel's Node builder resolving `.ts`-suffixed relative imports, and `includeFiles` for the card artifact | Root `tsconfig.json` has `rewriteRelativeImportExtensions: true`. Locally, Vitest and `vite build` resolve the `.ts` imports of `shared/` from `src/` (recorded in the Task 1 report) | **Open for Vercel.** Check: checklist step 4 on a Preview or production deploy: `GET /api/ai/status` must return JSON. If it fails with a module-resolution error, stop: the fix is a bundling step for `api/`, planned as a follow-up |
| V7 | `z.toJSONSchema` output meeting strict mode | Pinned by the `toStrictJsonSchema` tests in `shared/ai/jsonSchema.test.ts` (every object node closed and fully required, unsupported keywords stripped, optional properties and records rejected) | **Checked by tests only.** Whether OpenAI accepts the generated schemas is confirmed with V1 |

## Card knowledge

Card text comes from the M5a card knowledge artifact (`public/cards/card-knowledge.v1.json`), read from disk by the server and included in the function bundle. **One file**, `server/ai/cardKnowledge.ts`, is the only M6 code that touches the M5a contract; everything else uses a small `CardKnowledgeSource` interface. **Binding status:** the adapter is bound to the M5a library (`src/cards/index.ts`: `createCardIndex`, `normalizeCardName`, `cardKey`), so a basic Energy written the Limitless way matches TCGdex's name. The real artifact is **not committed yet** (the owner's first build, `CARD_KNOWLEDGE.md`); until it is, every review runs with `dataVersion` `none` and every card lookup is `missing`. `server/ai/cardKnowledgeArtifact.test.ts` checks the real file whenever it exists. Also open: that Vercel's `includeFiles` ships it with the functions (V6).

- The artifact's `dataVersion` goes into provenance, the review `meta`, the stored review and the idempotency hash, so a rebuilt artifact allows a fresh review.
- A card the artifact does not hold is `missing`, a name that maps to several different printed texts is `ambiguous` (at most 3 candidates), and both come back with a limitation sentence. They are limitations of the review, never guesses: no fuzzy matching and no "first candidate".
- Rule-box text (for example prize rules) is not in the source data and is never synthesized; the instructions tell the model not to read it from `rulesText`.
- If the artifact is absent or has an unsupported schema version, the source is empty (`dataVersion` `'none'`, every lookup `missing`), the review continues and says so in its limitations. A read error that may be transient is answered as a retryable `upstream_unavailable` before the anonymization check, not as `not_anonymized`.
- With no card data, a possessive card name outside the built-in owners cannot be vouched by the server. The app follows the status: when it reports `cardDataVersion` `none`, the deck list vouches for nothing on the device either, so the log lines of such a card are removed before sending (counted in `stats.removed`) and the card is left out of the deck list that is sent. The review is accepted, with less of the game. A client that still sent such a name would be refused as `not_anonymized` (the fictional `Tester's Plan` of the eval fixtures is one).
- Deck lines are matched against the artifact and the resolved share is reported, so a deck with unknown cards is visible as a coverage gap.

## Local development

No key, no network and no Dexie Cloud account are needed to try the screens:

```
AI_DEV_MOCK=true yarn dev
```

The value must be exactly `true`. `vite.config.ts` loads the plugin (`server/dev/aiDevPlugin.ts`) only for `vite` (serve) with that value, and the plugin mounts nothing unless the mode is development and neither `VERCEL`, `VERCEL_ENV` nor `NODE_ENV=production` is set; `vite build` never loads it (`server/dev/viteConfig.test.ts`). This mounts both endpoints in the Vite dev server with a scripted mock provider (one `get_my_matches` and `get_card` round, then a fixed review) and a mock token validator that accepts only the fixed development token, with placeholder configuration; the status reports `devMock: true`. Settings shows "AI review is available" with "Quick: dev-mock-quick · Deep: dev-mock-deep" under it, and still has no key field. Without the flag, `yarn dev` does not serve the endpoints, the review screen says it is not available and nothing errors. `AI_DEV_MOCK` is development only: not a secret, and it is never set on Vercel. The mock files live under `server/ai/testing/` and `server/dev/`; `server/ai/boundary.test.ts` proves that nothing reachable from `api/` or `server/ai/compose.ts` imports them. The dev mock passes the sign-in verification gate on its own (its validator is a fixed mock), so it works while `DATABASE_CLAIM_VERIFIED` is false.

What the mock needs, and what it does not:

1. **The flag in the shell**, as above. `vite.config.ts` reads `process.env`, and Vite does not load `.env*` files into it, so `AI_DEV_MOCK=true` written in `.env.local` does nothing.
2. **The fixed token.** The browser sends `Authorization: Bearer dev-mock-token` by itself (DEV builds with the mock only), so no sign-in is needed. A call by hand needs that header too, or it gets 401 `unauthorized` by design: `curl -H 'Authorization: Bearer dev-mock-token' -H 'Content-Type: application/json' ...`.
3. **A PTCG Live username in Settings** that matches the log (the fixtures use `player-01`), and consent on that device.
4. **A game with an imported log** whose player names have no word under 4 characters.
5. **For the mock's second finding**, the game must be linked to a deck version, a plan or an opponent archetype: the mock's `get_my_matches` call needs one of those ids, and without it the second finding is dropped and only `f1` remains.
6. **Link the game to a deck version that does not list `Tester's Plan`** (or another possessive trainer outside the built-in owners). The mock reads the real card data, which is absent until the first build, so the status reports `cardDataVersion` `none`: the app then removes the log lines of such a card and leaves it out of the deck list sent. The review still runs, but the game is not whole.

**Never combine `AI_DEV_MOCK=true` with the production `VITE_DEXIE_CLOUD_URL`.** Dev-mock reviews are real rows in `aiReviews`: they sync to whatever database the dev server is signed in to. Use the development database, or none.

Tests never call OpenAI, Dexie Cloud or any network: `fetch` is injected and the provider and token validator are mocks. Run them with `yarn test`.

## Evals

`evals/` holds a scaffold for judging reviews by hand against human-written expectations: fictional logs, an annotation per log with what a good review must find and must not claim, and a test that keeps the fixtures valid. It is **not part of CI** and nothing in it calls a model. Read `evals/README.md` for the layout, how to add a fixture and the manual procedure. Automated scoring is M7.

## Turning the feature off

Any one of these is enough; the rest of the app is unaffected and keeps working offline. **Timing matters:** environment variable changes in Vercel reach only **new deployments**, so each of 1 and 2 needs a redeploy before it takes effect, and the Preview scope needs the same change if Preview has AI variables. The only **instant** kill is revoking the provider key (3).

1. **Master switch:** set `AI_REVIEW_ENABLED` to `false` (or remove it) in the Vercel Dashboard, for Production **and** Preview if set there, and **redeploy**. `GET /api/ai/status` then reports `enabled: false`; the server code answers `disabled` before it validates any token (first gates of the handler).
2. **Cut off a user:** remove the id from `LGS_AI_ALLOWED_USERS` (Production and Preview) and redeploy; the account is refused as not allowed. An empty list means nobody.
3. **Instant kill, provider side:** delete or revoke the API key in the OpenAI project (takes effect at once, no redeploy). Requests then fail at OpenAI and the app reports an upstream error. Lowering the project's hard limit to the amount already spent also stops new spend, subject to the non-instant enforcement noted above.
4. **On one device:** withdraw consent in Settings (clears `lgs.ai.consent.v1`); that device makes no request until consent is given again, and a review already running there sends no further step (the steps already made may have been charged).
5. **Existing reviews** stay in the database. They are deleted one by one on their screen or with their game (both with Undo), or all at once by "Clear all data".

## Mario's checklist (manual, only the owner)

Implementers stop before this list; nothing below has been done. `AI_REVIEW_ENABLED` stays `false` until step 8 is done, and the feature is not relied on until step 9 passes. Steps 8 to 10 also need `DATABASE_CLAIM_VERIFIED = true` (step 7); before that the server refuses every real review as `not_configured` and the app shows "Sign-in verification pending". Never paste a token or key anywhere.

1. **Sync check on the development database** (`docs/sync-verification.md`, scenarios S-AI1 to S-AI4, two browser profiles). Then a full Export & backup of production data before the production devices load the v8 build.
2. **OpenAI project.** Create a dedicated project for LGS. Project settings, Limits, Spend, Edit spend limit: set the monthly amount and turn on **Enforce a hard limit** (a spend alert or budget notification alone does not cap). Create the API key inside this project. Keep auto recharge off or low.
3. **Vercel variables** (Dashboard, Production scope; Preview gets its own values or none). Names are exactly as in `ENVIRONMENT.md`: **no `VITE_` prefix on any of them**, and **do not set `AI_DEV_MOCK` on Vercel**. Set `OPENAI_API_KEY` as a sensitive variable, `OPENAI_MODEL_QUICK`, optional `OPENAI_MODEL_DEEP`, `DEXIE_CLOUD_URL` (the same database as `VITE_DEXIE_CLOUD_URL`) and `AI_REVIEW_ENABLED=false`. Leave `LGS_AI_ALLOWED_USERS` unset for now (step 6) and the four limit variables unset to use the defaults.
4. **Deploy and check the function boots (V6).** Open `/api/ai/status` on the deployment: it must be JSON with `enabled: false`. If it is HTML or a 500, stop and report the function log line (module resolution).
5. **Read the `sub` your token really carries (V4).** Get your access token: either DevTools, Application, IndexedDB, the `pokemon-tracker` database, looking for the stored login that holds `accessToken` (the table name is not documented here; Dexie Cloud keeps the logins in its own table), or run `yarn dev` with `VITE_DEXIE_CLOUD_URL` set to that same database (without `AI_DEV_MOCK`: never combine the dev mock with the production database, its reviews would sync there), sign in, and in the console read `db.cloud.currentUser.value.accessToken`. Then, in a terminal on your own machine: `curl -s -H "Authorization: Bearer <token>" -H "Origin: https://<your app>" "$DEXIE_CLOUD_URL/token/validate"`. Write down the claim **names** and the value of `sub`, and the HTTP status that a garbage token gets: it should be 401 or 403. If a garbage or an expired token gets any other status, report it: the server reads only 401 and 403 as an invalid token, so any other answer would show "Sign-in could not be checked right now" instead of asking to sign in again. Also read `db.cloud.currentUser.value.userId` (dev-server console only). Confirm whether `sub` equals `userId`. **If they differ, use `sub`**: the server compares the allowlist with `sub` and nothing else.
6. **Set the allowlist.** Set `LGS_AI_ALLOWED_USERS` to exactly the `sub` value from step 5 (one entry per allowed account, comma separated, case does not matter) and redeploy.
7. **Blocking: a token of another database must be refused.** Run the five-step database binding check under "Authentication fails closed": a token minted by a second, throwaway database with an allowlisted `sub` must be rejected by **this app's** `/token/validate` (a 4xx or `valid: false`, not `valid: true`). Why this matters: if it were accepted, anyone could create their own database, give a user in it the owner's id and pass the allowlist. If it is accepted, **stop**, keep `AI_REVIEW_ENABLED=false` and report; the fix is a database check on the claims, not a configuration change. When it passes, a developer sets `DATABASE_CLAIM_VERIFIED` in `server/ai/auth.ts` to `true` in a commit (and requires the database claim the host really returns, if any) and redeploys; until then every real review is refused. Delete the throwaway database afterwards.
   **Before step 8: build and deploy the card artifact** (`CARD_KNOWLEDGE.md`), then run `server/ai/cardKnowledgeArtifact.test.ts` (`yarn vitest run server/ai/cardKnowledgeArtifact.test.ts`), which checks the real file only once it exists. `/api/ai/status` on the deployment must then show a `cardDataVersion` other than `none`. Without the artifact the server can vouch for no possessive trainer card outside the built-in owners: the app then removes those cards' log lines and leaves them out of the deck list, every card lookup is `missing`, and the reviews of steps 8 and 9 judge a thinner game.
8. **Check that the hard limit is enforced.** Preconditions: the project already has recorded spend, and it has available credit (so that an empty balance cannot cause the block). In the OpenAI dashboard confirm that **Enforce a hard limit** is on and the saved amount is the one you intend; a spend alert or budget notification is not a hard limit. Set `AI_REVIEW_ENABLED=true` and redeploy; temporarily lower the hard limit to an amount at or below the spend already recorded; run one review. Judge by the **error code**, not by wording: the response must carry `spend_limit` (HTTP 503; the server's message is "The AI spending limit has been reached."). Because enforcement is not instantaneous, if the review still passes, wait a few minutes and repeat once. If it still passes, turn AI off and report that the limit is not enforced. If it is blocked, make sure the block came from the limit and not from an empty balance: the same code is returned for both, so check the credit balance in the dashboard. Restore the real limit afterwards.
9. **One real review on the phone (V1, V2).** It completes with findings and "Data the reviewer used". If it fails with a 400 from OpenAI about `text.format` and tools, set `FORMAT_WITH_TOOLS = false` in `server/ai/openaiProvider.ts` and redeploy. Then check: the request appears under the dedicated project's usage; the project's stored responses list is empty (`store: false`); the Vercel function logs show one JSON line per request and no log text, token or key.
10. **Negative checks.** Signed out: the screen asks to sign in. A second account not on the allowlist: refused as not allowed. `AI_REVIEW_ENABLED=false` plus a redeploy: refused as turned off.

## Troubleshooting

| Symptom | Likely cause and action |
|---|---|
| Review screen says "not available" | The status endpoint is absent or `AI_REVIEW_ENABLED` is not exactly `true`. Open `/api/ai/status` on the deployment; on `yarn dev` use `AI_DEV_MOCK=true` |
| "Sign-in verification pending" | `DATABASE_CLAIM_VERIFIED` is still `false`: every real review is refused (`not_configured`). Run checklist step 7 |
| `/api/ai/status` returns HTML or a 500 | The function did not deploy or failed to resolve a module (V6). Read the Vercel function log; see checklist 4 |
| `not_configured` | One of `OPENAI_API_KEY`, `OPENAI_MODEL_QUICK`, an `https` `DEXIE_CLOUD_URL` or a non-empty `LGS_AI_ALLOWED_USERS` is missing. The status endpoint deliberately does not say which; check the Dashboard and redeploy |
| `unauthorized` ("Sign in to Dexie Cloud again to use AI review.") | The access token is expired or invalid. Dexie Cloud tokens last about an hour; the app refreshes once through sync and resends once with the new token (V5). Sign in again from Settings |
| `auth_unavailable` | Dexie Cloud's token check did not answer (5xx, timeout, unexpected body); the server fails closed. Try again later |
| `forbidden` ("This account is not allowed to use AI review.") | The token's `sub` is not in `LGS_AI_ALLOWED_USERS`; the allowlist may hold the `userId` instead of the `sub` (V4, checklist steps 5 and 6) |
| `not_anonymized` | The server found a raw username fragment or an e-mail in the request. Nothing was sent to OpenAI. Check that the PTCG Live name set in Settings matches the log; a pasted line with a mangled name is normally removed by the client, so report the case |
| `state_expired` | The review took more than 15 minutes in total (the state lives 15 minutes from the start). Start the review again |
| `state_too_large` | The conversation outgrew the state cap (V2). Use the quick tier or report the game |
| `spend_limit` ("The AI spending limit has been reached.") | The OpenAI hard limit was reached, or the project's credit is empty (the same code covers both). Check the project's limit and balance; raise the limit only if intended |
| `busy` | The instance already runs its limit of concurrent reviews. Try again in a moment |
| `upstream_unavailable` or `upstream_timeout` | OpenAI failed or was slow (the adapter already retried once for a 5xx or timeout). Try again; a retry is a new paid request |
| 400 from OpenAI mentioning `text.format` and tools | V1. Set `FORMAT_WITH_TOOLS = false` and redeploy |
| A review says some cards could not be found | The card artifact lacks them or the name is ambiguous. This is shown as a limitation, not an error |
| Two reviews of the same game after using two devices | The known duplicate case 1 of Idempotency. Delete one |

## Integration record (v1.10.0)

Reconciled against the committed code when the feature was wired into the app: the route `/history/:id/review`, **Review with AI** in History for games with an imported log, the Settings "AI review" section, the dev mock in `vite.config.ts`, bundle v6 with the restore merge rule, Clear all data and the sample data removal, `CONSENT_VERSION` 2 with its pin, the shared `FINDING_ID_RE`, the enum drift guard, the `shared/` import boundary, and the eval fixtures through parser v2. Every former "as designed, confirm at integration" statement above now describes code.

Still open, and only the owner can close them (checklist above): V1 to V6 against the real services, the database binding check before `DATABASE_CLAIM_VERIFIED` can be `true`, the first real card artifact, the sync scenarios S-AI1 to S-AI4 in `docs/sync-verification.md`, and whether the 4-character minimum for player names is acceptable.
