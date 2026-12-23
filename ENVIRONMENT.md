# Environment configuration

Contract for every environment variable in Let's Get Serious. `.env.example` (versioned, no values) is the machine-readable list; this file explains it. The two must always list the same variables.

`VITE_DEXIE_CLOUD_URL` configures sync in the browser. Every other variable is read only on the server by the AI review functions (M6, v1.10.0), except `AI_DEV_MOCK`, which only the local dev server reads. Missing M6 variables never break `yarn dev`, `yarn test`, `yarn lint` or `yarn build`: AI review then reads as not available and the rest of the app works as before. How the feature works: `AI_REVIEW.md`.

## Inventory

| Variable | Public / private | Required | Milestone | Vercel class | Purpose |
|---|---|---|---|---|---|
| `VITE_DEXIE_CLOUD_URL` | Public (ships in the browser bundle) | Optional. Unset = fully local, no sync | In use today | Config | Dexie Cloud database URL printed by `npx dexie-cloud create`. Turns sync on |
| `DEXIE_CLOUD_URL` | Private (server only) | Required for AI review | In use (M6) | Config | Database the AI endpoint validates access tokens against (`GET <url>/token/validate`). The same database as `VITE_DEXIE_CLOUD_URL`. Must be `https`, without credentials, query or fragment |
| `OPENAI_API_KEY` | Private (server only) | Required for AI review | In use (M6) | **Secret** | OpenAI credential for `POST /api/ai/review`. Dedicated OpenAI project with a hard spend limit. Also keys the signature of the review state (see below) |
| `OPENAI_MODEL_QUICK` | Private | Required for AI review | In use (M6) | Config | Model for the quick review. The client cannot choose models |
| `OPENAI_MODEL_DEEP` | Private | Optional | In use (M6) | Config | Model for the deep review. Unset = the deep tier is not offered |
| `LGS_AI_ALLOWED_USERS` | Private | Required for AI review | In use (M6) | Config | Comma separated allowlist of the `sub` claim of Dexie Cloud tokens allowed to call the AI endpoint (trimmed, A to Z lowercased). Empty = nobody |
| `AI_REVIEW_ENABLED` | Private | Optional, default `false` | In use (M6) | Config | Master switch. AI is off unless this is exactly `true` |
| `AI_MAX_INPUT_BYTES` | Private | Optional | In use (M6) | Config | Budget for the game plus every tool result of one review (bytes) |
| `AI_MAX_OUTPUT_TOKENS_QUICK` | Private | Optional | In use (M6) | Config | `max_output_tokens` for quick reviews |
| `AI_MAX_OUTPUT_TOKENS_DEEP` | Private | Optional | In use (M6) | Config | `max_output_tokens` for deep reviews |
| `AI_REQUEST_TIMEOUT_MS` | Private | Optional | In use (M6) | Config | Timeout for one upstream OpenAI call |
| `AI_DEV_MOCK` | Development only, not a secret | Optional | In use (M6) | **Never set on Vercel** | `true` makes `yarn dev` serve `/api/ai/review` and `/api/ai/status` from a scripted mock (no OpenAI, no Dexie Cloud). Set it in the shell (`AI_DEV_MOCK=true yarn dev`): the dev server reads `process.env`, so a value in `.env.local` does nothing. Any other value, `vite build` and every deployment ignore it |

### AI review: defaults and clamps

Read by `server/ai/env.ts`. A value that is not a whole number falls back to the default; the result is then clamped to the range. The feature counts as configured only when `OPENAI_API_KEY`, `OPENAI_MODEL_QUICK`, a valid `DEXIE_CLOUD_URL` and a non-empty `LGS_AI_ALLOWED_USERS` are all present; the status endpoint never says which one is missing.

