# M1 · Data Integrity & Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every log a reliable deck/version identity, make series persistence atomic and explicit about how a match ended, put all match statistics behind one module, and lay the provider contract for M3, without changing any number except the ones listed in spec 12.1.

**Architecture:** Schema v4 only declares indexes and a new `series` table (no `upgrade()` data transforms). An idempotent `reconcileLegacyLinks()` fills ids after start, sync and restore. A series repository owns every multi-game write in one Dexie transaction. `src/stats/` becomes the single implementation of match metrics; Home, Stats and DeckVersions consume it.

**Tech Stack:** React 19, TypeScript strict, Dexie 4 + dexie-react-hooks + dexie-cloud-addon 4.4.14, Zod 4, Vitest 3.2 + fake-indexeddb + Testing Library, Yarn 1.

**Spec:** `docs/superpowers/specs/2026-11-29-lgs-competitive-lab-architecture-design.md` (sections 4, 5, 6.1, 6.2, 6.3, 6.4, 6.5, 7·M1, 12, 13).

## Global Constraints

- Yarn 1 only (`yarn`, never npm/pnpm). No new dependencies.
- TypeScript strict, no `any`, named exports for new modules, early returns.
- UI copy in English.
- Dexie: **no data transformation inside `Version.upgrade()`** for v4. Existing v1 to v3 declarations stay byte-identical.
- Ids: uuid v4 strings (Dexie Cloud requirement). Sample rows keep the `sample-` prefix.
- Never resolve deck/version by name or label.
- Statistics: match win rate `W / (W + L + T)`; n = 0 renders "No data", never `0%`.
- Commits: conventional (`feat:`, `fix:`, `chore:`, `refactor:`, `test:`, `docs:`). **No Claude co-author trailer** (Mario's standing rule).
- Never stage `.env`, `dexie-cloud.json`, `dexie-cloud.key`, `data/`, `.vercel/`, `.claude/settings.local.json`.
- Every task ends with `yarn test` green; the final task also runs `yarn lint` and `yarn build`.

## Review Focus

1. **A synced row from an old-build device arrives after reconciliation already ran** → it must be linked on the next pass, not stay unknown forever. Test in Task 3 (`links rows inserted after a previous run`).
2. **A legacy BO3 that is really a partial write (only G1 saved)** → shown as `legacy_assumed_finalized` plus a "1-0 without decision" suspicion, counted, and correctable from History. Tests in Task 2 and Task 7.
3. **Restoring an older (v1) backup over newer data** → must not drop `myDeckVersionId` on games or delete `series` rows. Test in Task 9.
4. **Editing one game of a series from the edit screen** → must not change the series row, the plan, the session or snapshots. Test in Task 6.
5. **A zero-game intentional draw** → appears once in History, counts as one tie, and never produces a phantom game anywhere (CSV, bundle games list). Tests in Task 2 and Task 9.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/types/index.ts` (modify) | `SeriesEnd`, `SeriesRow`, `SeriesContext`, new `MatchLog` fields |
| `src/db/schema.ts` (create) | `applySchema(db)` declaring v1 to v4, shared by the app and tests |
| `src/db/database.ts` (modify) | uses `applySchema`; adds `series` table typing |
| `src/db/reconcile.ts` (create) | `reconcileLegacyLinks`, `startReconciliation` |
| `src/db/seriesRepo.ts` (create) | transactional create / update / delete / restore / correct |
| `src/utils/series.ts` (modify) | extended `groupIntoSeries`, `resolveSeriesResult`, suspicion detection |
| `src/stats/matchStats.ts` (create) | match record, win rate, tie rate, self-assessment units |
| `src/components/SeriesEndField.tsx` (create) | "How did the match end?" control for BO3 forms |
| `src/components/SeriesCorrectionDialog.tsx` (create) | manual correction of legacy/suspicious series |
| `src/utils/exportBundle.ts`, `src/pages/ExportCsv.tsx` (modify) | bundle v2, merge-restore |
| `src/providers/types.ts`, `src/providers/limitlessPlay.schemas.ts` (create) | provider contract + Zod schemas |
| `LIMITLESS_INTEGRATION.md`, `DATA_MODEL.md`, `docs/sync-verification.md` (create/modify) | docs |

---

### Task 1: Git baseline, environment template, anonymized fixtures

**Files:** Modify `.gitignore`, `.env.example`, `src/utils/__fixtures__/sampleGameLog.ts`, `src/utils/ptcgLiveLog.test.ts`, `src/pages/Settings.tsx:287`.

- [ ] **Step 1: Confirm the project is not its own repo**

Run: `git -C /Users/mariodelossantos/Desktop/Desktop/lets-get-serious rev-parse --show-toplevel`
Expected: `/Users/mariodelossantos` (the home repo).

- [ ] **Step 2: `.gitignore`** must contain (add what is missing, keep the rest): `.env`, `.env.*`, `!.env.example`, `dexie-cloud.json`, `dexie-cloud.key`, `.vercel/`, `data/`, `.claude/settings.local.json`, `*.csv` with `!src/**/__fixtures__/*.csv`.

- [ ] **Step 3: `.env.example`** replaced by the template from spec 6.14 / Mario's 9.4 (public `VITE_DEXIE_CLOUD_URL=`, then server-side and AI limits marked "reserved for M6, optional", `AI_REVIEW_ENABLED=false`). The stale `VITE_POKEWALLET_API_KEY` line is removed (the PokeWallet key lives in Settings/localStorage, and `VITE_` must never carry credentials).

- [ ] **Step 4: Anonymize the real PTCG Live log fixture.** Replace the two real usernames with `PlayerOne` (me) and `PlayerTwo` (opponent) everywhere, including the copy-paste fragments of each name (the truncated turn header and the line where a name is merged into the preceding word), preserving the mangling shape so the parser still meets imperfect input. Update `ptcgLiveLog.test.ts` (`ME`, expected names) and the Settings placeholder (`Your PTCG Live name`).

Run: `yarn test`
Expected: PASS with the same assertions apart from the names. Then `grep -rn "<real names>" src`, run with the two real usernames and their copy-paste fragments, returns nothing.

- [ ] **Step 5: Init and inspect what would be committed**

Run: `git init -b main && git add -A && git status --short`
Expected: none of `.env`, `dexie-cloud.json`, `dexie-cloud.key`, `data/`, `.vercel/`, `.claude/settings.local.json`, `pokemon-matches-2026-04-26.csv`. Also scan the staged list for other personal exports, real logs or secrets (`git diff --cached --name-only | grep -iE "csv|export|backup|log|key|secret|token"`) and confirm the hits are code, not data.

- [ ] **Step 6: Baseline commit, then feature branch**

```bash
git commit -m "chore: baseline before competitive lab M1"
git switch -c feature/m1-data-integrity
```

---

### Task 2: Series model and extended grouping

**Files:**
- Modify: `src/types/index.ts`, `src/utils/series.ts`
- Test: `src/utils/series.test.ts` (extend)

**Interfaces:**
- Produces (types, `src/types/index.ts`):
```ts
export type SeriesEnd = 'decided' | 'time' | 'concession' | 'administrative' | 'intentional_draw' | 'abandoned'
export type AssessmentScope = 'game' | 'series'
export interface SeriesContext {            // needed when a series has zero games
  sessionId: string; sessionDate: string; sessionType: SessionType; location: string
  myDeck: string; myDeckVersion: string; bestOf?: 1 | 3
  opponentDeck: string; opponentArchetypeId?: string; opponentDeckConfidence: OpponentConfidence
  roundNumber?: number; primaryCause: string; avoidableLoss?: boolean
}
export type SeriesVerification = 'verified' | 'legacy_assumed'
export interface SeriesRow {
  id: string                       // === seriesId of its games
  sessionId: string
  myDeckId?: string; myDeckVersionId?: string
  bestOf?: 1 | 3
  verification: SeriesVerification // 'verified' rows always have `end`; 'legacy_assumed' rows never do
  end?: SeriesEnd
  resultOverride?: MatchResult     // required for concession | administrative | intentional_draw
  assessmentScope?: AssessmentScope
  context: SeriesContext
  note?: string
  createdAt: string; updatedAt: string
}
// MatchLog gains: myDeckId?: string; myDeckVersionId?: string
```
- Produces (`src/utils/series.ts`):
```ts
export type SeriesStatus = 'verified' | 'legacy_assumed_finalized' | 'not_finalized'
export type Suspicion = 'bo3_undecided' | 'game_number_gap' | 'game_number_duplicate' | 'mixed_context'
export interface MatchSeries extends SeriesRecord {
  seriesId: string; games: MatchLog[]; lead?: MatchLog; context: SeriesContext
  isBO3: boolean; createdAt: string
  row?: SeriesRow; end?: SeriesEnd; status: SeriesStatus; finalized: boolean; suspicious: Suspicion[]
}
export function resolveSeriesResult(games: MatchLog[], row?: SeriesRow): SeriesRecord
export function groupIntoSeries(matches: MatchLog[], rows?: SeriesRow[]): MatchSeries[]
```
`seriesRecord` and `backfillSeriesIds` keep their signatures.

- [ ] **Step 1: Write failing tests** in `series.test.ts`:
  - `legacy series without a row is assumed finalized`: two BO3 wins, no rows → `status === 'legacy_assumed_finalized'`, `finalized === true`, `result === 'win'`.
  - `flags a legacy 1-0 BO3 as undecided`: one BO3 win, no row → `suspicious` contains `'bo3_undecided'`, still finalized.
  - `flags gaps and duplicates`: gameNumbers `[1,3]` → `'game_number_gap'`; `[1,1]` → `'game_number_duplicate'`; games with different `sessionId` → `'mixed_context'`.
  - `time 1-1 is a tie`: row `{end:'time'}` + W,L → `result === 'tie'`, `status === 'verified'`.
  - `concession override wins over games`: row `{end:'concession', resultOverride:'win'}` + W,L → `result === 'win'`; `wins === 1, losses === 1` (game counts unchanged).
  - `zero-game intentional draw`: rows `[{id:'s9', end:'intentional_draw', resultOverride:'tie', context}]`, matches `[]` → one series, `games.length === 0`, `lead === undefined`, `result === 'tie'`, `context.opponentDeck` from the row.
  - `abandoned is not finalized`: row `{end:'abandoned'}` → `finalized === false`, `status === 'not_finalized'`.
  - `legacy_assumed row keeps legacy status`: row `{verification:'legacy_assumed'}` without `end` + 2 games → `status === 'legacy_assumed_finalized'`, suspicions still computed.
  - `flags row/games mismatch as inconsistent`: row with `bestOf:1` and 2 games, or a verified row whose games are missing → `suspicious` contains `'row_games_mismatch'` (add to `Suspicion`).
  - `row present without override for decided`: behaves like `seriesRecord`.
  - Existing tests still pass unchanged.

- [ ] **Step 2: Run** `yarn vitest run src/utils/series.test.ts` → new tests FAIL.

- [ ] **Step 3: Implement.** `context` comes from `row.context` when a row exists, otherwise from `lead`. `isBO3` = `(row?.bestOf ?? lead?.bestOf) === 3`. Suspicions are computed only for legacy series (no row). Sorting stays newest first by `createdAt`. Fix the compile errors this causes where `lead` is now optional (`MatchHistory`, `SeriesEntry`, `Stats`, `Home`, `exportBundle`): read context fields from `series.context`, not `series.lead`.

- [ ] **Step 4: Run** `yarn test` → all PASS; `yarn tsc -b` → no errors.

- [ ] **Step 5: Commit** `feat: series entity model with explicit end and legacy status`

---

### Task 3: Schema v4 and sync-safe reconciliation

**Files:**
- Create: `src/db/schema.ts`, `src/db/reconcile.ts`, `src/db/reconcile.test.ts`
- Modify: `src/db/database.ts`, `src/db/migration.test.ts` (use `applySchema` instead of the copied declarations), `src/main.tsx`

**Interfaces:**
- Produces:
```ts
// schema.ts
export function applySchema(db: Dexie): void   // v1..v3 exactly as today, plus:
// v4: matchLogs '&id, sessionId, createdAt, result, seriesId, myDeckVersionId'
//     series    '&id, sessionId, myDeckVersionId, createdAt'
// reconcile.ts
export interface ReconcileReport { linked: number; stillUnknown: number; seriesIdsFilled: number }
export async function reconcileLegacyLinks(target?: PokemonTrackerDB): Promise<ReconcileReport>
export function startReconciliation(): () => void   // returns unsubscribe
```
`PokemonTrackerDB` is exported from `database.ts` (type only) and gains `series!: Table<SeriesRow>`.

- [ ] **Step 1: Failing tests** (`reconcile.test.ts`, fake-indexeddb, real `db`, tables cleared in `beforeEach`):
  - `links logs to their session's deck and version`: session `{id:'s1', myDeckId:'d1', myDeckVersionId:'v1'}`, log without ids → after run `myDeckId === 'd1'`, `myDeckVersionId === 'v1'`, report `linked === 1`.
  - `links even if the version was deleted`: same, no `deckVersions` row → still `'v1'`.
  - `leaves logs without a session unknown`: log with `sessionId:'gone'` → ids `undefined`, `stillUnknown === 1`.
  - `never overwrites existing ids`: log with `myDeckVersionId:'vX'` → unchanged.
  - `is idempotent`: second run → `linked === 0`, rows deep-equal after first run.
  - `links rows inserted after a previous run`: run, then `bulkAdd` a new legacy row for `s1`, run again → linked.
  - `fills missing seriesId with the legacy rule`: log without `seriesId` → gets one starting with `legacy-`.
  - `ignores name matches`: log whose `myDeck`/`myDeckVersion` equal a deck/version name but whose session is missing → stays unknown.
- In `migration.test.ts` add `opening v3 data with v4 changes no row`: write rows through a v3-only schema, reopen with `applySchema`, assert rows deep-equal and `series` table empty.

- [ ] **Step 2: Run** `yarn vitest run src/db` → FAIL.

- [ ] **Step 3: Implement.** Process in batches of 200 inside `db.transaction('rw', db.matchLogs, db.sessions, …)`; update only `undefined` fields. `startReconciliation`: run once; if `cloudEnabled`, subscribe to `db.cloud.syncState` and run again on each transition into `phase === 'in-sync'` (debounced, never concurrent with itself). Call it from `main.tsx` after the app mounts. Log nothing about user data.

- [ ] **Step 4: Run** `yarn test` → PASS.

- [ ] **Step 5: Commit** `feat: schema v4 and idempotent legacy link reconciliation`

---

### Task 4: Transactional series repository

**Files:**
- Create: `src/db/seriesRepo.ts`, `src/db/seriesRepo.test.ts`
- Modify: `src/hooks/useMatches.ts` (delegate), `src/hooks/useSessions.ts` (session delete/restore also removes/restores `series` rows of that session)

**Interfaces:**
- Consumes: `SeriesRow`, `SeriesContext`, `MatchLog` (Task 2); `db.series` (Task 3).
- Produces:
```ts
export type NewGame = Omit<MatchLog, 'id' | 'seriesId' | 'createdAt' | 'myDeckId' | 'myDeckVersionId'
  | 'sessionId' | 'sessionDate' | 'sessionType' | 'location' | 'myDeck' | 'myDeckVersion' | 'bestOf'>
export interface NewSeriesInput {
  session: Session; deck: Deck; version: DeckVersion
  context: Omit<SeriesContext, 'sessionId' | 'sessionDate' | 'sessionType' | 'location' | 'myDeck' | 'myDeckVersion' | 'bestOf'>
  bestOf?: 1 | 3
  end: SeriesEnd; resultOverride?: MatchResult; assessmentScope?: AssessmentScope
  games: NewGame[]                  // may be [] only for concession | administrative | intentional_draw
}
export const GAME_EDITABLE = ['result', 'firstOrSecond', 'gameNumber', 'setupQuality', 'brickLevel', 'pilotScore',
  'prizeImpactLevel', 'prizeIssueType', 'prizePlayaroundQuality', 'keyPrizedCards',
  'turningPoint', 'keyDecision', 'deadCard', 'standoutCard', 'notes'] as const
export const SERIES_CONTEXT_EDITABLE = ['opponentDeck', 'opponentArchetypeId', 'opponentDeckConfidence', 'roundNumber',
  'format', 'primaryCause', 'secondaryCause', 'avoidableLoss', 'matchupFamiliarity'] as const
export type GameEdit = Partial<Pick<MatchLog, typeof GAME_EDITABLE[number]>>
export type SeriesContextEdit = Partial<Pick<MatchLog, typeof SERIES_CONTEXT_EDITABLE[number]>>
export interface SeriesSnapshot { seriesId: string; row: SeriesRow | null; games: MatchLog[] }   // state BEFORE a mutation
export interface Mutation { before: SeriesSnapshot; after: SeriesSnapshot }
export async function createSeries(input: NewSeriesInput): Promise<{ row: SeriesRow; games: MatchLog[] }>
export async function updateGame(id: string, edit: GameEdit): Promise<Mutation>
export async function updateSeriesContext(seriesId: string, edit: SeriesContextEdit): Promise<Mutation>   // row.context (if row) + every game copy, one tx
export async function deleteSeries(seriesId: string): Promise<Mutation>
export async function correctLegacySeries(seriesId: string, fix: { end: SeriesEnd; resultOverride?: MatchResult; removeGameIds?: string[] }): Promise<Mutation>
export async function materializeLegacyRow(seriesId: string, patch: Pick<SeriesRow, 'testingPlanId' | 'addedToPlanAt'>): Promise<Mutation>  // verification 'legacy_assumed', no end
export async function undo(m: Mutation): Promise<void>   // throws UndoConflictError if current state !== m.after
export class SeriesValidationError extends Error {}
export class UndoConflictError extends Error {}
```
`updateGame` / `updateSeriesContext` reject (throw `SeriesValidationError`) any key outside their allowlist at runtime, not only at type level; `setupQuality`/`brickLevel` via `updateGame` are rejected when the series has `assessmentScope: 'series'` (edit them through the series flow). Protected fields (spec 6.2) can never change after creation.
Validation on create: the session must exist, `version.deckId === deck.id` and `session.myDeckVersionId === version.id`, else throw; override required for concession/administrative/intentional_draw and forbidden otherwise; `intentional_draw` override must be `tie`, `concession` must be `win` or `loss`, `administrative` any; zero games only for those three; BO1 max 1 game, BO3 max 3; `decided` requires a decided match (BO1: exactly one game, any result including a tie; BO3: someone has 2 wins). New rows are `verification: 'verified'`.

- [ ] **Step 1: Failing tests:**
  - `creates row and games atomically with ids from the session`: 3 games → 1 row + 3 games, every game has `seriesId === row.id`, `myDeckVersionId === session.myDeckVersionId`, `gameNumber` 1..3, row `assessmentScope` as given.
  - `rolls back on failure`: pre-insert a `matchLogs` row with the id the repo will generate (inject the id generator via a module-level `setIdFactory` used only in tests) → `createSeries` rejects, `series` and `matchLogs` counts unchanged.
  - `rejects invalid shapes`: zero games with `end:'time'`; `concession` without override; `decided` 1-0 BO3 → each throws `SeriesValidationError`, nothing written.
  - `zero-game intentional draw`: → 1 row, 0 games.
  - `updateGame keeps identity`: update `{ notes }` → `sessionId`, `myDeck`, `myDeckVersionId`, `seriesId`, row unchanged.
  - `updateGame rejects protected fields`: for each of `myDeck`, `myDeckVersion`, `sessionDate`, `location`, `sessionId`, `myDeckVersionId`, `bestOf`, `gameLog`, `opponentArchetypeId` (series-level), call with `{ [field]: 'x' } as unknown as GameEdit` → throws `SeriesValidationError`, rows deep-equal before/after.
  - `updateGame rejects setup edits on series-scoped assessments`.
  - `updateSeriesContext writes row context and every game copy atomically`: change `opponentArchetypeId` on a 3-game series → row.context and all 3 games updated; for a legacy series (no row) all games updated and still no row.
  - `updateSeriesContext rejects protected fields` (same pattern).
  - `invalid session/deck/version combinations rejected`: version of another deck; session whose version differs; missing session → each throws, nothing written.
  - `intentional draw with a non-tie override rejected`; `concession with tie rejected`.
  - `delete then undo returns the exact rows`: deep-equal before/after.
  - `correctLegacySeries then undo restores the absence of a row`: legacy 2 games, remove one, `end:'time'` → row `verification:'verified'`, 1 game left; `undo` → no row, both games back, deep-equal.
  - `materializeLegacyRow keeps legacy status and undo removes the row`: row `verification:'legacy_assumed'`, `end === undefined`, `groupIntoSeries` status still `legacy_assumed_finalized`.
  - `undo after a subsequent change is refused`: delete-free mutation A, then edit notes again, then `undo(A)` → throws `UndoConflictError`, current state kept.
  - `session delete also removes and restores series rows` (in `useSessions` test or here via exported functions).

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** with `db.transaction('rw', db.series, db.matchLogs, …)`. `useMatches` keeps its public API: `createMatch` stays for BO1 callers until Task 6 migrates them; `deleteSeries` returns the `Mutation`, and `restoreMatches` is replaced by `undo` at its call sites. **Step 4: Run** `yarn test` → PASS.

- [ ] **Step 5: Commit** `feat: transactional series repository`

---

### Task 5: Match statistics module

**Files:**
- Create: `src/stats/matchStats.ts`, `src/stats/matchStats.test.ts`

**Interfaces:**
- Consumes: `MatchSeries` (Task 2), `winRate`, `WinRateEstimate` (`src/utils/wilson.ts`, unchanged).
- Produces:
```ts
export interface MatchRecord { wins: number; losses: number; ties: number; n: number; notFinalized: number; legacyAssumed: number }
export function matchRecord(series: MatchSeries[]): MatchRecord
export function matchWinRate(r: MatchRecord): WinRateEstimate | null       // null when n === 0
export function tieRate(r: MatchRecord): number | null
export function winRateExclTies(r: MatchRecord): WinRateEstimate | null
export interface Assessment { unit: 'game' | 'series'; setupQuality: SetupQuality; brickLevel: BrickLevel; seriesId: string }
export function selfAssessments(series: MatchSeries[]): Assessment[]
export function streak(series: MatchSeries[]): { result: MatchResult; count: number } | null   // newest first, finalized only
```

- [ ] **Step 1: Failing tests:**
  - `counts finalized series once`: BO3 2-1 win + BO1 loss + time 1-1 → `{wins:1, losses:1, ties:1, n:3}`.
  - `excludes abandoned and reports it`: + abandoned → `n:3, notFinalized:1`.
  - `counts legacy assumed`: two legacy series → `legacyAssumed === 2`.
  - `n = 0 yields null`: `matchWinRate(matchRecord([])) === null`, `tieRate(...) === null`.
  - `win rate uses W/(W+L+T)`: 1-1-1 → `rate` ≈ 1/3.
  - `excl ties uses W/(W+L)`: 1-1-1 → 0.5.
  - `series-scoped assessments count once`: row `assessmentScope:'series'`, 3 games → 1 `Assessment` with `unit:'series'`.
  - `legacy BO3 with identical setup/brick counts once`: 2 legacy games, same values → 1 item; different values → 2 items `unit:'game'`.
  - `zero-game series contribute no assessments`.
  - `streak counts matches`: newest W(BO3), W, L → `{result:'win', count:2}`.

- [ ] **Step 2 to 4:** run → FAIL, implement, run → PASS.

- [ ] **Step 5: Commit** `feat: single match statistics module`

---

### Task 6: Writers on the repository, series end in BO3 forms

**Files:**
- Create: `src/components/SeriesEndField.tsx`
- Modify: `src/pages/QuickLogMatch.tsx:232-315`, `src/pages/FullLogMatch.tsx:336-445`, `src/pages/ImportLog.tsx:100-152`
- Test: `src/pages/FullLogMatch.test.tsx` (extend), `src/pages/QuickLogMatch.test.tsx` (create)

**Interfaces:**
- Consumes: `createSeries`, `updateGame`, `SeriesValidationError` (Task 4).
- Produces: `SeriesEndField({ bestOf, games, value, override, onChange }): JSX.Element`. It shows "Decided" automatically when the games decide the match; otherwise it requires a choice among *Ended by time*, *Concession*, *Administrative result*, *Intentional draw*, *Abandoned (not finished)*, and for the three override ends a Win / Loss / Tie selector. It also lets the user record a result with zero games when *Concession*, *Administrative result* or *Intentional draw* is chosen.

- [ ] **Step 1: Failing render tests:**
  - FullLog BO3 `saves one series row and its games together`: fill G1 W, G2 L, choose *Ended by time*, save → `db.series` has 1 row `end:'time'`, 2 games share its id, History-level result via `groupIntoSeries` is `'tie'`.
  - QuickLog BO3 `writes assessmentScope series`: 2 wins → row `{end:'decided', assessmentScope:'series'}`.
  - FullLog `intentional draw with no games`: choose *Intentional draw* with 0 games, save → 1 row, 0 games, no setup/brick required.
  - FullLog edit `editing a game keeps identity and series row`: existing series of 2 → edit G2 notes → row and session/deck/version fields unchanged (regression of the August data-corruption bug).
  - FullLog edit `changing the archetype from G2 updates the whole series`: both games and row.context carry the new `opponentArchetypeId`.
  - ImportLog: existing import flow test (if any) still passes; new `writes one row per import` assertion.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** The FullLog edit screen splits its save: game-level fields go through `updateGame`, series-level fields (opponent, archetype, confidence, round, causes, avoidable, familiarity) through `updateSeriesContext`, so editing the archetype or diagnosis from any game updates the whole series consistently; the screen labels those fields "applies to the whole match". Replace `createMatch` loops with one `createSeries` call per save (BO1 saves are a series of one with `end:'decided'` or the chosen end on a tie). Surface `SeriesValidationError.message` via `toast.error`. ImportLog keeps `bestOf: games.length > 1 ? 3 : activeSession.bestOf` (spec 12.4) and sets `end:'decided'` when decided, otherwise asks through `SeriesEndField`.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: atomic series writes and explicit match end in log forms`

---

### Task 7: History legacy status, suspicion and correction

**Files:**
- Create: `src/components/SeriesCorrectionDialog.tsx`
- Modify: `src/pages/MatchHistory.tsx`, `src/components/SeriesEntry.tsx`
- Test: `src/pages/MatchHistory.test.tsx` (extend)

**Interfaces:** Consumes `groupIntoSeries(matches, rows)`, `correctLegacySeries`, `deleteSeries`, `undo`, `UndoConflictError` (toast "This match changed since; undo is no longer possible"). History reads `db.series` through a live query alongside `useMatches`. History also shows a banner when more than one session is active (spec 6.15): the most recent is treated as active, with an action to end the others.

- [ ] **Step 1: Failing tests:**
  - `marks legacy series`: legacy BO3 → entry shows text `Legacy · assumed finished`.
  - `flags a 1-0 legacy BO3`: shows `Check this match` and a `Fix` button.
  - `fixing writes a row and clears the flag`: open dialog, choose *Ended by time*, confirm → flag gone, `db.series` has the row.
  - `undoing a fix restores the legacy state`: toast Undo → no row, flag back.
  - `two active sessions show the banner`.
  - `delete and undo restore row and games` (extends the existing undo test).
  - `zero-game series renders once with its context`: intentional draw row → one entry showing opponent and `ID`.
- [ ] **Step 2 to 4:** run → FAIL, implement, `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: show legacy and suspicious series with manual correction`

---

### Task 8: Move Home, Stats and DeckVersions onto `src/stats`

**Files:** Modify `src/pages/Home.tsx:186-250`, `src/pages/Stats.tsx:40-180`, `src/pages/DeckVersions.tsx:55-90,425-440`. Test: `src/stats/screens.test.tsx` (create).

Intentional changes, exactly as spec 12.1: DeckVersions selects logs by `myDeckVersionId` and shows **match** win rate with n; Stats session-type performance is match-level; Home deck performance groups by `context`'s deck id (`series.row?.myDeckId ?? lead?.myDeckId`), falling back to the name snapshot only when the id is unknown, labeled `(unlinked)`; the streak counts matches. Every other number stays identical. Setup/brick/first-second keep game denominators via `selfAssessments` and say "games" or "series".

- [ ] **Step 1: Failing tests** (render with fixture data):
  - `Home all-time record unchanged for legacy data`: fixture of 6 legacy series → same W-L-T as computed by the pre-change formula (hardcode expected `3-2-1`).
  - `DeckVersions isolates versions with the same label across decks`: decks A and B both `v1.0.0` → each shows only its own matches.
  - `DeckVersions shows match win rate`: one BO3 2-1 win → `100%` with `1 match`, not `67%`.
  - `Stats session type is match-level`.
  - `no data instead of 0%`: version with no matches → `No data`.
  - `abandoned excluded and disclosed`: footnote `1 match not finished, excluded`.
- [ ] **Step 2 to 4:** run → FAIL, implement, `yarn test` → PASS.
- [ ] **Step 5: Commit** `refactor: screens read match metrics from src/stats` (body lists the intentional number changes).

---

### Task 9: Bundle v2, merge-restore, sample data

**Files:** Create `src/db/restore.ts`, `src/db/restore.test.ts`. Modify `src/utils/exportBundle.ts`, `src/pages/ExportCsv.tsx:77-95` (calls `restoreBundle`), `src/utils/sampleData.ts`, `src/utils/exportCsv.ts`. Tests: `src/utils/exportBundle.test.ts`, `src/utils/sampleData.test.ts` (extend).

**Interfaces:**
```ts
export const BUNDLE_VERSION = 2
export interface RestorePayload { matches: MatchLog[]; series: SeriesRow[]; sessions: Session[]; decks: Deck[]; versions: DeckVersion[]; archetypes: Archetype[] }
export async function restoreBundle(payload: RestorePayload): Promise<{ added: number; merged: number }>   // in src/db/restore.ts
```
Bundle v2 adds top-level `seriesRows`, and each exported match carries `end`, `status` and `resultOverride`. The codebook gains entries for `end`, `status`, `myDeckVersionId` and `legacy_assumed_finalized`. `summary.overallWinRate` uses `matchRecord`/`matchWinRate` and becomes `null` at n = 0. The CSV gains `series_end` and `my_deck_version_id`. Restore merges per row as `{ ...local, ...backup }` inside one transaction, then calls `reconcileLegacyLinks()`.

- [ ] **Step 1: Failing tests:**
  - `v1 bundle still restores` (fixture: a real v1 export from current code, committed under `src/utils/__fixtures__/bundle-v1.json`, built with sample data).
  - `restoring v1 over newer data keeps newer fields`: local game has `myDeckVersionId:'v1'` and a `series` row; restore v1 bundle with that game lacking the field → field kept, row kept.
  - `round trip v2 is lossless` for rows, including a zero-game ID row.
  - `zero-game series adds no CSV game rows` and appears once in bundle `matches` with `games: []`.
  - `newer bundle version is refused` (existing behavior, version 3).
  - Sample data: `loads series rows including a timed-out match`, `removal deletes sample series rows only`.
- [ ] **Step 2 to 4:** run → FAIL, implement, `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: export bundle v2 with series and merge-restore`

---

### Task 10: Provider contract and Limitless discovery doc

**Files:**
- Create: `src/providers/types.ts`, `src/providers/limitlessPlay.schemas.ts`, `src/providers/limitlessPlay.schemas.test.ts`, `src/providers/__fixtures__/{tournaments,details,standings,pairings}.json`, `LIMITLESS_INTEGRATION.md`

**Interfaces:** `types.ts` exports the normalized types and `CompetitiveDataProvider` from spec 6.5 (`TournamentSummary`, `TournamentDetails`, `TournamentClassification`, `Standing`, `Pairing`, `ExternalArchetype`, `DecklistEntry`, `Provenance`, `ProviderStatus`, `ProviderCapabilities`, `DatasetGranularity`). `limitlessPlay.schemas.ts` exports Zod schemas `LpTournamentList`, `LpDetails`, `LpStandings`, `LpPairings` for the raw payloads, plus pure mappers `toTournamentSummary`, `toStandings`, `toPairings` (pairing outcome mapping per spec 6.3). No network code and no UI in M1.

- [ ] **Step 1:** Copy the payloads captured on 2026-11-28 (scratchpad `limitless/`) into fixtures, trimmed to ≤ 10 standings and ≤ 20 pairings, with player usernames and names replaced by `player-01…`, keeping winner references consistent.
- [ ] **Step 2: Failing tests:** fixtures parse; `winner: 0` → tie for both; `-1` → `doubleLoss`; missing `player2` → `bye`; unknown winner string → `unknown`; `placing: null` accepted; invalid payload (string `players`) rejected.
- [ ] **Step 3 to 4:** implement, `yarn test` → PASS.
- [ ] **Step 5:** Write `LIMITLESS_INTEGRATION.md`: endpoints, fields, volumes, rate limit headers, CORS finding (no `Access-Control-Expose-Headers`), unknowns to settle in M3 (partition, completion signal, Web Locks on target mobile browsers, Labs access paths).
- [ ] **Step 6: Commit** `feat: competitive data provider contract and Limitless Play schemas`

---

### Task 11: Docs, version, real-sync check, final verification

**Files:** Modify `DATA_MODEL.md`, `src/constants/version.ts` (`v1.5.0`), `package.json` (`"version": "1.5.0"`), `.claude/daily-update.md`. Create `docs/sync-verification.md`, `ENVIRONMENT.md` (spec 6.14: inventory, public vs. private, required vs. optional, milestone per variable, local `.env.local`, Vercel setup and Secret classification, Development / Preview / Production separation, rotation, redeploy-after-change, `vercel dev` with Yarn 1 for M6, troubleshooting). No real credentials, no Vercel changes, no deploy.

- [ ] **Step 1:** DATA_MODEL.md: `series` table, new MatchLog fields, reconciliation, legacy status, end semantics, intentional number changes, bundle v2. Remove the outdated "No backend" wording in favor of "local-first, optional Dexie Cloud sync".
- [ ] **Step 2:** `docs/sync-verification.md`: scripted manual check against a **dedicated dev Dexie Cloud database** (Mario creates it with `npx dexie-cloud create`; credentials never committed): profile A on the v1.4.0 build with legacy logs, profile B on the M1 build; sync A→B, verify B reconciles A's rows; add a legacy row on A after B reconciled, sync, verify it gets linked; verify both converge with identical ids and no duplicate writes. Additional scenarios (spec 6.15): concurrent offline match creation on both profiles; series row and games arriving in separate syncs (inconsistent flag clears once both arrive); conflicting active sessions; restore of an older backup on A while B has newer rows; undo on A after B modified the same series (refused). Each scenario lists expected detection and handling. Production rule: no schema rollout to the production cloud DB until this passed on the dev instance and a full export backup exists. Mark M1 "done" only after Mario runs it or explicitly defers it.
- [ ] **Step 3: Verify**

Run: `yarn test && yarn lint && yarn build`
Expected: all pass; lint shows no new warnings versus baseline.

- [ ] **Step 4: Chrome check** (mobile 390px and desktop) with sample data: History badges and fix dialog, a timed-out BO3, an intentional draw with no games, DeckVersions match win rate, export → restore round trip.
- [ ] **Step 5:** Append plain-language lines to `.claude/daily-update.md`.
- [ ] **Step 6: Commit** `docs: M1 data model, sync verification and v1.5.0`
