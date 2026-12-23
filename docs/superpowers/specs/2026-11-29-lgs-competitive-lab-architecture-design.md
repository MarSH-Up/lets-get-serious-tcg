# LGS Competitive Lab: Architecture & Roadmap (M1 to M8)

Status: **approved with corrections** (Mario, 2026-11-29) · Owner: Mario
Scope: umbrella architecture. Each milestone gets its own detailed design and implementation plan; this document fixes what those plans must share so that no milestone has to be rebuilt by a later one. M5 to M8 are intentionally specified only at contract level.

---

## 1. Intent

Let's Get Serious (LGS) is a personal, local-first Pokémon TCG match tracker. Mario wants it to become a **personal competitive performance lab** that connects his decks and versions, his testing hypotheses, his results, the competitive metagame (with **Regionals** as the primary competitive target), global matchup results, other players' decklists and his tournament preparation.

```
Meta analysis → Hypothesis → Deck version → Testing plan → Testing → Analysis → Decision
```

Why: today LGS answers "how did I do?" after the fact. Mario wants it to answer "what should I test next, did it work, and how do my results compare with the field?", with honest statistics he can trust for real tournament decisions.

### Goals
- Directed testing: plans with matchup targets, progress and hypothesis evaluation (M2).
- Competitive meta exploration from public data and manually imported official datasets, usable while it downloads (M3, M4).
- Personal vs. global matchup benchmarking on the exact same matchup (M4).
- Verified card knowledge (M5a) and competitive decklist intelligence (M5b).
- Post-game AI review that evaluates decision quality with verifiable evidence (M6 to M8).

### Non-goals (this roadmap)
- Tournament Readiness view and readiness score (design hooks only).
- Controlled A/B experiments, deck optimization, AI deck recommendations.
- Game simulation, Monte Carlo line evaluation, interactive replay.
- Full-app internationalization.
- A persistent backend of our own. Redis or any shared store unless a need is demonstrated.

### Anti-goals (failure even if it "works")
- A statistic shown without its denominator, or a missing value shown as 0% or 50%.
- A partial download presented as the full meta.
- Online results silently standing in for official events.
- Two definitions of "match win rate" in the codebase.
- A plan or snapshot that changes after the fact because new data or a new mapping arrived.
- An assumption (legacy data, inferred card pool, inferred board state) presented as verified.
- An AI finding presented as fact without evidence, or a loss assumed to be a misplay.
- Credentials (OpenAI key, LGS tokens) reaching the bundle, exports, backups or sync.
- A "second app" inside LGS: new modules reuse sprites, pickers, history rows, Wilson formatting and layouts.

---

## 2. Constraints

| Area | Constraint |
|---|---|
| Stack | React 19, TypeScript strict, Vite 8, Tailwind 4 + shadcn/ui, React Router 7, Zod 4, Zustand 5 |
| Package manager | Yarn 1 only. vitest pinned `~3.2.4` |
| Persistence | Dexie (IndexedDB) is the only database. No own backend |
| Sync | Dexie Cloud optional (`VITE_DEXIE_CLOUD_URL`); app identical with it off. Follow Dexie Cloud best practices: **no data transformation of synced tables inside `Version.upgrade()`** |
| Hosting | Vercel (Hobby). Serverless functions only for AI review (M6) |
| UI language | English. `useLang` is not extended |
| **Mobile priority (Mario, 2026-11-29)** | Mobile is the primary platform and must expose **100% of the functionality**. Every feature, action, statistic, filter, dialog and correction flow is fully usable at phone width (390 px reference, touch targets, no hover-only affordances). Desktop may add density or side-by-side layouts, never desktop-only features. Every milestone's acceptance includes a mobile check first, then desktop. Applies to Meta Intelligence and Deck Intelligence too (analytical tables become scrollable/stacked views on mobile, not omitted) |
| **Mobile visual language: bento (Mario, 2026-11-29)** | Mobile screens use a bento layout: a 2-column grid of rounded cards of varied sizes (1×1, 2×1, 2×2), each card one clear fact or one clear action, large touch areas, the most important item largest and first. Built from shared components (`src/components/bento/`), reused by Home, Stats, the More sheet, Testing Lab, Meta Intelligence and later modules. Desktop keeps its current layouts unless a milestone says otherwise |
| Delivery | App fully usable after every milestone; no big-bang refactor |
| Cost | No paid data services. OpenAI opt-in, usage-based, server-side key only, hard-capped |
| Acceptance (every milestone) | Regression tests, historical-data integrity and backup compatibility are mandatory acceptance criteria |
| Docs | DATA_MODEL.md, PLAN.md, LIMITLESS_INTEGRATION.md, AI_REVIEW.md, `.claude/daily-update.md` kept current |

---

## 3. Approaches considered

| Option | Description | Trade-off | Decision |
|---|---|---|---|
| **A** | Umbrella architecture fixing cross-milestone contracts, then a detailed design + plan per milestone | Small upfront doc; later milestones designed with real data | **Chosen** |
| B | Full design and plan for M1 to M8 now | Designed before discovery data exists; rots | Rejected |
| C | Only M1 and M2, no architecture | Fastest; the rework Mario wants to avoid | Rejected |

---

## 4. Current state (facts from discovery, 2026-11-28/29)