| Variable | Default | Accepted range |
|---|---|---|
| `AI_MAX_INPUT_BYTES` | 300,000 | 10,000 to 800,000 (above that the review state would outgrow its 3,000,000 byte cap) |
| `AI_MAX_OUTPUT_TOKENS_QUICK` | 12,000 | 1,000 to 64,000 |
| `AI_MAX_OUTPUT_TOKENS_DEEP` | 30,000 | 1,000 to 64,000 |
| `AI_REQUEST_TIMEOUT_MS` | 90,000 | 5,000 to 120,000 |

Leave the four unset unless there is a reason: the defaults are the tested values.

### AI review: functions

- Two Vercel Node functions, `api/ai/review.ts` (`POST /api/ai/review`) and `api/ai/status.ts` (`GET /api/ai/status`). They are separate functions, so each has its own instances, its own in-memory concurrency limiter and its own rate limit for token checks.
- `vercel.json` gives both `"maxDuration": 300` (the Hobby maximum) and `"includeFiles": "public/cards/**"` (the card knowledge artifact). The review handler plans each model turn inside that 300 s budget; the client gives up on one round after 280 s.
- **`OPENAI_API_KEY` also keys the review state.** Between rounds the client carries a signed state whose signature key is derived from `OPENAI_API_KEY`. Rotating the key therefore only interrupts the reviews in flight at that moment (they fail with `state_invalid` and can be started again); there is no separate secret to manage.
- The OpenAI key, the models and the allowlist never reach the browser: the status endpoint returns only the model names, the enabled and configured flags, the caller's access and the limits.

No new variable is needed for Meta Intelligence (M3, v1.7.0). Limitless Play stays keyless, and there is no Limitless serverless proxy in M1, M2 or M3:

- Tournament data (`/tournaments`, details, standings, pairings) is fetched **directly from the browser** at `https://play.limitlesstcg.com/api`, with only an `Accept` header. It never goes through the Vercel rewrite or the dev proxy, so the request budget is per browser, not shared across users behind Vercel egress (see `LIMITLESS_INTEGRATION.md`).
- The existing proxy (`/api/limitless` in `vite.config.ts` and the `vercel.json` rewrite) stays only for the **keyed `/games/PTCG/decks` archetype sync**, whose access key is entered in Settings, never in an environment variable.
- Manual official imports are local files; they need no configuration.

No new variable is needed for card knowledge (M5a, v1.9.0). TCGdex is keyless, and `.env.example` is unchanged:

- The card knowledge builder (`yarn cards:build`, `yarn cards:probe`) runs only on a maintainer machine, with Node 22.18 or later (the scripts run with `node file.ts`). It is never part of `yarn build`, `yarn test` or a Vercel deployment, and it sends only `Accept` and a generic `User-Agent`.
- The artifact `public/cards/card-knowledge.v1.json` is served as a static file once committed; it is absent until the first real build. M6 reads the same file from disk in its function, and `vercel.json` already has `"api/**/*.ts": { "includeFiles": "public/cards/**", "maxDuration": 300 }` (added by the AI milestone), so the artifact is configured to ship with the functions. Still to confirm on a Preview deployment: that the function finds the artifact once it exists (not verified, and the folder is absent until the first real build).
- Until the first real build is committed the file is absent, and a missing file on Vercel answers 200 with HTML (the SPA rewrite), which the client loader reports as a format error. See `CARD_KNOWLEDGE.md`.

## Public vs. server-only rules

- Only `VITE_`-prefixed variables are exposed to the browser (`import.meta.env`). They end up in the bundle and are readable by anyone: **never put a credential, token or key in a `VITE_` variable.**
- Server-only values are read through `process.env` inside Vercel Functions (`/api/*`) and nowhere else. They must never be imported by anything under `src/`.
- A `VITE_` name is never reused for a private value (no `VITE_OPENAI_API_KEY`, ever).
- `.env.example` holds names only. Never put real values in it.

## Known legacy exception

`src/services/pokewallet.ts` still reads `import.meta.env.VITE_POKEWALLET_API_KEY` as a fallback before the key saved in Settings (localStorage). This is not part of the contract and violates the `VITE_` rule above: a value set there ships in the browser bundle. **Do not set it in any environment.** Enter the PokeWallet key in Settings instead. Removing the fallback is tracked as a follow-up outside M1.

