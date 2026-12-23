# Let's Get Serious — Data Model & Stats Reference

> Working document for probability analysis and future stats features.
> Generated from codebase audit, May 2026. Updated for M1 (Data Integrity), M2 (Testing Lab), M3 (Meta Intelligence), M4 (Connected testing), M5a (Card knowledge) and M6 (AI review foundation), v1.10.0.

---

## Storage

Local-first: all data lives in **IndexedDB** via Dexie (`pokemon-tracker` database) and works fully offline. Optional Dexie Cloud sync (see `ENVIRONMENT.md`). The current schema is **v8** (`src/db/schema.ts`). Downloaded and imported tournament data lives in a second, never-synced database, `lgs-meta` (see Meta Intelligence (M3), below).

| Table | Key | Indexes |
|---|---|---|
| `sessions` | `id` | `isActive`, `createdAt` |
| `decks` | `id` | `name`, `createdAt` |
| `deckVersions` | `id` | `deckId`, `createdAt` |
| `matchLogs` | `id` | `sessionId`, `createdAt`, `result`, `seriesId` (v3), `myDeckVersionId` (v4) |
| `archetypes` | `id` | `name`, `source` (v2) |
| `series` | `id` | `sessionId`, `myDeckVersionId`, `createdAt` (v4), `testingPlanId` (v5) |
| `testingPlans` | `id` | `status`, `deckVersionId`, `createdAt` (v5) |
| `archetypeMappings` | `id` | `archetypeId`, `provider` (v6) |
| `competitivePeriods` | `id` | `effectiveFrom` (v6) |
| `tournamentPeriodOverrides` | `id` | `tournamentId` (v6) |
| `metaSnapshots` | `id` | `createdAt` (v7) |
| `aiReviews` | `id` | `gameId`, `seriesId`, `inputHash`, `createdAt` (v8) |

Schema versions: v3 backfills `seriesId` in an `upgrade()`. **v4 to v8 only declare new indexes and tables; they have no `upgrade()` transform.** With Dexie Cloud, rows must not be rewritten during a schema upgrade, so missing links are filled afterwards by the idempotent reconciliation (see MatchLog, below).

### Archetype (v2)

Canonical opponent archetypes. Seeded from a bundled snapshot on first run; optionally refreshed from the Limitless `/games/PTCG/decks` API (key in Settings). Custom entries use a `custom-` id prefix and survive syncs.

| Field | Type | Notes |
|---|---|---|
| `id` | string | Limitless identifier or `custom-<slug>` |
| `name` | string | Display label |
| `icons` | string[] | 1–2 Pokémon slugs for sprites (`r2.limitlesstcg.net/pokemon/gen9/<slug>.png`) |
| `source` | `seed` · `limitless` · `custom` | |
| `updatedAt` | ISO string | |

---

## Session

One session = one event day (league, regional, testing, etc.).

| Field | Type | Values / Notes |
|---|---|---|
| `id` | string | UUID |
| `type` | SessionType | See below |
| `location` | string | Free text |
| `sessionDate` | string | `YYYY-MM-DD` |
| `myDeckId` | string | FK → decks |
| `myDeckVersionId` | string | FK → deckVersions |
| `bestOf` | 1 \| 3 \| undefined | Determines BO1 vs BO3 logging mode |
| `goal` | string? | Free text |
| `notes` | string? | Free text |
| `testingPlanId` | string? | Default testing plan for series logged in this session; a series may override it. Added in v5 (see Testing Lab) |
| `isActive` | boolean | Only one session can be active. Creating a session ends every other active session (see M2 fixes) |
| `createdAt` | ISO string | |

**SessionType values:** `testing` · `league` · `league_challenge` · `league_cup` · `regional` · `international` · `worlds` · `special` · `prerelease` · `online`

---

## Deck / DeckVersion

| Field | Type | Notes |
|---|---|---|
| `id` | string | UUID |
| `name` | string | |
| `archetype` | string | |
| `createdAt` | ISO string | |

| Field | Type | Notes |
|---|---|---|
| `id` | string | UUID |
| `deckId` | string | FK → decks |
| `versionLabel` | string | e.g. `v1`, `Regionals build` |
| `deckCards` | DeckCard[]? | Resolved card objects from import |
| `cardList` | string? | Raw PTCG Live / Limitless export text |
| `hypothesis` | string? | What this version is testing |
| `intendedMeta` | string? | e.g. `Miraidon, Charizard` |
| `notes` | string? | |
| `createdAt` | ISO string | |

---

## MatchLog — Full Schema

Every row in `matchLogs` is one **game**. In BO3 the two or three games of a match are separate rows sharing a `seriesId`; the UI and every win-rate figure collapse them into a single match, so a 2-1 counts as one win. Per-game fields (`firstOrSecond`, `setupQuality`, `brickLevel`) stay per game, which is where they carry signal, except where a series-scoped assessment applies (see "Series").

### Context (always present)

| Field | Type | Notes |
|---|---|---|
| `id` | string | UUID |
| `seriesId` | string? | Groups the games of one match. BO3 games share it; a BO1 log is a series of one. Added in DB v3 and backfilled for older logs. |
| `sessionId` | string | FK → sessions |
| `sessionDate` | string | Copied from session at log time |
| `sessionType` | SessionType | Copied from session |
| `location` | string | Copied from session |
| `myDeck` | string | Deck name at log time (display snapshot only) |
| `myDeckVersion` | string | Version label at log time (display snapshot only) |
| `myDeckId` | string? | FK → decks. Identity of the deck played. Added in v4 |
| `myDeckVersionId` | string? | FK → deckVersions, indexed. Identity of the version played. Added in v4 |
| `bestOf` | 1 \| 3 \| undefined | |
| `createdAt` | ISO string | Exact timestamp |

**Identity rule.** Statistics and relations use `myDeckId` / `myDeckVersionId`. The `myDeck` / `myDeckVersion` snapshots are labels for display and are never used to resolve a deck or version (two decks can both have a `v1.0.0`).

### Reconciliation of deck and version links

Logs written before v4 have no `myDeckId` / `myDeckVersionId`. `reconcileLegacyLinks()` (`src/db/reconcile.ts`) fills them:

- **From the session only.** A log whose `sessionId` resolves to a session gets that session's `myDeckId` and `myDeckVersionId`. It never matches by deck name or version label.
- **Unknown otherwise.** A log whose session does not exist (yet) keeps `myDeckVersionId` undefined = *unknown version*. A later pass fills it if the session arrives by sync.
- **Writes only undefined fields**, never overwrites a value, in batches of 200 inside transactions, as normal Dexie updates (so they sync). The value is deterministic, so two devices writing it converge. It also fills a missing `seriesId` with the same rule as the v3 backfill.
- **When it runs:** on app start; after every Dexie Cloud sync that reaches `in-sync` (debounced 1 s; only when cloud is enabled); after a backup restore. Idempotent, best effort (a failure is retried on the next trigger).
- **No `upgrade()` transforms** in schema v4; reconciliation is the only mechanism.

Logs with an unknown version still appear in History and in global stats; they cannot appear under any deck version.

### Match context

| Field | Type | Values |
|---|---|---|
| `opponentDeck` | string | Free text (normalized later by user) |
| `opponentArchetypeId` | string? | FK → archetypes; set by the picker or the merge tool |
| `opponentDeckConfidence` | OpponentConfidence | `certain` · `likely` · `unsure` |
| `roundNumber` | number? | Tournament round |
| `gameNumber` | number? | Game within a series (1, 2, 3) |
| `format` | GameFormat? | `standard` · `expanded` · `unlimited` |

### Outcome

| Field | Type | Values |
|---|---|---|
| `result` | MatchResult | `win` · `loss` · `tie` |
| `firstOrSecond` | string | `first` · `second` |

### Setup & execution quality

| Field | Type | Values / Scale |
|---|---|---|
| `setupQuality` | SetupQuality | `1`–`5` (1 = bricked, 5 = perfect) |
| `brickLevel` | BrickLevel | `none` · `mild` · `moderate` · `heavy` |
| `pilotScore` | number? | `1`–`5` (self-assessed play quality) |

### Loss diagnosis (required on non-wins)

