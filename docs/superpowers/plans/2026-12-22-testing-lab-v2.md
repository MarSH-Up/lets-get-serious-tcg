# Testing Lab v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the player paste a Pokémon TCG Live game log into a testing plan and get, without mandatory fields, a record that is read deterministically, scoped against the plan's pre-declared target archetypes blind to the result, and counted in statistics whose every figure names its denominator.

**Architecture:** A new pure-function engine in `src/live/` reads the log (normalize, split, timeline, game condition, disposition, owner, perspective facts, opponent identification). Every pasted log becomes one row of a new `liveCaptures` table with a stable id, a content fingerprint, the only copy of the text, and the facts read from it; only captures that are the player's own and computable also create a series and a game. Disposition and scope are derived from stored facts on every read and are never stored.

**Tech Stack:** React 19, TypeScript, Vite 8, Dexie 4, Zod 4, Vitest 3 with fake-indexeddb and Testing Library. Yarn 1. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-22-testing-lab-v2-design.md` (Spanish, revision 2). Requirements and the two real logs: `LGS_Testing_Lab_v2.md` and `LGS_Revision_Diseno_TL2.md`, provided by the owner outside the repo; the two logs are committed as fixtures in Task 2.

## Global Constraints

- Yarn 1 only: `yarn test`, `yarn build`, `yarn lint`. No new dependencies.
- `yarn lint` baseline is 18 errors and 1 warning, all in files this plan does not touch (`src/pages/Stats.tsx`, `src/components/ui/{badge,button,toggle}.tsx`, `src/pages/DeckVersions.tsx`, `src/pages/ImportLog.tsx`). A task may not add any.
- `src/live/` is pure: no React, no Dexie, no `localStorage`, no network, no `Date.now()`, no randomness. It does not import from `src/ai/`, `shared/ai/` or `server/`.
- Do not modify `src/ai/parser/parseGameLogV2.ts`, `src/ai/parser/anonymizeLog.ts`, anything under `shared/ai/` or `server/`.
- No `upgrade()` function in any Dexie version. Indexes and tables only.
- Absent data is never a loss, a tie or a zero. A function that cannot know returns `null` or an explicit `unknown`.
- The plan's target archetypes are never an input to anything in `src/live/` except `scope.ts` (Stage TL2).
- UI text is English. No log text, player name or card list is written to the console.
- Never run against the production Dexie Cloud database. No deploys.
- Commits: conventional prefix, a sentence saying what changed for the player, and the trailer `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Synthetic log fixtures are named with the prefix `synthetic` and carry a comment saying which wording is invented.

## Review Focus

1. A log pasted twice in one paste (the same game copied twice) must yield two readings with the same fingerprint, not one merged game. Owned by Task 4.
2. A player name that contains spaces, an apostrophe or regex characters (`A.B*`, `O'Neil`, `Ash K`) must still be recognised on every line. Owned by Task 5.
3. A player name equal to a word of the log grammar (`Opponent`, `Setup`, `Turn`) must not corrupt turn detection or the concession line. Owned by Task 5.
4. An empty paste, a paste of unrelated text, and a paste holding only a `Setup` section must return a reading with `players: []` or a `pending` disposition, never throw. Owned by Task 9.
5. A very long log (5,000 lines) must be read in one pass without quadratic behaviour: under 200 ms in the test environment. Owned by Task 9.

---

## Stages

| Stage | Scope | Detailed here |
|---|---|---|
| TL0 | Branch, AI Review pause, the two real logs as fixtures | Tasks 1 and 2 |
| TL1 | `src/live/` engine, steps 1 to 8 of the pipeline, fingerprint | Tasks 3 to 10 |
| TL2 | Persistence: `liveCaptures`, Dexie v9, capture repository, scope, effective link and repair, duplicates, criteria freeze, BO3 analysis function, backup v7, restore | Outline below; own plan before it starts |
| TL3 | Mobile capture (BO1), entry points in the plan and History, automatic session, archive in History | Outline |
| TL4 | Plan form: primary metric, Top N with weights, freeze, duplicate, archive and reopen | Outline |
| TL5 | Analysis: partition, target vs observed, metric evaluators, weighted, baseline, History filters | Outline |
| TL6 | BO3 capture from Live | Outline |
| TL7 | Limitless reduced to competitive context | Outline |
| TL8 | Full regression, Chrome at 390 px with isolated data, docs, v1.11.0 | Outline |

Each later stage gets its own detailed plan under `docs/superpowers/plans/` when it is reached, written against the code that exists by then. Before TL2 starts, tag the commit: `git tag pre-tl2-persistence`.

---

## File Structure (TL0 and TL1)

