# M2 · Testing Lab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Mario define testing plans for a deck version (hypothesis, format, per-archetype match targets), log into them from the existing flows, and see reactive progress and honest per-matchup analysis, all derived from match logs.

**Architecture:** A `testingPlans` table (schema v5) with targets embedded; plan membership lives on `series.testingPlanId` (M1 `series` table). Pure functions in `src/stats/planStats.ts` derive progress and analysis from `groupIntoSeries` + `matchRecord`. New routes under `/testing` reuse ArchetypeSprite, OpponentDeckField, QuickLog and HypothesisVerdict.

**Tech Stack:** React 19, TypeScript strict, Dexie 4 + useLiveQuery, Zod 4, React Router 7 (`useSearchParams`), Vitest 3.2 + fake-indexeddb + Testing Library, Yarn 1.

**Spec:** `docs/superpowers/specs/2026-11-29-lgs-competitive-lab-architecture-design.md` (6.3, 6.8, 7·M2, 12, 13). **Requires M1 merged** (series table, series repository, `src/stats/matchStats.ts`, bundle v2).

## Global Constraints

- Everything in M1's Global Constraints applies (Yarn 1, strict TS, English UI, no Claude co-author, no secrets staged, `yarn test` green per task).
- Plans never store counters, rates or progress.
- Progress = `Σ min(completed_t, target_t) / Σ target_t`; ties count; extra matches never compensate other targets.
- Match win rate `W/(W+L+T)` from `matchWinRate`; n = 0 renders "No data".
- Historical series are never assigned to plans automatically.
- Archiving or deleting a plan never deletes logs.
- Win/Loss/Tie in Testing Lab open QuickLog prefilled; BO3 opens the series flow.
- No compatible session → sheet "Start a testing session for this plan" (spec 13.1). No session edit path.
- Plan verdict and `DeckVersion.hypothesisVerdict` are independent and never auto-written (spec 13.2).
- Schema v5 adds indexes/tables only; no `upgrade()` transforms.
- **Mobile bento layout** (spec section 2): mobile Testing Lab screens are built with the shared bento components from `src/components/bento/` (BentoGrid / BentoTile, sizes 1×1, 2×1, 2×2): plan cards, matchup cards and analysis figures are tiles; the primary item is the largest. Do not edit `src/pages/Home.tsx` (the bento task owns it and adds the Testing Lab tile).
- **Mobile first, 100% functionality on mobile** (spec section 2): every Testing Lab screen, action (create/edit/duplicate/archive/delete/undo, Win/Loss/Tie, start-session sheet, add/remove plan membership, verdict, template import/export) and every Analysis figure works at 390 px with touch; no hover-only controls; desktop only adds layout density. Each UI task's render tests run at a mobile viewport (the app's `useIsDesktop` false path) and, where the layout differs, also the desktop path.

## Review Focus

1. **A plan whose deck version was deleted** → plan still opens, shows snapshot names, analysis still works from logs; creating sessions for it is disabled with an explanation. Test in Task 3 and Task 5.
2. **QuickLog opened from a plan, user changes the opponent archetype to a non-target** → saves into the plan as "off-plan", not silently dropped or blocked. Test in Task 6.
3. **Two plans for the same version both active** → a series belongs to only the one chosen; the session default does not leak into the other. Test in Task 2.
4. **Plan with zero targets or a target of 0 matches** → form refuses (`targetMatches ≥ 1`, at least one target); progress never divides by zero. Tests in Task 3 and Task 4.
5. **Undo after deleting a plan** → plan and every series' `testingPlanId` restored exactly. Test in Task 2.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/types/index.ts` (modify) | `TestingPlan`, `PlanTarget`, `PlanFormat`, `PlanStatus`; `Session.testingPlanId?`; `SeriesRow.testingPlanId?`, `addedToPlanAt?` |
| `src/db/schema.ts` (modify) | v5 |
| `src/db/testingPlanRepo.ts` (create) | plan CRUD, archive, delete with undo, series assignment, compatibility |
| `src/hooks/useTestingPlans.ts` (create) | live plans + live plan series |
| `src/stats/planStats.ts` (create) | `matchesTarget`, progress, matchup rows, analysis, baseline |
| `src/pages/testing/TestingPlans.tsx` (create) | `/testing` list |
| `src/pages/testing/TestingPlanForm.tsx` (create) | `/testing/new`, `/testing/:planId/edit` |
| `src/pages/testing/TestingPlanDetail.tsx` (create) | `/testing/:planId` with Testing / Analysis tabs |
| `src/components/testing/*` (create) | `MatchupProgressRow`, `SegmentedResultBar`, `StartPlanSessionSheet`, `PlanPicker`, `PlanAnalysis` |
| `src/utils/planJson.ts` (create) | plan template import/export (Zod) |
| `src/App.tsx`, `src/components/DesktopLayout.tsx`, `src/pages/Home.tsx` (modify) | routes and nav |
| QuickLog / FullLog / ImportLog / CreateSession / MatchHistory / DeckVersions (modify) | plan integration |