| Field | Type | Values |
|---|---|---|
| `primaryCause` | string | See below |
| `secondaryCause` | string? | Same enum as primary |
| `avoidableLoss` | boolean? | Was the loss a pilot error? |

**Primary / secondary cause values:**
`setup_brick` · `prize_trade_lost` · `misplay` · `outpaced` · `matchup_disadvantage` · `list_issue` · `prized_key_card` · `opponent_luck` · `correct_loss`

### Prize cards

| Field | Type | Values / Notes |
|---|---|---|
| `prizeImpactLevel` | PrizeImpact? | `none` · `minor` · `major` · `decisive` |
| `prizeIssueType` | string? | Free text description |
| `prizePlayaroundQuality` | PlayaroundQuality? | `ignored` · `attempted` · `well_played` |
| `keyPrizedCards` | string? | Comma-separated card names from deck |

### Imported from a PTCG Live log

Present only on matches created through **Import PTCG Live log** (`/import-log`). Everything here is read literally from the log by `src/utils/ptcgLiveLog.ts`; nothing is inferred.

| Field | Type | Notes |
|---|---|---|
| `gameLog` | string? | Raw log text, kept so a game can be re-analysed when the parser improves |
| `turnCount` | number? | Turn headers found in the log |
| `prizesTaken` | number? | Prizes you took |
| `opponentPrizesTaken` | number? | Prizes the opponent took |
| `openingHand` | string? | Comma-separated, your 7 opening cards |
| `prizedCardsRevealed` | string? | Prize cards the log named as you picked them up — the only *exact* prize knowledge available |
| `unseenCards` | string? | Deck cards never named in the log. **Not** the prize pile: an unseen card was either prized or still in the deck, and the log cannot tell them apart. Useful in aggregate, not per game. |

### Meta & narrative

| Field | Type | Notes |
|---|---|---|
| `matchupFamiliarity` | Familiarity? | `new` · `some` · `comfortable` · `expert` |
| `turningPoint` | string? | Free text — key moment |
| `keyDecision` | string? | Free text — most impactful decision |
| `deadCard` | string? | Card that did nothing all game |
| `standoutCard` | string? | Card that overperformed |
| `notes` | string? | General notes |

---

## Series

One row per match in `series` (`src/db/seriesRepo.ts`, types in `src/types/index.ts`). A series can exist with **zero games** (an intentional draw, a concession before play), which a per-game field cannot represent. All new matches are written through the series repository, which creates the row and its games in **one transaction**. Matches logged before v4 have no row (see Legacy series).

| Field | Type | Notes |
|---|---|---|
| `id` | string | Equals the `seriesId` of its games |
| `sessionId` | string | FK → sessions |
| `myDeckId`, `myDeckVersionId` | string? | Identity of the deck and version played |
| `bestOf` | 1 \| 3 \| undefined | |
| `verification` | `verified` \| `legacy_assumed` | Separate from `end`. A `verified` row always has `end`; a `legacy_assumed` row never does |
| `end` | SeriesEnd? | How the match ended, see below |
| `resultOverride` | MatchResult? | Explicit result for ends that carry one |
| `assessmentScope` | `game` \| `series`? | `series` = setup/brick asked once for the whole match (QuickLog and FullLog BO3) |
| `testingPlanId`, `addedToPlanAt` | string? | Plan membership and when it was set (see Testing Lab). Absent = in no plan |
| `context` | SeriesContext | Series-level facts (session, deck labels, opponent, round, causes, familiarity), so a series with no games still has context |
| `note` | string? | |
| `createdAt`, `updatedAt` | ISO string | |

### How a match ends

| `end` | Result comes from | `resultOverride` | Counted as a match |
|---|---|---|---|
| `decided` | The games | Not allowed | Yes. Needs a decided winner (below) |
| `time` | The games (1-0 = win; 1-1 = tie) | Not allowed | Yes. At least one game |
| `concession` | `resultOverride` | Required: `win` or `loss` | Yes. Games already played stay; none are added |
| `administrative` | `resultOverride` | Required: `win`, `loss` or `tie` | Yes |
| `intentional_draw` | `resultOverride` | Required: `tie` | Yes. May have zero games |
| `abandoned` | Games, but not a result | Not allowed | **No.** Status `not_finalized`, excluded from match stats |

Validation also refuses more games than the best-of allows and an unknown `end`.

**The single "decided" definition** (`gamesDecideMatch`): a BO1 is decided by **exactly one game, whatever its result, including a tie**; a BO3 is decided when **someone has 2 wins**. Every check that needs it (new match, game edit, game delete, legacy correction, and the `row_games_mismatch` flag) uses this one function. Undo does not: it restores the exact `before` snapshot and is refused only when the series changed since (see Exact undo).

### Legacy series

A series with no row, or a row with `verification: 'legacy_assumed'`, is counted as finished with its result taken from its games and carries the derived status **`legacy_assumed_finalized`**. How it ended was never recorded and is not invented. It is shown in History and flagged in analysis footnotes, and it is included in statistics. Reconciliation never creates rows for legacy series. A row is only created when a legacy series is explicitly given one (`materializeLegacyRow`, status stays `legacy_assumed_finalized`; undo deletes it again).

**Suspicions** (flagged, never auto-fixed): `bo3_undecided` (BO3 with no 2-win side), `game_number_gap`, `game_number_duplicate`, `mixed_context` (games disagree on session, opponent or version label), and `row_games_mismatch` (more games than the best-of, a verified `decided`/`time` row with no games, or a verified `decided` row whose games do not decide the match).

**Inconsistent series** (`row_games_mismatch`): the row and its games disagree. This is what an old-build device leaves when it deletes the games of a new match (it does not know the `series` table), what clearing data used to leave, and what an in-flight sync looks like when a row arrives before its games. Such a series has `finalized: false` and is **excluded from every statistic** (W/L/T, rates, streak, self-assessments), counted separately as `MatchRecord.inconsistent` and disclosed as "N matches need attention, excluded (see History)". History shows "Check this match" with the reason as visible text; a legacy series offers **Fix**, a verified one offers **Delete** (with undo). The flag is re-evaluated live: it clears as soon as the missing games arrive. Games that arrive before their row have no row yet, so they look like a legacy series (`legacy_assumed_finalized`) until the row lands.

**Manual correction** (`correctLegacySeries`): from History the user picks an `end`, the optional `resultOverride`, and may delete stray games. The result is a `verified` row. Only legacy series can be corrected.

### Which fields can be edited

| Level | Fields | Rule |
|---|---|---|
| Game | `result`, `firstOrSecond`, `gameNumber`, `setupQuality`, `brickLevel`, `pilotScore`, `prizeImpactLevel`, `prizeIssueType`, `prizePlayaroundQuality`, `keyPrizedCards`, `turningPoint`, `keyDecision`, `deadCard`, `standoutCard`, `notes` | Edited per game. `setupQuality` / `brickLevel` are refused per game when `assessmentScope` is `series` |
| Series | `opponentDeck`, `opponentArchetypeId`, `opponentDeckConfidence`, `roundNumber`, `format`, `primaryCause`, `secondaryCause`, `avoidableLoss`, `matchupFamiliarity` | Edited once; written to `series.context` (when a row exists) and to the copy on every game in one transaction |
| Series assessment | `setupQuality`, `brickLevel` | Edited once for the whole series (`updateSeriesAssessment`), written to every game |
| Protected | `id`, `seriesId`, `createdAt`, session fields, `myDeck`, `myDeckVersion`, `myDeckId`, `myDeckVersionId`, `bestOf`, imported-log fields | Never editable after creation. Allowlists are enforced at runtime; any other key is rejected |

### Refusals

- **Deleting or editing a game** (result or other change) that would leave a **verified `decided`** match undecided is refused, with a message to change how it ended first (or delete the whole match). A series that was already undecided stays editable.
- Giving a game a `gameNumber` already used in the same series is refused.
- Deleting the last game removes the row too, except for ends whose result stands without games (`concession`, `administrative`, `intentional_draw`).

### Exact undo

Every repository mutation returns `{ before, after }` snapshots (`row` or `null`, plus the games). `undo` restores exactly the `before` state, including deleting a row that did not exist before and re-adding deleted games. Undo is **refused** (`UndoConflictError`) if the series no longer equals the `after` snapshot, for example because another edit or a sync changed it in between.