### Personal data
- DB `pokemon-tracker`, schema v3: `sessions`, `decks`, `deckVersions`, `matchLogs`, `archetypes`. v3 already backfills `seriesId` inside `upgrade()` (pre-existing; not repeated for new fields).
- Each `matchLogs` row is a **game**. BO3 games share `seriesId`. `groupIntoSeries` / `seriesRecord` collapse games into matches: W>L win, L>W loss, else tie.
- Logs store **snapshots only** (`myDeck`, `myDeckVersion`). **No deck or version id.** Labels repeat across decks. A session's deck/version never changes after creation (no session update path).
- QuickLog, FullLog and ImportLog wrote BO3 series through a loop of `createMatch` calls **without a transaction**, so partially persisted legacy series may exist.
- Hooks are `useLiveQuery` based.
- Win rate convention: `winRate(wins, total)` with `total = W+L+T`. `winRate(0, 0)` returns `rate: 0`; only `formatWinRate` renders `—`.
- `HypothesisVerdict` lives on `DeckVersion`, set manually.
- Export bundle v1; restore = whole-row `bulkPut` per table inside one transaction (backup rows replace local rows). Session delete/undo is already transactional.
- Screens computing differently from the contracts: DeckVersions per-**game** win rate, logs found by `deckName::versionLabel`; Stats session-type performance per game; Home deck performance grouped by name, streak by games.
- QuickLog BO3 copies one series-level `setupQuality` / `brickLevel` onto every game.
- `useLang` used only in Settings and MergeOpponents.

### Limitless Play API (probed live with curl)
- Public without key: `/games`, `/tournaments`, `/tournaments/{id}/details|standings|pairings`. `/games/PTCG/decks` needs `X-Access-Key`.
- Rate limit **50 requests / 5 min**, advertised in `ratelimit` / `ratelimit-policy` (`r` remaining, `t` reset, `pk` partition key; partition semantics unknown).
- CORS: `access-control-allow-origin: *` but **no `Access-Control-Expose-Headers`**. Cross-origin JavaScript therefore cannot read `ratelimit`, `ratelimit-policy` or `Retry-After` (not CORS-safelisted). Status codes (429) are readable. Through the same-origin Vercel rewrite the headers would be readable, but the budget would then be partitioned by Vercel egress IPs. To be confirmed from browser JS in M3 discovery.
- `limit=500` pagination works; one duplicate id seen across pages (list shifts while paging).
- Volume (Standard): 7d 88 tournaments (29 ≥64p, 10 ≥128p); 30d 387 (111 ≥64p, 42 ≥128p); 90d 1,204 (379 ≥64p, 158 ≥128p).
- `details`: organizer, platform, `isOnline`, `decklists`, `multideck`, `phases[{type, rounds, mode BO1|BO3}]`. Format only `"STANDARD"`.
- `standings[]`: player, country, `placing` (null while running), `record`, `drop`, `deck {id,name,icons}`, `decklist` with `{count,set,number,name}`.
- `pairings[]`: round, phase, table, player1, `player2?`, `winner` (username | `0` tie | `-1` double loss).
- Everything observed is community/online. Official events (Regionals, IC, Worlds) are on Limitless Labs: no documented public API.

### Logs and card data
- PTCG Live logs name my drawn/searched cards, never the opponent's hand. Cards by **name only**; copy-paste mangles lines.
- `data/pokemon_cleaned.sqlite` (gitignored): 20,336 cards with text, **up to Perfect Order (2026-03-27)**.
- `public/card-lookup.json`: `set|number → [name, set, type]`, no text.

### Auth
- `dexie-cloud-addon` 4.4.14 exposes `accessToken` / `accessTokenExpiration` on `UserLogin`. Dexie Cloud documents `GET /token/validate`.

---

## 5. Data ownership

| Store | Contents | Synced | In backup | Deletable without loss |
|---|---|---|---|---|
| **`pokemon-tracker`** (personal) | sessions, decks, deckVersions, matchLogs, **series**, archetypes, archetypeMappings, testingPlans, metaSnapshots, competitivePeriods, tournamentPeriodOverrides, aiReviews | yes, when enabled | yes | no |
| **`lgs-meta`** (external cache + imported datasets) | tournaments, endpoint payload status, standings, pairings, decklists, external archetypes seen, sync jobs, discovery runs, **manual official imports (pinned)** | **never** | provider cache: no · manual imports: optional toggle | provider cache: yes · pinned imports: never by cleanup |
| **Server** (M6+) | nothing persistent; env vars only | n/a | n/a | n/a |

- **Snapshot rule:** anything personal that depends on external data stores a frozen copy (counts, names, coverage, methodology) in the personal DB. Clearing `lgs-meta` never changes a plan, snapshot or deck version.
- Manual official imports are not re-downloadable, so they are pinned: cache cleanup skips them and the export offers to include them.
- localStorage: preferences only. Zustand: active context and UI state only, never derived statistics.

---

## 6. Shared contracts

### 6.1 Version identity and sync-safe reconciliation (M1)
- `MatchLog` gains `myDeckId?` and `myDeckVersionId?` (indexed). Snapshots stay and are still written.
- Relations and statistics use ids. Labels are display only. Never resolve by name or label.
- **Schema v4 only declares indexes/tables. No `upgrade()` data transformation.**
- **Reconciliation** (`reconcileLegacyLinks()`), idempotent and sync-safe:
  - For each log with `myDeckVersionId === undefined` whose `sessionId` resolves to a session: write `myDeckId`/`myDeckVersionId` from the session. Deterministic, so two devices writing it converge on the same value.
  - Logs without a resolvable session stay undefined = **unknown version**. A later pass may fill them if the session arrives by sync.
  - Also fills `seriesId` for any row still lacking it (rows arriving from an old-build device), using the existing `backfillSeriesIds` rule.
  - Writes only `undefined` fields, as normal Dexie mutations (so they sync), in small batches.
  - Runs: on app start, after every sync reaching `in-sync` (subscribed through `db.cloud.syncState`), and after a restore.
