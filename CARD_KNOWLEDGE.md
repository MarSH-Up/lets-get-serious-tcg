# Card knowledge (M5a)

Status of this document: written without network access. Everything here comes from the plan, the code and its tests. Nothing in it was observed against the live TCGdex API, and no real artifact has been built yet. Every statement that depends on the live API is listed in "Pending verification by the owner" and nowhere else is it presented as fact.

## Purpose

Give Let's Get Serious verified, versioned card knowledge: full gameplay text keyed by `setCode|number`, reprint equivalence, and honest gaps. A maintainer-run script builds one committed JSON artifact from TCGdex. A pure library in `src/cards/` (no DOM, no Dexie, no Node APIs) validates it and answers lookups by key, by name (with an `ambiguous` flag), reprints and decklist coverage. The same library is meant to be loaded by the AI review function (M6, server) and by deck intelligence (M5b, client). The only UI today is the read-only "Card data" section in Settings.

The public contract (types and functions) is exported from `src/cards/index.ts`. `src/cards/load.ts` (client fetch) is deliberately not in that barrel.

## Source decision

Primary source: TCGdex. The Pokemon TCG API is not used, not even to fill gaps. Gaps are surfaced as limitations instead.

The table below records what the planner read on 2026-11-29, in the past tense. It is a planning note: none of it was re-verified in Task 8, and the Task 2 probe has not been run.

| Question | TCGdex (chosen) | Pokemon TCG API (not used) |
|---|---|---|
| Licence | Read as: MIT: "The Database is licensed under the MIT License" (repository README; GitHub licence `MIT`, `Copyright (c) 2021 TCGdex`). Disclaimer: not affiliated with Nintendo or The Pokemon Company. https://github.com/tcgdex/cards-database | The data repository has no licence (GitHub API `license: null`, README states none); the API docs state no terms. https://github.com/PokemonTCG/pokemon-tcg-data |
| Status | Read as active (repository last pushed 2026-11-24, per the plan) | Read as deprecated: "scheduled to be taken offline on March 1, 2027"; new account registrations closed; migration to a paid service. https://docs.pokemontcg.io/ |
| API key | The FAQ said: "The TCGdex API is free to use and requires no API key." https://tcgdex.dev/faq | Optional; 1,000 requests/day and 30/min without a key. https://docs.pokemontcg.io/getting-started/rate-limits |
| Rate limits | The FAQ said: "There are no published hard rate limits, but please be considerate ... cache responses locally" (FAQ) | As above |
| Bulk access | No documented dump was found. The practical path is REST: `GET /v2/en/series/{id}`, then `GET /v2/en/sets/{id}`, then `GET /v2/en/cards/{id}` per card | Per-set JSON in the data repository |

Reasoning: the spec requires a current, permitted source with documented terms. TCGdex is the only candidate with an explicit licence that allows redistribution (MIT, notice kept in the artifact) and it is maintained. The Pokemon TCG data may be more complete on the newest set, but it has no licence, its API goes offline on 2027-03-01 and new keys cannot be obtained, so copying from it would be neither permitted nor durable. The gaps that follow from that choice are recorded as limitations; re-running the builder after TCGdex catches up closes the data ones.