---

## Testing Lab (M2)

A **testing plan** is a hypothesis about one deck version, plus per-matchup match targets. Plans live in the `testingPlans` table (`src/db/testingPlanRepo.ts` is the only write path). **A plan stores no counters, rates or progress**: everything is derived on read from the series that carry its id (`src/stats/planStats.ts`).

### TestingPlan

| Field | Type | Notes |
|---|---|---|
| `id` | string | UUID |
| `name` | string | |
| `deckId`, `deckVersionId` | string | Deck and version under test, by id. Locked once the plan has series |
| `deckName`, `versionLabel` | string | Display snapshots, refreshed only when the identity they describe changes |
| `baselineVersionId`, `baselineVersionLabel` | string? | Optional version to compare against: same deck, different from the version under test |
| `hypothesis` | string | What the version is expected to do |
| `format` | `bo1` \| `bo3` \| `mixed` | BO3 means a series with `bestOf === 3`; anything else is BO1 |
| `targets` | PlanTarget[] | `{ archetypeId, archetypeName, targetMatches, targetWinRate? }`. Embedded, one per archetype |
| `skillObjectives` | `never[]` | Reserved for M8; always empty |
| `origin` | `{ kind: 'manual' }` | Meta-derived origins arrive in M4 |
| `revisions` | PlanRevision[] | `{ at, field: hypothesis \| targets \| format, previous }`: a simple change log shown in the plan, not event sourcing |
| `status` | `active` \| `completed` \| `archived` | `completedAt` is stamped on completing and cleared on returning to active |
| `verdict` | `confirmed` \| `rejected` \| `inconclusive`? | Always set by the player (see Plan verdict) |
| `verdictNotes`, `notes`, `conclusions` | string? | Free text |
| `createdAt`, `updatedAt`, `completedAt` | ISO string | |

### Validation rules

| Rule | Where it applies |
|---|---|
| At least one target; each archetype only once | Create and edit |
| `targetMatches` is a whole number of at least 1; `targetWinRate` a whole number from 0 to 100 | Create and edit |
| Version under test belongs to the deck; baseline belongs to the same deck and differs from the version under test | Create and edit |
| Unknown keys are refused at runtime (allowlist), unknown `format` or `status` is refused | Create and edit |
| **Identity lock:** `deckId` and `deckVersionId` cannot change once the plan has any series (`PlanLockedError`) | Edit |
| A `format` change must keep every existing series compatible | Edit |
| Hypothesis, targets and format changes are appended to `revisions` | Edit |