- Unknown-version logs appear in History and global stats, are excluded from version-scoped analysis, and are counted in a visible "unknown version" bucket.

### 6.2 Series entity, finalization and legacy status (M1)
Series-level facts multiply (how it ended, administrative results, plan membership, assessment scope), and an intentional draw or administrative result can exist **with zero games**. A per-game denormalized field cannot represent that without inventing games, so series-level facts move to a small entity.

- New personal table **`series`**: `{ id (= seriesId), sessionId, myDeckId, myDeckVersionId, bestOf, verification, end?, resultOverride?, testingPlanId?, addedToPlanAt?, assessmentScope?, context, note?, createdAt, updatedAt }`.
- **Verification status is separate from end reason.** `verification: 'verified' | 'legacy_assumed'`. A `verified` row always has `end`. A `legacy_assumed` row has no `end` (the reason was never recorded and is not invented); it exists only because a legacy series needed a row (e.g. to join a plan) and keeps the status `legacy_assumed_finalized`.
- `end`: `decided | time | concession | administrative | intentional_draw | abandoned`.
- **Game vs. series fields.** Game-level (editable per game): `result`, `firstOrSecond`, `gameNumber`, `setupQuality`/`brickLevel` (only when `assessmentScope` is not `series`), `pilotScore`, `prizeImpactLevel`, `prizeIssueType`, `prizePlayaroundQuality`, `keyPrizedCards`, `turningPoint`, `keyDecision`, `deadCard`, `standoutCard`, `notes`. Series-level (edited once for the whole series, written to `series.context` when a row exists **and** to the denormalized copies on every game in one transaction): `opponentDeck`, `opponentArchetypeId`, `opponentDeckConfidence`, `roundNumber`, `format`, `primaryCause`, `secondaryCause`, `avoidableLoss`, `matchupFamiliarity`. Protected (never editable after creation): `id`, `seriesId`, `createdAt`, `sessionId`, `sessionDate`, `sessionType`, `location`, `myDeck`, `myDeckVersion`, `myDeckId`, `myDeckVersionId`, `bestOf`, and parser-derived import fields (`gameLog`, `turnCount`, `prizesTaken`, `opponentPrizesTaken`, `openingHand`, `prizedCardsRevealed`, `unseenCards`). The repository enforces this with explicit allowlists and rejects anything else.
- **Exact undo.** Every repository mutation returns a `SeriesSnapshot { row: SeriesRow | null; games: MatchLog[] }` of the state before the change. Undo restores exactly that state, including deleting a row that did not exist before. Undo is refused (with a message) if the series changed again since, detected by comparing `updatedAt` / game rows with the post-change state.
  - `decided`, `time`: result comes from the games via `seriesRecord` (1-0 by time = win; 1-1 by time = tie).
  - `concession`, `administrative`, `intentional_draw`: `resultOverride` (win / loss / tie) is required and wins over the games; games played before it stay as they are; no games are added.
  - `abandoned`: not a finished match; excluded from match stats and plan progress, listed as "not finalized".
- Games keep `seriesId`; the row in `series` is the single source for series-level facts. All new writes create the `series` row and its games in **one transaction** through the series repository.
- **Legacy series** (no row, or a row with `verification: 'legacy_assumed'`) are counted as finalized with result from games, and carry the derived status **`legacy_assumed_finalized`**, shown in History and in analysis footnotes. Reconciliation never creates rows for them.
- **Materializing a legacy row** (needed when a legacy series is explicitly added to a plan): `{ verification: 'legacy_assumed', end: undefined, context: from the lead game, myDeckId/myDeckVersionId: from the games, testingPlanId }`. It stays `legacy_assumed_finalized`. Undo deletes the row again.
- **Suspicious legacy series** are flagged, not fixed: BO3 without a decided winner (1-0, 1-1, 0-0), gaps or duplicates in `gameNumber`, games disagreeing on session/opponent/version. History offers a manual correction (choose `end`, optional `resultOverride`, optionally delete stray games) that sets `verification: 'verified'`. Its undo restores the exact prior state, including no row.
- `groupIntoSeries` / `seriesRecord` are extended (not duplicated): they accept the `series` rows, apply `resultOverride`, and return `{ finalized, status: 'verified' | 'legacy_assumed_finalized' | 'not_finalized', suspicious[] }`.
- **Contract change vs. the original brief:** `testingPlanId` lives on the `series` row, not on each game. This makes "all games of a series belong to the same plan" true by construction. Game rows are unchanged.

### 6.3 Statistical definitions (one implementation, `src/stats/`)

