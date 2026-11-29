# M5a · Card Knowledge Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give LGS verified, versioned card knowledge (full gameplay text keyed by `setCode|number`, reprint equivalence, honest gaps) built by a script from TCGdex into one committed artifact that M6 (Vercel Node function) and M5b (client) load through the same pure lookup library.

**Architecture:** A maintainer-run Node script (`yarn cards:build`) pages the TCGdex REST API politely, caches raw responses under the gitignored `data/`, maps them into `CardRecord`s, computes a rules signature per print, detects gaps and key collisions, and writes `public/cards/card-knowledge.v1.json` deterministically (same cache, same bytes). A pure, framework-free library in `src/cards/` (relative imports only, no DOM, no Dexie, no Node APIs) validates the artifact with Zod and answers lookups by key, by name (with `ambiguous`), reprints and decklist coverage with typed limitations. The only UI is a read-only "Card data" section in Settings that loads on tap and shows version, source, licence, counts and gaps.

**Tech Stack:** TypeScript strict, Zod 4, Vitest 3.2 (node env; jsdom for the one component test), Node 24 native type stripping for the script (`node scripts/cards/build-card-knowledge.ts`), React 19 + Tailwind for the Settings section, Yarn 1.

**Spec:** `docs/superpowers/specs/2026-11-29-lgs-competitive-lab-architecture-design.md` (1, 2, 4 "Logs and card data", 5, 6.11, 6.12, 7 M5a and "Every milestone", 8, 9, 11 to 14). Requires M3 on the branch (`DecklistEntry` in `src/providers/types.ts`, fixtures in `src/providers/__fixtures__/`). Runs concurrently with M4 in the same working tree.

## Source decision

**Primary: TCGdex. Pokémon TCG API: not used, not even to fill gaps.** Gaps are surfaced as limitations instead.

| Question | TCGdex | Pokémon TCG API (pokemontcg.io) |
|---|---|---|
| Licence / terms | `tcgdex/cards-database`: "The Database is licensed under the MIT License" (README; GitHub licence `MIT`, `Copyright (c) 2021 TCGdex`). Disclaimer: not affiliated with Nintendo / The Pokémon Company. https://github.com/tcgdex/cards-database | Data repo `PokemonTCG/pokemon-tcg-data` has **no licence** (GitHub API `license: null`, README states none). API docs state no terms and no data licence. https://github.com/PokemonTCG/pokemon-tcg-data |
| Status | Active (repo pushed 2026-11-24) | **Deprecated.** "scheduled to be taken offline on March 1, 2027"; "New account registrations are no longer available"; migrate to Scrydex (paid). https://docs.pokemontcg.io/ |
| API key | "No. The TCGdex API is free to use and requires no API key." https://tcgdex.dev/faq | Optional; without key 1,000 requests/day, max 30/min; with key 20,000/day. https://docs.pokemontcg.io/getting-started/rate-limits |
| Rate limits | "There are no published hard rate limits, but please be considerate ... cache responses locally" (FAQ). Probe 2026-11-29: no `ratelimit` headers, `access-control-allow-origin: *` | As above |
| Bulk access | No documented dump. Repo holds per-card TypeScript files with `import` of a `.d.ts` (not loadable without a TS toolchain). GraphQL `set { cards { ... } }` returns only brief cards (probe: `Cannot return null for non-nullable field Card.category`). Practical path: REST `GET /v2/en/sets/{id}` (card list) then `GET /v2/en/cards/{id}` per card | Per-set JSON files in the repo (`cards/en/{setId}.json`), releases downloadable |
| Newest sets (probe 2026-11-29) | Series `me` lists `mee`, `me01` MEG, `mep`, `me02` PFL, `me02.5` ASC, `me03` POR, `me04` CRI (2026-05-22), `me05` PBL (2026-07-17), `30th-c` and `30th` (both `30C`, 2026-09-16), `me06` DLR (2026-11-06). **Gap:** DLR cards have no `regulationMark` and `legal.standard: false` (stale) | Up to DLR with regulation mark `J` and `rules` |
| Fields vs 6.11 | name, `category` (supertype), `stage`, `evolveFrom`, `hp`, `types`, `attacks {name, cost, damage, effect}`, `abilities {type, name, effect}`, `effect` (Trainer/Energy rules text), `trainerType`, `energyType`, `suffix`, `weaknesses`, `resistances`, `retreat`, `regulationMark`, `legal {standard, expanded}`, `rarity`, `updated`; set: `releaseDate`, `serie`, `abbreviation.official`. **Not provided:** rule-box text (Pokémon ex, Mega Evolution ex, Tera, ACE SPEC rules). Set-level `legal.standard` is `false` for every set (unreliable, ignored) | Full field set including `rules` |
| Identifiers | Card `me03-001`, `localId` zero padded (`001`), letters possible (`30th` `B`, `mep` `Museum`). Set `abbreviation.official` equals our PTCG Live codes for every SV and ME set checked (SVI, PAL, OBF, MEW, PAR, PAF, TEF, TWM, SFA, SCR, SSP, PRE, JTG, DRI, BLK, WHT, MEE, MEG, MEP, PFL, ASC, POR, CRI, PBL, DLR, SVE, SVP, 30C). Key = `abbreviation.official` + `localId` without leading zeros | `ptcgoCode` + unpadded `number` |

Reasoning: the spec requires a "current, permitted source" with documented terms. TCGdex is the only candidate with an explicit licence that allows redistribution (MIT, notice kept in the artifact) and it is maintained. The Pokémon TCG data is better on DLR today, but it has no licence, its API goes offline 2027-03-01 and new keys cannot be obtained, so copying from it would be neither permitted nor durable. The DLR gap and the missing rule-box text become recorded limitations, and re-running the builder after TCGdex catches up closes the first. Card text itself remains The Pokémon Company's; the MIT licence covers TCGdex's compilation. LGS is a personal, non-commercial app; CARD_KNOWLEDGE.md states this.

## Artifact: committed, not built on Vercel

Committed to git at `public/cards/card-knowledge.v1.json`:
- **Licence** allows redistribution with the MIT notice, which the artifact carries in `source.licenseNotice`.
- **Builds stay offline:** Vercel runs `yarn build` only; it never calls TCGdex. A first build is about 5,300 card requests (SV + ME series), which is too slow and too impolite to repeat on every deploy, and a failed or partial fetch must never change what production knows.
- **Size:** expected 3 to 5 MB (about 5,300 prints at 0.6 to 0.9 KB); the builder refuses to write above `MAX_ARTIFACT_BYTES = 8_000_000`. Served gzip-compressed by Vercel, fetched by the client only on demand.
- **Reviewable diffs:** deterministic output, records sorted by key, one record per line, so a rebuild diff shows exactly which prints changed.
- **M6 server** reads the same file from disk; M6 must add it to its function bundle (`vercel.json` `functions["api/**"].includeFiles`), which M6 owns.

## Global Constraints