---

### Task 1: Types and schema v5

**Files:** Modify `src/types/index.ts`, `src/db/schema.ts`, `src/db/database.ts`; test `src/db/migration.test.ts`.

**Interfaces:**
```ts
export type PlanFormat = 'bo1' | 'bo3' | 'mixed'
export type PlanStatus = 'active' | 'completed' | 'archived'
export interface PlanTarget { archetypeId: string; archetypeName: string; targetMatches: number; targetWinRate?: number }
export interface TestingPlan {
  id: string; name: string
  deckId: string; deckVersionId: string; deckName: string; versionLabel: string
  baselineVersionId?: string; baselineVersionLabel?: string
  hypothesis: string; format: PlanFormat; targets: PlanTarget[]
  skillObjectives: never[]                 // reserved for M8, always []
  origin: { kind: 'manual' }
  revisions: { at: string; field: 'hypothesis' | 'targets' | 'format'; previous: string | PlanTarget[] }[]
  status: PlanStatus
  verdict?: HypothesisVerdict; verdictNotes?: string
  notes?: string; conclusions?: string
  createdAt: string; updatedAt: string; completedAt?: string
}
// Session gains testingPlanId?: string
// SeriesRow gains testingPlanId?: string; addedToPlanAt?: string
// v5: testingPlans '&id, status, deckVersionId, createdAt'; series adds index testingPlanId
```
- [ ] **Step 1:** failing test `opening v4 data with v5 changes no row` (same pattern as M1).
- [ ] **Step 2 to 4:** run → FAIL, implement, `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: testing plan types and schema v5`

---

### Task 2: Plan repository and compatibility

**Files:** Create `src/db/testingPlanRepo.ts`, `src/db/testingPlanRepo.test.ts`, `src/hooks/useTestingPlans.ts`. Modify `src/db/seriesRepo.ts` (`NewSeriesInput` gains `testingPlanId?: string`; `createSeries` validates it with `checkPlanCompatibility`).