**Personal matches**
| Metric | Definition |
|---|---|
| Match | A finalized series (6.2). Abandoned excluded; legacy-assumed included and flagged |
| **Match win rate** (default) | `W / (W + L + T)` |
| Tie rate | `T / (W + L + T)`, shown next to match win rate when T > 0 |
| Win rate excl. ties | `W / (W + L)`, only where explicitly useful, always labeled, never compared with match win rate |
| n = 0 | "No data". Never 0%, never 50% |
| Interval | Wilson 95% on `W` of `W+L+T` (existing `winRate`). Presented as **descriptive under a binomial assumption**; the UI and docs never claim it corrects for dependence between matches of the same player, session or tournament |
| Small sample | Reuse `small` (n < 10) |
| Per-game metrics | Setup, brick, first/second are per game, except where `assessmentScope = 'series'` (QuickLog BO3), which counts once per series. Legacy BO3 series with identical setup/brick on all games are treated as series-level. Denominators say "games" or "series" |
| Aggregation | Sum counts, then compute. Never average percentages |

**External data** (two distinct records, never merged into one metric)
| Record | Source | Definition |
|---|---|---|
| **Official tournament record** | standings `record` / imported official counts | The W-L-T the organizer recorded for a player. Includes byes, no-shows, game losses for tardiness, administrative results. Used for placing, conversion and record displays, labeled as such |
| **Valid competitive pairing record** | pairings | Only pairings with two players, both archetypes classified, and a known outcome. Excludes byes, rows without `player2`, double losses (reported separately), unknown outcomes. Used for matchup statistics |

- Outcome mapping per pairing: `winner = username` → W/L; `0` → T for both; `-1` → double loss (excluded, counted); missing → unknown (excluded, counted).
- **Matrix orientation:** cell (A, B) aggregates pairings of an A pilot against a B pilot from A's side. Each non-mirror pairing contributes one observation to (A,B) and its mirror image to (B,A).
- **Ties in the matrix:** cells show match win rate `W/(W+L+T)` with W-L-T. Because ties count as non-wins, cell (A,B) and (B,A) sum to `1 − tieRate`, not to 1; a cell can sit below 50% for both sides of an even matchup. Tie rate is shown per cell when T > 0.
- **Mirrors** (D decided mirror pairings, T tied): `matchCount = D + T`; `playerObservations = 2 × (D + T)`; `wins = D`; `losses = D`; `playerTies = 2 × T`; mirror win rate `= D / (2 × (D + T))`, below 50% whenever T > 0. `matchCount` is the only sample size shown for the mirror cell; `playerObservations` is never used as a count of independent matches, and no conventional Wilson interval is computed on mirror player observations (the cell shows counts and rate, no interval). When an archetype's overall win rate includes mirrors (toggle, off by default), its intervals are computed on non-mirror matches only and the mirror contribution is disclosed. Implemented in M3/M4; the contract is fixed now.
- Standings-derived metrics (meta share, conversion, placing) and pairing-derived metrics (matchups) are shown with their own denominators and exclusions; a view combining them states both.
- Meta share = `entries(archetype) / classified entries`, with `classified / total entries` as coverage. Entries ≠ unique players.
- Every aggregate carries `{ numerator, denominator, coverage, provisional, exclusions }`.

### 6.4 Archetype identity (contract M1, implementation M3)
- Internal catalog = existing `archetypes` table (Limitless ids for seed/limitless, `custom-*` for custom).
- Personal table **`archetypeMappings`**: `{ id, provider, externalId, archetypeId, mappedBy: 'auto' | 'user', createdAt, updatedAt }`.
- Standings sync upserts: existing mapping → use it; `externalId` equals a seed/limitless id → auto identity mapping; else create `{ id: externalId, source: 'limitless' }` + auto mapping. Never overwrite custom or user-edited names/icons; never delete for not appearing; user mappings win.
- Variants stay separate archetypes in MVP; grouping later via user-defined `parentId`. Plan targets match through one function (6.8) so grouping does not rewrite M2.

### 6.5 Competitive data providers and official import (M1 types, M3 implementation)
```ts
interface CompetitiveDataProvider {
  id: 'limitless-play' | 'limitless-labs' | 'manual-import'
  status(): 'ready' | 'not_configured' | 'unavailable'
  capabilities: { discovery; details; standings; pairings; decklists; official; aggregateMeta; aggregateMatchups: boolean }
  // methods per capability
}
```
- Provider output is normalized and **Zod-validated** before storage; invalid payloads fail only that endpoint or dataset.
- Provenance on every record: `provider`, `externalId`, `fetchedAt` / `importedAt`, `sourceUrl`, `sourceName`.
- Classification: `setting: online | in_person | unknown`, `official: yes | no | unknown`, `status: live | completed | unknown`, kept as independent axes.
- `limitless-labs`: stub `not_configured`. Official views show "Source not configured", never an empty dashboard. Legitimate access paths are re-investigated in M3 discovery.
- **Manual official import ships in M3.** A versioned, Zod-validated dataset format with declared granularity levels; each level declares the analyses it supports:

| Level | Enables |
|---|---|
| Tournament metadata | Tournament list, filters, period resolution |
| Aggregate metagame counts | Meta share, player counts (no records, no matchups) |
| Aggregate matchup W-L-T counts | Matchup matrix cells for the covered pairs (no per-round detail, no conversion) |
| Standings | Official records, placings, conversion, top-cut representation, meta share |
| Individual pairings | Valid pairing records, matchup matrix, per-round detail |
| Decklists | Deck Intelligence (M5b) |

  Views consult the declared levels and show "not available for this dataset" instead of computing from insufficient data. Pairings are never required when sufficient aggregates exist.
- **Tournament identity across sources:** each source keeps its own record; a `tournamentLinks` relation (auto-suggested by date + name + organizer/city, confirmed by the user) marks two records as the same event. Aggregations count a linked event once, preferring the most granular source.