| File | Responsibility |
|---|---|
| `src/constants/features.ts` | `AI_REVIEW_PAUSED` |
| `src/live/types.ts` | Every type of the engine |
| `src/live/normalize.ts` | Text to clean lines with their original line numbers |
| `src/live/split.ts` | One normalized log per game |
| `src/live/players.ts` | The two player names |
| `src/live/grammar.ts` | Line patterns (starts as a copy of v2's table, then diverges) |
| `src/live/timeline.ts` | Events with turns, phase and source lines |
| `src/live/prizes.ts` | Prize takes and the player's own six prizes |
| `src/live/condition.ts` | Integrity, end, takes, result |
| `src/live/owner.ts` | Whose log it is |
| `src/live/disposition.ts` | Ignored, pending, other owner, computable |
| `src/live/facts.ts` | Facts from the player's perspective |
| `src/live/opponent.ts` | Opponent archetype candidates, evidence, confidence |
| `src/live/fingerprint.ts` | Content fingerprint |
| `src/live/index.ts` | `readLiveLog`, the orchestrator |
| `src/live/__fixtures__/annex-a.txt`, `annex-b.txt` | The two real logs, byte for byte |
| `src/live/__fixtures__/synthetic.ts` | Derived and invented logs, each marked synthetic |

---

### Task 1: Pause AI Review

**Files:**
- Create: `src/constants/features.ts`
- Modify: `src/components/SeriesEntry.tsx`, `src/pages/MatchHistory.tsx`, `src/pages/ai/GameReview.tsx`, `src/components/ai/AiSettingsSection.tsx`
- Test: `src/pages/MatchHistory.test.tsx`, `src/pages/ai/GameReview.test.tsx` (existing), `src/components/ai/AiSettingsSection.test.tsx` (existing or new next to the component)

**Interfaces:**
- Produces: `export const AI_REVIEW_PAUSED = true` in `src/constants/features.ts`.
- Consumes: `reviewsForGame(gameId): Promise<AiReview[]>` from `src/ai/reviews/reviewRepo.ts`; `db.aiReviews`.

- [ ] **Step 1: Failing tests**
  - `MatchHistory.test.tsx`: `while AI review is paused, a game with a log and no stored review offers no Review action` · `while paused, a game with a stored review offers View review and navigates to it`.
  - `GameReview.test.tsx`: `while paused, a game without a review shows "AI review is paused" and never asks for consent or status` (assert the injected `fetch` was not called and no consent sheet is in the document) · `while paused, a stored review still renders with its findings and feedback` · `while paused, there is no Run again or Review with AI button`.
  - `AiSettingsSection` test: `while paused, the section says AI review is paused and makes no status request`.
- [ ] **Step 2:** Run `yarn vitest run src/pages/MatchHistory.test.tsx src/pages/ai src/components/ai` and confirm the new tests fail.
- [ ] **Step 3: Implement.** The History action is shown only for games that have a row in `db.aiReviews` (one live query for the set of reviewed game ids; label "View review"). `GameReview` skips consent, preview, status and run when paused. `AiSettingsSection` renders one line, "AI review is paused.", and nothing else. Existing tests that exercise starting a review keep passing by setting the flag off through `vi.mock('@/constants/features', () => ({ AI_REVIEW_PAUSED: false }))` at the top of those files; do not delete them.
- [ ] **Step 4:** `yarn test` passes; `yarn build` passes; `yarn lint` still reports 18 errors and 1 warning.
- [ ] **Step 5: Commit** `feat: AI review is paused: no new reviews can be started, stored reviews still open`

### Task 2: The two real logs as fixtures

**Files:**
- Create: `src/live/__fixtures__/annex-a.txt`, `src/live/__fixtures__/annex-b.txt`, `src/live/__fixtures__/annex.ts`, `src/live/__fixtures__/annex.test.ts`

**Interfaces:**
- Produces: `export const ANNEX_A: string`, `export const ANNEX_B: string` from `annex.ts` (Vite `?raw` imports of the two `.txt` files; add `/// <reference types="vite/client" />` to the file if `?raw` is not typed).

- [ ] **Step 1:** Copy the two logs from the owner's requirements document byte for byte (annex A is its lines 201 to 622, annex B its lines 628 to 977; the fence lines are not part of the logs). Do not let an editor reformat them.
- [ ] **Step 2: Test** `annex.test.ts`:
  ```ts
  expect(ANNEX_A.trimEnd().split('\n')).toHaveLength(422)
  expect(ANNEX_B.trimEnd().split('\n')).toHaveLength(350)
  expect(ANNEX_A.startsWith('**Log 1&#x20;**\\')).toBe(true)
  expect(ANNEX_A).toContain('&#xA0;\u00A0 • Black Belt')   // the entity is followed by a literal no-break space, then a space
  expect(ANNEX_A.trimEnd().endsWith('**Opponent conceded. PlayerAlpha wins.**')).toBe(true)
  expect(ANNEX_B).toContain('\u2060')
  expect(ANNEX_B.trimEnd().endsWith('Opponent conceded. PlayerBeta wins')).toBe(true)
  expect(ANNEX_B).toContain('OpponentBeta’s Fezandipiti ex')   // curly apostrophe kept
  ```
- [ ] **Step 3:** Run it, confirm it passes. **Commit** `test: the two real Live logs are fixtures, kept byte for byte`

### Task 3: Types and normalization

**Files:**
- Create: `src/live/types.ts`, `src/live/normalize.ts`, `src/live/normalize.test.ts`

**Interfaces (produces):**
```ts
export type PlayerIndex = 0 | 1
export type Certainty = 'observed' | 'inferred' | 'unknown'
export type FactSource = 'observed' | 'inferred' | 'manual' | 'unknown'
export interface Fact<T> { value: T | null; source: FactSource }
/** level 0: a top line. 1: an effect under it ("- ", "•⁠ "). 2: a list under an effect (indented "• "). */
export interface NormalizedLine { text: string; level: 0 | 1 | 2; source: number }   // source: 1-based line of the pasted text
export interface NormalizedLog { lines: NormalizedLine[] }
export function normalizeLiveLog(text: string): NormalizedLog
```

- [ ] **Step 1: Failing tests** in `normalize.test.ts`:
  - `Markdown bold and trailing backslashes are removed`: `'**PlayerAlpha won the coin toss.**'` gives one line `{ text: 'PlayerAlpha won the coin toss.', level: 0, source: 1 }`.
  - `HTML entities become text and are never markup`: `'&#x20;Setup'` gives `'Setup'`; `'A &amp; B &lt;b&gt;x&lt;/b&gt;'` gives the literal text `A & B <b>x</b>`.
  - `NBSP and format characters become spaces`: annex A's hand line gives level 2 and a text starting `Black Belt's Training, N's Zekrom`.
  - `annex B effect lines are level 1 and their card lists level 2`: the line `•⁠  ⁠PlayerBeta discarded 2 cards.` is level 1 with text `PlayerBeta discarded 2 cards.`; `   • Area Zero Underdepths, Crispin` is level 2.
  - `annex A effect lines are level 1`: `**- OpponentAlpha drew Scraggy.**` gives level 1, text `OpponentAlpha drew Scraggy.`.
  - `curly and straight apostrophes are one character`: `OpponentBeta’s` and `OpponentBeta's` normalize to the same text.
  - `CRLF and blank lines`: `'a\r\n\r\nb'` gives two lines with `source` 1 and 3.
  - `source points at the pasted line`: in annex A the line `PlayerAlpha decided to go second.` has `source: 8`.
  - `a line of only formatting is dropped`: `'**  **'` and `'\\'` give no line.
- [ ] **Step 2:** Run, confirm failure. **Step 3:** Implement. Decode numeric entities (`&#x..;`, `&#..;`) and `&amp; &lt; &gt; &quot; &apos; &nbsp;`; the level is decided from the leading marker before it is stripped. **Step 4:** Run, confirm pass.
- [ ] **Step 5: Commit** `feat: Live logs are cleaned of Markdown, HTML entities and invisible characters, keeping each line's origin`

### Task 4: Splitting pasted games

**Files:**
- Create: `src/live/split.ts`, `src/live/split.test.ts`

**Interfaces:**
- Consumes: `NormalizedLog`.
- Produces: `export function splitGames(log: NormalizedLog): NormalizedLog[]`. A game starts at a `Log <n>` header line or at a `Setup` line; a `Log <n>` line immediately followed by `Setup` starts one game, not two. The `Log <n>` header is kept as the first line of its game. Text before the first start belongs to the first game.

- [ ] **Step 1: Failing tests:** `annex A is one game` · `annex B is one game` · `A then B pasted together are two games, in order, with source numbers continuing` · `the same log pasted twice is two games` (Review Focus 1) · `a log with no Setup section is one game` (truncated start) · `an empty log gives no game`.
- [ ] **Step 2 to 4:** fail, implement, pass. **Step 5: Commit** `feat: several Live logs pasted together are read as separate games`

### Task 5: Players, grammar and timeline

**Files:**
- Create: `src/live/players.ts`, `src/live/grammar.ts`, `src/live/timeline.ts`, `src/live/timeline.test.ts`, `src/live/players.test.ts`

**Interfaces (produces):**
```ts
export function detectPlayers(log: NormalizedLog): { names: string[]; ambiguous: boolean }   // 0, 1 or 2 names; first seen is index 0

export type LiveEventType =
  | 'coin' | 'order_choice' | 'opening_hand' | 'mulligan' | 'turn_start' | 'turn_end' | 'checkup'
  | 'draw' | 'discard' | 'shuffle' | 'play_pokemon' | 'play_trainer' | 'play_stadium' | 'attach' | 'evolve'
  | 'retreat' | 'switch' | 'attack' | 'use' | 'damage' | 'knockout' | 'prize_take' | 'to_hand'
  | 'conceded' | 'wins' | 'activated' | 'status' | 'coin_flip' | 'other' | 'unclassified'

export interface LiveEvent {
  index: number
  parent: number | null                 // index of the level-0 event this effect belongs to
  type: LiveEventType
  player: PlayerIndex | null            // the player the line names as actor or owner
  cards: string[]                       // card and Pokémon names, in line order, then listed cards
  target: { player: PlayerIndex | null; card: string } | null
  count: number | null
  damage: number | null                 // only on 'attack'
  globalTurn: number | null             // null in setup, and everywhere when the start is cut
  ownTurn: number | null                // which turn of turnPlayer this is
  turnPlayer: PlayerIndex | null
  phase: 'setup' | 'turn' | 'checkup'
  lines: number[]                       // source line numbers, the event's own and its lists'
  text: string
  ownerDoubtful: boolean                // true on every 'damage' event: Live misnames the owner there
}
export interface Timeline {
  players: string[]
  events: LiveEvent[]
  startIntact: boolean                  // a Setup section with an opening-hand line was seen before the first turn
  hasResultLine: boolean
  unclassified: number                  // level 0 and 1 lines that matched no pattern
}
export function buildTimeline(log: NormalizedLog): Timeline
```

**Rules the tests pin:**
- Names come from `<name> drew 7 cards for the opening hand.` lines and `<name>'s Turn` headers. Player names are replaced by fixed internal tokens before the grammar runs, so a name may hold spaces, apostrophes or regex characters.
- `attack` is only `<P>'s <X> used <Y> on <Q>'s <Z> for <N> damage.`. Any other `used` line is `use`.
- `Pokémon Checkup` sets `phase: 'checkup'` for the events that follow until the next turn header; it does not change `globalTurn` or `turnPlayer`.
- `Opponent conceded. <name> wins.` (final period optional) gives two events: `conceded` with `player` = the player who is not `<name>`, and `wins` with `player` = `<name>`. `<name> conceded.` followed by `<name> wins.` on the next line is read the same way.
- New line shapes beyond v2's table, all present in the annex logs: `<card> was discarded from <P>'s <X>.` · `<P> drew <n> cards and played them to the Bench.` · `<P> drew <card> and played it to the Bench.` (both `play_pokemon` with the listed or named cards) · `<P> played a card.` · `<P> moved <P>'s <X> to their hand.` · `<P> flipped a coin and it landed on <side>.` · `<P> flipped <n> coins, and <m> landed on heads.` · `<P> shuffled <n> cards into their deck.` · `Setup` · `Log <n>`.

- [ ] **Step 1: Failing tests.**
  - `players.test.ts`: annex A gives `['PlayerAlpha', 'OpponentAlpha']`; annex B gives `['PlayerBeta', 'OpponentBeta']`; a log where the names are `A.B*` and `O'Neil K` is read with both found (Review Focus 2); a log where one player is named `Opponent` and another `Turn` keeps two players and the right turn owners (Review Focus 3); three names on headers give `ambiguous: true`.
  - `timeline.test.ts`:
    ```ts
    const a = buildTimeline(splitGames(normalizeLiveLog(ANNEX_A))[0])
    expect(a.unclassified).toBe(0)
    expect(a.startIntact).toBe(true); expect(a.hasResultLine).toBe(true)
    expect(a.events.filter(e => e.type === 'turn_start').map(e => [e.player, e.globalTurn, e.ownTurn]))
      .toEqual([[1,1,1],[0,2,1],[1,3,2],[0,4,2],[1,5,3],[0,6,3],[1,7,4],[0,8,4],[1,9,5],[0,10,5]])
    const b = buildTimeline(splitGames(normalizeLiveLog(ANNEX_B))[0])
    expect(b.unclassified).toBe(0)
    expect(b.events.filter(e => e.type === 'turn_start')).toHaveLength(12)
    expect(b.events.filter(e => e.type === 'turn_start')[0]).toMatchObject({ player: 0, globalTurn: 1, ownTurn: 1 })
    ```
  - `A: Night Joker is an attack for 250 on Yveltal in global turn 6, with "chose Rampaging Thunder" as its child` · `A: Trade, Adrena-Brain, Subjugating Chains and Counterattacking Crest are use, not attack` · `B: Run Errand, Teal Dance, Psychic Draw and Powerful Hand are use` · `B: Rapid-Fire Combo is an attack for 200 in global turn 3 and for 300 in global turn 5; the Damage breakdown list adds no damage` · `A: the three Pokémon Checkup blocks are phase checkup and keep the previous globalTurn`.
  - `A: "4 Prize cards: 240 damage" is a level 2 list item of the damage breakdown and produces no prize_take` · `every damage event has ownerDoubtful true` (annex B: `OpponentBeta put 28 damage counters on OpponentBeta's Talonflame ex`).
  - `the concession line gives conceded by player 1 and wins by player 0, in both annexes, with and without the final period` · `source lines: the Night Joker attack event's lines hold the pasted line number of that line`.
  - `a cut start (annex B without its Setup section and first turn) has startIntact false and every globalTurn and ownTurn null`.
- [ ] **Step 2 to 4:** fail, implement (copy `LINE_PATTERNS` from `src/ai/parser/parseGameLogV2.ts:103-164` into `grammar.ts` as the starting table and extend it there; do not import from `src/ai`), pass.
- [ ] **Step 5: Commit** `feat: a Live log becomes a timeline of events with turns, phases and source lines`

### Task 6: Prizes and game condition

**Files:**
- Create: `src/live/prizes.ts`, `src/live/condition.ts`, `src/live/prizes.test.ts`, `src/live/condition.test.ts`, `src/live/__fixtures__/synthetic.ts`

**Interfaces (produces):**
```ts
/** within: taken during the taker's own turn k. after: taken outside it, once k own turns were complete. */
export type TakerTurn = { within: number } | { after: number } | null
export interface PrizeTake {
  player: PlayerIndex
  count: number
  identities: (string | null)[]          // one per prize; null = "A card was added"
  globalTurn: number | null
  takerTurn: TakerTurn
  phase: 'turn' | 'checkup'
  duringTurnOf: PlayerIndex | null
  lines: number[]
}
export function prizeTakes(t: Timeline): PrizeTake[]
/** True when a level 0 or 1 line mentions Prize cards and is not a take: the zone may have changed. */
export function prizeZoneMayHaveChanged(t: Timeline): boolean

export interface TakeCount { total: number; count: 'confirmed' | 'uncertain' }
export interface GameCondition {
  integrity: { startIntact: boolean; endIntact: boolean; unclassified: number }
  end: { reason: 'concession' | 'prizes' | 'other_confirmed' | 'unknown'; certainty: Certainty; concededBy: PlayerIndex | null }
  takes: [TakeCount, TakeCount]
  result: { winner: PlayerIndex | null }   // null: absent, never a loss
}
export function gameCondition(t: Timeline): GameCondition
```
`count` is `confirmed` only when `startIntact`, a result line exists, and no unclassified level 0 or 1 line mentions "prize". `end.reason`: `concession` when a `conceded` event exists; else `prizes` (certainty `inferred`) when a `wins` event exists and the winner's takes total 6; else `other_confirmed` when a `wins` event exists; else `unknown`.

- [ ] **Step 1: Failing tests.**
  ```ts
  // annex A
  expect(prizeTakes(a).map(p => [p.player, p.count, p.globalTurn, p.takerTurn, p.identities])).toEqual([
    [0, 1, 6, { within: 3 }, ['Yveltal']],
    [0, 3, 8, { within: 4 }, ['Ultra Ball', 'Night Stretcher', 'Buddy-Buddy Poffin']],
    [1, 2, 9, { within: 5 }, [null, null]],
  ])
  expect(gameCondition(a)).toMatchObject({
    end: { reason: 'concession', certainty: 'observed', concededBy: 1 },
    takes: [{ total: 4, count: 'confirmed' }, { total: 2, count: 'confirmed' }],
    result: { winner: 0 },
  })
  // annex B
  expect(prizeTakes(b).map(p => [p.player, p.count, p.globalTurn, p.takerTurn])).toEqual([
    [0, 2, 5, { within: 3 }], [1, 2, 6, { within: 3 }], [0, 1, 7, { within: 4 }],
    [1, 2, 8, { within: 4 }], [0, 1, 9, { within: 5 }], [0, 1, 11, { within: 6 }],
  ])
  expect(prizeTakes(b).filter(p => p.player === 0).flatMap(p => p.identities))
    .toEqual(['Ultra Ball', 'Cyrano', 'Iron Leaves ex', 'Passimian', 'Basic Psychic Energy'])
  expect(gameCondition(b).takes).toEqual([{ total: 5, count: 'confirmed' }, { total: 4, count: 'confirmed' }])
  ```
  Synthetic cases, each built in `synthetic.ts` from an annex log with a named helper and a `// SYNTHETIC` comment:
  - `syntheticCheckupPrize`: a Pokémon Checkup knockout and prize after the taker's own turn 2 gives `takerTurn: { after: 2 }`, `phase: 'checkup'`.
  - `syntheticOpponentTurnPrize`: a prize taken by player 0 during player 1's turn, after player 0 completed 2 turns, gives `{ after: 2 }` and `duringTurnOf: 1`.
  - `syntheticSixPrizes` (six `took a Prize card` lines for one player, then `<name> wins.`): `end.reason` `prizes`, six identities, two of them the same card kept as two entries.
  - `syntheticWinNoPrizes` (`<name> wins.` with no concession and no takes): `other_confirmed`, takes `0` and `0` confirmed.
  - `syntheticCutEnd` (annex B without its last line): `end.reason` `unknown`, `result.winner` `null`, both counts `uncertain`.
  - `syntheticCutStart`: both counts `uncertain`.
  - `syntheticZeroPrizeConcession` (annex A's Setup and first turn, then the concession line): takes `0`/`0` confirmed, `concession`.
  - `syntheticHiddenPrizeConcession` (one `took a Prize card` with `A card was added`, then concession): takes `1`/`0`.
  - `syntheticPrizeZoneEffect` (an invented line `PlayerAlpha put a card from their hand face down as a Prize card.`): `prizeZoneMayHaveChanged` is `true` and the takes before it still count.
  - `a draw, a search, a card returned to hand and a knockout produce no take` (asserted on annex A: the count of `prize_take` events is 3).
- [ ] **Step 2 to 4:** fail, implement, pass. **Step 5: Commit** `feat: prize takes and how a game ended are read as separate facts, with unknown kept apart from zero`

### Task 7: Owner and disposition

**Files:**
- Create: `src/live/owner.ts`, `src/live/disposition.ts`, `src/live/owner.test.ts`, `src/live/disposition.test.ts`

**Interfaces (produces):**
```ts
export interface OwnerResolution {
  logOwner: PlayerIndex | null            // the side with private information
  me: PlayerIndex | null
  status: 'mine' | 'other' | 'unresolved'
}
export function resolveOwner(t: Timeline, myLiveNames: readonly string[]): OwnerResolution

export type Disposition =
  | 'ignored_zero_prize_concession' | 'pending_verification'
  | 'other_owner' | 'pending_owner' | 'pending_result' | 'computable'
export function disposition(c: GameCondition, ownerStatus: OwnerResolution['status']): Disposition
```
`logOwner` is the player whose opening hand lists cards or who has a `draw` event naming a card; `null` when both or neither do. `status`: `mine` when the owner's name is one of `myLiveNames` (case-insensitive, trimmed), or when `logOwner` is null and exactly one player's name is; `other` when one of my names is the other player's; else `unresolved`. `disposition` checks the concession rule first and never looks at the owner for it: concession with both takes `0` confirmed gives `ignored_zero_prize_concession`; concession with both totals `0` and any count `uncertain` gives `pending_verification`; then `other` gives `other_owner`, `unresolved` gives `pending_owner`, a `null` winner gives `pending_result`, otherwise `computable`.

- [ ] **Step 1: Failing tests.**
  - Owner: `A with ['PlayerAlpha'] is mine, me 0` · `A with ['playeralpha '] is mine` · `A with ['OpponentAlpha'] is other` · `A with ['PlayerBeta'] is unresolved, logOwner 0` · `B with ['PlayerBeta'] is mine` · `A with [] is unresolved`.
  - Disposition: `A and B are computable for their owners` · `syntheticZeroPrizeConcession is ignored whatever the owner status, including unresolved and other` · `the same with the winner swapped is ignored too` · `syntheticHiddenPrizeConcession is computable` · `syntheticCutStart with a concession and no takes is pending_verification` · `syntheticWinNoPrizes is computable: the rule needs an explicit concession` · `syntheticCutEnd is pending_result for its owner` · `a log of another player is other_owner` · `disposition has no parameter that carries a result, a turn count or an archetype` (a type-level test: `Parameters<typeof disposition>` equals `[GameCondition, OwnerResolution['status']]`).
- [ ] **Step 2 to 4:** fail, implement, pass. **Step 5: Commit** `feat: a zero-prize concession is set aside before anything is asked, and a log of another player is recognised`

### Task 8: Facts from the player's perspective

**Files:**
- Create: `src/live/facts.ts`, `src/live/facts.test.ts`

**Interfaces (produces):**
```ts
export interface AttackRef { pokemon: string; attack: string; damage: number; globalTurn: number | null; ownTurn: number | null; chose: string | null; lines: number[] }
export interface PrizeSlot { card: string | null; provenance: 'observed_on_take' | 'declared' | 'deduced_unique' | 'unknown' }
export interface PerspectiveFacts {
  me: PlayerIndex
  order: Fact<'first' | 'second'> & { contradicted: boolean }
  result: Fact<'win' | 'loss'>
  openingHand: Fact<string[]>
  /** Own turns each side closed before the log ended, null when the start is cut. Index 0 is me. */
  turnsClosed: [number | null, number | null]
  firstVerifiedAttack: { me: AttackRef | null; opponent: AttackRef | null }
  hasAmbiguousActions: { me: boolean; opponent: boolean }
  firstKnockout: { victim: 'me' | 'opponent'; pokemon: string; globalTurn: number | null } | null
  firstPrize: { me: PrizeTake | null; opponent: PrizeTake | null }
  tookFirstPrize: 'me' | 'opponent' | null
  takes: PrizeTake[]
  prizeZoneMayHaveChanged: boolean
  myPrizes: PrizeSlot[]                  // always six entries
}
export function deriveFacts(t: Timeline, c: GameCondition, me: PlayerIndex): PerspectiveFacts
```
`order` comes from the `decided to go first|second` line and is checked against the owner of global turn 1; when they disagree `contradicted` is `true` and `source` is `inferred`. `turnsClosed` counts a turn as closed when another turn header or a Checkup follows its last action; a turn during which the log ends is not closed. `myPrizes`: one `observed_on_take` slot per revealed identity of my takes, in order; the rest `unknown`. A concession fills nothing.

- [ ] **Step 1: Failing tests.**
  ```ts
  const fa = deriveFacts(a, gameCondition(a), 0)
  expect(fa.order).toMatchObject({ value: 'second', source: 'observed', contradicted: false })
  expect(fa.result).toEqual({ value: 'win', source: 'observed' })
  expect(fa.openingHand.value).toEqual(["Black Belt's Training", "N's Zekrom", "N's PP Up", "N's Zorua", "Boss's Orders", "N's PP Up", "Lillie's Determination"])
  expect(fa.firstVerifiedAttack.me).toMatchObject({ pokemon: "N's Zoroark ex", attack: 'Night Joker', damage: 250, ownTurn: 3, globalTurn: 6, chose: 'Rampaging Thunder' })
  expect(fa.firstPrize.me).toMatchObject({ globalTurn: 6, takerTurn: { within: 3 } })
  expect(fa.firstPrize.opponent).toMatchObject({ globalTurn: 9, takerTurn: { within: 5 } })
  expect(fa.tookFirstPrize).toBe('me')
  expect(fa.myPrizes.map(s => s.card)).toEqual(['Yveltal', 'Ultra Ball', 'Night Stretcher', 'Buddy-Buddy Poffin', null, null])
  expect(fa.turnsClosed).toEqual([4, 5])          // my turn 5 was in progress when the opponent conceded

  const fb = deriveFacts(b, gameCondition(b), 0)
  expect(fb.order.value).toBe('first')
  expect(fb.firstVerifiedAttack.me).toMatchObject({ attack: 'Rapid-Fire Combo', damage: 200, ownTurn: 2, globalTurn: 3 })
  expect(fb.firstVerifiedAttack.opponent).toBeNull()
  expect(fb.hasAmbiguousActions.opponent).toBe(true)        // Powerful Hand carries no explicit damage
  expect(fb.firstKnockout).toMatchObject({ victim: 'opponent', pokemon: 'Fezandipiti ex', globalTurn: 5 })
  expect(fb.firstPrize.me).toMatchObject({ globalTurn: 5, takerTurn: { within: 3 } })
  expect(fb.firstPrize.opponent).toMatchObject({ globalTurn: 6, takerTurn: { within: 3 } })
  expect(fb.myPrizes.filter(s => s.provenance === 'observed_on_take')).toHaveLength(5)
  expect(fb.turnsClosed).toEqual([6, 5])
  ```
  Also: `B read from the other side (me = 1) is a loss going second with four takes and hidden identities` · `syntheticAbilityThenConcession: a use line followed by the concession gives no first verified attack` · `syntheticOpponentWonCoin: the opponent chose to go first, order is second and not contradicted` · `syntheticOrderContradiction: the log says "decided to go second" but the first turn is the player's: contradicted true` · `syntheticCutStart: order from the first visible turn is unknown, turnsClosed is [null, null], ownTurn of every take is null` · `syntheticSixPrizes: six observed slots, duplicates kept` · `syntheticCutEnd: result value is null with source unknown`.
- [ ] **Step 2 to 4:** fail, implement, pass. **Step 5: Commit** `feat: turn order, first verified attack, first knockout, prize race and the player's own prizes are read from the log`

### Task 9: Fingerprint and the orchestrator

**Files:**
- Create: `src/live/fingerprint.ts`, `src/live/index.ts`, `src/live/fingerprint.test.ts`, `src/live/index.test.ts`

**Interfaces (produces):**
```ts
export const LIVE_PARSER_VERSION = 1
/** sha256 hex over the level and text of every line, final periods removed, `Log <n>` headers left out. */
export function logFingerprint(log: NormalizedLog): Promise<string>

export interface LiveReading {
  parserVersion: number
  fingerprint: string
  log: NormalizedLog
  timeline: Timeline
  condition: GameCondition
  owner: OwnerResolution
  disposition: Disposition
  facts: PerspectiveFacts | null          // only when owner.me is known
  opponent: OpponentIdentification | null // filled by Task 10; null until then and whenever facts is null
}
export function readLiveLog(text: string, options: { myLiveNames: readonly string[]; catalog?: readonly CatalogArchetype[] }): Promise<LiveReading[]>
```
Use `crypto.subtle.digest('SHA-256', ...)` as `src/ai/reviews/hash.ts` does; do not import that file.

- [ ] **Step 1: Failing tests.**
  - Fingerprint: `the same game in plain text, wrapped in Markdown bold, with CRLF, with straight instead of curly apostrophes and with or without the final period has one fingerprint` (build the variants of annex B in the test) · `annex A and annex B differ` · `a "Log 1" header added or removed does not change it` · `one changed card name changes it`.
  - Orchestrator: `annex A read as PlayerAlpha is one computable reading with facts` · `A and B pasted together read as PlayerAlpha: two readings, the first mine and computable, the second pending_owner with no facts` · `an empty paste gives []` · `unrelated text gives one reading with no players and disposition pending_owner, and does not throw` · `a paste holding only a Setup section gives pending_result` (Review Focus 4) · `a 5,000 line log (annex B's turns repeated) is read in under 200 ms` (Review Focus 5) · `readLiveLog never calls console` (spy on `console.log`, `console.warn`, `console.error`).
- [ ] **Step 2 to 4:** fail, implement, pass. **Step 5: Commit** `feat: reading a pasted Live log returns one self-contained reading per game, with a fingerprint that ignores formatting`

### Task 10: Opponent identification

**Files:**
- Create: `src/live/opponent.ts`, `src/live/opponent.test.ts`
- Modify: `src/live/index.ts` (fill `opponent`)

**Interfaces (produces):**
```ts
export interface CatalogArchetype { id: string; name: string; icons: string[] }
export interface OpponentSignal { pokemon: string; strength: 'strong' | 'medium' | 'weak' | 'opener'; evolvedFrom: string | null; lines: number[] }
export interface OpponentIdentification {
  signals: OpponentSignal[]
  candidates: { archetypeId: string; name: string; matched: string[] }[]   // best first
  confidence: 'high' | 'family' | 'low' | 'none'
  archetypeId: string | null     // set only with 'high'
  suggestedId: string | null     // preselected candidate for 'family'
  proposedName: string | null    // observed name, offered whenever confidence is not 'high'
}
export function identifyOpponent(t: Timeline, opponent: PlayerIndex, catalog: readonly CatalogArchetype[]): OpponentIdentification
```
**Rules:**
- A signal exists only for a Pokémon the opponent acted with: `strong` when it was evolved into or made an `attack`; `medium` when it made a `use`; `weak` when it was only played; `opener` when it was only the opening Active. A card that appears only as a target, in a discard list or on a `damage` line gives no signal. The strongest strength wins per Pokémon.
- Matching a Pokémon to an icon or a name token compares word sets after lowercasing and dropping `ex`, `v`, `vstar`, `vmax`, `gx` and possessive owners (`N's`): icon `ursaluna-bloodmoon` matches `Bloodmoon Ursaluna ex`; icon `scrafty-mega` matches `Mega Scrafty ex`.
- `high`: exactly one candidate has every icon matched by a `strong` signal, and no other catalog archetype has an icon matched by any of those same Pokémon.
- `family`: at least one candidate has an icon matched by a `strong` or `medium` signal, and `high` does not hold. `suggestedId` is the candidate with every icon matched and the most icons; `null` on a tie.
- `low`: candidates exist but only through `weak` or `opener` signals.
- `none`: no candidate.
- `proposedName`, set whenever confidence is not `high` and the opponent has at least one `strong` signal: the Pokémon that is the top of an observed evolution line or that attacked, ranked by number of distinct strong reasons (evolved into, attacked), then by evolution depth, then by number of events.
- The function has no parameter for plan targets.

- [ ] **Step 1: Failing tests.**
  ```ts
  import { ARCHETYPE_SEED } from '@/data/archetypeSeed'
  const seed = ARCHETYPE_SEED.map(({ id, name, icons }) => ({ id, name, icons }))
  // The real, incomplete seed: a suggestion without an id is accepted.
  // The seed's only hit is Froslass ex through a benched Munkidori: one shared support card is never an answer.
  const seedA = identifyOpponent(a, 1, seed)
  expect(seedA).toMatchObject({ confidence: 'low', archetypeId: null, suggestedId: null, proposedName: 'Mega Scrafty ex' })
  expect(seedA.candidates.map(c => c.archetypeId)).toEqual(['froslass-ex'])
  expect(identifyOpponent(b, 1, seed)).toMatchObject({ confidence: 'none', archetypeId: null, proposedName: 'Alakazam' })
  // A catalog that holds the archetypes: discriminating evidence is required and present.
  const full = [...seed,
    { id: 'mega-scrafty-ex', name: 'Mega Scrafty ex', icons: ['scrafty-mega'] },
    { id: 'alakazam-dudunsparce', name: 'Alakazam Dudunsparce', icons: ['alakazam', 'dudunsparce'] }]
  expect(identifyOpponent(a, 1, full)).toMatchObject({ confidence: 'high', archetypeId: 'mega-scrafty-ex' })
  expect(identifyOpponent(b, 1, full)).toMatchObject({ confidence: 'high', archetypeId: 'alakazam-dudunsparce' })
  ```
  Also: `A: the evidence for Mega Scrafty ex holds the lines of "evolved Scraggy to Mega Scrafty ex" and of the Outlaw Leg attack` · `A: Munkidori and Pecharunt ex, which both players run, are signals of the opponent only through the opponent's own lines` · `a catalog whose only match is a benched support Pokémon (icons ['munkidori']) is low, never high, even as the single candidate` · `B: Fezandipiti ex, only the opening Active, is an opener signal and cannot give high` · `two variants sharing an icon (dragapult-ex ['dragapult'], dragapult-dusknoir ['dragapult','dusknoir']) with only Dragapult ex evolved: family, archetypeId null, suggestedId 'dragapult-ex'` · `the same with Dusknoir evolved too: family with suggestedId 'dragapult-dusknoir'` (the shared icon keeps it from high) · `a Pokémon named only as the target of my attack gives no signal` · `identifyOpponent takes exactly three parameters and none is a target list` (type-level test) · `the result does not depend on the order of the catalog` (shuffle the catalog, same output).
- [ ] **Step 2 to 4:** fail, implement, wire into `readLiveLog` (only when `facts` is not null), pass.
- [ ] **Step 5:** `yarn test`, `yarn build`, `yarn lint` (18 errors, 1 warning). **Commit** `feat: the opponent's deck is identified from what they played, with evidence, and only named with confidence when the evidence discriminates`

---

## Later stages (outline; each gets its own plan)

### TL2 · Persistence
Rules are closed in the spec (sections 6.3 to 6.5 and 6.8). Tag `pre-tl2-persistence` first.
- `liveCaptures` table (Dexie v9, no upgrade), `LiveCapture` type, capture repository as the only write path, wired everywhere `aiReviews` is: schema, database, bundle v7 with the no-logs option, restore merge, Clear all data, sample data, delete cascade with exact undo.
- `classifyScope` (`src/live/scope.ts`) with its type-level signature test. Effective link written only when computable, compatible and inside targets; repair step in reconciliation applying the three conditions.
- One authority for origin: `liveCaptures.planId` for Live, `series.testingPlanId` for manual and older records. Plan statistics ignore a stale `testingPlanId` on a Live series.
- Duplicates: fingerprint lookup at save, `distinctFromDuplicates`, derived `duplicate_conflict` (earliest `capturedAt`, then lowest id, counts), in-memory fingerprints for older imports.
- Corrections (owner, result, opponent, log replacement) through one audited operation; `replacements[]` holds fingerprints only; a replacement whose fingerprint exists elsewhere is a conflict, never an overwrite.
- `plan.criteriaFrozen` with evidence; freeze is never undone by deleting or correcting games; `duplicatePlan` accepts the same version; archive keeps both links.
- `analyzeSeriesWithIgnoredGames` (D1) as a pure function.
- Gate: `groupIntoSeries` receives captures; the stragglers listed in spec 6.3.
- **Acceptance:** additional tests 1 (100 games plus two 0–0 concessions), 2 (both BO3 cases, on the function), 3 (archive, reopen, delete and undo, stale link after restore), 4 (pending to target moves one row; ignored stays excluded after repair; replace then re-paste does not add a game); requirements tests 1, 2 and 5; restore of v6 and v7 bundles.

### TL3 · Mobile capture
"Paste Live log" in the plan and in History; one compact screen; questions only in the order owner, opponent, result; zero questions for an ignored log; automatic session without activating it; archived captures listed in History with their status; `/import-log` on the new engine; Undo and Open log after saving. **Acceptance:** render tests; additional test 7 measured in Chrome at 390 px and on desktop, reporting observed interaction and processing times separately.

### TL4 · Plan form
Primary metric, manual targets or Top N from a snapshot with stored weights and source, frozen fields read-only with their evidence shown, duplicate on the same version, archive and reopen. **Acceptance:** repository and form tests; a manual target outside the Top 10 counts and an absent Top 10 archetype does not.

### TL5 · Analysis
`src/stats/campaignStats.ts`: partition with its invariant; per-matchup target vs observed; typed evaluators returning `MetricEvaluation` with game references (first prize by own turn 2 or 3, first verified attack by own turn 2, declared setup problem); weighted win rate with weight held by small samples; baseline on the intersection with normalized weights; source selector remembered per plan; History filters by URL that reproduce each figure. **Acceptance:** 9-1 and 1-9 with weights 20/80 give 26%; additional tests 5 and 6; annex A and B fail at turn 2 and succeed at turn 3, and with the "second" filter only A is eligible.

### TL6 · BO3 from Live
Explicit switch to save two or three pasted games as one best-of-three; the gate applies D1 to series with ignored games. **Acceptance:** additional test 2 end to end.

### TL7 · Limitless as competitive context
Owner's decision of 2026-12-22. Nothing functional is deleted and no stored snapshot or plan changes.
- Default download narrowed to the tournament list plus standings (today: standings, details and pairings; 334 requests for the default window against 112). Shares need every standings row, so rows are stored in full and "Top 10" is a display limit.
- One Meta screen: the Top 10 archetypes with their share, and the latest relevant tournaments each with its Top 10.
- Advanced exploration (matchup matrix, trends, archetype pages, global benchmark, full tournament explorer, official import) is paused behind a constant and leaves the main navigation; routes and code stay.
- The archetype catalog keeps receiving every archetype seen in standings: identification is not limited to the Top 10.
- Open for that stage's plan: how many tournaments "latest" means, and whether `/details` stays for the multideck exclusion.

### TL8 · Regression and delivery
Full `yarn test`, `yarn build`, `yarn lint` against the baseline; Chrome check with isolated data; `PLAN.md`, `DATA_MODEL.md`, `docs/sync-verification.md` (new scenarios, marked not run), export codebook, README; v1.11.0. The delivery note lists what was actually run and every Live wording still unverified against a real log (a loss, the player's own concession, a win by six prizes, a mulligan, deck-out, time).

---

## Self-Review

- **Spec coverage (TL0, TL1):** pipeline order with eligibility before any question (Task 7 tests the ignored case with an unresolved owner); independent game facts (Task 6); verified attack only by explicit evidence (Tasks 5, 8); Checkup between turns (`takerTurn.after`, Task 6); two prize records (Tasks 6, 8); owner from private information (Task 7); identification blind to targets with discriminating evidence, against the real seed and a full catalog (Task 10); fingerprint independent of formatting (Task 9); AI Review pause (Task 1). Scope, persistence, analytics and UI are in later stages by design.
- **Types:** `Timeline`, `GameCondition`, `PrizeTake`, `OwnerResolution`, `Disposition`, `PerspectiveFacts`, `OpponentIdentification` and `LiveReading` are each defined once, in the task that produces them, and consumed under the same names.
- **Review Focus:** each of the five lines has its test in the owning task.
- **Not verifiable here:** every synthetic fixture stands for a Live wording nobody has shown a real example of. The engine treats an unrecognised ending as unknown.