The planning notes of 2026-11-29 (the plan's "Source decision" table, a read-only look at the live API made by the planner) also recorded: no `ratelimit` headers, `access-control-allow-origin: *`, the newest sets listed under series `me`, and that cards of the newest set had no `regulationMark`. Those notes were not re-verified by the Task 2 probe (see "Pending verification by the owner").

## Licence and attribution

The artifact carries the MIT notice in `source.licenseNotice` and a disclaimer in `source.disclaimer` (defined in `src/cards/build/assemble.ts`, `TCGDEX_SOURCE`); the Settings section shows the source name and the licence. The text the code embeds, verbatim:

Disclaimer (`source.disclaimer`):

> Card names and text are the property of The Pokémon Company, Nintendo, Creatures Inc. and GAME FREAK inc. TCGdex is not affiliated with Nintendo or The Pokémon Company, and the MIT licence covers only the TCGdex compilation. This file is a personal, non-commercial copy.

Notice (`source.licenseNotice`):

```
MIT License

Copyright (c) 2021 TCGdex

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

The MIT text above was typed from the plan's note, not copied from the repository, so it is pending a comparison with the repository's LICENSE file (pending item 17).

Card text and names remain the property of The Pokemon Company. TCGdex's MIT licence covers TCGdex's own compilation, not the underlying card text. Let's Get Serious is a personal, non-commercial app. The artifact is served publicly by the deployment as a static file, in the same way `public/card-lookup.json` already is. This is a record of the situation, not legal advice. Whether the artifact may be publicly reachable is an owner decision to make before the first commit: see step 3 of the owner checklist.

No images are stored. No API key or personal identifier is sent: requests carry only `Accept: application/json` and `User-Agent: lgs-card-builder`.

## What the artifact contains

File: `public/cards/card-knowledge.v1.json`, committed to git. It is not built on Vercel: `yarn build` never calls TCGdex, so a failed or partial fetch can never change what production knows.

Top level fields: `format` (`lgs-card-knowledge`), `schemaVersion` (`1`), `dataVersion`, `generatedAt`, `source`, `scope`, `sets`, `cards`, `limitations`.

- `scope`: TCGdex series `sv` and `me`, excluding set `mfb`.
- `sets`: one row per set (`code`, `sourceId`, `name`, `series`, `releaseDate`, `total`). `code` is the set's official abbreviation (the PTCG Live set code).
- `cards`: one record per print, sorted by key, one record per line so a rebuild diff shows exactly which prints changed. Fields: `key`, `setCode`, `number`, `name`, `supertype`, `subtypes`, `stage`, `evolvesFrom`, `hp`, `types`, `attacks`, `abilities`, `rulesText`, `weaknesses`, `resistances`, `retreatCost`, `regulationMark`, `legality {standard, expanded}`, `rarity`, `rulesId`, `gaps`, and provenance (`source`, `sourceId`, `sourceSetId`, `sourceUpdatedAt`, `retrievedAt`).
- `limitations`: `key_collision`, `source_failure` and the permanent `field_not_in_source` entry for rule-box text.
- Output is deterministic: the same cache produces the same bytes. `dataVersion` is a hash of the content and does not include `retrievedAt`, so it changes exactly when content changes (M6 relies on this for idempotency).
- The builder refuses to write above `MAX_ARTIFACT_BYTES = 8,000,000` bytes.

Format and versioning: `schemaVersion` 1 and the file name `.v1.json` move together. A breaking shape change means a new file name and `schemaVersion`, never an in-place change. `parseCardKnowledge` validates the artifact with a strict Zod schema; anything else (including an HTML page returned by the SPA rewrite for a missing file) is a `CardKnowledgeFormatError`.

### Key and name rules

- Key = `SETCODE|number`, built from two separate arguments (`cardKey(setCode, number)`, `lookupByKey(index, setCode, number)`): the set code is trimmed and upper-cased; the number is trimmed, leading zeros are removed from all-digit numbers (`076` becomes `76`) and other numbers are upper-cased (`B`, `MUSEUM`). So set `SSP` with number `076` and set `ssp` with number `76` both give the key `SSP|76`. The functions do not parse a single string such as `SSP 076` or `SSP|76`; a caller splits the decklist line first.
- Names are compared normalized: accents folded, apostrophes unified, case and spacing folded, and "Basic Psychic Energy" equals "Psychic Energy".
- Name-only lookups never pick a first candidate: if prints of one name have different rules, the result is `ambiguous` and lists every variant.

### Reprint equivalence

Two prints are reprints when their normalized name and `rulesId` are equal. `rulesId` is a 64-bit FNV-1a hash of a signature of the printed gameplay fields (name, supertype, subtypes, stage, evolves-from, HP, types, abilities, attacks with costs and damage, rules text, weaknesses, resistances, retreat cost). Rarity, regulation mark, legality, set and number are not part of it. Including HP, costs and damage can only split prints into more variants, never merge two cards that play differently.

### Legality rules

- Standard: a card without a regulation mark gets `regulationMark: null`, `legality.standard: 'unknown'` and gaps `regulationMark` and `legality`. It is never reported as `not_legal` for Standard because of a missing mark; Standard `not_legal` survives only for a marked card.
- Expanded: the source flag is passed through as is (`legal` or `not_legal`, `unknown` only when the source omits it). An unmarked card can therefore be `not_legal` in Expanded with no gap.
- Basic Energy is always `legal` in Standard and Expanded by game rule, whatever the source flag or mark. This is an explicit exemption, tested, to avoid marking every deck incomplete. It depends on detecting basic Energy (supertype Energy with energy type `Normal`), which is pending the probe.

## Known gaps and limitations

- **Regulation marks on the newest set.** The planning notes recorded that cards of the newest set (`me06`, code `DLR`) had no `regulationMark` and a stale `legal.standard: false` in TCGdex. Such records are surfaced as gaps with unknown Standard legality. The fix is to re-run `--refresh me06` once TCGdex has the marks (see the check below). The same will happen for each future set at its release.
- **Rule-box text.** TCGdex does not provide rule-box text (Pokemon ex, Mega Evolution ex, Tera, ACE SPEC rules). `rulesText` holds only the card's effect text; nothing is derived or synthesized. This is a permanent `field_not_in_source` limitation, shown in Settings and available to M6.
- **Shared set code `30C`.** Per the planning notes, TCGdex sets `30th` and `30th-c` both carry abbreviation `30C`. Whether their numbers overlap was not observed (the overlap is only modelled in a test fixture); pending items 4, 10 and 11. Any key present more than once becomes a `key_collision` limitation (the builder does this for any duplicate key, including two records in one set), and lookups for it return `collision` with every candidate, never one of them. How Limitless Play and PTCG Live write Classic Collection cards in decklists is not established here. A variant that exists only on a collision key is hidden from name lookups.
- **Basic Energy legality is by rule**, not by source data (see above).
- **Unknown sets and cards.** A decklist line from a set newer than the artifact is reported as `unknown_set`, counted in the denominator and not dropped. A card missing from a known set is `unknown_card`. Nothing is fuzzy-matched.
- **Set-level `legal.standard` is ignored** (reported unreliable in the plan's notes).
- **Scope** is series `sv` and `me` only, without `mfb`. Older cards are not covered.
- Per-record gaps tracked: `regulationMark`, `legality`, `text`, `hp`, `retreat`.
- A card whose record is not found in a loaded set is recorded as a `source_failure` limitation and the artifact is still written (up to 10 per run, then the builder refuses unless `--accept-failures`). Invalid records and failed sets are different: the builder refuses to write them unless `--accept-failures` is passed, and when accepted they appear as `source_failure` limitations, in the Settings section as one line with the count.

## Build and refresh (owner, needs network)

Only the repository owner runs these, on a machine with internet. They are never part of `yarn build`, tests or Vercel. The scripts run with `node file.ts` (native type stripping, no extra dependency).

The builder is polite by construction: request starts at least 250 ms apart by default (`--delay-ms`), at most 2 in flight, a hard cap of 8,000 requests per run, exactly two request headers, retries of HTTP 429, 5xx and network errors (up to 3 attempts, waiting the larger of `Retry-After`, capped at 60 s, and the backoff of 2 then 4 times the spacing). It stops the whole run when a 429 survives the retries, and also after 5 paths in a row that failed after their retries (TCGdex looks down); the cache keeps everything fetched so far and a rerun resumes. 404 is never cached. It prints a `progress:` line every 100 network requests. Raw responses are cached under the gitignored `data/tcgdex-cache/en`, so a cache-only rerun makes only the two series requests.

### Owner checklist (one ordered list)

1. **Node version.** `node --version` must be 22.18 or later (native type stripping). The owner's machine has Node 24; only Node 24.5 was used to check the scripts, with stubbed fetch.
2. **Compare the embedded MIT notice** (`MIT_LICENSE_NOTICE` in `src/cards/build/assemble.ts`, typed from the plan's note) with the LICENSE file of https://github.com/tcgdex/cards-database: copyright line, no extra terms. Fix the constant if they differ (pending item 17).
3. **Decide whether the artifact may be publicly reachable, BEFORE the first commit of the artifact.** Plain facts:
   - Anyone with the URL can download the gameplay text (names, attacks, abilities, effect text) of about five thousand cards, with no sign-in, exactly as `public/card-lookup.json` is served today.
   - Card text belongs to The Pokemon Company; TCGdex's MIT licence covers its compilation. This is a record, not legal advice.
   - Once the file is committed it stays in git history for good. Deciding afterwards means rewriting history.
   - Choosing "keep public" needs no change. Choosing "not public" changes three things together: the path the client loads (`CARD_KNOWLEDGE_URL` in `src/cards/load.ts`, and the Settings section stops working unless an authenticated route serves it), the server's read path (`CARD_KNOWLEDGE_FILE` in `src/cards/schema.ts`, used by the AI review function), and the `includeFiles` entry in `vercel.json`. Decide before more code depends on the current path.
4. **Probe** (recommended; about 120 requests at most, sequential, 250 ms apart, stops on HTTP 429): `yarn cards:probe`. Answer the pending items it covers (table below).
5. **Smoke build** (about 140 requests, under a minute; writes nowhere near the committed artifact): `node scripts/cards/build-card-knowledge.ts --limit 3 --out data/card-knowledge.smoke.json`. Expect exit 0. If it exits 1, read the failure summary (step 7) before anything else.
6. **Full build** (about 5,340 requests: two series, the sets, one request per card; starts at least 250 ms apart, so at least about 22 minutes, expect roughly 23 to 28 minutes): `yarn cards:build`. If TCGdex answers 429, rerun with a larger spacing, for example `yarn cards:build --delay-ms 1000`; the cache resumes the run.
7. **Review the failure summary.** After the counts the builder prints `failure <reason>: n` per reason, one `set failed: <set id> (<reason>) <field path>: <issue>` line per failed or missing set, and up to 10 `invalid records` with their source id and the first schema issue path (field paths only, never response bodies). The builder REFUSES to write (exit 1, previous file untouched) when no card was mapped, when any set failed (wrong shape, 404, no usable set code, or a set that the previous artifact had but the series no longer lists), when any card is `invalid`, when a loaded set lists cards but none of them mapped (printed as `set failed: <id> (no_cards_mapped)`), or when more than 10 cards (`MAX_NOT_FOUND_CARDS`) were `not_found` in the run (a burst of 404s looks like a service or CDN fault, not real gaps). Up to 10 `not_found` cards, and any single one in a loaded set, are recorded limitations and still write. If a series list has an unexpected shape the error names the first field path. If a refusal is a mismatch with the real API, fix `src/cards/build/tcgdexSchemas.ts` or the mapping and rerun (the cache makes it fast). If the failures are understood and acceptable (for example a real TCGdex 404 or a promo set without a set code), rerun with `--accept-failures`: it writes, and prints `failuresAccepted: n`. Even then the builder never writes an artifact with zero cards, one that does not load (it re-parses the text with `parseCardKnowledgeText` first), or while transient HTTP errors remain.
8. **Commit the artifact with its test.** Review the diff of `public/cards/card-knowledge.v1.json` (one record per line), add `src/cards/artifact.test.ts` (Task 7's planned checks on the real file; it does not exist yet), replace the illustrative TCGdex fixtures in `src/cards/__fixtures__/tcgdex/` with trimmed real records (pending item 7), run `yarn test`, then commit.
9. **Fill in the numbers** section below.
10. **Preview deployment check.** Confirm the AI review function finds and parses the artifact (pending item 15), and check the absent-artifact state on production before the artifact ships (pending item 16).
11. **Chrome check** of the Settings "Card data" section: mobile 390 px first, then desktop; airplane mode shows the error and Try again; the Network tab shows one request to `/cards/card-knowledge.v1.json` only after the tap; if source failures were accepted, the section shows the "could not be read from the source" line.

### Refresh after a release

`yarn cards:build --refresh me06`, `yarn cards:build --refresh me05,me06`, or `yarn cards:build --refresh-all`. Series lists are always refreshed. A set that the previous artifact (the file at `--out`) had and the series no longer lists is reported as missing and blocks the write like any set failure (if the file at `--out` exists but does not parse, one line says the check was skipped); the comparison is with the previous artifact, not a limitation recorded in the file.

Flags: `--refresh <setId[,setId...]>` (repeatable), `--refresh-all`, `--limit <n>` (cards per set; never writes the committed artifact path, only `--out` elsewhere), `--out <path>`, `--delay-ms <n>` (non-negative integer), `--accept-failures` (write despite permanent failures, see step 7).

Exit codes and refusals:

| Result | Meaning | What to do |
|---|---|---|
| Exit 0, `wrote <path>` | Artifact written atomically (temporary file, then rename) | Review the diff |
| Exit 0, "--limit was set, so the committed artifact path was not written" | Partial build guard | Use `--out` for partial builds |
| Exit 1, "HTTP 429 ... Stopping the run" | Rate limited after retries; the client stops and every later call fails | Rerun with a larger `--delay-ms`; the cache resumes |
| Exit 1, "N requests in a row failed after their retries" | TCGdex looks unavailable; the run stopped early | Rerun later; the cache resumes |
| Exit 1, "Request cap of 8000 network requests reached" | The run stops before the 8,001st attempt (retries count) | Investigate before rerunning; cached responses are kept |
| Exit 1, "No card was mapped" | Nothing usable; never overridable | Read the failure summary; fix the schema or mapping |
| Exit 1, "N request(s) still failed with a transient HTTP error" | Transient failures remain; production never gets a partial artifact | Rerun the same command; the cache resumes |
| Exit 1, "N permanent problem(s) (failed or missing sets, invalid records, too many cards not found)" | A set failed, is missing or mapped no cards, a card is invalid, or more than 10 cards were not found (the line "N cards were not found, more than 10" appears first); previous file untouched | Fix the cause (or wait out a TCGdex fault, then rerun; the cache resumes) or `--accept-failures` if understood |
| Exit 1, "The built artifact does not load" | The serialized text failed `parseCardKnowledgeText`; never overridable | Report the printed message; usually a mapping gap |
| Exit 1, artifact exceeds 8,000,000 bytes | Size guard, nothing written | Narrow `CARD_SCOPE`: it has no release-date filter, only `series` and `excludedSets`, so narrowing means adding set ids (for example every set before `sv05`) to `excludedSets`; record the change here |
| Exit 1, series fetch failed or unexpected series shape | Nothing was built | Check connectivity, rerun |
| Exit 1, bad arguments | Unknown flag or invalid value | Fix the command |
| Exit 1, any other error (write error, unsafe cache path, unexpected exception) | The builder prints the message (or "Build failed.") and nothing is written | Read the message; a cache path with `..` or odd characters is refused on purpose |

A failed `--refresh` request (after its retries) falls back to the cached copy and is counted in the summary as `servedFromCacheAfterFailedRefresh`; the write still happens with the older data for that path, so check that counter after a refresh. Transient HTTP errors that were not served from the cache (a path with no cached copy) block the write. A garbage 200 body is cached until `--refresh` names its set, which is useful after a schema fix (the cache is re-parsed) but means a bad body needs `--refresh <set>` to be fetched again. Known minor limits of the builder, left as is: `--delay-ms 0` disables pacing; a permanent non-404 4xx on one record blocks every write; killing the process hard can leave a `.tmp` file in `public/cards` (ignored by git); `--refresh 30th` also refreshes `30th-c` (prefix match, only extra requests).

## Numbers to fill in after the first real build

Not observed yet. After the first real full build, record here: number of sets, number of cards, number of records with gaps and which sets they belong to, number of `key_collision` and `source_failure` entries, artifact size in bytes (and gzip size if known), the `dataVersion` and `generatedAt`, the real request count, cache hits, wall-clock duration, and any rate-limit behaviour seen (status codes, headers). The plan's size estimate of 3 to 5 MB and the request estimate above are estimates, not measurements.

## Pending verification by the owner

The builder was written and tested against hand-made fixtures shaped from the plan, not against real TCGdex responses. Run the probe and the smoke build, then confirm each item. If an item is false, the place to change is given.

| # | Assumption | Check | Where to fix if false |
|---|---|---|---|
| 1 | Card fields and types: `category` is one of `Pokemon`, `Trainer`, `Energy`; `hp` and `retreat` are numbers; attack `damage` is a number or string; `abilities[].effect` is always a string; weaknesses are `{type, value}` with `value` a string such as `x2`; absent fields are omitted, not `null` (a `null` would fail parsing and become an `invalid` source failure) | Smoke run: `failures` should be 0; any `invalid` means a shape mismatch, and the failure summary names the source id and field path. Compare against `GET https://api.tcgdex.net/v2/en/cards/<id>` for one Pokemon, one Trainer, one Energy | `src/cards/build/tcgdexSchemas.ts` |
| 2 | `suffix` carries `ex` (lowercase) for Pokemon ex and is used as a subtype; `trainerType` (`Supporter`) and `energyType` (`Special`, `Normal`) are copied verbatim; basic Energy has `energyType` `Normal` (the basic Energy legal-by-rule exemption relies on it) | Inspect a Pokemon ex, a Supporter, a basic Energy and a special Energy in the smoke output; check a basic Energy shows `legal`/`legal` and no gaps | `src/cards/build/mapTcgdex.ts`, `tcgdexSchemas.ts` |
| 3 | Set shape: `abbreviation.official`, `releaseDate` as `YYYY-MM-DD`, `serie.name`, `cardCount.total`, `cards[]` with `id` and `localId` (only the fields the builder reads are required); the stricter checks (full date, integer `hp`, non-negative counts) hold for real data | Smoke run summary and `failures`; spot-check `GET /v2/en/sets/<id>` | `src/cards/build/tcgdexSchemas.ts` |
| 4 | `localId` padding and letters (`001`, `B`, `Museum`) normalize as intended; `30th` and `30th-c` both resolve to `30C` with overlapping numbers | Look for `key_collision` entries for `30C|...` in the smoke or full output | `src/cards/keys.ts`, builder collision logic |
| 5 | A card with no regulation mark has `legal.standard: false` in the source; basic Energy (for example `mee-013`) has no mark and `legal.standard: true` | Compare a marked card, an unmarked card and a basic Energy in the output and in the live API | `src/cards/build/mapTcgdex.ts` (`detectGaps`, legality resolution) |
| 6 | `updated` is an ISO string and is passed through as `sourceUpdatedAt` | Check a few `sourceUpdatedAt` values | `src/cards/build/mapTcgdex.ts` |
| 7 | Fixture content (names, effect text, set names, card counts) is only illustrative | Replace the fixtures in `src/cards/__fixtures__/tcgdex/` with trimmed real records after the probe | fixtures and tests |
| 8 | Newest set (`me06`, code `DLR`) still lacks regulation marks in TCGdex, and `legal.standard` is false there | `GET https://api.tcgdex.net/v2/en/cards/me06-001`. If marks are present now, run `yarn cards:build --refresh me06` and confirm its gaps disappear; if not, keep the gap documented | Re-run only |
| 9 | Rate limits: no `ratelimit`, `retry-after` or `x-ratelimit-*` headers, no 429 at 250 ms spacing; median latency | Probe output (it prints status counts, rate-limit headers, median latency); watch the smoke and full run for 429 | `DEFAULT_DELAY_MS`, `DEFAULT_CONCURRENCY` in `scripts/cards/tcgdexClient.ts` (raise the delay, set concurrency to 1) |
| 10 | Series `sv` and `me` list the expected sets, `abbreviation.official` equals PTCG Live set codes for every set, and only `30C` is duplicated | Probe output: set ids, abbreviations, duplicated abbreviations | `CARD_SCOPE` in `scripts/cards/build-card-knowledge.ts`, set mapping |
| 11 | How Limitless Play and PTCG Live write Classic Collection cards (`30C` with the same numbers as `30th`, or something else) | Open a recent Limitless decklist containing a `30th Classic Collection` card and record the set code and number format used. If it uses `30C` with the same numbers as `30th`, the collision is real for decklists | Document the finding here; consider a disambiguation rule in a later milestone |
| 12 | Artifact size is near 3 to 5 MB and under the 8 MB guard | Size printed in the full build summary (`bytes`) | Narrow `CARD_SCOPE` by adding set ids to `excludedSets` and record it here |
| 13 | Real basic Energy records: if they carry a regulation mark or lack `legal`, gap results change (the tests expect no gaps for basic Energy) | Inspect basic Energy records in the full output | `src/cards/build/mapTcgdex.ts` |
| 14 | Pokemon ex `suffix` casing: if real data uses `EX`, subtype text would differ from the lowercase `ex` the tests assume | Inspect an ex record | `src/cards/build/mapTcgdex.ts` |
| 15 | M6 bundling: `vercel.json` already contains `"api/**/*.ts": { "includeFiles": "public/cards/**", "maxDuration": 300 }` (added by the AI milestone), so the artifact is configured to ship with the functions. Not verified: that Vercel accepts the glob while the folder is absent, that the Node runtime resolves relative `.ts` imports into `src/cards/`, and that the function finds the artifact once it exists | After the first real build, run `yarn vitest run server/ai/cardKnowledgeArtifact.test.ts`: until then it has only checked that the file is absent, and now it checks that the review function reads the artifact's own `dataVersion`. Then, on a Preview deployment, confirm the function finds and parses the artifact (`/api/ai/status` shows that `cardDataVersion`, not `none`) | the AI milestone's `vercel.json` entry |
| 16 | Production behaviour when the artifact is absent: `vercel.json` rewrites unknown paths to `index.html`, so a missing file answers 200 with HTML, which the loader turns into a format error | After deploying without the artifact, tap "Check card data" in Settings: the error state appears with "Card data is missing or unreadable on this build, or the connection failed.". After the artifact is committed, the same tap shows counts | Component copy in `src/components/cards/CardDataSection.tsx` |
| 17 | The embedded MIT notice (`source.licenseNotice`, typed from the plan's note) matches the repository's LICENSE | Checklist step 2: compare it with the LICENSE file of https://github.com/tcgdex/cards-database (copyright line, no extra terms) | `MIT_LICENSE_NOTICE` in `src/cards/build/assemble.ts` |
| 18 | Series stub shape: the schema requires only `sets[].id`; a mismatch aborts the whole build with exit 1 ("Series ... has an unexpected shape; nothing was built.") | The first smoke run: it should not abort at the series step | `TcgdexSeries` in `src/cards/build/tcgdexSchemas.ts` |
| 19 | Node version: `node scripts/cards/*.ts` needs Node 22.18 or later (native type stripping); only Node 24.5 was used to check it, with stubbed fetch | `node --version` on the machine that runs the commands | Upgrade Node |
| 20 | Unrelated, mention only: `src/data/cardSetMap.ts` (image URLs in the deck image view) lacks `CRI`, `PBL`, `DLR` and `30C` | None needed for card knowledge | Not part of M5a |

Also pending, all ordered in the owner checklist above: the Chrome check of the Settings section, the final numbers, and re-running `yarn test && yarn lint && yarn build` once the AI milestone has committed its in-progress changes (the full build was red at the time of Task 8 only because of that milestone's uncommitted type error).

Task status, for the record: the live probe (the Task 2 script `scripts/cards/probe-tcgdex.ts` is written and typechecked but has never been run) and the real artifact build (Task 7) both wait for the owner, because they need network access.

## Without the artifact

Until the first real build is committed, `public/cards/card-knowledge.v1.json` does not exist. The app behaves correctly: nothing loads the file except the Settings "Card data" section on tap, which then shows its error state ("Card data is missing or unreadable on this build, or the connection failed.") and offers Try again. Library code and tests use fictional fixtures (`Testmon`, `Probe Energy`, set codes `TST` and `TSU`), not the artifact.