### 6.6 Sync queue (M3)
- In `lgs-meta`: one job per `(provider, tournamentId, endpoint)` plus discovery jobs. Fields: status (`pending | leased | done | failed | paused | cancelled`), priority, attempts, `leaseOwner`, `leaseUntil`, `nextAttemptAt`, `lastError`, `fetchedAt`.
- Priority order: **manual selections first** (they pre-empt automatic work), then discovery → 7d ≥128p → 7d ≥64p → rest of the filter window. Within a tournament: standings → details → pairings.
- **Leases:** a runner leases a job for a short window and renews it while working. Jobs whose lease expired (tab closed, crash) return to `pending` automatically. Leases are the correctness mechanism.
- **Web Locks** (`navigator.locks`) is used, when available, to keep one runner per browser profile; leases keep it correct if Web Locks is unavailable or a lock holder dies. Target mobile browsers are confirmed in M3 discovery.
- **Budget:** response headers are the source of truth **only when readable**. Since cross-origin JS cannot read them (section 4), the default is a conservative persisted budget (below 50 / 5 min, value set in M3 after browser verification), a full-window pause on 429, and exponential backoff with jitter on 429/5xx. The budget persists in `lgs-meta` so reloads do not reset it.
- **Partition unknown:** until verified, budget is not assumed independent per device. Devices on the same network may share it; 429 handling covers that case. M3 discovery decides between direct browser calls and the same-origin rewrite (readable headers, Vercel egress partition).
- Runs only while the app is open; no background sync assumed.
- Filter changes never delete data or start large downloads silently: the UI shows pending tournaments, calls and estimated time, and asks.
- Discovery uses overlapping windows + id dedupe; N pages ≠ complete.
- Revalidation of live/recent tournaments when stale; completed ones only on request. Completion signals defined in M3 discovery.

### 6.7 Competitive periods (M3)
- Personal, synced, versioned **`competitivePeriods`**: `{ id, name, format, platform: 'live' | 'in_person' | 'any', effectiveFrom, effectiveTo?, legalExpansions[], regulationMarks[], source, verification: 'verified' | 'unverified', version }`, seeded from a bundled file.
- **`tournamentPeriodOverrides`** for special events.
- Resolution: override → verified; inside a verified period (date + platform) → verified; inside an unverified one → inferred; else unknown. Default views use the current period only.

### 6.8 Testing plan (M2; meta fields M4; skill objectives M8)
```ts
interface TestingPlan {
  id: string; name: string
  deckId: string; deckVersionId: string; deckName: string; versionLabel: string
  baselineVersionId?: string; baselineVersionLabel?: string
  hypothesis: string
  format: 'bo1' | 'bo3' | 'mixed'
  targets: { archetypeId: string; archetypeName: string; targetMatches: number; targetWinRate?: number }[]
  skillObjectives: SkillObjective[]   // [] until M8
  origin: { kind: 'manual' } | { kind: 'meta'; snapshotId: string; strategy: string; params: unknown; methodology: MethodologyVersion }
  status: 'active' | 'completed' | 'archived'
  verdict?: 'confirmed' | 'rejected' | 'inconclusive'; verdictNotes?: string
  notes?: string; conclusions?: string
  createdAt: string; updatedAt: string; completedAt?: string
}
```
- Targets embedded. No stored counters, rates or progress.
- Membership: `series.testingPlanId`. Default plan: `Session.testingPlanId?`. Each series may override explicitly.
- Compatibility per series: version must equal `plan.deckVersionId`; format `bo1` accepts BO1, `bo3` accepts BO3, `mixed` both (BO3 = games with `bestOf: 3`).
- Never assigned automatically to historical logs. Explicit whole-series "add to plan" is allowed for compatible series; those created before the plan are tagged "added retroactively" and counted in Analysis.
- Progress: `Σ min(completed_t, target_t) / Σ target_t`; `completed_t` = finalized series of this plan whose opponent `matchesTarget(series, target)`. Ties count. Extra matches count in stats only. Non-target archetypes shown as "off-plan".
- Completion ≠ evidence; verdict always set by the user.
- Archive/delete never deletes logs; delete clears `testingPlanId` on its series in one transaction, with undo.
- Testing Lab Win/Loss/Tie open **QuickLog prefilled** (plan, archetype, result); BO3 opens the series flow.
- **Plan identity:** once a plan has any series, `deckId` and `deckVersionId` are locked (to test another version, **duplicate** the plan for it). A format change is allowed only if every existing series stays compatible. Hypothesis and target edits are recorded in an embedded `revisions[] { at, field: 'hypothesis' | 'targets' | 'format', previous }` list shown in the plan (a simple change log, not event sourcing). Validation: no duplicate target archetypes, `targetMatches` an integer ≥ 1, baseline must belong to the same deck and differ from the evaluated version.
- **Baseline:** finalized matches of `baselineVersionId`, optionally restricted by format (BO1 / BO3) and date range. Per-matchup rows compare the same archetype; the overall descriptive row is restricted to the plan's targets, with the unrestricted baseline as a secondary line. A **matchup-adjusted comparison** applies common weights to both versions (weights = the plan's target proportions), over matchups where both versions have at least 3 matches; it is shown only when covered weight ≥ 50%, lists the matchups without data, has no interval, and is labeled descriptive (historical, not causal). No A/B machinery.
- Plan JSON import/export: templates and portability; deck/version exported as name + label; on import the user always confirms the version (prefilled only on unique exact match); never creates decks or versions.