**Interfaces:**
```ts
export type PlanInput = Omit<TestingPlan, 'id' | 'createdAt' | 'updatedAt' | 'completedAt' | 'skillObjectives' | 'origin' | 'revisions' | 'deckName' | 'versionLabel' | 'baselineVersionLabel'>
export type Incompatibility = 'version_mismatch' | 'format_mismatch' | 'plan_not_active' | 'unknown_version'
export function checkPlanCompatibility(plan: TestingPlan, s: { myDeckVersionId?: string; bestOf?: 1 | 3; gameCount: number }): Incompatibility | null
export async function createPlan(input: PlanInput): Promise<TestingPlan>       // snapshots names/labels from db
export async function updatePlan(id: string, patch: Partial<PlanInput & Pick<TestingPlan, 'verdict' | 'verdictNotes' | 'conclusions' | 'notes'>>): Promise<void>
// - throws PlanLockedError when the plan has series and the patch changes deckId or deckVersionId
// - a format change is accepted only if every existing series stays compatible (else PlanValidationError)
// - hypothesis / targets / format changes append { at, field, previous } to plan.revisions
export async function duplicatePlan(id: string, deckVersionId: string): Promise<TestingPlan>   // same deck; copies hypothesis, format, targets; new name "<name> (copy)"; no series
export function validatePlanInput(input: PlanInput, versions: DeckVersion[]): string[]          // [] when valid
// rules: ≥ 1 target; no duplicate archetypeId; targetMatches integer ≥ 1; targetWinRate integer 0..100 when set;
//        baseline (if set) belongs to the same deck and !== deckVersionId
export class PlanLockedError extends Error {}
export class PlanValidationError extends Error {}
export async function setPlanStatus(id: string, status: PlanStatus): Promise<void>   // sets completedAt on 'completed'
export interface DeletedPlan { plan: TestingPlan; seriesIds: string[]; sessionIds: string[] }
export async function deletePlan(id: string): Promise<DeletedPlan>               // clears series.testingPlanId and session.testingPlanId in one tx
export async function restorePlan(d: DeletedPlan): Promise<void>
export async function assignSeriesToPlan(seriesId: string, planId: string | null): Promise<Mutation>
// explicit; sets addedToPlanAt; throws on incompatibility; for a legacy series without a row it calls
// materializeLegacyRow (M1) so the series stays legacy_assumed_finalized; undo via M1 `undo(mutation)`
export function useTestingPlans(): { plans: TestingPlan[]; loading: boolean }
export function usePlanSeries(planId: string | undefined): { series: MatchSeries[]; loading: boolean }   // finalized + not finalized, via groupIntoSeries
```
Format rule (spec 6.8): BO3 = `bestOf === 3`, else BO1; `bo1` accepts BO1, `bo3` accepts BO3, `mixed` both. Only `active` plans accept new series.

- [ ] **Step 1: Failing tests:**
  - `snapshots deck and version names at creation`; renaming the deck later leaves `plan.deckName` unchanged.
  - `rejects zero targets and targetMatches < 1` (throws).
  - `compatibility`: version mismatch, BO3 into `bo1`, archived plan, unknown version → each code; matching → `null`.
  - `createSeries with a plan writes testingPlanId on the row`; with an incompatible plan throws and writes nothing.
  - `two active plans: series belongs only to the chosen one`.
  - `delete clears membership and undo restores it exactly` (plan row, `series.testingPlanId`, `session.testingPlanId` deep-equal).
  - `archive keeps all series` (counts unchanged).
  - `assignSeriesToPlan sets addedToPlanAt and can remove membership with null`.
  - `validation`: duplicate archetype targets; `targetMatches` 2.5, 0, -1, NaN; baseline from another deck; baseline equal to the evaluated version → each returns an error message and `createPlan` throws.
  - `identity lock`: plan with one series → changing `deckVersionId` throws `PlanLockedError`; without series → allowed.
  - `format change validation`: `mixed` plan with a BO3 series → change to `bo1` throws; to `bo3` succeeds.
  - `revisions recorded`: editing hypothesis then targets → `revisions.length === 2` with the previous values.
  - `duplicatePlan` for another version of the same deck copies hypothesis/targets, has no series, status `active`; another deck's version throws.
  - `legacy assignment keeps legacy status`: legacy series (no row) assigned → row `verification:'legacy_assumed'`, no `end`, status `legacy_assumed_finalized`; undo → no row.
  - `undo after subsequent changes is refused`: assign, then edit the series context, then undo the assignment → `UndoConflictError`.
  - `dangling plan id`: series whose `testingPlanId` points to a deleted plan (simulating another device) → excluded from every plan, reported by `findDanglingPlanRefs()` (add to Produces: `findDanglingPlanRefs(): Promise<string[]>` returning series ids).
- [ ] **Step 2 to 4:** run → FAIL, implement, `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: testing plan repository with compatibility checks`

---

### Task 3: Plan statistics

**Files:** Create `src/stats/planStats.ts`, `src/stats/planStats.test.ts`.

