# Let's Get Serious — Data Model & Stats Reference

> Working document for probability analysis and future stats features.
> Generated from codebase audit — May 2026.

---

## Storage

All data lives in **IndexedDB** via Dexie (`pokemon-tracker` database). No backend. Full offline access.

| Table | Key | Indexes |
|---|---|---|
| `sessions` | `id` | `isActive`, `createdAt` |
| `decks` | `id` | `name`, `createdAt` |
| `deckVersions` | `id` | `deckId`, `createdAt` |
| `matchLogs` | `id` | `sessionId`, `createdAt`, `result`, `seriesId` (DB v3) |
| `archetypes` | `id` | `name`, `source` (DB v2) |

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

Every row in `matchLogs` is one **game**. In BO3 the two or three games of a match are separate rows sharing a `seriesId`; the UI and every win-rate figure collapse them into a single match, so a 2-1 counts as one win. Per-game fields (`firstOrSecond`, `setupQuality`, `brickLevel`) stay per game, which is where they carry signal.

### Context (always present)

| Field | Type | Notes |
|---|---|---|
| `id` | string | UUID |
| `seriesId` | string? | Groups the games of one match. BO3 games share it; a BO1 log is a series of one. Added in DB v3 and backfilled for older logs. |
| `sessionId` | string | FK → sessions |
| `sessionDate` | string | Copied from session at log time |
| `sessionType` | SessionType | Copied from session |
| `location` | string | Copied from session |
| `myDeck` | string | Deck name at log time |
| `myDeckVersion` | string | Version label at log time |
| `bestOf` | 1 \| 3 \| undefined | |
| `createdAt` | ISO string | Exact timestamp |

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

## What the App Currently Computes

### Dashboard (Home, desktop)

- Total matches across all sessions
- Global win rate `wins / total * 100`
- Global record `W–L–T`
- Total session count
- **Per-deck performance** — grouped by `myDeck`: W, L, T, total, win rate %
- **Top matchups** — grouped by `opponentDeck`: W, L, T, total, win rate %
- Recent form strip — last 30 results in order

### Active session panel

- Session W/L/T/total
- Win rate for current session
- Last 26 results strip (current session only)
- Current streak (win/loss/tie + count)

### All-time panel (shown in right column during active session)

- Total, win rate, wins, losses (all time, across all sessions)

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

Each game is a separate row. Group by `sessionId + roundNumber` to reconstruct series. 

Possible:
- Win rate in G1 vs G2 vs G3 (`gameNumber`)
- G1 win → series win correlation
- First/second distribution across games in a series

### 10. Session type performance

```
P(win | sessionType = X)
```
Fields: `result*`, `sessionType*`

Do results in testing translate to events? Is performance at regionals vs. league different?

### 11. Deck version regression

```
P(win | deckVersion = V)  over time
```
Fields: `result*`, `myDeckVersion*`, `sessionDate*`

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
- `gameNumber` for BO1 is optional; for BO3 it's set automatically (1, 2, 3 in order logged)
- Deck name in `myDeck` is a snapshot at log time — if the deck is renamed later, historical logs keep the old name

---

## Export

### Full export (JSON bundle) — `/export`

`buildExportBundle` (`src/utils/exportBundle.ts`) writes a single self-describing file: matches grouped by series with their games inside, decks with every version's decklist, roles, card count and a **diff against the previous version**, sessions, archetypes, and a `summary` whose win rate carries a Wilson 95% interval.

It ships a **codebook** defining every field and stating the caveats an analysis would otherwise get wrong: which numbers are self-reported, that `primaryCause` describes the match and is empty on wins, and that `unseenCards` means prized *or* still in the deck. Raw game logs are optional to keep the file small.

`parseExportBundle` reads it back and refuses anything that is not one of our exports. Restore merges by id, so re-importing the same backup is a no-op and nothing is deleted. This is the only complete backup of the app.

### CSV

All fields are exported to CSV via **Export** page. Column order matches the schema above. Empty optional fields export as empty strings.

CSV headers: `id, series_id, session_id, session_date, session_type, location, my_deck, my_deck_version, best_of, opponent_deck, opponent_archetype_id, opponent_deck_confidence, format, round_number, game_number, result, first_or_second, setup_quality, brick_level, primary_cause, secondary_cause, avoidable_loss, pilot_score, matchup_familiarity, prize_impact_level, prize_issue_type, prize_playaround_quality, key_prized_cards, turning_point, key_decision, dead_card, standout_card, notes, created_at`