### 6.9 Meta snapshots and methodology versioning (M4)
- **`MethodologyVersion`**: `{ statsDefinitions, aggregationRules, exclusionRules, allocationAlgorithm }` as version strings, plus the competitive period `{ id, version }` and the mapping set used.
- Snapshot (personal, synced): `{ id, name, createdAt, methodology, filters, sources[{provider, externalId, name, date, granularity}], period, coverage, archetypes[{archetypeId, nameAtTime, iconsAtTime, entries, record}], matchupCells[{a, b, W, L, T, n}], frozenMappings[{provider, externalId, archetypeId}], dataRange }`.
- A snapshot stores counts, historical names/icons, coverage and the mappings it used inline; reproducing it never reads mutable mappings or the cache.
- Plans reference the snapshot and copy its `methodology`.

### 6.10 Deck ↔ competitive archetype (M4)
`Deck.archetypeId?` with optional `DeckVersion.archetypeId?`. Benchmarking compares my finalized matches of versions mapped to A vs. B against the global cell (A, B), never against B's overall win rate.

### 6.11 Card knowledge (M5a, dependency of M6)
- Canonical key `setCode|number`; name-only references carry `ambiguous` when prints differ in text.
- Fields: name, supertype, subtypes, stage, evolvesFrom, HP, types, attacks (name, cost, damage, text), abilities (name, type, text), rules text, weaknesses, resistances, retreat cost, regulation mark, legality, set and release metadata, plus `source` and `retrievedAt`.
- Reprint equivalence = same name **and** same normalized rules text.
- Built by script into a versioned artifact consumed by M6 (server) and M5b (client).
- **Coverage after Perfect Order:** M5a selects a current, permitted source (candidates to evaluate: TCGdex, Pokémon TCG API), documents terms, and fills the gap. Missing cards are surfaced as limitations, never guessed.

### 6.12 AI review boundary (M6)
- `POST /api/ai/review` (Vercel Node), purpose-specific, never a generic proxy.
- **Auth A:** client sends `db.cloud.currentUser.accessToken`; function calls Dexie Cloud `GET /token/validate`, checks validity, expiry, database, allowlist. Any failure → reject, **fail closed**. No admin tokens. Fallback B (LGS PAT exchanged for short-lived session) only if A proves unsupported.
- Env only (section 6.14): `OPENAI_API_KEY` (Vercel Secret), `OPENAI_MODEL_QUICK`, `OPENAI_MODEL_DEEP`, `DEXIE_CLOUD_URL`, `LGS_AI_ALLOWED_USERS`, `AI_REVIEW_ENABLED` (default false), `AI_MAX_INPUT_BYTES`, `AI_MAX_OUTPUT_TOKENS_QUICK`, `AI_MAX_OUTPUT_TOKENS_DEEP`, `AI_REQUEST_TIMEOUT_MS`. The client cannot choose models, send system prompts or change limits. Settings learns AI availability from a server endpoint that returns safe metadata only.
- **Spend:** a dedicated OpenAI project with a **hard spend limit**, verified as enforced (not just a notification budget) during M6. The design distinguishes informational budgets/alerts from effective limits.
- **Limits:** request body size, number of games per request, max findings per review, `max_output_tokens`, request timeout, bounded retries (no retry on 4xx; at most one on transient 5xx/timeout), per-instance concurrency. No Redis unless a demonstrated need.
- **Idempotency is best effort:** the local key `hash(parserVersion, promptVersion, model, normalizedInput)` prevents repeats on one device and, once synced, across devices; it does **not** prevent duplicates from concurrent requests on two devices, a client retry after a server-side timeout, or a request completing after the client gave up. AI_REVIEW.md documents these cases; the hard spend limit bounds their cost.
- `store: false`, usernames anonymized client-side and re-checked server-side, log text treated as data.
- AI review requires Dexie Cloud sign-in; the rest of the app is unaffected and works offline.
- **Data requests (Mario, 2026-11-29):** the review agent can ask for the data the app already holds instead of receiving one fixed payload. It does so through a closed list of read-only, purpose-specific tools (no free queries, no writes), each with a Zod-validated input, a bounded output and a per-review call cap. Candidates, to be fixed in the M6 plan: the user's series and games for a deck version, plan or matchup; testing plan progress and analysis (6.8); deck versions and lists; meta archetype shares, official records and valid pairing records for a filter (6.3) with their coverage; tournament standings and decklists for an archetype (M3 cache); card knowledge (6.11). The tools run on the client against local data, because the server holds none; results go back through the same authenticated endpoint, anonymized, sized and counted against `AI_MAX_INPUT_BYTES`. Every tool result carries its provenance and coverage so findings can cite it. The player diagnosis rule of 6.13 still applies, and the review record stores which tools were called.

### 6.13 AI review entity (M6)
As previously specified: per-game reviews and separate `kind: 'series'` syntheses; player diagnosis never sent in the first pass; reviews never overwrite match fields; feedback stored per finding; deleting a game deletes its reviews in the same transaction with undo; stale when inputs change.