- Yarn 1 only (`yarn.lock`); no new dependencies (Zod, React, Vitest are already present). `vitest` stays `~3.2.4`.
- TypeScript strict, no `any` (use `unknown` + Zod), named exports only, `import type` for types (`verbatimModuleSyntax`), no `enum` / namespaces / parameter properties (`erasableSyntaxOnly`, and Node type stripping requires it).
- **Portability of `src/cards/`:** every file under `src/cards/` (except `*.test.ts` and `src/cards/load.ts`) imports only `zod` and **relative paths with an explicit `.ts` extension** (no `@/` alias, no React, no Dexie, no DOM, no `node:` modules). The build script and M6's Vercel function import these files directly. `src/cards/load.ts` may use `fetch` (client only). Node-only code (`fs`, `process`) lives only in `scripts/cards/`.
- **Tests never hit the network:** `fetch` is always injected and mocked. Fixtures: fictional cards (`Testmon`, `Probe Energy`, set codes `TST`, `TSU`) for lookup tests; a handful of minimal real TCGdex records (MIT) for mapping tests, trimmed to the fields used. No card images.
- No secrets: TCGdex is keyless; no environment variable is added, `.env.example` is unchanged. Requests send only `Accept: application/json` and a generic `User-Agent: lgs-card-builder` (no personal or project identifiers).
- Never write real player usernames anywhere (fixtures, docs, logs, commits).
- No em dashes in any text written (code comments, UI copy, docs, commit messages): use commas, colons, semicolons.
- Conventional commits (`feat:`, `test:`, `docs:`, `chore:`) with **no Co-Authored-By trailer**. Never stage `data/`, `.env*`, `dexie-cloud.*`.
- **No Dexie schema change, no backup bundle change** (card knowledge is static data, not personal data; spec 5 snapshot rule is M6's concern when it stores reviews). Reserved version **v1.9.0** (M4 takes v1.8.0).
- **Do not touch** (owned by M4): `src/meta/**`, `src/pages/meta/**`, `src/components/meta/**`, `src/components/testing/**`, `src/pages/testing/**`, `src/db/schema.ts`, `src/db/database.ts`, `src/db/restore.ts`, `src/utils/exportBundle.ts`, `src/App.tsx`, `src/components/MobileNav.tsx`, `src/components/DesktopLayout.tsx`. Also leave untouched: `src/services/localResolver.ts`, `public/card-lookup.json`, `src/data/cardSetMap.ts`, `vercel.json`, `vite.config.ts`.
- English UI copy; `useLang` is not extended (the new Settings section uses plain English strings).
- Missing cards are surfaced as limitations, **never guessed**: no fuzzy name matching, no inferred regulation marks, no synthesized rule text, no "first candidate" picks.
- Each task: `yarn test` green before commit. Task 8 also runs `yarn lint` and `yarn build`.
- Docs: DATA_MODEL.md, ENVIRONMENT.md, PLAN.md, new CARD_KNOWLEDGE.md, `.claude/daily-update.md`.

## Review Focus

1. **Decklist keys written differently from the source** (`SSP 076`, `ssp 76`, `SVP 085`, `MEE 013`): must resolve exactly like `SSP|76`. Test in Task 1 (`cardKey normalizes case and leading zeros`) and Task 3 (`lookupByKey resolves padded and lowercase input`).
2. **Name-only reference to a card whose prints differ in text** (log says "Testmon", two prints with different attacks): expected `ambiguous: true` with every variant listed, never the first one. Test in Task 3 (`name with two rules variants is ambiguous and lists both`).
3. **A set newer than the artifact** (decklist line `ZZZ 12` after a release): expected an `unknown_set` limitation naming the code, the line counted in the denominator, not dropped and not "unknown card". Test in Task 3 (`unknown set is its own limitation and stays in the denominator`).
4. **Source record without a regulation mark** (DLR today): expected `regulationMark: null`, `legality.standard: 'unknown'` and gaps `['regulationMark', 'legality']`, never `not_legal`. Test in Task 4 (`missing regulation mark downgrades standard legality to unknown`).
5. **Two source sets sharing one code with overlapping numbers** (`30th` and `30th-c` are both `30C`): expected a `collision` result listing both records, never one of them. Tests in Task 4 (`shared set code produces key_collision limitation`) and Task 3 (`colliding key returns collision with both candidates`).

Also pinned: "Basic Psychic Energy" (PTCG Live log, TCGdex) and "Psychic Energy" (Limitless decklist) are the same name (Task 1, Task 3).

---

## File Structure

| File | Responsibility |
|---|---|
| `src/cards/types.ts` (create) | Contract types (see "Contract for M6") |
| `src/cards/keys.ts` (create) | `cardKey`, `normalizeSetCode`, `normalizeCardNumber`, `normalizeCardName` |
| `src/cards/schema.ts` (create) | Zod schema of the artifact, `parseCardKnowledge`, `parseCardKnowledgeText`, `CardKnowledgeFormatError`, constants |
| `src/cards/__fixtures__/artifact.ts` (create) | Small fictional `CardKnowledgeArtifact` used by Tasks 1, 3, 6 |
| `src/cards/lookup.ts` (create) | `createCardIndex`, `lookupByKey`, `lookupByName`, `reprintsOf`, `artifactSummary` |
| `src/cards/coverage.ts` (create) | `coverageFor` |
| `src/cards/limitations.ts` (create) | `describeLimitation` (English sentences for UI and M6 prompts) |
| `src/cards/index.ts` (create) | Public barrel re-exporting the contract (no `load.ts`) |
| `src/cards/load.ts` (create) | Client loader `loadCardKnowledge` (memoized fetch) |
| `src/cards/build/tcgdexSchemas.ts` (create) | Zod schemas of TCGdex series, set and card responses |
| `src/cards/build/mapTcgdex.ts` (create) | `mapTcgdexSet`, `mapTcgdexCard`, `detectGaps` |
| `src/cards/build/rules.ts` (create) | `rulesSignature`, `fnv1a64Hex`, `rulesIdOf` |
| `src/cards/build/assemble.ts` (create) | `assembleArtifact`, `serializeArtifact` |
| `src/cards/__fixtures__/tcgdex/*.json` (create) | Minimal real TCGdex records (MIT) for mapping tests |
| `scripts/cards/tcgdexClient.ts` (create) | Polite fetch with cache, pacing, retries (injected `fetch` and cache) |
| `scripts/cards/fileCache.ts` (create) | JSON file cache under `data/tcgdex-cache/` |
| `scripts/cards/build-card-knowledge.ts` (create) | CLI: scope, fetch, map, assemble, size guard, write, summary |
| `scripts/cards/probe-tcgdex.ts` (create) | Task 2 source verification probe |
| `public/cards/card-knowledge.v1.json` (create, generated) | The artifact |
| `src/cards/artifact.test.ts` (create) | Checks on the committed artifact |
| `src/components/cards/CardDataSection.tsx` (create) | Settings section: load on tap, summary, gaps |
| `CARD_KNOWLEDGE.md` (create) | Source, licence, scope, rebuild procedure, limitations, contract summary |
| `package.json`, `tsconfig.node.json`, `src/pages/Settings.tsx`, `src/constants/version.ts`, `DATA_MODEL.md`, `ENVIRONMENT.md`, `PLAN.md`, `.claude/daily-update.md` (modify) | Task 8 only |

## Lanes (parallel execution in one working tree)

| Lane | Tasks (in order) | Owned paths (only this lane writes them) | Starts |
|---|---|---|---|
| **A · Contract and lookups** | 1 → 3 → 6 | `src/cards/types.ts`, `keys.ts`, `schema.ts`, `lookup.ts`, `coverage.ts`, `limitations.ts`, `index.ts`, `load.ts` and their `*.test.ts`; `src/cards/__fixtures__/artifact.ts`; `src/components/cards/**` | **Task 1 immediately** |
| **B · Builder** | 4 → 5 → 7 | `src/cards/build/**`, `src/cards/__fixtures__/tcgdex/**`, `scripts/cards/tcgdexClient.ts`, `fileCache.ts`, `build-card-knowledge.ts` and tests, `public/cards/**`, `src/cards/artifact.test.ts` | Task 4 once Task 1 is committed; Task 7 also needs Tasks 2 and 3 |
| **C · Source verification and docs** | 2 | `scripts/cards/probe-tcgdex.ts`, `CARD_KNOWLEDGE.md` | **Task 2 immediately** |
| **I · Integration** | 8 | `package.json`, `tsconfig.node.json`, `src/pages/Settings.tsx`, `src/constants/version.ts`, `DATA_MODEL.md`, `ENVIRONMENT.md`, `PLAN.md`, `.claude/daily-update.md`; final numbers in `CARD_KNOWLEDGE.md` | After all other tasks, and after M4 committed v1.8.0 |

Rules for concurrent agents: stage only your own paths by name (`git add <paths>`, never `git add -A` or `.`); commit as soon as your task passes; if `yarn test` fails in files you do not own, rerun once, then report the failing file instead of editing it.

---

### Task 1: Contract types, keys and artifact schema [Lane A, start immediately]

**Files:** Create `src/cards/types.ts`, `src/cards/keys.ts`, `src/cards/schema.ts`, `src/cards/index.ts`, `src/cards/__fixtures__/artifact.ts`; tests `src/cards/keys.test.ts`, `src/cards/schema.test.ts`.

**Interfaces:**
- Consumes: `DecklistEntry` (type only) from `../providers/types.ts`.
- Produces: every type in "Contract for M6", plus `keys.ts` and `schema.ts` functions listed there. `index.ts` re-exports `types.ts`, `keys.ts`, `schema.ts` now; Task 3 adds `lookup.ts`, `coverage.ts`, `limitations.ts` to it (Lane A owns the file).
- Fixture `smallArtifact: CardKnowledgeArtifact` (fictional), exported from `src/cards/__fixtures__/artifact.ts`, contains exactly:
  - sets: `TST` (`sourceId: 'tst'`, "Test Set", 2026-01-10), `TSU` (`tsu`, "Test Set Two", 2026-05-01), two sets both coded `TCC` (`tcc`, `tcc-c`, both 2025-12-01). `rulesId` values in the fixture are readable strings (the schema accepts any non-empty string; real ones are 16 hex chars).
  - `TST|1` Testmon (attack "Tap", 10, rulesId `r-testmon-a`), `TSU|7` Testmon (same text, `r-testmon-a`), `TSU|8` Testmon (attack "Slam", 30, `r-testmon-b`), `TST|2` Probe Ball (Trainer, Item, `r-ball`), `TST|3` "Basic Probe Energy" (Energy, Normal, no mark, `r-energy`), `TSU|9` Gapmon (`regulationMark: null`, `legality.standard: 'unknown'`, gaps `['regulationMark', 'legality']`), `TCC|1` Alphamon (`tcc`) and `TCC|1` Betamon (`tcc-c`).
  - `limitations`: `key_collision` for `TCC|1`; `source_failure` `{ sourceId: 'tsu-010', key: 'TSU|10', reason: 'not_found' }`; `field_not_in_source` `ruleBoxText`.

- [ ] **Step 1: Failing tests**
  - `keys.test.ts`:
    - `cardKey normalizes case and leading zeros`: `cardKey('ssp', '076') === 'SSP|76'`; `cardKey(' SVP ', '085') === 'SVP|85'`; `cardKey('MEE', '013') === 'MEE|13'`; `cardKey('30C', 'B') === '30C|B'`; `cardKey('MEP', 'museum') === 'MEP|MUSEUM'`; `cardKey('TST', '0') === 'TST|0'`.
    - `normalizeCardName folds case, accents, apostrophes and spacing`: `"Boss’s Orders"`, `"boss's  orders "` → equal; `"Pokémon Catcher"` equals `"Pokemon Catcher"`; result for `"Iono"` is `"iono"`.
    - `basic energy names match decklist names`: `normalizeCardName('Basic Psychic Energy') === normalizeCardName('Psychic Energy')`; `normalizeCardName('Basic Probe Energy') === 'probe energy'`; a non-energy name starting with "Basic" is kept (`normalizeCardName('Basic Ball') === 'basic ball'`).
  - `schema.test.ts`:
    - `fixture artifact parses`: `parseCardKnowledge(smallArtifact)` deep-equals the fixture.
    - `wrong format or schema version throws CardKnowledgeFormatError` (`format: 'other'`; `schemaVersion: 2`), message names the field.
    - `invalid record is rejected with its key in the message` (a card with `hp: 'lots'`).
    - `parseCardKnowledgeText parses JSON text and rejects non-JSON with CardKnowledgeFormatError`.
- [ ] **Step 2:** `yarn test src/cards` → FAIL (modules missing).
- [ ] **Step 3: Implement** the types and functions exactly as in "Contract for M6". `normalizeCardNumber`: trim; all digits → strip leading zeros (keep a single `0`); otherwise uppercase. `normalizeCardName`: NFKD, drop combining marks, map `’ ‘ ʼ` to `'`, lowercase, collapse whitespace, trim, then strip a leading `basic ` only when the name ends with ` energy`. Zod schema mirrors the types (`z.literal('lgs-card-knowledge')`, `z.literal(1)`), unknown keys rejected (`z.strictObject`).
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: card knowledge contract types, keys and artifact schema`

---

### Task 2: TCGdex source verification and CARD_KNOWLEDGE.md [Lane C, start immediately]

**Files:** Create `scripts/cards/probe-tcgdex.ts`, `CARD_KNOWLEDGE.md`.

**Interfaces:** Consumes nothing. Produces documented answers to the open risks below; Task 5 reads the constants it may adjust (`DEFAULT_DELAY_MS`, `DEFAULT_CONCURRENCY`) only through CARD_KNOWLEDGE.md notes, not code (Lane B owns the code).

- [ ] **Step 1: Probe** `node scripts/cards/probe-tcgdex.ts`: sequential, 250 ms spacing, at most 120 requests, `fetch` with `Accept` and `User-Agent: lgs-card-builder` only. Prints: for series `sv` and `me`, each set id, `abbreviation.official`, `releaseDate`, `cardCount.total`; duplicated abbreviations; for 3 cards per set (first, middle, last `localId`): presence of `regulationMark`, `legal.standard`, `effect` or `attacks`; any non-numeric `localId` values seen; HTTP status counts; any `ratelimit`, `retry-after` or `x-ratelimit-*` headers; median latency. Expected (2026-11-29): only `30C` duplicated; DLR cards without `regulationMark`; no rate-limit headers.
- [ ] **Step 2: Manual checks** (browser, no login):
  - How Limitless writes Classic Collection cards: open any recent Limitless Play decklist containing a `30th Classic Collection` card (search the card names listed for `30th-c`) and record the set code and number format used. If Limitless uses `30C` with the same numbers as `30th`, record that the collision is real for decklists.
  - Whether TCGdex has added `regulationMark` to DLR yet (`https://api.tcgdex.net/v2/en/cards/me06-001`).
- [ ] **Step 3: Write `CARD_KNOWLEDGE.md`** with sections: Purpose; Source decision (copy the table and reasoning from this plan, with URLs and the probe date); Licence and attribution (MIT notice text, The Pokémon Company copyright of card text, personal non-commercial use, artifact is publicly served by the deployment like `card-lookup.json`); Scope (TCGdex series `sv` and `me`, excluding `mfb`; covers the bundled periods G, H, I and H, I, J); Key format and normalization rules; Reprint equivalence rule (Task 4 definition); Gaps and limitations (field list, DLR, rule-box text, `30C`); Rebuild procedure (placeholder commands from Task 5, filled in Task 8); Probe results (Step 1 and 2 output summary); Open risks. Copy the "Contract for M6" heading list (types and functions by name, no bodies) with a pointer to `src/cards/index.ts`.
- [ ] **Step 4: Commit** `docs: card knowledge source decision and TCGdex verification`

---

### Task 3: Card index, lookups, coverage and limitation text [Lane A, after Task 1]

**Files:** Create `src/cards/lookup.ts`, `src/cards/coverage.ts`, `src/cards/limitations.ts`; tests `lookup.test.ts`, `coverage.test.ts`, `limitations.test.ts` beside them. Modify `src/cards/index.ts` (add the three modules).

**Interfaces:** Consumes Task 1 types, `smallArtifact`. Produces `createCardIndex`, `lookupByKey`, `lookupByName`, `reprintsOf`, `coverageFor`, `describeLimitation`, `artifactSummary` exactly as in "Contract for M6".

- [ ] **Step 1: Failing tests** (index = `createCardIndex(smallArtifact)`):
  - `lookup.test.ts`:
    - `lookupByKey resolves padded and lowercase input`: `lookupByKey(index, 'tst', '001')` → `status: 'found'`, `card.name === 'Testmon'`, `set.name === 'Test Set'`, `reprintKeys` deep-equals `['TSU|7']`.
    - `colliding key returns collision with both candidates`: `lookupByKey(index, 'TCC', '1')` → `status: 'collision'`, candidate names `['Alphamon', 'Betamon']`.
    - `unknown set`: `lookupByKey(index, 'ZZZ', '12')` → `{ status: 'unknown_set', key: 'ZZZ|12', setCode: 'ZZZ' }`.
    - `known set, unknown number`: `('TST', '99')` → `status: 'unknown_card'`, `sourceFailure: false`; `('TSU', '10')` → `sourceFailure: true`.
    - `name with two rules variants is ambiguous and lists both`: `lookupByName(index, 'testmon')` → `status: 'ambiguous'`, `ambiguous: true`, 2 variants; variant `r-testmon-a` has `printKeys ['TST|1', 'TSU|7']`, variant `r-testmon-b` has `['TSU|8']`. Variants sorted by first print key.
    - `name with one rules variant is unique`: `'Probe Ball'` → `status: 'unique'`, `ambiguous: false`, 1 variant.
    - `log energy name finds the decklist energy`: `lookupByName(index, 'Probe Energy')` and `('Basic Probe Energy')` both `unique`, `printKeys ['TST|3']`.
    - `unknown name`: `'Nomon'` → `{ status: 'not_found', ambiguous: false, variants: [] }`.
    - `reprintsOf returns same name and same rules text only`: `reprintsOf(index, 'TST|1')` keys `['TST|1', 'TSU|7']`; `reprintsOf(index, 'TSU|8')` → `['TSU|8']`; unknown key → `[]`.
    - `artifactSummary counts`: `cards === 8`, `sets === 4`, `newestSet.code === 'TSU'`, `recordsWithGaps === 1`, `gapsBySet` deep-equals `[{ setCode: 'TSU', setName: 'Test Set Two', records: 1, gaps: ['regulationMark', 'legality'] }]`, `license === 'MIT'`.
  - `coverage.test.ts` (entries use `DecklistEntry`):
    - `resolved list is complete`: 4× `TST 1 Testmon`, 2× `TST 2 Probe Ball`, 6× `TST 3 Probe Energy` → `lines {3,3}`, `cards {12,12}`, `complete: true`, `limitations: []`.
    - `unknown set is its own limitation and stays in the denominator`: add 2× `ZZZ 12 Newmon` → `lines { total: 4, resolved: 3 }`, `cards { total: 14, resolved: 12 }`, `complete: false`, limitations contain `{ kind: 'unknown_set', setCode: 'ZZZ', lines: 1 }`.
    - `gaps resolve but are reported`: 1× `TSU 9 Gapmon` → entry `status: 'resolved_with_gaps'`, counted as resolved, `complete: false`, limitation `incomplete_record` with both gaps.
    - `name mismatch is flagged, not silently accepted`: `TST 1 Othermon` → `status: 'name_mismatch'`, not counted as resolved, limitation `{ kind: 'name_mismatch', key: 'TST|1', referenced: 'Othermon', found: 'Testmon' }`; `TST 3 Basic Probe Energy` is `resolved` (normalized names equal).
    - `collision line is unresolved`: `TCC 1 Alphamon` → `status: 'collision'`, limitation `key_collision`.
    - `limitations are deduplicated and ordered` (two lines of the same unknown set produce one `unknown_set` with `lines: 2`; order: unknown_set, unknown_card, key_collision, name_mismatch, incomplete_record, each by key or code).
    - `empty list`: `lines {0,0}`, `complete: true`.
  - `limitations.test.ts`: one sentence per kind, e.g. `describeLimitation({ kind: 'unknown_set', setCode: 'ZZZ', lines: 2 }) === 'Set ZZZ is not in the card data (2 lines). It may be newer than the data.'`; `ambiguous_name` → `'"Testmon" matches 2 different card texts; the exact print is unknown.'`; no output contains U+2014 (`/\u2014/` does not match).
- [ ] **Step 2:** `yarn test src/cards` → FAIL.
- [ ] **Step 3: Implement.** `createCardIndex` builds once: `byKey: Map<CardKey, CardRecord[]>`, `setsByCode: Map<string, CardSet[]>`, `byName: Map<normalizedName, CardRecord[]>`, `failedKeys: Set<CardKey>` from `source_failure` limitations. Lookups normalize input with Task 1 functions. Name variants group by `rulesId`; representative = record with the lowest key.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: card lookups by key and name, reprints and decklist coverage`

---

### Task 4: TCGdex mapping, rules signature, gaps and artifact assembly [Lane B, after Task 1]

**Files:** Create `src/cards/build/tcgdexSchemas.ts`, `mapTcgdex.ts`, `rules.ts`, `assemble.ts`; tests `mapTcgdex.test.ts`, `rules.test.ts`, `assemble.test.ts` beside them; fixtures `src/cards/__fixtures__/tcgdex/` with trimmed real records: `card-sv08-057.json` (Pikachu ex: ability, H), `card-sv08-178.json` (Jasmine's Gaze: Supporter), `card-sv08-191.json` (Enriching Energy: Special, ACE SPEC Rare), `card-mee-013.json` (Basic Psychic Energy), `card-me03-001.json` (Spinarak, J), `card-me06-001.json` (Heracross, no mark, `legal.standard: false`), `set-me03.json`, `set-30th.json` and `set-30th-c.json` (first 3 cards each in `cards`).

**Interfaces:**
```ts
// tcgdexSchemas.ts (passthrough objects: unknown fields allowed, only used fields typed)
export const TcgdexSeries: z.ZodType<TcgdexSeriesRow>   // { id, name, sets: { id, name, cardCount: { total, official } }[] }
export const TcgdexSet: z.ZodType<TcgdexSetRow>         // { id, name, releaseDate, serie: { id, name }, abbreviation?: { official?: string }, cardCount, cards: { id, localId, name }[] }
export const TcgdexCard: z.ZodType<TcgdexCardRow>       // { id, localId, name, category: 'Pokemon' | 'Trainer' | 'Energy', hp?, types?, stage?, evolveFrom?, suffix?, attacks?: { name, cost?, damage?: number | string, effect? }[], abilities?: { type, name, effect }[], effect?, trainerType?, energyType?, weaknesses?, resistances?, retreat?, regulationMark?, legal?: { standard?: boolean, expanded?: boolean }, rarity?, updated? }
export type TcgdexSeriesRow; export type TcgdexSetRow; export type TcgdexCardRow

// mapTcgdex.ts
export function mapTcgdexSet(raw: TcgdexSetRow): CardSet | null      // null when abbreviation.official is missing (caller records source_failure 'no_set_code')
export function mapTcgdexCard(raw: TcgdexCardRow, set: CardSet, retrievedAt: string): CardRecord
export function detectGaps(card: Omit<CardRecord, 'gaps' | 'rulesId'>): CardGap[]

// rules.ts
export function rulesSignature(card: Omit<CardRecord, 'gaps' | 'rulesId'>): string
export function fnv1a64Hex(text: string): string                  // 16 lowercase hex chars, BigInt FNV-1a 64
export function rulesIdOf(card: Omit<CardRecord, 'gaps' | 'rulesId'>): string   // fnv1a64Hex(rulesSignature(card))

// assemble.ts
export interface AssembleInput { scope: CardScope; sets: CardSet[]; cards: CardRecord[]; failures: SourceFailure[] }
export interface SourceFailure { sourceId: string; key: CardKey | null; reason: 'not_found' | 'invalid' | 'http_error' | 'no_set_code' }
export function assembleArtifact(input: AssembleInput): CardKnowledgeArtifact
export function serializeArtifact(a: CardKnowledgeArtifact): string
export const TCGDEX_SOURCE: CardKnowledgeArtifact['source']        // constant values in "Contract for M6"
```
Mapping rules (`mapTcgdexCard`): `key = cardKey(set.code, raw.localId)`; `supertype = category`; `subtypes` = `[trainerType]` or `[energyType]` or `[suffix]` when present (verbatim), else `[]`; `stage`, `evolvesFrom` (`evolveFrom`), `hp`, `types` copied (`null` / `[]` when absent); attacks `{ name, cost: cost ?? [], damage: damage === undefined ? null : String(damage), text: effect ?? null }`; abilities `{ name, type, text: effect }`; `rulesText = effect ?? null`; `retreatCost = retreat ?? null`; legality `true → 'legal'`, `false → 'not_legal'`, absent → `'unknown'`; **if the gaps include `regulationMark`, `legality.standard` is set to `'unknown'`** (the source's legality was observed stale on unmarked records, 2026-11-29); `source: 'tcgdex'`, `sourceId: raw.id`, `sourceSetId: set.sourceId`, `sourceUpdatedAt: raw.updated ?? null`, `retrievedAt`.

`detectGaps` (stable order): `regulationMark` when null and not a Normal energy; `legality` when `regulationMark` gap or source `legal.standard` absent; `text` when a Pokémon has no attacks and no abilities, or a Trainer or Special energy has no `rulesText`; `hp` when a Pokémon has no hp; `retreat` when a Pokémon has no retreat.

`rulesSignature` (reprint equivalence, spec 6.11 "same normalized rules text"): the normalized name plus every printed gameplay field, joined in fixed order: `supertype`, sorted `subtypes`, `stage`, `evolvesFrom`, `hp`, `types`, abilities (`type`, `name`, `text`), attacks (`name`, `cost` in printed order, `damage`, `text`), `rulesText`, weaknesses, resistances, `retreatCost`. Text normalization: NFKC, `’` to `'`, lowercase, whitespace collapsed, trimmed. Excluded: rarity, regulation mark, legality, set, number, illustrator, source fields. Interpretation recorded in CARD_KNOWLEDGE.md: including HP, costs and damage can only split prints into more variants (more `ambiguous` flags), never merge two cards that play differently.

`assembleArtifact`: cards sorted by `key`, then `sourceId`; sets sorted by `releaseDate`, then `sourceId`; `limitations` = one `key_collision` per key held by records of different `sourceSetId` (sorted by key), one `source_failure` per failure (sorted by `sourceId`), and always `{ kind: 'field_not_in_source', field: 'ruleBoxText', note: 'TCGdex does not provide rule box text (Pokémon ex, Mega Evolution ex, Tera, ACE SPEC); rulesText holds only the card effect text.' }`; `generatedAt` = the latest card `retrievedAt` (not the wall clock, so equal inputs give equal bytes); `dataVersion = 'tcgdex-' + fnv1a64Hex(JSON of sets + cards + limitations)`. `serializeArtifact`: top-level keys in contract order, `sets`, `cards` and `limitations` arrays with one compact JSON object per line, two-space indentation elsewhere, trailing newline.

- [ ] **Step 1: Failing tests**
  - `mapTcgdex.test.ts`:
    - `maps a Pokémon ex with an ability`: Pikachu ex → key `SSP|57`, `supertype 'Pokemon'`, `subtypes ['ex']`, `hp 200`, `types ['Lightning']`, abilities[0] `{ name: 'Resolute Heart', type: 'Ability' }`, attacks[0] `{ name: 'Topaz Bolt', cost: ['Grass', 'Lightning', 'Metal'], damage: '300' }`, `regulationMark 'H'`, `legality { standard: 'legal', expanded: 'legal' }`, `retreatCost 1`, `gaps []`, `sourceId 'sv08-057'`.
    - `maps a Supporter's effect to rulesText` (Jasmine's Gaze: `subtypes ['Supporter']`, `rulesText` starts with "During your opponent's next turn").
    - `maps a special energy` (Enriching Energy: `subtypes ['Special']`, `rarity 'ACE SPEC Rare'`, `rulesText` contains "draw 4 cards").
    - `basic energy has no regulation mark gap` (mee-013: `gaps []`, key `MEE|13`).
    - `missing regulation mark downgrades standard legality to unknown`: Heracross me06-001 with set `DLR` → `regulationMark null`, `legality.standard 'unknown'`, `legality.expanded 'legal'`, `gaps ['regulationMark', 'legality']`.
    - `set without abbreviation maps to null`; `set-me03` maps to `{ code: 'POR', sourceId: 'me03', name: 'Perfect Order', series: 'Mega Evolution', releaseDate: '2026-03-27' }`.
    - `invalid card fails TcgdexCard.safeParse` (category `'Other'`).
  - `rules.test.ts`:
    - `reprints with identical text share a rulesId` (two Spinarak copies differing only in `localId`, rarity, set, regulation mark).
    - `different damage or HP gives a different rulesId`.
    - `typography differences do not split variants` (`’` vs `'`, double spaces).
    - `fnv1a64Hex is stable`: `fnv1a64Hex('') === 'cbf29ce484222325'`; `fnv1a64Hex('a') === 'af63dc4c8601ec8c'`.
  - `assemble.test.ts`:
    - `shared set code produces key_collision limitation`: sets `30th` and `30th-c` (both `30C`) with a card numbered `1` each → `limitations` contains `{ kind: 'key_collision', key: '30C|1', sourceIds: ['30th-001', '30th-c-001'] }`; both records kept in `cards`.
    - `source failures become limitations` (`{ sourceId: 'me06-045', key: 'DLR|45', reason: 'not_found' }`).
    - `ruleBoxText limitation is always present`.
    - `equal input gives byte-identical output and dataVersion`; changing one attack text changes `dataVersion`.
    - `serialized cards are one per line and parse back`: `parseCardKnowledgeText(serializeArtifact(a))` deep-equals `a`; the line count equals `cards.length + sets.length + limitations.length + header lines`; no line contains two `"key":` occurrences.
- [ ] **Step 2:** `yarn test src/cards/build` → FAIL.
- [ ] **Step 3: Implement** the interfaces above. Every file uses relative `.ts` imports (`../types.ts`, `../keys.ts`, `../schema.ts`).
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: map TCGdex cards into card knowledge records with reprint signatures`

---

### Task 5: Polite TCGdex client, file cache and build CLI [Lane B, after Task 4]

**Files:** Create `scripts/cards/tcgdexClient.ts`, `scripts/cards/fileCache.ts`, `scripts/cards/build-card-knowledge.ts`; tests `scripts/cards/tcgdexClient.test.ts`, `scripts/cards/build-card-knowledge.test.ts`.

**Interfaces:**
```ts
// tcgdexClient.ts
export const TCGDEX_API_BASE = 'https://api.tcgdex.net/v2/en'
export const DEFAULT_DELAY_MS = 150
export const DEFAULT_CONCURRENCY = 2
export const MAX_ATTEMPTS = 3
export interface CachedResponse { retrievedAt: string; body: unknown }
export interface ResponseCache { get(path: string): Promise<CachedResponse | null>; set(path: string, value: CachedResponse): Promise<void> }
export interface TcgdexClientOptions { fetch: typeof fetch; cache: ResponseCache; now: () => Date; sleep: (ms: number) => Promise<void>; delayMs?: number; concurrency?: number; refresh?: (path: string) => boolean }
export type FetchOutcome = { ok: true; retrievedAt: string; body: unknown; fromCache: boolean } | { ok: false; status: number | null; reason: 'not_found' | 'http_error' }
export function createTcgdexClient(opts: TcgdexClientOptions): { get(path: string): Promise<FetchOutcome>; getMany(paths: string[]): Promise<Map<string, FetchOutcome>>; stats(): { requests: number; cacheHits: number } }
// get('/sets/me03') → GET `${TCGDEX_API_BASE}/sets/me03`, headers exactly { Accept: 'application/json', 'User-Agent': 'lgs-card-builder' }
// cache hit and not refresh(path) → no request; 404 → not_found (not cached); 429 / 5xx / network error → retry up to MAX_ATTEMPTS with backoff max(Retry-After seconds, delayMs × 2^attempt); then http_error
// getMany respects concurrency and at least delayMs between request starts

// fileCache.ts
export function createFileCache(rootDir: string): ResponseCache   // `${rootDir}${path}.json`, e.g. data/tcgdex-cache/en/cards/me03-001.json

// build-card-knowledge.ts (CLI; main runs only when executed directly)
export const CARD_SCOPE: CardScope = { source: 'tcgdex', series: ['sv', 'me'], excludedSets: ['mfb'] }
export const ARTIFACT_PATH = 'public/cards/card-knowledge.v1.json'
export const MAX_ARTIFACT_BYTES = 8_000_000
export interface BuildArgs { refreshAll: boolean; refreshSets: string[]; limitPerSet: number | null; out: string }
export function parseArgs(argv: string[]): BuildArgs   // --refresh-all, --refresh me06,me05, --limit 5, --out <path>
export async function buildCardKnowledge(client: ReturnType<typeof createTcgdexClient>, args: BuildArgs): Promise<{ artifact: CardKnowledgeArtifact; text: string; summary: BuildSummary }>
export interface BuildSummary { sets: number; cards: number; failures: number; collisions: number; recordsWithGaps: number; bytes: number; requests: number; cacheHits: number }
```
Flow: `/series/sv`, `/series/me` → set ids minus `excludedSets` → `/sets/{id}` → `mapTcgdexSet` (null → `source_failure no_set_code`, set skipped) → `/cards/{card.id}` for each listed card (first `limitPerSet` only when set) → `TcgdexCard.safeParse` (failure → `invalid`) → `mapTcgdexCard` → `assembleArtifact` → `serializeArtifact`. `--refresh me06` refreshes `/sets/me06` and that set's card paths; series lists are always refreshed. `main` writes the file only if `bytes ≤ MAX_ARTIFACT_BYTES` (else exits 1 with the size), never writes when `--limit` is set unless `--out` points elsewhere, and prints the summary as one line per figure (counts only).

- [ ] **Step 1: Failing tests** (`fetch = vi.fn`, in-memory cache, `sleep = vi.fn(async () => {})`):
  - `tcgdexClient.test.ts`: `requests the v2 English API with only Accept and User-Agent`; `cache hit sends no request`; `refresh predicate bypasses the cache`; `404 returns not_found and is not cached`; `429 with Retry-After 2 waits 2000 ms then succeeds`; `three 503s return http_error after MAX_ATTEMPTS`; `rejected fetch retries then returns http_error with status null`; `getMany never exceeds the concurrency` (track in-flight count with deferred promises).
  - `build-card-knowledge.test.ts` (client backed by a map of fixture bodies from Task 4 plus small series bodies): `builds an artifact from series, sets and cards` (cards from `set-me03` listed ids, set `POR`, `dataVersion` starts with `tcgdex-`); `excluded sets are never requested` (`mfb` in the series body, no `/sets/mfb` call); `card 404 becomes a source_failure with its key`; `invalid card becomes source_failure invalid`; `set without abbreviation becomes no_set_code and its cards are not requested`; `parseArgs reads --refresh and --limit`; `second build from the same cache is byte-identical and makes no card requests`.
- [ ] **Step 2:** `yarn test scripts/cards` → FAIL.
- [ ] **Step 3: Implement.** Imports from `../../src/cards/...` with `.ts` extensions; `node:fs/promises` and `node:path` only in `fileCache.ts` and the `main` block. Guard `main` with `import.meta.url === pathToFileURL(process.argv[1]).href`. `scripts/` is not typechecked by `tsc -b` until Task 8 adds it to `tsconfig.node.json`, so annotate every exported signature explicitly; Task 8 Step 3 is the type gate.
- [ ] **Step 4:** `yarn test` → PASS. Smoke (network, not a test): `node scripts/cards/build-card-knowledge.ts --limit 3 --out data/card-knowledge.smoke.json` → exit 0, summary shows about 30 sets, failures 0 or explained.
- [ ] **Step 5: Commit** `feat: card knowledge build script with cached, paced TCGdex client`

---

### Task 6: Client loader and Settings "Card data" section component [Lane A, after Task 3]

**Files:** Create `src/cards/load.ts`, `src/components/cards/CardDataSection.tsx`; tests `src/cards/load.test.ts`, `src/components/cards/CardDataSection.test.tsx`.

**Interfaces:**
```ts
// load.ts
export const CARD_KNOWLEDGE_URL = '/cards/card-knowledge.v1.json'
export function loadCardKnowledge(fetchImpl?: typeof fetch): Promise<CardIndex>   // memoized per session; a failed load is not memoized; non-2xx → Error('card_data_http_<status>'); format errors propagate as CardKnowledgeFormatError
export function resetCardKnowledgeCache(): void                                    // tests only
// CardDataSection.tsx
export function CardDataSection(props: { load?: () => Promise<CardIndex> }): JSX.Element   // default load = loadCardKnowledge
```
Why this UI: the spec's "Every milestone" rule needs a mobile and desktop check, and card data goes stale with every set release, so Mario needs one place to see what the app knows and what it lacks. Settings is not owned by M4 and already lists data tools. No route, no nav change. Loads on tap so Settings never downloads several MB by itself.

Section (same markup pattern as other Settings sections: uppercase label, rounded card, `px-4 py-3.5` rows, full-width buttons with at least 44 px height): label **Card data**. Idle: "Card text for decklists and AI review. Not loaded yet." + button **Check card data**. Loading: "Loading card data…". Loaded rows: "{cards} cards from {sets} sets · newest: {newestSet.name} ({releaseDate})"; "Source: TCGdex (MIT licence) · data {dataVersion}"; "Retrieved up to {generatedAt date}"; when `recordsWithGaps > 0`: "{n} cards have incomplete data" with a disclosure button **Show gaps** listing `gapsBySet` rows ("Delta Reign: 141 cards · regulation mark, legality"); every artifact limitation of kind `field_not_in_source` and `key_collision` listed through `describeLimitation`. Error: "Card data could not be loaded. Card lookups will report every card as unknown." + **Try again**. Numbers formatted with `toLocaleString('en-US')`.

- [ ] **Step 1: Failing tests**
  - `load.test.ts`: `fetches CARD_KNOWLEDGE_URL once and memoizes` (two calls, one fetch); `failed load is retried on the next call`; `404 rejects with card_data_http_404`; `wrong schemaVersion rejects with CardKnowledgeFormatError`.
  - `CardDataSection.test.tsx` (`// @vitest-environment jsdom`, `load` returns `createCardIndex(smallArtifact)`): `does not load until tapped` (load not called on render); `shows counts, source, licence and data version after tapping`; `shows gaps per set behind Show gaps` ("Test Set Two: 1 card · regulation mark, legality"); `lists the rule box limitation`; `error state offers Try again and recovers`; `renders at mobile width with full-width buttons` (button has `w-full`).
- [ ] **Step 2:** `yarn test src/cards/load.test.ts src/components/cards` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: card data status section and client loader`

---

### Task 7: Build and commit the artifact, with checks on the real file [Lane B, after Tasks 2, 3, 5]

**Files:** Create `public/cards/card-knowledge.v1.json` (generated), `src/cards/artifact.test.ts`.

**Interfaces:** Consumes the CLI (Task 5), `parseCardKnowledgeText`, `createCardIndex`, `lookupByKey`, `coverageFor` (Tasks 1, 3), M3 fixture `src/providers/__fixtures__/standings.json`. Produces the committed artifact.

- [ ] **Step 1: Build** (network, maintainer machine): `node scripts/cards/build-card-knowledge.ts`. Expected summary: about 30 sets, about 5,300 cards, failures 0 (or each explained), collisions only on `30C` keys, bytes under 8,000,000. Run it a second time: zero card requests, `git diff --stat public/cards` empty.
- [ ] **Step 2: Failing tests** in `src/cards/artifact.test.ts` (reads the file with `node:fs`, no network):
  - `committed artifact parses and is under the size limit` (`schemaVersion 1`, `source.license 'MIT'`, `source.licenseNotice` contains "Copyright (c) 2021 TCGdex", bytes < 8,000,000).
  - `keys are canonical` (every `card.key === cardKey(card.setCode, card.number)`; no number matches `/^0\d/`).
  - `known prints resolve`: `SSP|57` is Pikachu ex with an `H` mark; `POR|1` is Spinarak; `MEE|13` normalized name equals `normalizeCardName('Psychic Energy')`.
  - `M3 fixture decklists are covered or explained`: `coverageFor` over every decklist in `standings.json` → every unresolved line has a limitation whose kind is in `['incomplete_record', 'key_collision']` (no `unknown_set`, no `unknown_card`, no `name_mismatch`); record the counts in the test name comment only, not in assertions.
  - `every set in scope has a code and a release date`; `the ruleBoxText limitation is present`.
- [ ] **Step 3:** `yarn test src/cards/artifact.test.ts` → PASS (if `name_mismatch` appears, inspect: a real naming difference goes into `normalizeCardName` through Lane A in a follow-up, never a per-card alias table).
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: card knowledge artifact v1 from TCGdex` (stage `public/cards/card-knowledge.v1.json` and `src/cards/artifact.test.ts` only; confirm `git status` shows nothing under `data/`).

---

### Task 8: Integration, docs, version and verification [Lane I, after Tasks 1 to 7 and M4's v1.8.0 commit]

**Files:** Modify `package.json` (scripts `"cards:build": "node scripts/cards/build-card-knowledge.ts"`, `"cards:probe": "node scripts/cards/probe-tcgdex.ts"`; `"version": "1.9.0"`), `tsconfig.node.json` (`include` becomes `["vite.config.ts", "scripts/**/*.ts"]`), `src/pages/Settings.tsx` (import `CardDataSection` from `@/components/cards/CardDataSection`, render it as its own section directly before the "Sample data" section), `src/constants/version.ts` (`v1.9.0`), `CARD_KNOWLEDGE.md` (real counts, rebuild procedure with `yarn cards:build`, `--refresh <setId>` after each release, checklist: diff review, `yarn test`), `DATA_MODEL.md` (new section "Card knowledge (M5a)": artifact path, record fields, key and name rules, reprint rule, gaps, limitations, "not in Dexie, not in the backup"), `ENVIRONMENT.md` (no new variable; TCGdex is keyless; the builder runs only on a maintainer machine and never during `yarn build` or on Vercel; M6 must include `public/cards/**` in its function files), `PLAN.md` (M5a row: Done (v1.9.0) with pending checks), `.claude/daily-update.md`.

**Interfaces:** Consumes everything above. If `src/constants/version.ts` is not yet `v1.8.0` (M4 not committed), do every other step, leave both version files untouched and report it.

- [ ] **Step 1: Failing test** in `src/pages/Settings.test.tsx` (existing suite, not owned by M4): `Settings shows the Card data section` (`screen.getByText('Card data')`, `getByRole('button', { name: 'Check card data' })`, and the section's load is not called on render). `yarn test src/pages/Settings.test.tsx` → FAIL.
- [ ] **Step 2:** Make the edits listed above. `yarn test` → PASS.
- [ ] **Step 3: Verify** `yarn test && yarn lint && yarn build` → all pass, no new lint warnings; `tsc -b` now also typechecks `scripts/cards/*.ts`. `grep -rn "$(printf '\342\200\224')" src/cards scripts/cards src/components/cards CARD_KNOWLEDGE.md docs/superpowers/plans/2026-11-29-m5a-card-knowledge.md` → no matches.
- [ ] **Step 4: Chrome check, mobile 390 px first, then desktop**, with sample data loaded: Settings → Card data → Check card data: counts, source and licence, data version, gaps (DLR listed while TCGdex lacks its marks), rule box limitation; airplane mode in DevTools → error and Try again; desktop the same content. Confirm Network tab shows one request to `/cards/card-knowledge.v1.json` only after the tap. Existing flows untouched (log a match, open History, export and restore a backup: bundle version unchanged).
- [ ] **Step 5:** Daily log in plain language (what Mario can now do: see what card data the app has and what is missing; card knowledge ready for AI review).
- [ ] **Step 6: Commit** `chore: card knowledge integration, docs and v1.9.0`

---

## Contract for M6

Stable from v1.9.0. Import from `src/cards/index.ts` (relative path with `.ts` extension from server code; `@/cards` from client code). Changing anything below requires `schemaVersion: 2` and a new file name `card-knowledge.v2.json`.

**Artifact**
- Path in repo: `public/cards/card-knowledge.v1.json`. Client URL: `/cards/card-knowledge.v1.json`. Server: read from disk at `path.join(process.cwd(), 'public/cards/card-knowledge.v1.json')`; M6 adds `"functions": { "api/**/*.ts": { "includeFiles": "public/cards/**" } }` to `vercel.json`.
- Format: UTF-8 JSON, `format: 'lgs-card-knowledge'`, `schemaVersion: 1`, `dataVersion: 'tcgdex-<16 hex>'` (changes exactly when the content changes; use it in M6 provenance and idempotency inputs), `generatedAt` (ISO, latest card retrieval).
- Built offline by `yarn cards:build`, committed; never fetched from TCGdex at runtime or at deploy.

**Types** (`src/cards/types.ts`)
```ts
export type CardKey = string                       // `${SETCODE}|${number}`, e.g. 'SSP|57', '30C|B'
export type Supertype = 'Pokemon' | 'Trainer' | 'Energy'
export type Legality = 'legal' | 'not_legal' | 'unknown'
export type CardGap = 'regulationMark' | 'legality' | 'text' | 'hp' | 'retreat'
export interface CardAttack { name: string; cost: string[]; damage: string | null; text: string | null }
export interface CardAbility { name: string; type: string; text: string }
export interface CardTypeValue { type: string; value: string | null }
export interface CardSet { code: string; sourceId: string; name: string; series: string; releaseDate: string /* YYYY-MM-DD */; total: number }
export interface CardRecord {
  key: CardKey; setCode: string; number: string
  name: string; supertype: Supertype; subtypes: string[]; stage: string | null; evolvesFrom: string | null
  hp: number | null; types: string[]
  attacks: CardAttack[]; abilities: CardAbility[]; rulesText: string | null
  weaknesses: CardTypeValue[]; resistances: CardTypeValue[]; retreatCost: number | null
  regulationMark: string | null; legality: { standard: Legality; expanded: Legality }
  rarity: string | null
  rulesId: string                                  // equal rulesId + equal normalized name = reprint
  gaps: CardGap[]
  source: 'tcgdex'; sourceId: string; sourceSetId: string; sourceUpdatedAt: string | null; retrievedAt: string
}
export interface CardScope { source: 'tcgdex'; series: string[]; excludedSets: string[] }
export type ArtifactLimitation =
  | { kind: 'key_collision'; key: CardKey; sourceIds: string[] }
  | { kind: 'source_failure'; sourceId: string; key: CardKey | null; reason: 'not_found' | 'invalid' | 'http_error' | 'no_set_code' }
  | { kind: 'field_not_in_source'; field: 'ruleBoxText'; note: string }
export interface CardKnowledgeArtifact {
  format: 'lgs-card-knowledge'; schemaVersion: 1; dataVersion: string; generatedAt: string
  source: { id: 'tcgdex'; name: 'TCGdex'; url: 'https://tcgdex.dev'; apiBase: 'https://api.tcgdex.net/v2/en'; dataRepository: 'https://github.com/tcgdex/cards-database'; license: 'MIT'; licenseNotice: string; disclaimer: string }
  scope: CardScope
  sets: CardSet[]; cards: CardRecord[]; limitations: ArtifactLimitation[]
}
export type CardLimitation =
  | { kind: 'unknown_set'; setCode: string; lines: number }
  | { kind: 'unknown_card'; key: CardKey; sourceFailure: boolean }
  | { kind: 'key_collision'; key: CardKey; sourceIds: string[] }
  | { kind: 'name_mismatch'; key: CardKey; referenced: string; found: string }
  | { kind: 'incomplete_record'; key: CardKey; gaps: CardGap[] }
  | { kind: 'ambiguous_name'; name: string; variants: number }
  | { kind: 'name_not_found'; name: string }
export type KeyLookup =
  | { status: 'found'; key: CardKey; card: CardRecord; set: CardSet; reprintKeys: CardKey[] }
  | { status: 'collision'; key: CardKey; candidates: CardRecord[] }
  | { status: 'unknown_set'; key: CardKey; setCode: string }
  | { status: 'unknown_card'; key: CardKey; sets: CardSet[]; sourceFailure: boolean }
export interface CardVariant { rulesId: string; representative: CardRecord; printKeys: CardKey[] }
export interface NameLookup { query: string; normalizedName: string; status: 'unique' | 'ambiguous' | 'not_found'; ambiguous: boolean; variants: CardVariant[] }
export type CardRef = Pick<DecklistEntry, 'count' | 'set' | 'number' | 'name'>   // DecklistEntry fits; ParsedCard maps as { count: quantity, set: setCode, number: cardNumber, name }
export type CoverageStatus = 'resolved' | 'resolved_with_gaps' | 'name_mismatch' | 'collision' | 'unknown_set' | 'unknown_card'
export interface CoverageEntry { ref: CardRef; key: CardKey; status: CoverageStatus; card: CardRecord | null; gaps: CardGap[] }
export interface CoverageReport {
  dataVersion: string
  entries: CoverageEntry[]
  lines: { total: number; resolved: number }       // resolved = 'resolved' | 'resolved_with_gaps'
  cards: { total: number; resolved: number }       // sums of count
  limitations: CardLimitation[]                    // deduplicated, deterministic order
  complete: boolean                                // every entry 'resolved'
}
export interface CardKnowledgeSummary {
  dataVersion: string; generatedAt: string; license: 'MIT'; sourceName: 'TCGdex'
  cards: number; sets: number; newestSet: CardSet | null
  recordsWithGaps: number; gapsBySet: { setCode: string; setName: string; records: number; gaps: CardGap[] }[]
  limitations: ArtifactLimitation[]
}
export interface CardIndex { readonly artifact: CardKnowledgeArtifact }   // opaque beyond this field; build with createCardIndex
```

**Functions**
```ts
// keys.ts
export function normalizeSetCode(code: string): string             // trim, uppercase
export function normalizeCardNumber(n: string): string             // digits: no leading zeros; else uppercase
export function cardKey(setCode: string, number: string): CardKey
export function normalizeCardName(name: string): string            // accents, apostrophes, case, spacing; 'basic x energy' → 'x energy'
// schema.ts
export const CARD_KNOWLEDGE_FORMAT = 'lgs-card-knowledge'
export const CARD_KNOWLEDGE_SCHEMA_VERSION = 1
export const CARD_KNOWLEDGE_FILE = 'public/cards/card-knowledge.v1.json'
export class CardKnowledgeFormatError extends Error {}
export function parseCardKnowledge(raw: unknown): CardKnowledgeArtifact     // Zod; throws CardKnowledgeFormatError
export function parseCardKnowledgeText(text: string): CardKnowledgeArtifact
// lookup.ts
export function createCardIndex(artifact: CardKnowledgeArtifact): CardIndex
export function lookupByKey(index: CardIndex, setCode: string, number: string): KeyLookup
export function lookupByName(index: CardIndex, name: string): NameLookup    // exact normalized name; never fuzzy
export function reprintsOf(index: CardIndex, key: CardKey): CardRecord[]    // same normalized name and rulesId, sorted by key; [] if unknown or collision
export function artifactSummary(index: CardIndex): CardKnowledgeSummary
// coverage.ts
export function coverageFor(index: CardIndex, refs: ReadonlyArray<CardRef>): CoverageReport
// limitations.ts
export function describeLimitation(l: CardLimitation | ArtifactLimitation): string   // one English sentence, no em dashes
// load.ts (client only, not in index.ts)
export const CARD_KNOWLEDGE_URL = '/cards/card-knowledge.v1.json'
export function loadCardKnowledge(fetchImpl?: typeof fetch): Promise<CardIndex>
```

**Server usage (M6)**
```ts
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { parseCardKnowledgeText, createCardIndex, CARD_KNOWLEDGE_FILE } from '../src/cards/index.ts'   // relative to the function file
const index = createCardIndex(parseCardKnowledgeText(await readFile(path.join(process.cwd(), CARD_KNOWLEDGE_FILE), 'utf8')))   // cache per instance
```

**Guarantees M6 can rely on**
- Lookups never guess: no fuzzy matching; `collision`, `unknown_set`, `unknown_card` and `ambiguous` are explicit, and every unresolved or incomplete line appears in `CoverageReport.limitations`.
- `legality.standard` is `'unknown'` whenever `regulationMark` is missing; `'not_legal'` only when the source says so for a marked card. Exception (ruling 2026-11-29): basic Energy (TCGdex `energyType` 'Normal') is always `legal` in Standard and Expanded with no mark or legality gap, whatever the source flags say, because basic Energy is always legal by game rule.
- `rulesText` is the printed effect of Trainer and Energy cards; rule-box text is absent for every card (artifact limitation `field_not_in_source`). Prize rules must not be read from `rulesText`.
- `describeLimitation` output is safe to show and to place in prompts (no usernames, no URLs).
- Scope: TCGdex series `sv` and `me` (except `mfb`); cards outside it return `unknown_set` / `unknown_card`.

## Open risks (checks the implementer runs first)

1. **TCGdex rate limits are unpublished.** Task 2 probe and the Task 5 `--limit 3` smoke run first; on any 429, raise `DEFAULT_DELAY_MS` and lower `DEFAULT_CONCURRENCY` to 1 before the full build.
2. **DLR (and each future set at release) lacks regulation marks and Standard legality in TCGdex.** Surfaced as gaps; re-run `yarn cards:build --refresh me06` once Task 2's check shows marks present.
3. **`30C` is shared by `30th` and `30th-c` with overlapping numbers.** How Limitless and PTCG Live write Classic Collection cards is not established; Task 2 Step 2 checks one real decklist. Until then those keys return `collision`.
4. **Rule-box text is not in TCGdex.** Recorded as an artifact limitation; no derived text.
5. **Artifact size** is an estimate (3 to 5 MB); Task 7 Step 1 measures it and the builder refuses above 8 MB. If it exceeds, narrow `CARD_SCOPE` to sets released from `sv05` (H) on and record the change in CARD_KNOWLEDGE.md.
6. **M6 bundling:** Vercel's Node builder resolving `.ts`-extension relative imports into `src/cards/` and `includeFiles` for the artifact are unverified here; M6 verifies on a Preview deployment.
7. **Card text copyright** belongs to The Pokémon Company; TCGdex's MIT licence covers its compilation. The artifact is publicly reachable on the deployment, as `card-lookup.json` already is. Recorded in CARD_KNOWLEDGE.md; not legal advice.

Unrelated observation (not fixed here): `src/data/cardSetMap.ts` (image URLs in DeckImageView) lacks `CRI`, `PBL`, `DLR`, `30C`.

## Self-review notes

- Spec 6.11 coverage: canonical key (T1, T3) · `ambiguous` on name-only references (T3) · every listed field plus `source` and `retrievedAt` (T1 types, T4 mapping) · reprint equivalence (T4 `rulesSignature`, T3 `reprintsOf`) · script-built versioned artifact for M6 and M5b (T4, T5, T7, contract) · source selection with terms and the post Perfect Order gap (Source decision, T2, T7) · missing cards as limitations (T3 coverage, T4 failures and collisions). Spec 7 "Every milestone": regression (full `yarn test`), historical integrity and backup compatibility (no Dexie or bundle change; Task 8 Chrome check exports and restores), docs, mobile then desktop check, v1.9.0, daily log.
- Lane isolation: no task writes an M4-owned path; shared files only in Task 8.