**Interfaces:**
```ts
export function matchesTarget(s: MatchSeries, t: PlanTarget): boolean      // exact archetype id (spec 12.3)
export interface TargetProgress { target: PlanTarget; completed: number; counted: number; record: MatchRecord; winRate: WinRateEstimate | null }
export interface PlanProgress { ratio: number; countedTotal: number; targetTotal: number; pending: number; targets: TargetProgress[]; offPlan: MatchRecord; overall: MatchRecord; retroactive: number; notFinalized: number }
export function planProgress(plan: TestingPlan, series: MatchSeries[]): PlanProgress
export interface PlanAnalysis {
  overall: { record: MatchRecord; winRate: WinRateEstimate | null; tieRate: number | null }
  matchups: TargetProgress[]
  firstSecond: { first: { wins: number; games: number }; second: { wins: number; games: number } }   // per game
  assessments: { unit: 'game' | 'series'; avgSetup: number | null; brickRate: number | null; n: number }[]
  lossCauses: { cause: string; count: number }[]                                                     // match level, non-won finalized series
  baseline: BaselineComparison | null
}
export interface BaselineFilter { format?: 'bo1' | 'bo3'; from?: string; to?: string }   // ISO dates, inclusive, on sessionDate
export interface AdjustedComparison {
  weights: { archetypeId: string; weight: number }[]          // plan target proportions, Σ = 1
  covered: { archetypeId: string; weight: number; planRate: number; baselineRate: number }[]   // both sides n ≥ 3
  missing: { archetypeId: string; planN: number; baselineN: number }[]
  coveredWeight: number                                       // Σ covered weights
  plan: number | null; baseline: number | null                // Σ w·rate / coveredWeight; null when coveredWeight < 0.5
}
export interface BaselineComparison { filter: BaselineFilter; overallOnTargets: { record: MatchRecord; winRate: WinRateEstimate | null }; overallAll: { record: MatchRecord; winRate: WinRateEstimate | null }; perTarget: { archetypeId: string; record: MatchRecord; winRate: WinRateEstimate | null }[]; adjusted: AdjustedComparison }
export function planAnalysis(plan: TestingPlan, planSeries: MatchSeries[], baselineSeries: MatchSeries[] | null, filter?: BaselineFilter): PlanAnalysis
```
`planSeries` = series with `row.testingPlanId === plan.id` **and** version `plan.deckVersionId` (defensive filter), excluding rows flagged `row_games_mismatch`. `baselineSeries` = finalized series of `baselineVersionId`, any plan (spec 6.8), then `filter` applied (format via BO3 rule, dates on `context.sessionDate`). Rates in `AdjustedComparison` are match win rates; no interval.

- [ ] **Step 1: Failing tests** (fixtures built with `groupIntoSeries` on in-memory rows):
  - `no compensation`: targets Dragapult 10, Zoroark 10; 20 Dragapult matches → `ratio === 0.5`, Dragapult `completed 20, counted 10`, `pending === 10`.
  - `ties count toward progress`: 1 time-tie → `counted === 1`.
  - `abandoned does not count`: → `notFinalized === 1`, `counted === 0`.
  - `BO3 counts as one match`: 2-1 → `completed === 1`.
  - `other version excluded`: series with another `myDeckVersionId` but same plan id → ignored.
  - `off-plan archetype`: Gardevoir match → `offPlan.n === 1`, no target affected.
  - `retroactive counted`: row with `addedToPlanAt` and `createdAt < plan.createdAt` → `retroactive === 1`.
  - `empty plan series`: `overall.winRate === null`, every matchup `winRate === null`, `ratio === 0`.
  - `first/second are game counts`; `assessments` respect `unit`.
  - `loss causes use match-level primaryCause, wins excluded`.
  - `baseline restricted to targets vs all`: baseline has Dragapult and Gardevoir matches → `overallOnTargets.n` excludes Gardevoir, `overallAll.n` includes it; `baseline === null` when no `baselineVersionId`.
  - `deleted version`: plan whose version row is gone still computes from series.
  - `baseline filter by format and dates`: baseline with BO1 and BO3 matches across two months → `{format:'bo3'}` and `{from,to}` each reduce `overallAll.n` accordingly.
  - `adjusted comparison uses common weights`: targets A 6, B 4 (weights 0.6/0.4); plan A 3/4, B 1/4; baseline A 1/4, B 3/4 → `plan ≈ 0.6·0.75 + 0.4·0.25 = 0.55`, `baseline ≈ 0.6·0.25 + 0.4·0.75 = 0.45`, `coveredWeight === 1`.
  - `adjusted comparison withheld under 50% coverage`: only B covered (0.4) → `plan === null`, `baseline === null`, A listed in `missing`.
  - `matchups with no baseline data are listed, not zero`.