### 6.14 Configuration contract (M1 docs, M6 use)
- **Public** (`import.meta.env`, `VITE_` prefix, never credentials): `VITE_DEXIE_CLOUD_URL` (optional; unset = fully local).
- **Server-only** (`process.env` in Vercel Functions, reserved for M6, all optional until then): the list in 6.12.
- Environments: **Development** `.env.local`, dev Dexie Cloud instance, AI off, tests never call OpenAI. **Preview** its own Vercel variables, dev cloud DB by default, AI off unless validating, separate credentials. **Production** Vercel Dashboard, personal Dexie Cloud, dedicated OpenAI project, allowlist, AI on only once validated. Production secrets are not reused in Preview. Variable changes require a redeploy.
- The OpenAI key never appears in Settings, localStorage, IndexedDB, Zustand, Dexie Cloud, bundles, logs, source, `VITE_*` or build artifacts. No browser form for it.
- No new variable is required for Meta Intelligence; Limitless Play stays keyless; no Limitless serverless proxy in M1/M2.
- `.env.example` is versioned (no values); `ENVIRONMENT.md` documents inventory, public vs. private, required vs. optional, milestone per variable, local and Vercel setup, environment separation, rotation, redeploy and troubleshooting. Missing M6 variables never break `yarn dev | test | lint | build`.

### 6.15 Sync invariants and inconsistency handling
| Situation | Detection | Handling |
|---|---|---|
| Concurrent offline creation on two devices | n/a (uuid ids) | Both kept |
| Plan deleted on A while B assigns a series to it | `series.testingPlanId` points to no plan | Treated as "no plan" in stats; History shows "plan missing" with a clear action |
| Two active sessions after sync | more than one `isActive` | Most recent `createdAt` is the active one; banner offers to end the others; nothing auto-ended |
| Series row and games out of sync (row arrived, games not yet, or vice versa) | `groupIntoSeries` flags `inconsistent` | Shown as pending/inconsistent, excluded from plan progress until consistent; re-evaluated live |
| Restore of older rows over newer | merge rule (12.2) | Backup fields win, missing fields kept, nothing deleted; reconciliation runs after |
| Undo after a concurrent modification | snapshot mismatch (6.2) | Undo refused with explanation |
- Production cloud schema changes are deployed only after the procedure was verified against a development instance **and** a full export backup exists.

---

## 7. Milestones

```
M1 ──► M2 ──► M4
 │            ▲
 ├──► M3 ─────┘──► M5b
 │
 └──► M5a ──► M6 ──► M7 ──► M8 ◄── M2
```

**Priority order (Mario):** M1 → M2 → M3 (incl. manual official import) → M4 → M5a → M6 → M7 → M5b → M8.

Every milestone: own design + plan; regression tests, historical-integrity tests and backup compatibility as **mandatory acceptance criteria**; docs; `yarn test && yarn lint && yarn build`; Chrome check mobile + desktop with sample data; minor version bump; daily log.

### M1 · Data integrity & foundation
**Scope:** git baseline inside the project (`.gitignore` verified for `.env`, `dexie-cloud.json`, `dexie-cloud.key`, `data/`, `.vercel`; baseline commit first). Schema v4 (indexes + `series` table, no upgrade transformation). `reconcileLegacyLinks()` (6.1). Series repository with transactional create/edit/delete/restore, used by QuickLog, FullLog, ImportLog, History and restore. Series end options in the BO3 form (time, concession, administrative, intentional draw, abandoned). Legacy status and suspicious-series flags with manual correction. `src/stats/` (6.3) with Home, Stats and DeckVersions moved onto it (number changes in 12.1). Restore merge rule (12.2); bundle v2 reader accepting v1, including `series`. Provider contract types + Zod schemas (no UI). LIMITLESS_INTEGRATION.md initial discovery. DATA_MODEL.md.
**Acceptance:** existing data opens unchanged; reconciliation fills every session-linked log, leaves the rest unknown, is idempotent, and handles rows arriving after it ran; legacy series flagged `legacy_assumed_finalized`; suspicious series listed and correctable; time/concession/administrative/ID/abandoned behave as defined without invented games; a failed write leaves no partial series; v1 backups restore without losing newer fields; only the documented numbers change.
**Sync compatibility:** unit/integration tests on fake-indexeddb **plus** a real Dexie Cloud verification against a dedicated dev database (two browser profiles as two devices, old-build and new-build data, sync both ways, reconciliation converges). Requires Mario to create the dev database; documented as a scripted manual check if it cannot run in CI.

### M2 · Testing Lab (manual plans)
**Scope:** `testingPlans` (schema v5), `series.testingPlanId`, `Session.testingPlanId`. Routes `/testing`, `/testing/new`, `/testing/:planId`, `/testing/:planId/edit`. List, Testing view, Analysis view, plan picker in log flows, plan JSON import/export, bundle + sample data. Details in the M2 plan.
**Acceptance:** progress formula without compensation; version isolation; abandoned excluded; archive/delete keep logs; edits keep membership unless changed; live updates; n=0 → no data; backup round-trip with plans.

### M3 · Meta Intelligence foundation
`lgs-meta`, `limitless-play` provider, sync queue (6.6), coverage UI, archetype sync without key (6.4), competitive periods (6.7), global filters (localStorage + URL), Overview, Tournament Explorer, Tournament Detail, **manual official import** (6.5) with granularity levels and tournament links, Labs stub. Default: Play, 30 days, ≥64 players, current period, completed; official category separate.

### M4 · Connected testing
Matchup matrix (6.3 rules), trends, archetype detail, personal benchmarking (6.10), snapshots + methodology (6.9), meta-driven plans: pure deterministic `allocate()` (largest remainder, ties by archetype id, Σ = budget or explained infeasibility, unknown ≠ 50%), user-editable.