**Duplicate for another version.** To test another version, `duplicatePlan` creates a new *active* plan for a different version of the same deck (never the source's own version): same hypothesis, format and targets, no series, name `<name> (copy)`.

**Delete and archive never delete logs.** Archiving only sets the status. Deleting removes the plan and clears `testingPlanId` on its series and sessions in one transaction; `restorePlan` undoes it (a series or session that joined another plan meanwhile keeps it).

### Membership

Membership is explicit and lives on the series: `SeriesRow.testingPlanId` plus `addedToPlanAt`. A match is **never assigned to a plan automatically**, and no historical log is ever tagged without the player asking.

- **Session default.** `Session.testingPlanId` is the default plan for series logged in that session. Each series may override it or choose none. Starting a session from a plan's sheet creates a testing session with the plan's deck, version, today's date and the plan as default; its `bestOf` follows the plan's format (a mixed plan takes the player's choice, default BO1).
- **Compatibility** (checked when a series is created or added, `checkPlanCompatibility`): the plan must be `active`; the series version must be known and equal `plan.deckVersionId`; the format must be accepted (`bo1` takes BO1, `bo3` takes BO3, `mixed` both). A series with an unknown version cannot join a plan.
- **Retroactive tagging.** A compatible, already-logged series can be added to a plan explicitly (whole series, `assignSeriesToPlan`), or removed again. Undo goes through the series repository's `undo`. A series is **added retroactively** when it was explicitly added (`addedToPlanAt` set) and its match was created before the plan; a series logged straight into a plan has no `addedToPlanAt` and is never retroactive. `addedToPlanAt` is meaningful only together with `testingPlanId`. The plan discloses the count (`PlanProgress.retroactive`: finalized members that meet the rule) and History tags the same series, through one shared rule (`isRetroactive` in `planStats`). A legacy series gets a `legacy_assumed` row when added, so it stays `legacy_assumed_finalized`.
- **Dangling references.** A series may name a plan this device does not have (deleted on another device, or missing from a restored backup). It is kept as it is and reported (`findDanglingPlanRefs`); it is not counted in any plan. History shows it with a visible **Plan missing** chip and a **Clear plan link** action (with undo) that removes the reference.

### Progress

```
progress = Σ min(completed_t, target_t) / Σ target_t
```

| Rule | Detail |
|---|---|
| `completed_t` | Finalized series of this plan whose opponent matches target `t` (`matchesTarget`: exact archetype id) |
| No compensation | A surplus against one matchup never fills the gap in another: each target is capped at its own `targetMatches` |
| Ties count | A tie is a finished match |
| Excluded | `abandoned` series, disclosed as not finalized, and inconsistent series (`row_games_mismatch`), disclosed as needing attention |
| Unknown version | A series whose version is unknown, or is not the plan's version, never counts |
| Extras and off-plan | Matches above a target, and matches against archetypes that are not targets, appear in the stats only (off-plan has its own record) |
| Derived | Computed on every read; nothing is stored |

### Completion versus evidence

Reaching 100% means the planned matches were played. It is **not** evidence that the hypothesis held. Evidence is read from the results themselves: match win rate with its Wilson 95% interval and the `small` flag (n < 10) per matchup and overall, as everywhere else (see Statistics definitions). Marking a plan `completed` and recording its verdict are separate, player-made decisions; neither is derived from progress.

### Baseline comparison

Compares the plan with finalized matches of `baselineVersionId`, taken from **any plan or none**.

| Part | Definition |
|---|---|
| Filters | Format (BO1 / BO3) and session date range (inclusive), applied to the baseline side |
| Per matchup | Same archetype on both sides: record and win rate |
| Overall, **on targets** | Baseline matches against the plan's target archetypes only (the descriptive headline), shown beside **this version on targets**: the plan's own matches against any target, so off-plan matches never enter the comparison |
| Overall, **all** | Every baseline match, as a secondary line |
| **Matchup-adjusted comparison** | Common weights for both versions: `weight_t = targetMatches_t / Σ targetMatches`. Uses only matchups where **both** sides have at least 3 matches; the result is the weighted mean of the win rates over those, renormalized to the covered weight |
| When it is shown | Only when the covered matchups carry at least **50%** of the plan's weight. Otherwise it is hidden, with the matchups lacking data listed |
| Intervals | **None** on the adjusted figure |
| Reading | **Descriptive, historical, not causal.** The baseline was played in another period, against another field, possibly by different pilots; no A/B machinery or significance is claimed |

Legacy-assumed matches in the baseline are flagged. A plan with no baseline shows no comparison.

### Plan verdict

`verdict` (`confirmed` | `rejected` | `inconclusive`) with `verdictNotes` is the outcome of the **plan**: always set by the player, never computed. It is **independent of the version verdict** (`DeckVersion.hypothesisVerdict`, recorded once a version is superseded): the two can differ, and neither writes the other.

### Plan templates (JSON)

A template shares a plan's shape without any row ids (`src/utils/planJson.ts`, validated with Zod, `kind: "lgs-testing-plan"`, `version: 1`). The deck and version are exported as **name + label**; targets carry an archetype id and/or name.

```json
{
  "kind": "lgs-testing-plan",
  "version": 1,
  "name": "Second Boss test",
  "deck": { "name": "Charizard ex", "versionLabel": "v1.1.0" },
  "hypothesis": "A second Boss fixes the prize trade",
  "format": "bo1",
  "targets": [
    { "archetypeId": "gholdengo-ex", "archetypeName": "Gholdengo ex", "targetMatches": 4, "targetWinRate": 50 }
  ]
}
```

Optional: `baselineVersionLabel`, `notes`, `targetWinRate`, `archetypeId`. Import is a **draft for review**, never an automatic save: the version is preselected only on a unique exact deck-name and label match, targets resolve by id, then exact name, then a list of similar names. **Importing never creates decks, versions or archetypes**; an unresolved piece must be picked from what already exists. Invalid files produce a plain message, never a schema dump.

### Sample plan

"Load sample data" (Settings) also creates one sample plan, *Second Boss test (sample)*: a BO1 plan for the sample deck's second version against its first, with Charizard and Gholdengo targets and one off-plan Miraidon match. Removing the sample data deletes it through `deletePlan`, so a real match that joined it is released, not deleted.

### Mobile bento components

Mobile pages use a bento layout (`src/components/bento/`): `BentoGrid` (two columns, 12 px gap, optional group label), `BentoTile` (sizes `1x1`, `2x1`, `2x2`; tones; a link, a button or static), and `StatTile` (label, value, sub-line with the denominator). The mobile navigation (`MobileNav`) shows Home, Log, History and Stats in the bar and a *More* sheet of bento tiles that reaches every other screen, including **Testing Lab** (`/testing`). Routes: `/testing`, `/testing/new`, `/testing/:planId`, `/testing/:planId/edit`. Desktop keeps full functionality.

### M2 fixes worth knowing

| Fix | Effect |
|---|---|
| Creating a session ends **every** other active session | The old query looked for `isActive` equal to the number 1, which never matches a boolean (IndexedDB cannot index booleans), so earlier active sessions stayed active. It now scans for `isActive` and ends them in the same transaction that adds the new session. Plan logging relies on exactly one active session |

The archetype seeding fix (the hook no longer writes the bundled seed inside its live query; `ensureArchetypeSeed()` seeds once at startup, idempotently) shipped at the M1 tip, before M2.

---

## Meta Intelligence (M3)

Tournament data from Limitless Play (downloaded) and from official datasets (imported by hand), with archetype mapping and competitive periods. Provider, queue, budget and dataset format: `LIMITLESS_INTEGRATION.md`. Routes: `/meta` (Overview), `/meta/tournaments` (Explorer), `/meta/tournaments/:id` (Detail).

### Personal tables (schema v6, synced, in the backup)

Ids are deterministic so two devices converge.

| Table | Fields | Notes |
|---|---|---|
| `archetypeMappings` | `id` = `${provider}:${externalId}`, `provider`, `externalId`, `archetypeId`, `mappedBy` (`auto` \| `user`), `createdAt`, `updatedAt` | Which local archetype an external archetype counts as. Automatic sync only adds rows (exact id or exact name match); it never edits or deletes one, so a `user` mapping always wins |
| `competitivePeriods` | `id`, `name`, `format`, `platform` (`live` \| `in_person` \| `any`), `effectiveFrom`, `effectiveTo?` (YYYY-MM-DD, inclusive), `legalExpansions[]`, `regulationMarks[]`, `source` (`bundled` \| `user`), `verification` (`verified` \| `unverified`), `version` | Seeded from `src/data/competitivePeriodSeed` at startup (`ensurePeriodSeed()`): missing bundled rows are added, bundled rows with a lower `version` are replaced, `user` rows are never touched. Editing a bundled period turns it into a `user` row with `version + 1` |
| `tournamentPeriodOverrides` | `id` = `tournamentId`, `tournamentId`, `periodId`, `createdAt`, `updatedAt` | A period chosen by hand for one tournament. Resolution: override, else the covering period (UTC day of the start, platform that fits) with the latest start |

Snapshot rule: anything personal that depends on external data stores its own copy, so clearing `lgs-meta` never changes a plan, a mapping or a period.

### `lgs-meta` (separate database, never synced)

A plain `Dexie('lgs-meta')` instance: never given the cloud addon and never in the backup, except the official imports the export opts into. Clearing a provider's cache drops its non-pinned tournaments, their child rows, its sync jobs and discovery runs; it keeps the rate budget, the queue pause flag, official imports and tournament links.

| Table | Key | Indexes | Contents |
|---|---|---|---|
| `tournaments` | `id` | `provider`, `date`, `players`, `importId` | One record per source tournament (`limitless-play:<id>`, `manual-import:<source>:<externalId>`), with classification, phases, data levels held (`granularity`), provenance and `pinned` |
| `standings` | `id` | `tournamentId` | Per-player record and archetype |
| `decklists` | `id` | `tournamentId` | Per-player decklist |
| `pairings` | `id` | `tournamentId` | Per-round pairings with a normalized outcome |
| `aggregateMeta` | `id` | `tournamentId` | Archetype counts from an aggregate-only official dataset |
| `aggregateMatchups` | `id` | `tournamentId` | Archetype-vs-archetype counts from an aggregate-only official dataset |
| `externalArchetypes` | `id` | `provider` | External archetypes seen, for the mapping screen |
| `syncJobs` | `id` | `status`, `[status+priority]`, `tournamentId` | Persistent queue, one job per request; holds the endpoint's status, `fetchedAt` and `lastError` |
| `discoveryRuns` | `id` | `startedAt` | Tournament list paging runs |
| `rateBudget` | `id` | | Request timestamps per provider and the 429 pause; never reset by reloads or cache clears |
| `officialImports` | `id` | `importedAt` | Manual imports: source, levels, tournament ids and the validated dataset verbatim (`document`). Pinned: cache cleanup never deletes them |
| `tournamentLinks` | `id` = sorted `${a}\|${b}` | `a`, `b`, `status` | Two records of the same event across sources; suggested, counted only once confirmed |
| `syncState` | `id` | | Queue-wide pause flag (v2 of `lgs-meta`) |

Meta filters are preferences: they live in localStorage (`lgs.meta.filters.v1`) and the URL, never in a database.

---

## Connected testing (M4)

The meta becomes something to test against: a matchup matrix, weekly trends, an archetype page, "You vs the field" (benchmarking), saved snapshots and testing plans built from a snapshot. Every M4 view reads the local data only: it never downloads and never enqueues a download; missing data shows its coverage and links to `/meta` or `/meta/tournaments`, where the download prompts live. Routes: `/meta/matchups`, `/meta/trends`, `/meta/benchmark` (`?snapshot=`, `?archetype=`, `?version=`, `?format=bo1|bo3`), `/meta/archetypes/:id`, `/meta/snapshots`, `/meta/snapshots/:id`, `/testing/from-meta` (`?snapshot=`). The Meta overview links to them with the Matchups, Trends, You vs the field and Snapshots tiles, and its Top archetypes tile has **Save snapshot**.

### Personal schema v7 (synced, in the backup)

Schema v7 of `pokemon-tracker` only declares one new table, `metaSnapshots: '&id, createdAt'`, with no `upgrade()` and no data transformation (Dexie Cloud rule); versions 1 to 6 are unchanged. (v8 adds `aiReviews` for M6, documented with that milestone.) `lgs-meta` stays at v2.

Two optional fields on existing rows, no migration:

| Field | Meaning |
|---|---|
| `Deck.archetypeId?` | The competitive archetype the deck plays |
| `DeckVersion.archetypeId?` | Overrides the deck's archetype for this version |

**Effective archetype** of a version (`effectiveArchetypeId`, `src/stats/benchmark.ts`): its own `archetypeId`, else its deck's, else none. A version with none is left out of "You vs the field" and counted as unmapped.

### `MetaSnapshot`

A frozen copy of one meta view (`src/types/index.ts`, built by `buildSnapshot`, `src/meta/snapshotBuild.ts`, stored by `saveSnapshot`, `src/db/snapshotRepo.ts`).

| Field | Content |
|---|---|
| `id`, `name`, `createdAt` | A UUID generated on save; a name of at most 80 characters |
| `methodology` | The `MethodologyVersion` the figures were computed with (below) |
| `filters` | The meta filters at save time |
| `sources` | Every tournament counted: provider, external id, name, date, data levels held; sorted by date, then provider:externalId |
| `period` | The current competitive period at save time (`id`, `name`, `version`) or null |
| `coverage` | `tournaments`, `tournamentsWithData`, `totalEntries`, `classifiedEntries`, `pairingTournamentsWithData`, `totalPairings`, `validPairings`, optional `aggregateMatches`, `exclusions`, `provisional` |
| `archetypes` | Per archetype: `entries`, the official record and its entries, and `nameAtTime` / `iconsAtTime` copied from the catalog; sorted by entries, then id |
| `matchupCells` | The matrix cells with n > 0 |
| `frozenMappings` | The archetype mappings in force at save time |
| `dataRange` | UTC days: the filter window (`from`, `to`) and the first and last event in `sources` |

**Immutable.** A snapshot is never edited and cannot be renamed. Rendering it never reads `lgs-meta`, the mappings or the live catalog, so clearing downloaded data, remapping an archetype or renaming a custom one leaves it exactly as saved. It cannot be deleted while a testing plan was made from it (the delete and the check share one transaction). A restore adds missing snapshots and never changes an existing one.

**Exclusion keys.** `coverage.exclusions` stores prefixed keys: `pairing.*` (`multideck`, `phaseFiltered`, `bye`, `doubleLoss`, `unknownOutcome`, `unclassified`), `aggregate.*` (`mirror`, `unmapped`, `duplicate`, `phaseUnknown`) and `share.*` (`unclassified`, `multideck`). They are written and read only through `src/meta/snapshotExclusions.ts` (`snapshotExclusionsFromMatrix`, `snapshotShareExclusions`, `matrixExclusionsFromSnapshot`, `exclusionLabel`); a missing key reads as 0. The same module holds the one label table: the matrix's "Valid pairing record" sheet (`MATRIX_EXCLUSION_ROWS`) and the snapshot page name the same counts with the same words.

**Size.** A snapshot syncs as one record. The save sheet shows its size; above 1 MB it warns "Large snapshot" and the button reads **Save anyway**.

### Methodology versions

`MethodologyVersion` (`src/meta/methodology.ts`) names the rule versions a figure was computed with (spec 6.9). A meta plan copies its snapshot's methodology. Bump a string when its rule changes.

| Field | Current value |
|---|---|
| `statsDefinitions` | `lgs-stats-6.3/1` |
| `aggregationRules` | `sum-then-divide/1` |
| `exclusionRules` | `valid-pairing/2` |
| `allocationAlgorithm` | `largest-remainder/1` |
| `period` | `{ id, version }` of the current period, or null |
| `mappingSet` | `ms1-` + FNV-1a 32 over the sorted `provider \t externalId \t archetypeId` lines of the frozen mappings, so the same set gives the same id in any order |

### Matchup matrix

Built by `buildMatrix` (`src/meta/matrix.ts`) over the deduplicated tournaments of the filters, rows in meta share order. It is the **Valid pairing record**; the official tournament record (standings) is never merged into it and never appears in a cell.

- **Orientation.** Cell (A, B) holds every counted match of an A pilot against a B pilot, from A's side; each non-mirror match also adds its flip to (B, A). The rate is W / (W + L + T), so ties count in the denominator and an even matchup with ties shows both sides below 50%.
- **Sources per tournament.** Individual pairings when held, else official aggregate matchup counts when held. A pairing counts when it has two players, both archetypes classified and a known outcome; exclusions, in precedence order: multideck event, other phase, bye, double loss, unknown outcome, unclassified archetype.
- **Aggregate rows.** When both orientations of a pair are present, only the row whose resolved A < B counts and the other is a duplicate (each match counted once). Aggregate mirror rows and rows with an unmapped archetype are excluded and counted (the dataset's mirror semantics are unknown). Aggregate rows carry no phase: under a phase filter they are left out and counted as "without phase", and an aggregate-only tournament then has no matchup data.
- **Mirrors.** A mirror match (A against A) with D decided and T tied matches is stored once as `{ W: D, L: D, T: 2T, n: D + T }`: the rate is 50% unless ties lower it, n is the number of mirror matches, and a mirror cell shows counts and rate with no interval.
- **Overall rate and "Include mirrors".** An archetype's overall rate sums its non-mirror cells; the interval always uses non-mirror matches only. Mirrors are off by default (preference `lgs.meta.matrix.mirrors`, shared by the matrix, trends and archetype pages). When the Include mirrors switch is on, the rate counts each mirror match once as a win and once as a loss (a tied one twice as a tie) while n counts each mirror match once, so the rate cannot be re-derived from the line shown. One wording everywhere (`overallLine`, `src/components/meta/format.ts`): mirrors on, `4-1-1 non-mirror · n = 10` and "Includes 4 mirror matches; the interval uses non-mirror matches only"; mirrors off, `4-1-1 · n = 6` and "4 mirror matches not counted"; no mirror cell, no note. The mirror's own W-L-T are never printed.
- **Coverage.** "Based on X of Y matching tournaments". Y = every tournament that matches the filters, **including those still waiting for details** (a setting, best-of or phase filter needs them; `buildMatrix` takes their number as `pending`), exactly as the Overview, Trends and the archetype page count them. X = tournaments with pairings, or with aggregate matchup counts when no phase filter is on. One rule for every page: the Overview, the matrix, the archetype hero and rate tile, the benchmark and the save sheet read the same line for the same filters.
- **Provisional.** When X < Y (so whenever a tournament waits for details or has no matchup data) or a tournament is not completed. A snapshot stores `coverage.tournaments` = Y and `coverage.provisional` = the share's flag or any tournament waiting for details; its cells read provisional when that flag says so or when `pairingTournamentsWithData < tournaments`.
- **Small sample.** n < 10.
- **Desktop grid.** Defaults to the top 8 archetypes with chips 8 / 12 / All (preference `lgs.meta.matrix.topN`); headers stay visible while the grid scrolls. On a phone the row picker and the chosen archetype's matchups come first, and the same grid (same chips) follows in a scrollable region. Tapping a cell opens its sheet with the counts, rate, interval and coverage line.

### Trends

Weekly buckets start on Monday (UTC); a week clipped by the window shows its real range. Share per week = the archetype's entries / classified entries of that week. **"Small sample" also applies to weekly share cells**, with the week's classified entries as the sample (n < 10). The weekly win rate follows the matrix rules above, with the same Include mirrors switch and line.

### Benchmarking ("You vs the field")

`benchmark()` (`src/stats/benchmark.ts`, spec 6.10) puts my record against each opponent archetype next to the field's cell (A, B) of the matrix, where A is the archetype my version plays: never next to B's overall rate. It compares **every finalized match of the mapped versions, at any date**, with the field defined by the filters or by a snapshot (`?snapshot=`); the page states this basis. **BO1 / BO3 applies to my side only** (the field is the filtered meta). Excluded and counted, finalized series only: no version id, a version of another archetype, a version with no archetype (or no longer on this device), no opponent archetype. Not-finalized series never count. Descriptive only: no claim that a difference is significant.

### Plans from the meta

`/testing/from-meta` builds targets from a saved snapshot (`metaTargets`, `src/stats/metaPlan.ts`) with one of two strategies. Defaults: budget 30 matches, top 8 archetypes, at least 2% share, 1 match per target, 10 matches per cell.

- **`share`**: weight = the archetype's entries.
- **`matchup_risk`**: weight = entries × (L + T) / (W + L + T) of the cell (my deck's archetype, B), from the snapshot. A cell with fewer than the minimum matches is an **unknown matchup**: with `unknownCells: 'minimum'` it gets only the minimum, with `'exclude'` it is left out. **Unknown is never 50%.**

`allocate()` (`src/stats/allocate.ts`, largest remainder): each target first gets its minimum; the rest of the budget is split by weight (weights scaled by the largest one, so no overflow or NaN); whole parts first, then the leftover matches by largest fractional remainder, ties to the smaller archetype id. Pure and deterministic, and a feasible result always sums to the budget exactly. Infeasible results are explained, never silent: `invalid_budget`, `no_candidates`, `budget_below_minimum` (with the total needed) and `zero_weight`. Unclassified entries are never allocated.

The plan's targets stay editable. The plan stores `origin: { kind: 'meta', snapshotId, strategy, params, methodology }` (params: budget, topN, minShare, minPerTarget, the allocation, and for `matchup_risk` the deck archetype, minimum cell matches and unknown-cell policy). A plan whose snapshot is gone (deleted on another device, say) keeps its origin and targets and reads "Snapshot missing". Duplicating a plan keeps its meta origin; plan JSON templates carry no origin. Target names on the plan list and the plan detail come from the live archetype catalog (the stored `archetypeName` only when the archetype is gone); the origin card stays frozen to the snapshot.

**Snapshot modes.** The matrix (`/meta/matchups?snapshot=`) and the benchmark (`/meta/benchmark?snapshot=`) link back to their snapshot and show opponent names as plain text, since the archetype page shows the current meta. The plan builder's back arrow returns to where it was opened from.

### Preferences

localStorage only: `lgs.meta.matrix.topN`, `lgs.meta.matrix.mirrors`.

---

## AI review foundation (M6)

One imported game can be reviewed by a language model, on request, after a per-device consent. The review is stored as its own row and never changes a match, series, session, deck or plan field. How the review runs (server, limits, privacy, the owner's checklist): `AI_REVIEW.md`. Route: `/history/:id/review`; History offers **Review with AI** on games that have an imported log, and Settings has an "AI review" section (status and consent; no key field).

### Personal schema v8 (synced, in the backup)

Schema v8 of `pokemon-tracker` only declares `aiReviews: '&id, gameId, seriesId, inputHash, createdAt'`, with no `upgrade()` and no data transformation (Dexie Cloud rule); versions 1 to 7 are unchanged. Like every `pokemon-tracker` table, `aiReviews` syncs through Dexie Cloud when sync is on, and it is in the backup (bundle v6). Ids are `crypto.randomUUID()`. Consent is not a row: it is a per-device `localStorage` entry (`lgs.ai.consent.v1`, compared with `CONSENT_VERSION`, now 2) and never syncs, so one device never opts in another.

### `AiReview`

`src/ai/types.ts`. Only completed reviews are stored: a failed, refused or cancelled attempt leaves no row (a paid answer that arrives just after Cancel is still saved, and the screen says so).

| Field | Meaning |
|---|---|
| `id` | Random UUID |
| `kind` | `game` (M6 writes only this). `series` is reserved for the M7 synthesis and has no `gameId` |
| `gameId?` | The reviewed game (`matchLogs.id`) |
| `seriesId` | The game's series |
| `inputHash` | Idempotency key: `sha256(canonicalJson({ parserVersion, promptVersion, model, tier, cardDataVersion, input }))` of what the device requested. A row with the same hash is reused instead of paying again |
| `contentHash` | Staleness key: `sha256(canonicalJson({ parserVersion, input }))`. Ignores model, prompt, tier and card data |
| `parserVersion` | Log parser version (2) |
| `promptVersion`, `model`, `tier` | The server's prompt version, the model that answered, `quick` or `deep` |
| `cardDataVersion` | `dataVersion` of the card knowledge artifact the server used (`none` while there is no artifact) |
| `output` | The model's review: `summary`, `outcomeAssessment` (`decided_by_play` \| `decided_by_variance` \| `mixed` \| `insufficient_evidence`), up to 8 `findings` (id, turn, kind, category, severity, claim, reasoning, suggestion, basis, confidence, one to six evidence references) and `limitations` |
| `feedback` | The player's answer per finding id: `{ verdict: 'agree' \| 'disagree' \| 'unsure', note?, at }`. Written as the key path `feedback.<id>`, so two devices answering different findings merge per property |
| `toolCalls` | Every data request the reviewer made: tool name, who ran it (client or server), arguments, status, error code, bytes, provenance, coverage, truncation |
| `usage` | `inputTokens`, `outputTokens`, `rounds` |
| `droppedFindings`, `clampedFindings` | Findings the server dropped because none of their evidence exists, and findings whose `high` confidence it lowered to `medium` (an inferred basis or a cited event that was not observed). Text clamping is not counted |
| `createdAt`, `updatedAt` | ISO timestamps; `updatedAt` moves with feedback |

`canonicalJson` (`src/ai/reviews/hash.ts`) sorts keys, normalizes to NFC and refuses anything that is not plain JSON, so the same input hashes the same in every browser and in Node.

### Staleness, idempotency and orphans

- **Stale** is derived on read, never stored: a review is stale when the game's current `contentHash` differs from the stored one (a changed log, result or deck context). The review screen shows a banner; nothing is rewritten.
- **Idempotency is best effort**: two devices reviewing the same game at the same time can both pay and, after sync, show two rows with one `inputHash` (the limits are listed in `AI_REVIEW.md`).
- **Orphans**: a review whose game is not on this device (deleted on another device, say) is hidden, not deleted, so a game that arrives late or comes back through an undo or a restore finds its review again. "Clear all data" removes orphans too.

### Delete cascade and undo

Deleting a game, a match or a session deletes the reviews of those games (and the series reviews of a series left without games) **in the same transaction** (`src/db/seriesRepo.ts`, `src/hooks/useSessions.ts`). Undo puts them back identically, feedback included; an undo refused because the match changed since restores no review. Deleting one review on its screen offers its own undo. "Clear all data" in Settings empties `aiReviews`, and removing the sample data deletes the reviews of the sample games and series it removes.

---

## Card knowledge (M5a)

Static card data, built by a maintainer script from TCGdex (MIT) and read by the app and by M6. It is **not in Dexie and not in the backup**: no schema change, backup bundle version unchanged. Source decision, licence, rebuild procedure and the checks still pending are in `CARD_KNOWLEDGE.md`.

- **Artifact path:** `public/cards/card-knowledge.v1.json` (`format: lgs-card-knowledge`, `schemaVersion: 1`), committed, never built by `yarn build` or on Vercel. Until the owner runs the first real build the file does not exist; the Settings "Card data" section then shows its error state, and the AI review server (`server/ai/cardKnowledge.ts`) reads the same file and falls back to no card data when it is absent. Types and lookups: `src/cards/` (`src/cards/index.ts`).
- **Record fields (`CardRecord`):** `key`, `setCode`, `number`, `name`, `supertype`, `subtypes`, `stage`, `evolvesFrom`, `hp`, `types`, `attacks {name, cost, damage, text}`, `abilities {name, type, text}`, `rulesText`, `weaknesses`, `resistances`, `retreatCost`, `regulationMark`, `legality {standard, expanded}` (`legal`, `not_legal` or `unknown`), `rarity`, `rulesId`, `gaps`, and provenance (`source`, `sourceId`, `sourceSetId`, `sourceUpdatedAt`, `retrievedAt`). Sets: `code`, `sourceId`, `name`, `series`, `releaseDate`, `total`.
- **Key rules:** `SETCODE|number`, built from a set code and a number passed as two arguments (`cardKey`, `lookupByKey`): the set code is upper-cased, the number is trimmed with leading zeros removed from all-digit numbers and other numbers upper-cased. Set `SSP` with `076` and set `ssp` with `76` give the same key `SSP|76`; a single string such as `SSP 076` is not parsed.
- **Name rules:** compared with accents, case, apostrophes and spacing folded; "Basic Psychic Energy" equals "Psychic Energy". A name whose prints have different rules is `ambiguous` and lists every variant; there is no fuzzy matching.
- **Reprint rule:** same normalized name and same `rulesId` (hash of the printed gameplay fields; rarity, mark, legality, set and number excluded).
- **Gaps:** `regulationMark`, `legality`, `text`, `hp`, `retreat`. A missing regulation mark means `regulationMark: null` and Standard legality `unknown`, never Standard `not_legal`; Expanded legality is passed through from the source, so an unmarked card can be `not_legal` in Expanded with no gap. Basic Energy is legal by game rule.
- **Limitations:** rule-box text is not provided by TCGdex (permanent `field_not_in_source` entry); any key present more than once becomes a `key_collision` and lookups return every candidate (the planning notes expected this for `30C`, shared by the TCGdex sets `30th` and `30th-c`; whether their numbers really overlap has not been observed); the newest set may lack regulation marks; scope is TCGdex series `sv` and `me` without `mfb`.
- **Where it is used:** the Settings "Card data" section loads the file only when tapped and shows version, source and licence, counts and gaps.

---

## What the App Currently Computes

### Dashboard (Home, desktop)

- Total matches across all sessions
- Global match win rate (see Statistics definitions)
- Global record `W–L–T`
- Total session count
- **Per-deck performance**: grouped by deck id (`myDeckId`): W, L, T, total, win rate %; logs without a resolvable deck id are grouped by name and labeled `(unlinked)`
- **Top matchups** — grouped by the series context: `opponentArchetypeId` when linked, otherwise the exact `opponentDeck` text: W, L, T, total, win rate %
- Recent form strip — last 30 results in order

### Active session panel

- Session W/L/T/total
- Win rate for current session
- Last 26 results strip (current session only)
- Current streak (win/loss/tie + count)

### All-time panel (shown in right column during active session)

- Total, win rate, wins, losses (all time, across all sessions)

---

## Statistics definitions

One implementation in `src/stats/matchStats.ts`. The unit is the **match** (a finalized series), never the game.

| Metric | Definition |
|---|---|
| Match | A finalized series. `abandoned` is excluded (counted separately as not finalized); inconsistent series (`row_games_mismatch`) are excluded and counted separately as `inconsistent`; legacy-assumed series are included and flagged |
| **Match win rate** | `W / (W + L + T)` |
| Tie rate | `T / (W + L + T)` |
| Win rate excl. ties | `W / (W + L)`; only where explicitly labeled, never compared with match win rate |
| n = 0 | **No data**. Never shown as 0% or 50% (`matchWinRate` returns null) |
| Interval | Wilson 95% on `W` of `W + L + T`. **Descriptive** under a binomial assumption; it does not correct for dependence between matches of the same player, session or tournament |
| Small sample | `small` when n < 10 |
| Aggregation | Sum counts, then compute; never average percentages |
| Streak | Current run of equal match results, newest first; counts matches |
| Setup / brick | Per game, except where the answer is series-scoped; denominators say "games" or "series" |

Ties count as non-wins, so a win rate and the rate of the opposite side sum to `1 - tie rate`.

## Intentional number changes in v1.5.0

These figures moved on purpose; everything else computes as before.

| Where | Before | Now |
|---|---|---|
| DeckVersions match win rate | Grouped by `name::label` | Match win rate selected by version **id** |
| Stats, session-type performance | Per game | Per match |
| Home, deck performance | Grouped by deck name | Grouped by deck **id**; logs without a deck id fall back to the name and show `(unlinked)` |
| Streak | Counted games | Counts matches |
| Setup / brick | Counted per game | Counted **once per series** for series-scoped assessments (QuickLog and FullLog BO3), and for legacy BO3 series whose games carry identical values; otherwise per game |
| History counts | Included every series | Exclude unfinished (abandoned) and inconsistent matches |
| Sessions list | Own win rate, `wins / matches` over games only | Shared match stats per session (rows included: overrides honored, zero-game matches counted, abandoned and inconsistent excluded; No data when n = 0) |
| BO1 tie | Asked how the match ended | Counts as a decided match (one game, any result); no longer asks |

---

## Probability Analysis — Available Dimensions

The full data set supports the following probability computations. Fields marked `*` are **always** present; others are optional but frequently filled.

### 1. Win rate by first/second

```
P(win | went_first)  vs  P(win | went_second)
```
Fields: `result*`, `firstOrSecond*`

This is the highest-signal single variable. In standard, going first has no draw but opponent goes first next turn. Empirical first/second win rate vs. meta expectations is immediately useful.

### 2. Win rate by opponent deck

```
P(win | opponentDeck = X)
```
Fields: `result*`, `opponentDeck*`, `opponentDeckConfidence`

Filter by `opponentDeckConfidence = 'certain'` for cleaner signal. Cluster by archetype if opponent names vary (e.g. "Charizard ex", "Charizard", "Char").

### 3. Win rate by setup quality

```
P(win | setupQuality = k)  for k in {1,2,3,4,5}
```
Fields: `result*`, `setupQuality*`

Threshold analysis: at what setup quality does win probability cross 50%? Useful for deck consistency evaluation.

### 4. Win rate by brick level

```
P(win | brickLevel = X)
```
Fields: `result*`, `brickLevel*`

Complement to setup quality. `brickLevel = 'heavy'` is your floor.

### 5. Loss attribution

```
P(cause = X | loss)  — relative frequency of each loss cause
P(avoidable | loss)  — avoidable loss rate
```
Fields: `result*`, `primaryCause*`, `avoidableLoss`, `secondaryCause`

Split by `avoidableLoss` to separate pilot error losses from structural/matchup losses. High `avoidableLoss` rate → practice problem. High `matchup_disadvantage` → list/metagame problem.

### 6. Prize impact frequency

```
P(prizeImpact = 'decisive' | loss)
P(prizeImpact >= 'major')  — how often prizes are materially relevant
```
Fields: `prizeImpactLevel`, `result`, `prizePlayaroundQuality`

Cross with `prizePlayaroundQuality` to measure: when prizes mattered, how well did the player respond?

### 7. Familiarity effect

```
P(win | familiarity = X)  for X in {new, some, comfortable, expert}
```
Fields: `result*`, `matchupFamiliarity`

Tests whether practice against specific matchups translates to better results.

### 8. Pilot score vs. result correlation

```
E[pilotScore | win] vs E[pilotScore | loss]
```
Fields: `result`, `pilotScore`

Self-reported quality. Weak signal on its own (self-report bias) but useful when cross-correlated with `avoidableLoss`.

### 9. BO3 game-level analysis (when `bestOf = 3`)

Each game is a separate row. Group by `seriesId` to reconstruct series (legacy logs were backfilled; see Data Quality Notes). 

Possible:
- Win rate in G1 vs G2 vs G3 (`gameNumber`)
- G1 win → series win correlation
- First/second distribution across games in a series

### 10. Session type performance

```
P(win | sessionType = X)
```
Fields: `result*`, `sessionType*`. Computed per match since v1.5.0.

Do results in testing translate to events? Is performance at regionals vs. league different?

### 11. Deck version regression

```
P(win | deckVersion = V)  over time
```
Fields: `result*`, `myDeckVersionId`, `sessionDate*`. Select by `myDeckVersionId` (since v1.5.0), never by label; logs with an unknown version are excluded.

Each version is a discrete list change. Win rate delta between versions is the clearest signal of whether a list change was an improvement.

### 12. Location / meta read

```
P(opponent = X | location = Y)  — meta distribution per location
```
Fields: `opponentDeck*`, `location*`

Useful for prep: which decks show up at a given store or event?

---

## Data Quality Notes

- `opponentDeck` is free text → needs normalization/clustering for aggregate stats (no enforcement on input)
- `primaryCause` is required **only on non-wins** → on wins the field is stored as `''`
- BO3: games are linked by `seriesId` (see `src/utils/series.ts`). Logs written before v3 were backfilled by grouping on session + round + opponent, splitting whenever the game number restarts
- `prizeImpactLevel`, `prizePlayaroundQuality`, `keyPrizedCards` are only prompted when prize impact ≠ none/undefined
- `gameNumber` is set by the repository on every new match: 1, 2, 3 in play order, so a new BO1 game is always 1. Legacy BO1 logs may lack it
- `myDeck` / `myDeckVersion` are display snapshots at log time: if the deck is renamed later, historical logs keep the old name. Identity is `myDeckId` / `myDeckVersionId`, undefined (unknown) on logs whose session could not be resolved
- `primaryCause` / `opponentDeck` and the other series-level fields are repeated on every game of a series; the series edit path keeps the copies in agreement
- Matches logged before v4 are `legacy_assumed_finalized`: counted, flagged, `end` never recorded

---

## Export

### Full export (JSON bundle) — `/export`

`buildExportBundle` (`src/utils/exportBundle.ts`) writes a single self-describing file, **bundle version 6**: matches grouped by series with their games inside, `seriesRows` (the raw `series` table, so zero-game series survive), `testingPlans`, decks with every version's decklist, roles, card count and a **diff against the previous version**, sessions, archetypes, the M3 personal tables (`archetypeMappings`, `competitivePeriods`, `tournamentPeriodOverrides`), the saved `metaSnapshots` (v5), the `aiReviews` (v6), optionally `officialImports`, and a `summary`.

| Part | Content |
|---|---|
| Each `matches[]` entry | `seriesId`, `result`, `gamesWon`, `gamesLost`, `date`, opponent, my deck labels, plus `end`, `status` (`verified` \| `legacy_assumed_finalized` \| `not_finalized`), `resultOverride` `testingPlanId` when the match is in a plan, and `inconsistent: true` when the series is flagged `row_games_mismatch`; `games` is empty for a series recorded with no games |
| `summary` | Counts of matches, games, sessions, decks, `testingPlans`, `metaSnapshots`, `aiReviews`, `notFinalizedMatches`, `inconsistentMatches`, `legacyAssumedMatches`; `overallWinRate` = match win rate with a Wilson 95% interval, **`null` when there are no matches** |
| `codebook` | Defines every field and states the caveats an analysis would otherwise get wrong: which numbers are self-reported, that `primaryCause` describes the match and is empty on wins, that `unseenCards` means prized *or* still in the deck. Entries added in v2: `myDeckVersionId`, `end`, `status`, `legacy_assumed_finalized`, `resultOverride`. Added in v3: `testingPlans`, `testingPlanId`, `addedToPlanAt`. Added in v4: `archetypeMappings`, `competitivePeriods`, `tournamentPeriodOverrides`, `officialImports`. Added in v5: `metaSnapshots`, `archetypeId` (deck and version), `origin` (manual or meta plan). Added in v6: `aiReviews` (what a review is, that it never changes match fields, and what `toolCalls`, `feedback`, `inputHash` and `contentHash` mean) |
| `archetypeMappings`, `competitivePeriods`, `tournamentPeriodOverrides` (v4) | The personal v6 tables, as stored. Always present (empty arrays when there is nothing) |
| `metaSnapshots` (v5) | Every saved snapshot, as stored. Always present (empty when there is none). Deck and version rows carry their optional `archetypeId`, and plans their `origin`, as stored |
| `aiReviews` (v6) | Every stored AI review, as stored, feedback and tool calls included, orphans included. Always present (empty when there is none). Written whatever the raw log box says: a review holds only anonymized text, never the raw log |
| `officialImports` (v4, optional) | The stored documents of manual official imports (format `lgs-official-dataset` v1), written only when the Export page box **Include imported official datasets (N)** is ticked. The box shows only when at least one import exists and is off by default. The `lgs-meta` provider cache (tournaments, standings, pairings, decklists, jobs, budget) is never in the bundle: it can be downloaded again |

Raw game logs are optional to keep the file small.

The Export page refuses the full export ("Nothing to export yet") only when nothing of the user's own exists: no matches, series, sessions, decks, versions, plans, mappings, period overrides, snapshots, AI reviews or included official datasets, no user period and no custom archetype.

`parseExportBundle` reads it back and refuses anything that is not one of our exports (wrong format, a newer bundle version, missing matches or decks). **`seriesRows` are validated on restore**: each must have string `id`, `sessionId`, `createdAt`, `updatedAt`, an object `context` and a valid `verification`; otherwise the whole restore is refused as malformed. **`testingPlans` are validated too** (string ids and labels, a targets array); malformed plans refuse the whole restore. A plan's `revisions`, `skillObjectives` and `origin` may be absent in an older or hand-made file: the reader leaves them absent (see the merge rule). **The v4 tables are validated the same way** (mapping `id`, `provider`, `externalId`, `archetypeId`, `mappedBy`; period fields and enums; override `id`, `tournamentId`, `periodId`), and every `officialImports` entry must pass the official dataset schema; anything malformed refuses the whole restore. A v1, v2 or v3 bundle restores as before and leaves the M3 tables and `lgs-meta` untouched. **`metaSnapshots` (v5) are validated** field by field (`SnapshotShape`, `src/meta/snapshotShape.ts`): string `id`, `name`, `createdAt`; the methodology strings and period; the filters; `sources` and `frozenMappings` rows; `period` (object or null); every coverage count, the exclusions record and the provisional flag; `dataRange.from` and `.to`; each archetype row (id, names, icons, entries, record) and each matchup cell (`a`, `b`, `W`, `L`, `T`, `n`). Unknown keys still pass. One snapshot that fails refuses the whole file with "This backup has malformed meta snapshots and was not restored", and nothing is written. A stored snapshot that fails the same check (one written before this check existed) shows on the Snapshots pages as "This snapshot cannot be read" with a confirmed Delete, instead of breaking the page; the matrix and the benchmark in snapshot mode show the same notice with a link to it, the plan builder never lists or opens it, and a plan's origin card reads it as missing. A v1 to v4 bundle restores as before and leaves the snapshots untouched. **`aiReviews` (v6) are validated** (`ReviewShape`): string `id`, `seriesId`, `inputHash`, `contentHash`, `createdAt`, `updatedAt`; `kind` `game` or `series`; an `output` object with a string `summary` and a `findings` array; a `feedback` object. Unknown keys pass. One review that fails refuses the whole file with "This backup has malformed AI reviews and was not restored", and nothing is written. A v1 to v5 bundle reads as having no reviews. A bundle with a version above 6 is refused as written by a newer app.

### Restore merge rule

`restoreBundle` (`src/db/restore.ts`) runs in one transaction and merges **per row** as `{ ...local, ...backup }`: backup fields win, fields the backup does not carry stay as they are locally, missing rows are added, **nothing is deleted**. This covers `testingPlans` (a plan's `status` and `completedAt` travel as a unit, like a series' verification and end) and the three M3 tables. Re-importing the same backup is a no-op only when nothing was edited locally in between; otherwise the backup's values win again for every field it carries.

- For `series` rows, `verification`, `end` and `resultOverride` travel **as a unit**: when the backup states a verification, its `end` and `resultOverride` replace the local ones (a `legacy_assumed` backup row drops a local `end`), so a row never ends up verified without an `end` or the reverse.
- A plan the device does not have gets `revisions: []`, `skillObjectives: []` and `origin: { kind: 'manual' }` when the backup leaves them out. A plan that exists locally keeps its own values for any of those the backup leaves out, so restoring an older backup never wipes revision history.
- An `archetypeMappings` row: a local `mappedBy: 'user'` row is kept as it is over a backup `auto` row. A backup `user` row replaces the local row, `auto` or `user`.
- **Meta snapshots are never changed by a restore**: inside the same transaction, a snapshot this device lacks is added and one it has is kept exactly as it is (not even written again). An id repeated inside one file counts once (the first copy). A meta plan whose snapshot is not on the device restores with its origin and reads "Snapshot missing". The result counts the added snapshots above 1 MB (`largeSnapshots`) and the Export page warns that each syncs as one record.
- **AI reviews** (v6), inside the same transaction: a review this device lacks is added (there are no deletion records, so a review deleted here comes back if the backup holds it, exactly like a deleted match). A review on both sides goes through `mergeReview` (`src/ai/reviews/reviewRepo.ts`): backup fields win, except `feedback`, merged per finding (the entry with the later `at` wins, the backup's on a tie, an entry only one side has is kept), and `updatedAt`, the later of the two. A v1 to v5 bundle leaves stored reviews untouched. Restoring reviews never changes a match, series, session, deck or plan field beyond the merge rule above.
- After the merge, `reconcileLegacyLinks()` runs to link deck versions and series ids.
- **Official datasets** are restored after the personal transaction, into `lgs-meta`, through the normal import (`importOfficialDataset`). A dataset whose tournaments are already on the device is skipped (the import refuses it without writing); the others are imported again, pinned, with their archetypes resolved as on a manual import. The restore result reports `officialImports: { added, skipped }`.
- **Dangling plan references** (series whose plan is not in the backup nor on this device) are kept as they are and reported in the restore result (`danglingPlanRefs`).

This is the only complete backup of the app.

### CSV

All game fields are exported to CSV via **Export** page, one row per game (a series with zero games has no row). Empty optional fields export as empty strings. `series_end` and `series_result_override` come from the series row and are empty for legacy matches (the override only exists for concession, administrative and intentional draw); `my_deck_version_id` is empty for an unknown version.

CSV headers: `id, series_id, series_end, series_result_override, session_id, session_date, session_type, location, my_deck, my_deck_version, my_deck_version_id, best_of, opponent_deck, opponent_archetype_id, opponent_deck_confidence, format, round_number, game_number, result, first_or_second, setup_quality, brick_level, primary_cause, secondary_cause, avoidable_loss, pilot_score, matchup_familiarity, prize_impact_level, prize_issue_type, prize_playaround_quality, key_prized_cards, turning_point, key_decision, dead_card, standout_card, notes, created_at`