- [ ] **Step 2 to 4:** run → FAIL, implement (only `matchRecord`, `matchWinRate`, `tieRate`, `selfAssessments` from M1 for rates), `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: derived testing plan progress and analysis`

---

### Task 4: Plan list, form and navigation

**Files:** Create `src/pages/testing/TestingPlans.tsx`, `src/pages/testing/TestingPlanForm.tsx`, `src/components/testing/SegmentedResultBar.tsx`. Modify `src/App.tsx` (routes `/testing`, `/testing/new`, `/testing/:planId`, `/testing/:planId/edit`), `src/components/DesktopLayout.tsx:86-92` (nav item `Testing Lab` after `Stats`, `activeFor: ['/testing']`), `src/pages/Home.tsx` (mobile `ActionCard` "Testing Lab"). Tests: `src/pages/testing/TestingPlans.test.tsx`.

List: sections Active / Completed / Archived; card shows deck + version (snapshot), hypothesis (2 lines), progress `counted/target` and %, W-L-T, match win rate via `formatWinRate` or `No data`, pending matches, per-target mini bars. Form: name, deck → version (existing pickers from CreateSession), optional baseline (other versions of the same deck), hypothesis (required), format, targets editor (archetype via the existing archetype search used by `OpponentDeckField`, matches ≥ 1, optional target win rate 0 to 100), notes. Edit allows status changes (Complete, Archive, Reactivate), delete with undo toast, and "Duplicate for another version". When the plan has matches, deck and version fields are read-only with the note "Locked: this plan has matches. Duplicate it to test another version." The plan header shows a compact "Edited" history from `revisions`.

- [ ] **Step 1: Failing tests:** `lists plans by status`; `empty state invites creating a plan`; `card shows No data with zero matches`; `form shows validation errors` (duplicate target, fractional matches, baseline of another deck, baseline equal to version); `deck and version locked once the plan has matches`; `duplicate for another version`; `delete offers undo that restores the plan`.
- [ ] **Step 2 to 4:** run → FAIL, implement, `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: testing lab plan list and form`

---

### Task 5: Plan detail, Testing view and session sheet

**Files:** Create `src/pages/testing/TestingPlanDetail.tsx`, `src/components/testing/MatchupProgressRow.tsx`, `src/components/testing/StartPlanSessionSheet.tsx`. Test: `src/pages/testing/TestingPlanDetail.test.tsx`.

**Interfaces:**
```ts
export function planLogUrl(planId: string, archetypeId: string, result: MatchResult | null, bestOf: 1 | 3): string
// → '/quick-log?plan=<id>&archetype=<id>&result=<win|loss|tie>' (BO1) or same without result (BO3)
export async function startPlanSession(plan: TestingPlan, location: string): Promise<Session>
// ends the active session, creates { type:'testing', sessionDate: today, myDeckId, myDeckVersionId, bestOf: plan.format==='bo3'?3:1 (mixed asks), testingPlanId: plan.id, isActive:true }, calls setActiveSession
```
Tabs: **Testing** (default) and **Analysis** (Task 7). Testing view: header with deck/version, hypothesis, overall progress; one `MatchupProgressRow` per target (sprites via `ArchetypeSprite`, name, `completed/target`, W-L-T, win rate or No data, `SegmentedResultBar`, buttons Win / Loss / Tie for BO1 and "Log BO3" for BO3) and an "Off-plan" row when present. Tapping an action: if the active session passes `checkPlanCompatibility` → navigate to `planLogUrl`; otherwise open `StartPlanSessionSheet` (explains why: no session / other version / other format; location field remembered from last session; "End current session and start" when one is active). If the plan's version no longer exists, actions are disabled with "This version was deleted; logging is closed for this plan".