### M5a · Card knowledge foundation
6.11. Dependency of M6.

### M6 · AI review foundation
AI_REVIEW.md, parser v2 (`observed | inferred | unknown`), server card knowledge from M5a, provider interface (OpenAI Responses + Structured Outputs + Zod), auth and limits (6.12), read-only data request tools over personal and meta data (6.12), `aiReviews`, opt-in consent, one-game manual review, eval fixtures scaffold.

### M7 · Strategic review · M5b · Deck Intelligence · M8 · Player intelligence
Contract level only, as in the original brief; designed when reached.

---

## 8. Testing strategy
- Software tests: Vitest + fake-indexeddb + Testing Library (unit, integration against real Dexie, render). Real Dexie Cloud checks where sync semantics matter (M1, and any milestone adding synced tables), covering at least: concurrent offline match creation, concurrent plan deletion and assignment, conflicting active sessions, restore conflicts between newer and older rows, series and games synchronization, undo after concurrent modifications (6.15).
- Mario's consolidated test list (2026-11-29) is distributed per milestone; each plan lists its cases.
- Fixtures: real captured payloads, anonymized where needed.
- Model evaluations are separate (`evals/`, human-annotated, not in CI). The reviewed model is never the sole ground truth.

## 9. Risks
| Risk | Mitigation |
|---|---|
| Synced data transformed at upgrade | No `upgrade()` transforms; idempotent reconciliation; real-sync check |
| Partially persisted legacy BO3 | `legacy_assumed_finalized` + suspicious flags + manual correction |
| Rate-limit headers unreadable / partition unknown | Conservative persisted budget, 429 pause, backoff; verified in M3 |
| Web Locks unavailable on a target browser | Leases are the correctness mechanism |
| Labs unavailable | Stub + manual official import in M3 |
| Card data gap after Perfect Order | M5a source selection; limitations surfaced |
| AI cost duplication across devices | Hard spend limit; documented idempotency limits |
| Scope creep | This document is the contract; new asks go to a milestone or Future |

## 10. Decisions log
| Decision | By |
|---|---|
| Option A; Testing Lab opens prefilled QuickLog; ids on logs via session only; English UI; git baseline | Mario |
| Meta default (Play, 30d, ≥64p, current period, completed), progressive priorities, persistent per-endpoint queue, competitive periods entity | Mario |
| AI auth via Dexie Cloud token, PAT fallback | Mario |
| No `upgrade()` data transforms; reconciliation; real-sync tests | Mario |
| M5 split, M5a before M6; priority order in section 7 | Mario |
| Legacy series assumed finalized but flagged; concession / administrative / ID without invented games | Mario |
| Conservative budget when headers unreadable; leases; manual priority | Mario |
| Tie/mirror/record definitions; Wilson as descriptive | Mario |
| Manual official import in M3 with granularity levels | Mario |
| Methodology versioning in snapshots | Mario |
| Hard spend limit verified; idempotency best effort; no Redis initially | Mario |
| `series` table; `testingPlanId` on series | Builder (required by zero-game results and plan consistency) |
| `lgs-meta` separate, never synced; manual imports pinned there | Builder |
| Targets embedded; `Session.testingPlanId` default | Builder |
| Single match WR `W/(W+L+T)` | Builder (current convention), confirmed by Mario |

## 11. Left to each milestone's builder
Exact field names beyond these contracts, components, indexes, evidence bands beyond `small`, charts, copy, fixtures, task plans.

## 12. Resolved during the builder review (builder calls)
1. **Intentional number changes in M1:** DeckVersions win rate becomes match win rate selected by `myDeckVersionId`; Stats session-type performance becomes match-level; Home deck performance groups by `myDeckId` (name fallback only for unknown ids, shown as such); streaks count matches. Everything else stays identical. Listed in release notes and daily log.
2. **Restore merge rule:** per row `{ ...localRow, ...backupRow }`; backup fields win, fields the backup lacks are kept; missing rows added; nothing deleted. Then reconciliation runs.
3. **Target matching:** exact archetype id through one `matchesTarget()`; variant groups later change only that function.
4. **Format compatibility** per series (see 6.8).
5. **Plan JSON import** never creates decks/versions; user confirms version.
6. **Retroactive add** explicit and tagged.
7. **`assessmentScope`** on the series (6.3).

## 14. Final review corrections (Mario, 2026-11-29)
Plan identity lock + duplicate + revisions (6.8); `updateGame` allowlist and game/series field split (6.2); legacy row materialization with separate verification status and exact undo (6.2); mirror counting (6.3); baseline filters and matchup-adjusted comparison (6.8); sync invariants (6.15); extra validation tests (M1/M2 plans); git baseline without personal exports, anonymized fixtures; configuration contract (6.14). Architecture review closed.

## 13. Resolved by Mario after review (2026-11-29)
1. **No compatible session:** Testing Lab Win/Loss/Tie opens a sheet offering "Start a testing session for this plan" (plan's version, format, plan as default, today's date, type `testing`), then QuickLog prefilled. If another session is active, the sheet asks to end it first. No session edit path is added.
2. **Verdicts are independent and shown together:** the plan verdict answers whether that campaign's hypothesis held; `DeckVersion.hypothesisVerdict` stays Mario's overall call on the list. DeckVersions lists the version's plans and their verdicts under the version verdict. Neither is ever written automatically.
