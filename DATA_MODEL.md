# Let's Get Serious — Data Model & Stats Reference

> Working document for probability analysis and future stats features.
> Generated from codebase audit, May 2026. Updated for M1 (Data Integrity), v1.5.0.

---

## Storage

Local-first: all data lives in **IndexedDB** via Dexie (`pokemon-tracker` database) and works fully offline. Optional Dexie Cloud sync (see `ENVIRONMENT.md`). The current schema is **v4** (`src/db/schema.ts`).

| Table | Key | Indexes |
|---|---|---|
| `sessions` | `id` | `isActive`, `createdAt` |
| `decks` | `id` | `name`, `createdAt` |
| `deckVersions` | `id` | `deckId`, `createdAt` |
| `matchLogs` | `id` | `sessionId`, `createdAt`, `result`, `seriesId` (v3), `myDeckVersionId` (v4) |
| `archetypes` | `id` | `name`, `source` (v2) |
| `series` | `id` | `sessionId`, `myDeckVersionId`, `createdAt` (v4) |

Schema versions: v3 backfills `seriesId` in an `upgrade()`. **v4 only declares the new index and table; it has no `upgrade()` transform.** With Dexie Cloud, rows must not be rewritten during a schema upgrade, so missing links are filled afterwards by the idempotent reconciliation (see MatchLog, below).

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
| `isActive` | boolean | Only one session can be active |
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
| `testingPlanId`, `addedToPlanAt` | string? | Reserved for the testing plans milestone |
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

`buildExportBundle` (`src/utils/exportBundle.ts`) writes a single self-describing file, **bundle version 2**: matches grouped by series with their games inside, `seriesRows` (the raw `series` table, so zero-game series survive), decks with every version's decklist, roles, card count and a **diff against the previous version**, sessions, archetypes, and a `summary`.

| Part | Content |
|---|---|
| Each `matches[]` entry | `seriesId`, `result`, `gamesWon`, `gamesLost`, `date`, opponent, my deck labels, plus `end`, `status` (`verified` \| `legacy_assumed_finalized` \| `not_finalized`), `resultOverride` and `inconsistent: true` when the series is flagged `row_games_mismatch`; `games` is empty for a series recorded with no games |
| `summary` | Counts of matches, games, sessions, decks, `notFinalizedMatches`, `inconsistentMatches`, `legacyAssumedMatches`; `overallWinRate` = match win rate with a Wilson 95% interval, **`null` when there are no matches** |
| `codebook` | Defines every field and states the caveats an analysis would otherwise get wrong: which numbers are self-reported, that `primaryCause` describes the match and is empty on wins, that `unseenCards` means prized *or* still in the deck. Entries added in v2: `myDeckVersionId`, `end`, `status`, `legacy_assumed_finalized`, `resultOverride` |

Raw game logs are optional to keep the file small.

`parseExportBundle` reads it back and refuses anything that is not one of our exports (wrong format, a newer bundle version, missing matches or decks). **`seriesRows` are validated on restore**: each must have string `id`, `sessionId`, `createdAt`, `updatedAt`, an object `context` and a valid `verification`; otherwise the whole restore is refused as malformed. A v1 bundle without `seriesRows` restores as before.

### Restore merge rule

`restoreBundle` (`src/db/restore.ts`) runs in one transaction and merges **per row** as `{ ...local, ...backup }`: backup fields win, fields the backup does not carry stay as they are locally, missing rows are added, **nothing is deleted**. Re-importing the same backup is a no-op only when nothing was edited locally in between; otherwise the backup's values win again for every field it carries.

- For `series` rows, `verification`, `end` and `resultOverride` travel **as a unit**: when the backup states a verification, its `end` and `resultOverride` replace the local ones (a `legacy_assumed` backup row drops a local `end`), so a row never ends up verified without an `end` or the reverse.
- After the merge, `reconcileLegacyLinks()` runs to link deck versions and series ids.

This is the only complete backup of the app.

### CSV

All game fields are exported to CSV via **Export** page, one row per game (a series with zero games has no row). Empty optional fields export as empty strings. `series_end` and `series_result_override` come from the series row and are empty for legacy matches (the override only exists for concession, administrative and intentional draw); `my_deck_version_id` is empty for an unknown version.

CSV headers: `id, series_id, series_end, series_result_override, session_id, session_date, session_type, location, my_deck, my_deck_version, my_deck_version_id, best_of, opponent_deck, opponent_archetype_id, opponent_deck_confidence, format, round_number, game_number, result, first_or_second, setup_quality, brick_level, primary_cause, secondary_cause, avoidable_loss, pilot_score, matchup_familiarity, prize_impact_level, prize_issue_type, prize_playaround_quality, key_prized_cards, turning_point, key_decision, dead_card, standout_card, notes, created_at`