- [ ] **Step 1: Failing tests:** `compatible session navigates to prefilled QuickLog URL`; `no session opens the start sheet`; `other-version session explains and offers to end it`; `starting creates a testing session with the plan as default`; `deleted version disables logging`; `progress updates live when a series is added` (insert via repo, assert re-render).
- [ ] **Step 2 to 4:** run → FAIL, implement, `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: testing plan detail with quick logging into plans`

---

### Task 6: Plan integration in log flows, sessions and History

**Files:** Create `src/components/testing/PlanPicker.tsx`. Modify `src/pages/QuickLogMatch.tsx`, `src/pages/FullLogMatch.tsx`, `src/pages/ImportLog.tsx`, `src/pages/CreateSession.tsx`, `src/pages/MatchHistory.tsx` / `src/components/SeriesEntry.tsx`. Tests: extend `QuickLogMatch.test.tsx`, `FullLogMatch.test.tsx`, `MatchHistory.test.tsx`.

**Interfaces:** `PlanPicker({ session, value, onChange }): JSX.Element` lists active plans compatible with the session (`checkPlanCompatibility` with the form's bestOf) plus "No plan". Default value = `session.testingPlanId` if still compatible.

Behavior: QuickLog reads `plan`, `archetype`, `result` search params and prefills the plan, the opponent (archetype name + id via `OpponentDeckField`'s `onChange(value, archetypeId)`) and the result; the user still fills the required fields. FullLog and ImportLog show `PlanPicker`; their saves pass `testingPlanId` to `createSeries`. CreateSession gets an optional "Testing plan" select (active plans for the chosen version) saved as `session.testingPlanId`. History series menu: "Add to plan…" (compatible active plans; confirm text says it will be tagged as added retroactively when older than the plan) and "Remove from plan". Editing a single game never changes plan membership.

"No plan" is an explicit choice: when selected it overrides the session default for that series (saved with `testingPlanId: undefined`, never re-filled from the session). For a `mixed` plan the start-session sheet asks BO1 or BO3; with a session whose `bestOf` is unset, `PlanPicker` decides compatibility from the form's own BO1/BO3 mode.

- [ ] **Step 1: Failing tests:** `explicit No plan overrides the session default`; `mixed plan: sheet asks the format and both BO1 and BO3 series are accepted`; `QuickLog prefills plan, archetype and result from the URL`; `changing archetype to a non-target still saves into the plan` (row has `testingPlanId`, plan shows it off-plan); `session default plan is preselected and can be cleared`; `FullLog edit keeps plan membership`; `History add to plan tags retroactive`; `History remove from plan clears it`.
- [ ] **Step 2 to 4:** run → FAIL, implement, `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: log into testing plans from all log flows`

---

### Task 7: Analysis view and verdicts

**Files:** Create `src/components/testing/PlanAnalysis.tsx`. Modify `src/components/HypothesisVerdict.tsx` (add optional `label?: string`, default `'Verdict'`; behavior unchanged for DeckVersions), `src/pages/DeckVersions.tsx` (under a version's verdict, list its plans: name, status, plan verdict). Test: `src/components/testing/PlanAnalysis.test.tsx`.

Analysis shows, each with n and denominators: overall match win rate + Wilson (`formatWinRate`) + tie rate when T > 0; per-matchup rows (record, rate or "No data", `small` badge "small sample"); completion vs evidence side by side ("Plan 80% complete · evidence: 6 of 8 matchups under 10 matches"); first/second as "X wins of Y games"; setup average and brick rate labeled by unit; top loss causes (match level); baseline block (on targets + all matchups, per target), or "No baseline set" / "No baseline data"; footnotes for retroactive, not finalized, legacy-assumed counts; the Wilson note: "Intervals are descriptive and assume independent matches." Verdict control: `HypothesisVerdict` with `label="Plan verdict"`, writing `plan.verdict` only.

- [ ] **Step 1: Failing tests:** `zero data shows No data everywhere, never 0%`; `completion and evidence shown separately` (complete plan with n < 10 per matchup still shows small-sample badges and no automatic verdict); `baseline missing message`; `setting plan verdict does not change the version verdict`; `DeckVersions lists plan verdicts under the version`.
- [ ] **Step 2 to 4:** run → FAIL, implement, `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: testing plan analysis and independent plan verdict`

---

### Task 8: Plan JSON templates, bundle v3, sample data

**Files:** Create `src/utils/planJson.ts`, `src/utils/planJson.test.ts`, `src/components/testing/PlanImportDialog.tsx`. Modify `src/utils/exportBundle.ts` (`BUNDLE_VERSION = 3`, top-level `testingPlans`, codebook entries, `series.testingPlanId` in exported matches), `src/db/restore.ts` (plans merged by id; dangling `testingPlanId` on series kept but reported), `src/utils/sampleData.ts` (one sample plan with 2 targets, some sample series in it, one off-plan; removable).

**Interfaces:**
```ts
export const PlanTemplate: z.ZodType<PlanTemplateV1>   // { kind:'lgs-testing-plan', version:1, name, deck:{ name, versionLabel }, baselineVersionLabel?, hypothesis, format, targets:[{ archetypeId?, archetypeName, targetMatches, targetWinRate? }], notes? }
export function exportPlanTemplate(plan: TestingPlan): PlanTemplateV1
export interface PlanImportDraft { template: PlanTemplateV1; versionCandidates: DeckVersion[]; targets: { input: PlanTemplateV1['targets'][number]; resolved?: Archetype; candidates: Archetype[] }[] }
export function draftPlanImport(text: string, versions: DeckVersion[], decks: Deck[], archetypes: Archetype[]): PlanImportDraft   // throws on invalid JSON / schema
```
Import UI always shows the draft for review: version picker (preselected only on a unique exact deck name + label match), each target resolved by id, then exact name, else picker; nothing is saved until confirmed; never creates decks, versions or archetypes.

- [ ] **Step 1: Failing tests:** `template with duplicate targets is rejected` (same `archetypeId`, or same `archetypeName` without id); `template with fractional targetMatches is rejected`; `template excludes internal ids except archetype ids`; `round trip export → draft resolves everything for the same data`; `ambiguous version yields no preselection`; `unknown archetype requires a pick`; `invalid template rejected with a readable error`; `bundle v3 round trip includes plans`; `v1 and v2 bundles still restore`; `sample plan loads and removes without touching real plans`.
- [ ] **Step 2 to 4:** run → FAIL, implement, `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: testing plan templates, bundle v3 and sample plan`

---

### Task 9: Docs, version, verification

**Files:** Modify `DATA_MODEL.md` (testingPlans, membership, progress and evidence definitions, bundle v3), `PLAN.md` (replace the obsolete MVP plan with a pointer to the architecture spec and milestone status), `src/constants/version.ts` + `package.json` → `v1.6.0` / `1.6.0`, `.claude/daily-update.md`.

- [ ] **Step 1: Verify** `yarn test && yarn lint && yarn build` → all pass, no new lint warnings.
- [ ] **Step 2: Chrome check** mobile 390px and desktop with sample data: create a plan, start a session from the sheet, log BO1 win from a matchup row, log a BO3 with *Ended by time*, see progress move live, Analysis with baseline, archive and delete with undo, export/restore, template export/import.
- [ ] **Step 3:** If Dexie Cloud is enabled anywhere, rerun `docs/sync-verification.md` with a plan created on one profile and logged on the other.
- [ ] **Step 4:** daily log in plain language.
- [ ] **Step 5: Commit** `docs: M2 testing lab data model and v1.6.0`