## Where the OpenAI key must never live

Settings UI (there is no browser form for it), `localStorage`, IndexedDB, Zustand state, Dexie Cloud (synced data), client bundles, logs, source code, any `VITE_*` variable, build artifacts. It exists only as a Vercel Secret and, if needed for local function testing, in an untracked `.env.local`.

## Local setup

1. Copy the template: `cp .env.example .env.local`
2. Fill in only what you need. For normal work, nothing is required: leave everything empty for a fully local app.
3. To test sync, set `VITE_DEXIE_CLOUD_URL` to the URL of the **development** Dexie Cloud database (never production). See `docs/sync-verification.md`.
4. Restart `yarn dev` after any change (Vite reads env files at startup).

`.env.local` is ignored by git (`*.local` in `.gitignore`). So are `.env`, `.env.*` (except `.env.example`), `dexie-cloud.json` and `dexie-cloud.key`, `data/` and `.vercel`. Verify with `git status` before every commit. Package manager for this project is Yarn 1 (`yarn.lock`).

## Vercel setup

Done by hand in the Vercel Dashboard (Project, Settings, Environment Variables). Nothing here is automated or committed.

1. Add each variable you need and tick only the environments it belongs to (Production, Preview, Development).
2. Use different values per environment where the table below says so.
3. Add `OPENAI_API_KEY` as a **Secret** (sensitive variable): write-only after saving, never shown again. Everything else marked Config can be a plain variable.
4. `VITE_DEXIE_CLOUD_URL` is read at **build time** and inlined into the bundle, so it takes effect only on a new build.
5. After any change, **redeploy**. Existing deployments keep the values they were built or started with.

## Development / Preview / Production

| | Development | Preview | Production |
|---|---|---|---|
| Where values live | `.env.local` | Vercel Dashboard, Preview scope | Vercel Dashboard, Production scope |
| Dexie Cloud | Dedicated development database | Development database by default | Personal production database |
| OpenAI | Off. Tests never call OpenAI | Off unless validating, then its own key and project | Dedicated OpenAI project, hard spend limit |
| `AI_REVIEW_ENABLED` | `false` | `false` unless validating | `true` only once validated |
| `LGS_AI_ALLOWED_USERS` | Empty | Test users only | Allowlist |

Rules:

- **Production secrets are never reused in Preview or Development.** Each environment has its own credentials.
- Preview deployments must not point at the production Dexie Cloud database, so a pull request build cannot write to real data.
- No schema rollout to the production cloud database until the procedure passed on the development instance and a full export backup exists (see `docs/sync-verification.md`).

## Credential rotation

1. Create the new credential (new OpenAI key in the dedicated project, or new Dexie Cloud keys).
2. Replace the value in the Vercel Dashboard for the right environment only.
3. Redeploy that environment.
4. Verify the feature works, then revoke the old credential at the provider.
5. If a credential may have leaked (committed, logged, pasted anywhere), revoke it first, then rotate. Rewriting git history does not make a leaked key safe.

## Local AI review without credentials (M6)

`AI_DEV_MOCK=true yarn dev` mounts both AI endpoints in the Vite dev server with a scripted provider and a fixed mock token: no key, no network, no Dexie Cloud account. Settings then shows "AI review is available" with "Quick: dev-mock-quick · Deep: dev-mock-deep" under it. The flag must be set in the shell as written: `vite.config.ts` reads `process.env`, and Vite does not load `.env*` files into it. The browser sends the fixed `Authorization: Bearer dev-mock-token` by itself; a call by hand needs that header. Dev-mock reviews are real rows that sync to the database the dev server is signed in to, so never combine `AI_DEV_MOCK=true` with the production `VITE_DEXIE_CLOUD_URL`. The other preconditions (username, consent, a linked deck version without `Tester's Plan`) are in `AI_REVIEW.md`, "Local development". The plugin runs only for `vite` (serve) in development mode, only with the exact value `true`, and never when `VERCEL`, `VERCEL_ENV` or `NODE_ENV=production` is set; `vite build` never loads it. `AI_DEV_MOCK` is not a secret and is **never set on Vercel**.

## Local functions with `vercel dev` (M6)

The Vercel Functions in `/api` can also run locally with `vercel dev`. Dependencies are installed with **Yarn 1** (`yarn install`), matching `vercel.json` (`installCommand: yarn install`). Put server values in `.env.local` (or pull them with `vercel env pull`, which writes an ignored file). Use development-only keys and keep `AI_REVIEW_ENABLED=false` unless you are deliberately testing the endpoint.

## Variable changes require a redeploy

Vercel does not hot-apply variable edits. Change the value, then redeploy (Dashboard, Deployments, Redeploy, or push a commit). For `VITE_` variables a rebuild is required; reusing a cached build can keep the old value, so redeploy without the build cache if in doubt.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Sync never activates, no sign-in option in Settings | `VITE_DEXIE_CLOUD_URL` unset, empty, or set after the build | Set it for the right environment and redeploy. Locally, restart `yarn dev` |
| Sync works locally but not on a Vercel deployment | Variable missing in that environment's scope (Preview vs. Production) | Add it to the correct scope and redeploy |
| Sync talks to the wrong database | Preview or local build uses the production URL | Use the development URL outside production |
| Value change has no effect | Not redeployed, or `yarn dev` not restarted | Redeploy or restart |
| AI review says "not available" (M6) | `AI_REVIEW_ENABLED` is not exactly `true`, or the status endpoint did not answer JSON. Locally: `yarn dev` without `AI_DEV_MOCK=true` serves no endpoint | Set the variable in the right scope and redeploy; locally use `AI_DEV_MOCK=true yarn dev` |
| AI shows "Not configured" (M6) | `OPENAI_API_KEY`, `OPENAI_MODEL_QUICK`, an `https` `DEXIE_CLOUD_URL` or a non-empty `LGS_AI_ALLOWED_USERS` is missing in that environment | Set the missing variables in the right scope and redeploy |
| AI shows "Sign-in verification pending" (M6) | `DATABASE_CLAIM_VERIFIED` is `false` in `server/ai/auth.ts`: every real review is refused (`not_configured`) until the owner's database binding check passes (`AI_REVIEW.md`, checklist step 7). Only the dev mock runs | Run the check; a developer then flips the constant in a commit |
| AI rejects a signed-in user (M6) | The token's `sub` is not in `LGS_AI_ALLOWED_USERS` (the allowlist holds the `sub`, which may differ from `userId`), or `DEXIE_CLOUD_URL` does not match the database the user signed in to | Fix the allowlist or URL and redeploy |
| `/api/ai/status` returns HTML (M6) | The function did not deploy or failed to start (for example a module resolution error); the SPA rewrite excludes `/api/`, so a working function never answers HTML | Read the Vercel function log for `api/ai/status.ts`; see `AI_REVIEW.md` checklist step 4 |
| Review fails with `not_anonymized` (M6) | The server found a player name, an actor token or an e-mail address in what the device sent. Nothing reached OpenAI | Check that the PTCG Live name in Settings matches the log; report the game if it persists |
| Review fails with `spend_limit` (M6) | The OpenAI project's hard spend limit was reached, or its credit balance is empty (the same code covers both) | Check the project's limit and balance in the OpenAI dashboard; raise the limit only if intended |
| Review fails with `state_expired` (M6) | The review took more than 15 minutes in total: the signed state lives 15 minutes from the start of the review, whatever the time between rounds | Start the review again |
| `yarn build` fails over missing env | Should not happen: no variable is required to build | Report it as a bug |
| Key found in bundle or logs | A secret was put in a `VITE_` variable (for example `VITE_POKEWALLET_API_KEY`, see Known legacy exception) or logged | Revoke and rotate immediately, then remove the cause |
