# M4 · Connected Testing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect the M3 meta cache to Mario's testing: a matchup matrix with the 6.3 rules, weekly trends, an archetype detail page (with that archetype's cached decklists), personal vs. global benchmarking on the exact same matchup, immutable meta snapshots with methodology versions, and testing plans whose targets come from a snapshot through a pure, deterministic `allocate()`, all on mobile first.

**Architecture:** One pure matrix core (`src/meta/matrix.ts`) built on M3's `validPairingRecord`, plus a live `useMetaDataset(filters)` hook, feed every new view. Personal schema v7 adds one synced table, `metaSnapshots`, holding frozen counts, names, coverage, mappings and methodology; `Deck` / `DeckVersion` gain an optional `archetypeId`; `TestingPlan.origin` gains the `meta` variant. New routes live under `/meta/*` and `/testing/from-meta`, so the existing nav entries already cover them. `lgs-meta` keeps its v2 schema (v3 stays reserved, unused).

**Tech Stack:** React 19, TypeScript strict, Vite 8, Tailwind 4 + shadcn/ui, React Router 7, Dexie 4 + `useLiveQuery`, Zod 4, Vitest ~3.2 + fake-indexeddb + Testing Library, Yarn 1.

**Spec:** `docs/superpowers/specs/2026-11-29-lgs-competitive-lab-architecture-design.md` (1, 2, 3, 5, 6.3, 6.4, 6.8, 6.9, 6.10, 6.15, 7·M4 and "Every milestone", 8, 11 to 14). Builds on the single branch `feature/m3-meta-intelligence` (M1 + M2 + M3, v1.7.0, 1054 tests).

## Global Constraints

- **Tooling:** Yarn 1 only (never npm or pnpm here). No new dependencies (charts are plain markup). Vitest `~3.2` + fake-indexeddb + Testing Library, interactions with `fireEvent` only (no `user-event`). TypeScript strict, no `any`; named exports for every new module and component; English UI.
- **Commits:** conventional (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), **no Co-Authored-By trailer**. Never stage secrets. No real player usernames anywhere (code, fixtures, docs, commit messages): fixtures use `player-NN` and fictional event names.
- **No em dashes** in any text written (UI copy, docs, comments, commit messages): use commas, colons, semicolons or `·`.
- **Schema numbers (reserved):** personal DB `pokemon-tracker` v7 is this milestone (M6 takes v8). v7 only declares `metaSnapshots: '&id, createdAt'`; **no `upgrade()`**, no data transformation (Dexie Cloud rule); versions 1 to 6 stay byte-identical. `lgs-meta` stays at v2 (its next version, 3, is not used by M4). Bundle version 5. App version `v1.8.0`.
- **Statistics contract (6.3):** the official tournament record (standings) and the valid pairing record (pairings) are never merged into one figure and are labeled ("Official record", "Valid pairing record"). Every aggregate carries `{ numerator, denominator, coverage, provisional, exclusions }`. n = 0 renders "No data", never `0%` or `50%`. Coverage lines use `basedOn()` and provisional data is labeled "Provisional". Meta share is shown with one decimal through `formatShare()` in `src/components/meta/format.ts`; win rates use `formatPct` / `formatWinRate` from `src/utils/wilson.ts`. Wilson intervals are descriptive under a binomial assumption; mirror cells show counts and rate, no interval. Sum counts, then divide; never average percentages. `small` = n < 10.
- **Snapshot rule (5, 6.9):** a snapshot is immutable once saved; rendering it never reads `lgs-meta`, mappings or the live archetype catalog. Plans with a meta origin copy the snapshot's `methodology`. Clearing `lgs-meta` never changes a plan or snapshot.
- **Network:** M4 adds no request and never enqueues a download by itself; missing data shows coverage and links to `/meta` or `/meta/tournaments` where M3's confirmation prompts live. The request budget stays 40 per 5 minutes.
- **Mobile first, 100% functionality, bento** (spec 2): every M4 screen, filter, sheet and action works at 390 px with touch; touch targets at least 40 px (`min-h-10`); no hover-only affordances; mobile screens use `BentoGrid` / `BentoTile` / `StatTile` from `@/components/bento`; analytical tables become stacked tiles or horizontally scrollable regions, never omitted. UI tests render the mobile path (`window.matchMedia` → `matches: false`, as in `MetaOverview.test.tsx`) and the desktop path where the layout differs. `src/pages/Home.tsx`, `MobileNav.tsx` and `DesktopLayout.tsx` are not edited (`activeFor: ['/meta']` and `['/testing']` already cover the new routes).
- **Acceptance (every task):** regression tests stay green; **historical-integrity** and **backup-compatibility** tests listed in Tasks 1, 6, 9 and 10 are mandatory acceptance criteria.
- **localStorage** holds preferences only. New keys: `lgs.meta.matrix.topN`, `lgs.meta.matrix.mirrors`.

### Parallel execution rules (same working tree, no branches, no worktrees)

- An implementer creates and edits **only the paths its task lists**. Anything else it needs is a finding for the controller, not an edit.
- Stage explicitly (`git add <listed paths>`), never `git add -A` / `git add .`. If `.git/index.lock` exists, wait a few seconds and retry; never delete it.
- Run your own test files while working. Before committing run `yarn test`; failures **only** in files owned by another lane that is still in progress are reported, not fixed. `yarn tsc -b` errors in another lane's files are reported the same way.
- Never run `git stash`, `git checkout -- <path>`, `git reset`, or any formatter over the whole tree.

## Review Focus

1. **Saved snapshot drifts**: after the snapshot is saved, Mario clears downloaded data, remaps an external archetype and renames a custom archetype; the snapshot page and the plan made from it must read exactly as before. Tests in Task 6 (`snapshot is self-contained`) and Task 7 (`snapshot detail ignores later remaps, renames and a cleared cache`).
2. **Budget smaller than the archetypes selected, or no matchup data at all**: `allocate()` must return an explained infeasibility, never NaN, never a sum different from the budget, never a silent 50%. Tests in Task 8 (`budget below the minimum is infeasible with the needed total`, `all-unknown matchups with minimum policy explain the zero weight`).
3. **Restoring an older backup on a device that has snapshots and meta plans**: snapshots untouched; a restored meta plan whose snapshot is absent stays with its origin and reads "Snapshot missing". Tests in Task 10 (`restore never modifies an existing snapshot`) and Task 9 (`plan whose snapshot is missing says so`).
4. **Ties and mirrors in the matrix**: an even matchup with ties shows both sides below 50%, mirrors show `matchCount` as the sample and no interval, and the official record never appears in a cell. Tests in Task 1 (`orientation and ties`, `mirror cell follows the 6.3 contract`) and Task 2 (`mirror cell shows matches, rate and no interval`).
5. **Benchmark with partially mapped data**: a version overriding its deck's archetype, unknown-version series and unmapped versions; mine must compare with the global cell (A, B), never with B's overall rate, and the excluded series must be counted. Test in Task 3 (`benchmark compares with the global cell and counts exclusions`).

---

## Lanes

Task 1 runs alone. Then lanes A to D run **concurrently**; inside a lane, tasks run in order. Task 10 starts when Tasks 2 to 9 are committed.

| Lane | Tasks in order | Owned paths (create or modify) | Starts |
|---|---|---|---|
| 0 · Contracts | T1 | `src/types/index.ts`, `src/db/schema.ts`, `src/db/database.ts`, `src/db/migration.test.ts`, `src/meta/hooks.ts`, `src/meta/matrix.ts`(+test), `src/meta/methodology.ts`(+test), `src/meta/dataset.ts`(+test), `src/meta/snapshotQueries.ts`, `src/meta/paths.ts`, `src/meta/__fixtures__/metaRows.ts`, `src/meta/__fixtures__/snapshot.ts`, `src/components/meta/format.ts`(+test) | immediately |
| A · Matchups and benchmark | T2 → T3 | `src/pages/meta/MatchupMatrix.tsx`(+test), `src/components/meta/MatrixGrid.tsx`, `src/components/meta/CellSheet.tsx`, `src/stats/benchmark.ts`(+test), `src/db/deckArchetypeRepo.ts`(+test), `src/components/meta/DeckArchetypeField.tsx`, `src/pages/meta/Benchmark.tsx`(+test), `src/pages/DeckVersions.tsx`, `src/pages/DeckVersions.archetype.test.tsx` | after T1 |
| B · Trends and archetypes | T4 → T5 | `src/meta/trends.ts`(+test), `src/pages/meta/MetaTrends.tsx`(+test), `src/meta/archetypeDecklists.ts`(+test), `src/pages/meta/ArchetypeDetail.tsx`(+test), `src/components/meta/DecklistCards.tsx`, `src/components/meta/ArchetypeShareList.tsx`, `src/pages/meta/TournamentDetail.tsx` (extraction only) | after T1 |
| C · Snapshots | T6 → T7 | `src/meta/snapshotBuild.ts`(+test), `src/db/snapshotRepo.ts`(+test), `src/components/meta/SaveSnapshotSheet.tsx`, `src/pages/meta/SnapshotList.tsx`(+test), `src/pages/meta/SnapshotDetail.tsx`(+test) | after T1 |
| D · Meta plans | T8 → T9 | `src/stats/allocate.ts`(+test), `src/stats/metaPlan.ts`(+test), `src/db/testingPlanRepo.ts`, `src/db/testingPlanRepo.test.ts`, `src/pages/testing/MetaPlanBuilder.tsx`(+test), `src/components/testing/PlanOriginCard.tsx`, `src/pages/testing/TestingPlanForm.tsx`, `src/pages/testing/TestingPlans.tsx`, `src/pages/testing/TestingPlanDetail.tsx`, `src/pages/testing/TestingPlanDetail.test.tsx`, `src/pages/testing/TestingPlans.test.tsx` | after T1 |
| Integration | T10 | `src/App.tsx`, `src/App.test.tsx`, `src/pages/meta/MetaOverview.tsx`(+test), `src/utils/exportBundle.ts`(+test), `src/db/restore.ts`(+test), `src/pages/ExportCsv.tsx`(+test), `DATA_MODEL.md`, `LIMITLESS_INTEGRATION.md`, `PLAN.md`, `src/constants/version.ts`, `package.json`, `.claude/daily-update.md` | after T2 to T9 |

**Shared files and their single owner:** `src/types/index.ts`, `src/db/schema.ts`, `src/db/database.ts`, `src/db/migration.test.ts`, `src/meta/hooks.ts`, `src/components/meta/format.ts`, `src/meta/__fixtures__/metaRows.ts` → T1. `src/db/testingPlanRepo.ts` → T9. `src/pages/meta/TournamentDetail.tsx` → T5. `src/pages/DeckVersions.tsx` → T3. `src/App.tsx`, `MetaOverview.tsx`, `exportBundle.ts`, `restore.ts`, `ExportCsv.tsx`, docs, version files → T10. `src/meta/db.ts`, `MobileNav.tsx`, `DesktopLayout.tsx`, `Home.tsx` → nobody.

Lane pages are tested by rendering the component inside `MemoryRouter` with their own `<Route>`; routes reach `App.tsx` only in Task 10. Cross-lane links use the helpers in `src/meta/paths.ts` (Task 1), so no lane imports another lane's module.

---

### Task 1: Contracts, schema v7 and the matrix core

**Files:** Create `src/meta/matrix.ts`, `src/meta/matrix.test.ts`, `src/meta/methodology.ts`, `src/meta/methodology.test.ts`, `src/meta/dataset.ts`, `src/meta/dataset.test.tsx`, `src/meta/snapshotQueries.ts`, `src/meta/paths.ts`, `src/meta/__fixtures__/snapshot.ts`. Modify `src/types/index.ts`, `src/db/schema.ts` (append v7), `src/db/database.ts` (table), `src/db/migration.test.ts`, `src/meta/hooks.ts` (additive `rows` on `FilteredMeta`), `src/meta/__fixtures__/metaRows.ts` (add `pairing()`), `src/components/meta/format.ts`, `src/components/meta/format.test.ts`.

**Interfaces (Produces, used by every lane):**
```ts
// src/types/index.ts (personal, synced): additions
export interface Deck { /* existing */ archetypeId?: string }            // 6.10
export interface DeckVersion { /* existing */ archetypeId?: string }     // overrides the deck's
export interface MatchupCell { a: string; b: string; W: number; L: number; T: number; n: number }
// Non-mirror: from a's side, n = W + L + T. Mirror (a === b, D decided, T tied): { W: D, L: D, T: 2T, n: D + T },
// so W / (W + L + T) is the 6.3 mirror rate and n is matchCount.
export interface MethodologyVersion { statsDefinitions: string; aggregationRules: string; exclusionRules: string; allocationAlgorithm: string; period: { id: string; version: number } | null; mappingSet: string }
export interface FrozenMapping { provider: ProviderId; externalId: string; archetypeId: string }
export interface SnapshotSource { provider: ProviderId; externalId: string; name: string; date: string; granularity: DatasetGranularity[] }
export interface SnapshotArchetype { archetypeId: string; nameAtTime: string; iconsAtTime: string[]; entries: number; record: OfficialRecord; officialRecordEntries: number }
export interface SnapshotCoverage { tournaments: number; tournamentsWithData: number; totalEntries: number; classifiedEntries: number; pairingTournamentsWithData: number; totalPairings: number; validPairings: number; exclusions: Record<string, number>; provisional: boolean }
export interface MetaSnapshot {
  id: string; name: string; createdAt: string
  methodology: MethodologyVersion
  filters: MetaFilters                                  // import type from '../meta/filters'
  sources: SnapshotSource[]                             // sorted by date, then provider:externalId
  period: { id: string; name: string; version: number } | null
  coverage: SnapshotCoverage
  archetypes: SnapshotArchetype[]                       // entries desc, then archetypeId; matrix-only ids with entries 0
  matchupCells: MatchupCell[]                           // n > 0 only
  frozenMappings: FrozenMapping[]                       // sorted by provider, externalId
  dataRange: { from: string; to: string; firstEvent: string | null; lastEvent: string | null }
}
export type MetaPlanStrategyKind = 'share' | 'matchup_risk'
export interface MetaPlanParams { budget: number; topN: number | null; minShare: number; minPerTarget: number; deckArchetypeId?: string; minCellMatches?: number; unknownCells?: 'minimum' | 'exclude'; allocation: { archetypeId: string; matches: number }[] }
export type PlanOrigin = { kind: 'manual' } | { kind: 'meta'; snapshotId: string; strategy: MetaPlanStrategyKind; params: MetaPlanParams; methodology: MethodologyVersion }
// TestingPlan.origin: PlanOrigin (was { kind: 'manual' })

// schema.ts: db.version(7).stores({ metaSnapshots: '&id, createdAt' })   // no upgrade()
// database.ts: metaSnapshots!: Table<MetaSnapshot>

// src/meta/methodology.ts
export const METHODOLOGY_VERSIONS = { statsDefinitions: 'lgs-stats-6.3/1', aggregationRules: 'sum-then-divide/1', exclusionRules: 'valid-pairing/2', allocationAlgorithm: 'largest-remainder/1' } as const
export function mappingSetId(mappings: FrozenMapping[]): string   // `ms1-` + 8 hex FNV-1a 32 over sorted `${provider}\t${externalId}\t${archetypeId}\n` lines; order-independent
export function methodologyFor(period: Pick<CompetitivePeriod, 'id' | 'version'> | null, mappings: FrozenMapping[]): MethodologyVersion

// src/meta/matrix.ts (pure)
export interface MatchupMatrix {
  archetypeIds: string[]           // `order` first (ids present in cells or order), then the rest by total n desc, then id
  cells: MatchupCell[]             // n > 0 only; both orientations for non-mirrors, mirrors once
  tournaments: number; tournamentsWithData: number   // with data = granularity has individualPairings or aggregateMatchupCounts
  coverage: number | null          // tournamentsWithData / tournaments; null when tournaments = 0
  totalPairings: number; validPairings: number; aggregateMatches: number
  exclusions: PairingRecordResult['exclusions'] & { aggregateMirror: number; aggregateUnmapped: number; aggregateDuplicate: number }
  provisional: boolean             // tournamentsWithData < tournaments, or any tournamentStatus(t, now) !== 'completed'
}
export function buildMatrix(input: { tournaments: MetaTournament[]; pairings: MetaPairing[]; standings: MetaStanding[]; aggregateMatchups: MetaAggregateMatchup[]; resolve: ArchetypeResolver; phase: PhaseFilter; now: Date; order?: string[] }): MatchupMatrix
export function findCell(cells: MatchupCell[], a: string, b: string): MatchupCell     // zero cell when absent
export interface CellStat { mirror: boolean; sampleSize: number; aggregate: Aggregate; rate: number | null; tieRate: number | null; interval: WinRateEstimate | null; small: boolean }
export function cellStat(cell: MatchupCell, ctx: { coverage: number | null; provisional: boolean; exclusions?: Record<string, number> }): CellStat
// aggregate = { numerator: W, denominator: W + L + T, ... }; rate null and interval null when n = 0; interval = winRate(W, n) for non-mirrors, null for mirrors; tieRate = T / (W + L + T) when T > 0 else null; small = sampleSize < 10
export function snapshotCellContext(s: MetaSnapshot): { coverage: number | null; provisional: boolean; exclusions: Record<string, number> }   // coverage = pairingTournamentsWithData / tournaments (null when 0); used by every view of frozen cells
export interface ArchetypeOverall { nonMirror: { W: number; L: number; T: number; n: number }; mirror: MatchupCell | null; includeMirrors: boolean; rate: number | null; interval: WinRateEstimate | null }
export function archetypeOverall(cells: MatchupCell[], archetypeId: string, includeMirrors: boolean): ArchetypeOverall
// rate = (W [+ mirror.W]) / (W + L + T [+ mirror W + L + T]); interval always winRate(nonMirror.W, nonMirror.n) (6.3); null when the denominator is 0

// src/meta/hooks.ts: FilteredMeta gains (additive): rows: { standings: MetaStanding[]; aggregates: MetaAggregateMeta[] }

// src/meta/dataset.ts
export interface MetaDataset { meta: FilteredMeta; standings: MetaStanding[]; pairings: MetaPairing[]; aggregateMatchups: MetaAggregateMatchup[]; mappings: ArchetypeMapping[]; resolve: ArchetypeResolver; matrix: MatchupMatrix; now: Date }
export function useMetaDataset(filters: MetaFilters): MetaDataset | undefined   // reads only; matrix over meta.deduped, phase = filters.phase, order = meta.share.rows ids

// src/meta/snapshotQueries.ts
export function useMetaSnapshots(): MetaSnapshot[] | undefined          // createdAt desc
export function useMetaSnapshot(id: string | undefined): MetaSnapshot | null | undefined   // null = not found

// src/meta/paths.ts
export const META_PATHS = { matchups: '/meta/matchups', trends: '/meta/trends', benchmark: '/meta/benchmark', snapshots: '/meta/snapshots', metaPlan: '/testing/from-meta' } as const
export function archetypeHref(id: string): string     // `/meta/archetypes/${encodeURIComponent(id)}`
export function snapshotHref(id: string): string      // `/meta/snapshots/${encodeURIComponent(id)}`
export function matchupsHref(snapshotId?: string): string   // META_PATHS.matchups + `?snapshot=` when given
export function benchmarkHref(snapshotId?: string): string
export function metaPlanHref(snapshotId?: string): string

// src/components/meta/format.ts: additions
export function recordText(r: { wins: number; losses: number; ties: number }): string   // '6-3-1'
export function rateText(rate: number | null): string                                    // null → 'No data'; else formatPct(rate)

// src/meta/__fixtures__/metaRows.ts: addition
export function pairing(t: MetaTournament, round: number, p1: number, p2: number | null, outcome: PairingOutcome): MetaPairing   // players `player-NN`, phase 1

// src/meta/__fixtures__/snapshot.ts
export function sampleSnapshot(overrides?: Partial<MetaSnapshot>): MetaSnapshot
// id 'snap-1', name 'Sample snapshot', createdAt '2026-11-29T12:00:00.000Z'; archetypes dragapult-ex 40, gardevoir-ex 30, charizard-ex 20, n-zoroark 10
// (classified 100, total 110); cells: dragapult-ex/gardevoir-ex W12 L6 T2 (+ flipped), dragapult-ex/charizard-ex W4 L4 T0 (+ flipped),
// dragapult-ex mirror { W: 3, L: 3, T: 2, n: 4 }; no cell for charizard-ex/n-zoroark; methodology methodologyFor(null, []);
// coverage { tournaments: 4, tournamentsWithData: 4, totalEntries: 110, classifiedEntries: 100, pairingTournamentsWithData: 3, provisional: false, ... }
```

**Matrix rules:** per tournament, pairings when its granularity has `individualPairings` (observations from `validPairingRecord(pairings, tournaments, playerArchetypeIndex(standings, resolve), phase)`), else aggregate matchups when it has `aggregateMatchupCounts`. Aggregate rows resolve `a` and `b` through `resolve`; unmapped rows add their `W + L + T` to `aggregateUnmapped`; mirror rows (same resolved id) add to `aggregateMirror` and are excluded (dataset semantics for mirrors are unknown); when one tournament has both orientations of a pair, only the row whose resolved `a < b` counts and the other adds to `aggregateDuplicate`. Each counted aggregate row adds `(a, b)` and its flip `(b, a)`.

- [ ] **Step 1: Failing tests:**
  - `migration.test.ts`: `opening v6 data with v7 adds an empty metaSnapshots table and changes no row` (seed every v6 table, open with `applySchema`, deep-equal before/after); `a plan with origin manual and a deck without archetypeId read back unchanged`.
  - `matrix.test.ts` (rows from `held()`, `standing()`, `pairing()`; identity resolver):
    - `orientation and ties`: observations (A,B,W), (A,B,L), (B,A,W), (A,B,T) → `findCell(A,B)` `{ W: 1, L: 2, T: 1, n: 4 }`, `findCell(B,A)` `{ W: 2, L: 1, T: 1, n: 4 }`; `cellStat` rates 0.25 and 0.5 sum to `1 - 0.25`.
    - `mirror cell follows the 6.3 contract`: D = 3, T = 1 → `{ W: 3, L: 3, T: 2, n: 4 }`; `cellStat` → `rate 0.375`, `interval null`, `sampleSize 4`, `mirror true`.
    - `n = 0 is no data`: absent pair → zero cell; `cellStat.rate === null`, `aggregate.denominator === 0`, `interval === null`.
    - `aggregate-only import counts both orientations`; `aggregate mirror row excluded and counted`; `both orientations in one tournament count once` (`aggregateDuplicate` = the other row's total); `unmapped aggregate counted`.
    - `pairings win over aggregates for the same tournament`.
    - `coverage and provisional`: 2 tournaments, 1 with pairings → `coverage 0.5`, `provisional true`; both completed with data → `provisional false`; a live one → `true`.
    - `exclusions come from validPairingRecord` (a bye and a double loss counted, `totalPairings` = observations + exclusions).
    - `archetypeOverall excludes mirrors by default; with mirrors the interval stays on non-mirror n`.
    - `order puts given ids first, then by n`.
    - `snapshotCellContext(sampleSnapshot())` → `{ coverage: 0.75, provisional: false }`.
  - `methodology.test.ts`: `mappingSetId is order-independent and changes when one mapping changes`; `methodologyFor copies the period id and version`.
  - `dataset.test.tsx` (`renderHook`): `matrix covers the filtered tournaments only` (a tournament outside the window adds nothing); `reads only` (`metaDb.syncJobs.count()` and personal tables unchanged).
  - `format.test.ts`: `recordText` `'6-3-1'`; `rateText(null) === 'No data'`, `rateText(0.375) === '38%'`.
- [ ] **Step 2:** `yarn test src/meta/matrix.test.ts src/meta/methodology.test.ts src/meta/dataset.test.tsx src/db/migration.test.ts src/components/meta/format.test.ts` → FAIL.
- [ ] **Step 3:** Implement the interfaces above.
- [ ] **Step 4:** `yarn test` → PASS; `yarn tsc -b` clean.
- [ ] **Step 5: Commit** `feat: M4 contracts, schema v7 and the matchup matrix core`

---

### Task 2: Matchup matrix page [Lane A, after T1]

**Files:** Create `src/pages/meta/MatchupMatrix.tsx`, `src/pages/meta/MatchupMatrix.test.tsx`, `src/components/meta/MatrixGrid.tsx`, `src/components/meta/CellSheet.tsx`.

**Interfaces:**
- Consumes (T1): `useMetaDataset`, `useMetaSnapshot`, `findCell`, `cellStat`, `snapshotCellContext`, `archetypeOverall`, `MatchupCell`, `archetypeHref`, `rateText`, `recordText`. M3: `useMetaFilters`, `FilterBar`, `FilterSheet`, `MetaSheet`, `basedOn`, `filterSummary`, `useArchetypes`, `ArchetypeSprite`.
```ts
export function MatchupMatrix(): JSX.Element      // route /meta/matchups (Task 10); `?snapshot=<id>` renders the frozen cells
export interface MatrixLabel { id: string; name: string; icons: string[] }
export function MatrixGrid(props: { ids: string[]; labels: Map<string, MatrixLabel>; cells: MatchupCell[]; ctx: { coverage: number | null; provisional: boolean }; onCell: (a: string, b: string) => void }): JSX.Element
export function CellSheet(props: { open: boolean; onOpenChange: (open: boolean) => void; a: MatrixLabel; b: MatrixLabel; cells: MatchupCell[]; ctx: { coverage: number | null; provisional: boolean } }): JSX.Element
export const MATRIX_TOPN_KEY = 'lgs.meta.matrix.topN'      // '8' | '12' | 'all', default '8'
export const MATRIX_MIRRORS_KEY = 'lgs.meta.matrix.mirrors' // 'true' | 'false', default 'false'
```
Layout. **Mobile bento:** 2×1 "Valid pairing record" tile: `basedOn(tournamentsWithData, tournaments)`, "`V` valid of `P` pairings", "Provisional" badge when provisional; tap → `MetaSheet` listing every exclusion count with a plain label (Byes, Double losses, Unknown outcome, Unclassified archetype, Multi-deck events, Other phase, Aggregate mirrors, Aggregate unmapped, Duplicate aggregate rows). 2×1 row picker: horizontally scrollable chips of `archetypeIds` (≥40 px). 2×2 "Matchups of X": one stacked row per opponent with sprite, name (link `archetypeHref`), `rateText`, `recordText`, "n = N", tie rate when T > 0, "Small sample" when small; the mirror row reads "Mirror · N matches · no interval". 2×1 "Overall" with the "Include mirrors" switch (default off; disclosure "Includes N mirror matches; the interval uses non-mirror matches only"). 2×2 grid tile: `MatrixGrid` of the top N ids in a horizontally scrollable region with a sticky first column, N chips 8 / 12 / All; each cell is a ≥40 px button showing `rateText` and n ("No data" when n = 0), opening `CellSheet`. **Desktop:** `FilterBar` + full-width `MatrixGrid` + side Overall column. `CellSheet`: W-L-T, n, rate, Wilson interval "descriptive, assumes independent matches", tie rate, the reverse cell (B, A) and the line "With ties, both sides can sit below 50%". **Snapshot mode** (`?snapshot=id`): header "Snapshot · <name> · saved <date>", labels from `nameAtTime` / `iconsAtTime`, no filter controls, coverage from `snapshot.coverage`; unknown id → "Snapshot not found".

- [ ] **Step 1: Failing tests** (mobile viewport unless stated; metaDb seeded with 2 `held()` tournaments, standings and pairings built with `player-NN`):
  - `cells show rate, record and n with denominators`; `n = 0 shows No data, never 0%`.
  - `mirror cell shows matches, rate and no interval` (sheet has "4 matches", "38%", no "interval" text).
  - `official record never appears in the matrix` (no "Official record" text; standings records differ from pairings in the fixture).
  - `coverage tile and exclusions sheet list every count`; `provisional badge when a tournament is live`.
  - `include mirrors switch updates Overall and is remembered` (`localStorage[MATRIX_MIRRORS_KEY] === 'true'`).
  - `top N chips limit the grid` and `are remembered`.
  - `matrix never enqueues downloads` (`metaDb.syncJobs.count()` unchanged after render and interactions).
  - `snapshot mode renders frozen names and ignores live data` (seed `sampleSnapshot()`; rename an archetype in `db.archetypes`; labels keep `nameAtTime`).
  - `desktop renders the full grid with the same figures` (`matches: true`).
- [ ] **Step 2:** `yarn test src/pages/meta/MatchupMatrix.test.tsx` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS (see parallel rules).
- [ ] **Step 5: Commit** `feat: matchup matrix with tie, mirror and coverage rules`

---

### Task 3: Deck archetype mapping and personal benchmarking [Lane A, after T2]

**Files:** Create `src/stats/benchmark.ts`, `src/stats/benchmark.test.ts`, `src/db/deckArchetypeRepo.ts`, `src/db/deckArchetypeRepo.test.ts`, `src/components/meta/DeckArchetypeField.tsx`, `src/pages/meta/Benchmark.tsx`, `src/pages/meta/Benchmark.test.tsx`, `src/pages/DeckVersions.archetype.test.tsx`. Modify `src/pages/DeckVersions.tsx` (mount `DeckArchetypeField` once per deck card and once per version row, mobile and desktop branches; nothing else changes).

**Interfaces:**
- Consumes (T1): `MatchupCell`, `findCell`, `cellStat`, `snapshotCellContext`, `CellStat`, `useMetaDataset`, `useMetaSnapshots`, `useMetaSnapshot`, `benchmarkHref`, `archetypeHref`. M1/M2: `groupIntoSeries`, `matchRecord`, `matchWinRate`, `MatchSeries`, `findByExactName` (`src/meta/archetypeSync.ts`).
```ts
// src/db/deckArchetypeRepo.ts (plain Dexie updates, so they sync)
export async function setDeckArchetype(deckId: string, archetypeId: string | null): Promise<void>       // null removes the field; throws if the id is not in db.archetypes
export async function setVersionArchetype(versionId: string, archetypeId: string | null): Promise<void> // null = "same as deck"
// src/stats/benchmark.ts (pure)
export function effectiveArchetypeId(version: Pick<DeckVersion, 'archetypeId' | 'deckId'>, decks: Pick<Deck, 'id' | 'archetypeId'>[]): string | null   // version ?? deck ?? null
export interface BenchmarkFilter { archetypeId: string; versionId?: string; format?: 'bo1' | 'bo3' }
export interface BenchmarkRow { opponentId: string; mine: MatchRecord; mineRate: WinRateEstimate | null; global: CellStat; cell: MatchupCell }
export interface Benchmark { archetypeId: string; rows: BenchmarkRow[]; mine: MatchRecord; excluded: { unknownVersion: number; otherArchetype: number; unmappedVersion: number; opponentUnclassified: number } }
export function benchmark(series: MatchSeries[], decks: Deck[], versions: DeckVersion[], cells: MatchupCell[], ctx: { coverage: number | null; provisional: boolean }, f: BenchmarkFilter): Benchmark
// series kept: version id known, effective archetype = f.archetypeId, optional version and format (bestOf 3 = bo3); opponent = context.opponentArchetypeId (missing → opponentUnclassified)
// rows: opponents with at least one kept personal series or a global cell with n > 0; sorted mine.n desc, global n desc, id; global = cellStat(findCell(cells, A, B)), never B's row total
// src/components/meta/DeckArchetypeField.tsx
export function DeckArchetypeField(props: { kind: 'deck'; deck: Deck } | { kind: 'version'; version: DeckVersion; deck: Deck }): JSX.Element
// deck: "Competitive archetype: <name> · Change" or "Not set · Set"; suggestion "Use <name>?" when findByExactName(catalog, deck.archetype) hits (never written without a tap)
// version: "Same as deck" default, override picker, "Use deck's" reset; picker in a MetaSheet with search, rows ≥ 40 px
// src/pages/meta/Benchmark.tsx
export function Benchmark(): JSX.Element   // route /meta/benchmark; query ?archetype=&version=&format=&snapshot=
```
Page: **mobile bento** 2×1 source tile ("Current meta · <filterSummary>" or "Snapshot · <name>", chips to switch; snapshots listed from `useMetaSnapshots`), 2×1 "My deck" picker (archetypes that at least one deck or version maps to; none → 2×2 tile "Map a deck to a competitive archetype" linking `/decks`), filters (version, BO1 / BO3 / All), then one stacked tile per row: opponent sprite and name, "You: `rateText` · `recordText` · n" with "Small sample", "Field: `rateText` · `recordText` · n = N" (mirror row "Field mirror · N matches"), and a "Difference" line in points only when both n > 0, labeled "descriptive". Footer: excluded counts in words, "Your matches use match win rate W/(W+L+T); the field uses the valid pairing record". Desktop: table with the same columns.

- [ ] **Step 1: Failing tests:**
  - repo: `setDeckArchetype writes and clears`; `unknown archetype id throws`; `setVersionArchetype(null) restores "same as deck"`.
  - `benchmark compares with the global cell and counts exclusions`: deck mapped to `dragapult-ex`, version v2 overriding to `gardevoir-ex`, one unknown-version series, one series of an unmapped deck, one series without opponent archetype; `f = { archetypeId: 'dragapult-ex' }` keeps only v1 series; the row vs `gardevoir-ex` has `global.aggregate` from cell (dragapult-ex, gardevoir-ex) `{ numerator: 12, denominator: 20 }` (`sampleSnapshot` cells) and not gardevoir-ex's overall; `excluded` `{ unknownVersion: 1, otherArchetype: 1, unmappedVersion: 1, opponentUnclassified: 1 }`.
  - `abandoned series excluded, legacy-assumed counted` (via `matchRecord`); `n = 0 on either side shows No data and no difference`.
  - `format filter bo3 keeps bestOf 3 only`.
  - page (mobile): `no mapped deck shows the map-a-deck tile`; `rows show mine and field with denominators`; `snapshot source uses frozen cells and names`; `desktop table`.
  - DeckVersions (mobile and desktop): `deck archetype set from the picker`; `suggestion by exact name needs a tap`; `version override and reset`; existing `DeckVersions.mobile.test.tsx` stays green.
- [ ] **Step 2:** `yarn test src/stats/benchmark.test.ts src/db/deckArchetypeRepo.test.ts src/pages/meta/Benchmark.test.tsx src/pages/DeckVersions.archetype.test.tsx` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: deck archetype mapping and benchmarking against the global cell`

---

### Task 4: Weekly trends [Lane B, after T1]

**Files:** Create `src/meta/trends.ts`, `src/meta/trends.test.ts`, `src/pages/meta/MetaTrends.tsx`, `src/pages/meta/MetaTrends.test.tsx`.

**Interfaces:**
- Consumes (T1): `useMetaDataset`, `buildMatrix`, `archetypeOverall`, `archetypeHref`, `rateText`. M3: `metaShare`, `MetaShareResult`, `useMetaFilters`, `FilterBar`, `FilterSheet`, `formatShare`, `basedOn`.
```ts
export interface TrendBucket { key: string; from: string; to: string }   // key = Monday (UTC) YYYY-MM-DD; from/to clipped to the window, inclusive
export function weekBuckets(window: { from: string; to: string }): TrendBucket[]
export interface ShareTrendPoint { bucket: TrendBucket; tournaments: number; share: MetaShareResult }
export function shareTrend(input: { tournaments: MetaTournament[]; standings: MetaStanding[]; aggregates: MetaAggregateMeta[]; resolve: ArchetypeResolver; now: Date; window: { from: string; to: string } }): ShareTrendPoint[]
// tournaments assigned by UTC day of t.date; each bucket = metaShare over its tournaments (one implementation, 6.3)
export interface WinRateTrendPoint { bucket: TrendBucket; overall: ArchetypeOverall; provisional: boolean }
export function winRateTrend(input: { tournaments: MetaTournament[]; pairings: MetaPairing[]; standings: MetaStanding[]; aggregateMatchups: MetaAggregateMatchup[]; resolve: ArchetypeResolver; phase: PhaseFilter; now: Date; window: { from: string; to: string }; archetypeId: string; includeMirrors: boolean }): WinRateTrendPoint[]
export function MetaTrends(): JSX.Element   // route /meta/trends
```
Page: **mobile bento** 2×1 coverage line + filter tile (reuse M3 `FilterSheet`), 2×1 archetype chips (top 6 by window share, "More" opens the full list), 2×2 "Meta share by week" for the chosen archetype: one row per bucket "Week of Nov 23 · 12.3% · 45 of 365 entries · 3 tournaments", a CSS bar sized by the share, "No data" when the bucket has no classified entry, "Provisional" when the bucket is; 2×2 "Win rate by week (valid pairing record)" with `rateText`, record and n per bucket. Archetype name links to `archetypeHref`. Desktop: archetype × week table for the top 6 plus the same win-rate table.

- [ ] **Step 1: Failing tests:**
  - `weekBuckets` for `2026-10-31..2026-11-29`: first key `2026-10-26` with `from 2026-10-31`, last key `2026-11-23` with `to 2026-11-29`, 5 buckets, contiguous.
  - `shareTrend sums counts per bucket` (bucket with 2 tournaments of 10 entries: archetype with 3 + 1 entries → `share.numerator 4, denominator 20`); `empty bucket has no rows and coverage null`.
  - `winRateTrend uses non-mirror pairings unless mirrors are included`.
  - page: `rows show one-decimal shares with entries` (`"12.3%"` via `formatShare`); `empty week shows No data`; `trends never enqueue downloads`; `desktop table`.
- [ ] **Step 2:** `yarn test src/meta/trends.test.ts src/pages/meta/MetaTrends.test.tsx` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: weekly meta share and win rate trends`

---

### Task 5: Archetype detail with its decklists [Lane B, after T4]

**Files:** Create `src/meta/archetypeDecklists.ts`, `src/meta/archetypeDecklists.test.ts`, `src/pages/meta/ArchetypeDetail.tsx`, `src/pages/meta/ArchetypeDetail.test.tsx`, `src/components/meta/DecklistCards.tsx`. Modify `src/components/meta/ArchetypeShareList.tsx` (each row becomes a `Link` to `archetypeHref(id)`, ≥40 px, list and table variants), `src/pages/meta/TournamentDetail.tsx` (move the private `DecklistCards` and `copyList` into `DecklistCards.tsx` and import them; no behavior change).

**Interfaces:**
- Consumes (T1): `useMetaDataset`, `findCell`, `cellStat`, `archetypeOverall`, `rateText`, `recordText`, `archetypeHref`, `matchupsHref`. T4: `shareTrend`, `winRateTrend`. M3: `tournamentHref`, `formatShare`, `topCutSize`, `useArchetypes`.
```ts
// src/components/meta/DecklistCards.tsx
export function DecklistCards(props: { d: MetaDecklist }): JSX.Element   // moved as is, "Copy list" included
// src/meta/archetypeDecklists.ts
export interface ArchetypeListRow { tournament: MetaTournament; standing: MetaStanding; decklist: MetaDecklist }
export function archetypeDecklists(archetypeId: string, tournaments: MetaTournament[], standings: MetaStanding[], decklists: MetaDecklist[], resolve: ArchetypeResolver): ArchetypeListRow[]
// standings of the given tournaments resolving to archetypeId and having a decklist; sorted by tournament date desc, then placing asc (null last), then player
export function useArchetypeDecklistRows(archetypeId: string, dataset: MetaDataset | undefined): ArchetypeListRow[] | undefined   // live; reads metaDb.decklists by tournamentId anyOf meta.deduped ids
// src/pages/meta/ArchetypeDetail.tsx
export function ArchetypeDetail(): JSX.Element   // route /meta/archetypes/:id (id URI-decoded)
```
Page (live filters, M3 `FilterBar` / `FilterSheet`): **mobile bento** 2×2 hero: sprite, name, meta share `formatShare` with "x of y entries" and coverage line; `StatTile`s "Official record" (`recordText`, labeled, with entries) and "Top cut" ("e of eligible entries"); 2×1 "Win rate (valid pairing record)" from `archetypeOverall` with the mirror switch and disclosure; 2×2 "Matchups" stacked rows vs every opponent (same row format as Task 2) with "Open matrix" → `matchupsHref()`; 2×1 trend (last 4 buckets of `shareTrend`, "See trends" → `/meta/trends`); 2×2 "Decklists (N)": rows "Fictional Cup 1 · Nov 26 · 3rd · 5-1-0" expanding to `DecklistCards`, 20 rows then "Show more"; tournaments of the selection without decklists held → "Decklists not downloaded for K tournaments" with a link to `/meta/tournaments` (no download from here). Unknown id with no catalog row and no data → "Archetype not found". Catalog id with no data → every figure "No data". Desktop: two columns with the same blocks.

- [ ] **Step 1: Failing tests:**
  - `archetypeDecklists` keeps only resolved matches with a list, sorted date desc then placing; a user remap (resolver change) moves a list to the other archetype.
  - page (mobile): `share, official record and pairing win rate shown separately with denominators`; `decklists listed and expandable with Copy list`; `Show more after 20`; `tournaments without decklists counted with a link, nothing enqueued`; `unknown id shows Archetype not found`; `catalog archetype without data shows No data`; `ids with ':' and '/' decode`; `desktop layout`.
  - `ArchetypeShareList rows link to the archetype page` (render in `MemoryRouter`, href `/meta/archetypes/dragapult-ex`).
  - `TournamentDetail.test.tsx` and `MetaOverview.test.tsx` stay green unchanged.
- [ ] **Step 2:** `yarn test src/meta/archetypeDecklists.test.ts src/pages/meta/ArchetypeDetail.test.tsx` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: archetype detail with matchups, trend and cached decklists`

---

### Task 6: Snapshot builder and repository [Lane C, after T1]

**Files:** Create `src/meta/snapshotBuild.ts`, `src/meta/snapshotBuild.test.ts`, `src/db/snapshotRepo.ts`, `src/db/snapshotRepo.test.ts`.

**Interfaces:**
- Consumes (T1): `MetaSnapshot` and parts, `MetaDataset`, `methodologyFor`, `mappingSetId`. M3: `filterSummary`, `currentPeriod`, `CompetitivePeriod`.
```ts
// src/meta/snapshotBuild.ts (pure; id and createdAt are inputs)
export interface SnapshotInput { id: string; name: string; createdAt: string; dataset: MetaDataset; archetypes: Archetype[]; periods: CompetitivePeriod[] }
export function buildSnapshot(input: SnapshotInput): MetaSnapshot
// filters = dataset.meta.filters; sources from meta.deduped; period: filters.period 'current' → meta.currentPeriod, a period id → that period, 'any' → null;
// archetypes from meta.share.rows (record = officialRecord, officialRecordEntries) plus matrix-only ids with entries 0; nameAtTime/iconsAtTime from the catalog (missing → id, []);
// matchupCells = matrix.cells; frozenMappings = mappings whose (provider, externalId) occurs in the selection's standings, aggregates or aggregate matchups;
// coverage from share + matrix (exclusions merged with keys prefixed 'pairing.' / 'aggregate.' / 'share.'); methodology = methodologyFor(period, frozenMappings);
// dataRange = window + first/last tournament day
export function defaultSnapshotName(dataset: MetaDataset, today: string): string   // `Meta ${today} · ${filterSummary(filters, window)}`
// src/db/snapshotRepo.ts
export class SnapshotInUseError extends Error { constructor(readonly planNames: string[]) }   // message "Used by: <names>. Delete or change those plans first."
export async function saveSnapshot(s: MetaSnapshot): Promise<void>      // add only; throws if the id exists (immutable); name trimmed, 1 to 80 chars
export async function deleteSnapshot(id: string): Promise<void>         // one rw tx on metaSnapshots + testingPlans: refuses when any plan has origin.kind 'meta' and origin.snapshotId === id
export async function plansUsingSnapshot(id: string): Promise<TestingPlan[]>
```

- [ ] **Step 1: Failing tests** (dataset objects built in the test from M3 fixture rows; no hook):
  - `buildSnapshot copies counts, names, coverage and methodology` (archetype `entries`, `record`, `nameAtTime`; `coverage.classifiedEntries`; `methodology.statsDefinitions === 'lgs-stats-6.3/1'`; `period.id === 'standard-2026-hij'` for 'current').
  - `deterministic`: two builds of the same input deep-equal; input order of tournaments shuffled → same output.
  - `frozenMappings only for ids in the selection, sorted`; `mappingSet changes when a used mapping changes`.
  - `mirror cell stored with the 6.3 counts` (`{ W: D, L: D, T: 2T, n: D + T }`).
  - `snapshot is self-contained`: after `clearProviderCache('limitless-play')`, a `setUserMapping` remap and an archetype rename, the saved row read back deep-equals the built object (nothing in it references live rows).
  - repo: `save refuses an existing id`; `delete refuses while a plan uses it and names the plan`; `delete succeeds after the plan is deleted`; `empty name refused`.
- [ ] **Step 2:** `yarn test src/meta/snapshotBuild.test.ts src/db/snapshotRepo.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: immutable meta snapshots with methodology versions`

---

### Task 7: Snapshot pages [Lane C, after T6]

**Files:** Create `src/components/meta/SaveSnapshotSheet.tsx`, `src/pages/meta/SnapshotList.tsx`, `src/pages/meta/SnapshotList.test.tsx`, `src/pages/meta/SnapshotDetail.tsx`, `src/pages/meta/SnapshotDetail.test.tsx`.

**Interfaces:**
- Consumes (T1): `useMetaSnapshots`, `useMetaSnapshot`, `useMetaDataset`, `snapshotHref`, `matchupsHref`, `benchmarkHref`, `metaPlanHref`, `recordText`. T6: `buildSnapshot`, `defaultSnapshotName`, `saveSnapshot`, `deleteSnapshot`, `plansUsingSnapshot`, `SnapshotInUseError`. M3: `useMetaFilters`, `formatShare`, `basedOn`, `filterSummary`.
```ts
export function SaveSnapshotSheet(props: { open: boolean; onOpenChange: (open: boolean) => void; dataset: MetaDataset; onSaved: (id: string) => void }): JSX.Element
export function SnapshotList(): JSX.Element     // route /meta/snapshots
export function SnapshotDetail(): JSX.Element   // route /meta/snapshots/:id
```
`SaveSnapshotSheet`: name input prefilled with `defaultSnapshotName`, filter summary, "N tournaments · E entries (C classified) · V valid pairings", provisional warning "Some tournaments are live or not fully downloaded; this snapshot will be marked provisional", Save (disabled while loading or when `classifiedEntries === 0`: "Nothing to save: no classified entries"), id `crypto.randomUUID()`, then navigate to `snapshotHref(id)`. **SnapshotList** mobile bento: 2×1 "Save current meta" tile opening the sheet; one 2×1 tile per snapshot (name, saved date, filter summary, tournaments, "Provisional" badge) → detail; empty state "No snapshots yet". **SnapshotDetail** renders only the stored object: header (name, saved date, "Frozen: later downloads and mappings do not change it"), 2×1 coverage (`basedOn`, entries, valid pairings, provisional), 2×2 archetypes (sprite from `iconsAtTime`, `nameAtTime`, `formatShare(entries, classifiedEntries)`, "x of y entries", "Official record" `recordText`), 1×1 tiles "Matchup matrix" → `matchupsHref(id)`, "Benchmark" → `benchmarkHref(id)`, "Plan from this snapshot" → `metaPlanHref(id)`, 2×1 "Methodology" (four version strings, period id and version, mapping set, data range, sources count with an expandable list), 2×1 "Used by plans" (names linking to `/testing/<id>`), Delete with confirm (`SnapshotInUseError` → toast with its message). Unknown id → "Snapshot not found". Desktop: two columns, archetypes as a table.

- [ ] **Step 1: Failing tests** (mobile unless stated):
  - list: `empty state`; `save from current meta creates one snapshot and opens it` (`db.metaSnapshots.count() === 1`); `provisional warning and badge`; `nothing classified disables Save`.
  - detail: `shows frozen shares with one decimal and denominators` (`sampleSnapshot`: "40.0%", "40 of 100 entries"); `snapshot detail ignores later remaps, renames and a cleared cache` (rename `dragapult-ex` in `db.archetypes`, clear `metaDb` → still the old name and figures); `links to matrix, benchmark and plan builder carry the id`; `delete refused while a plan uses it`; `delete when unused returns to the list`; `unknown id`; `desktop table`.
- [ ] **Step 2:** `yarn test src/pages/meta/SnapshotList.test.tsx src/pages/meta/SnapshotDetail.test.tsx` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: snapshot list, save sheet and frozen snapshot detail`

---

### Task 8: `allocate()` and meta target strategies [Lane D, after T1]

**Files:** Create `src/stats/allocate.ts`, `src/stats/allocate.test.ts`, `src/stats/metaPlan.ts`, `src/stats/metaPlan.test.ts`.

**Interfaces:**
- Consumes (T1): `MetaSnapshot`, `MetaPlanParams`, `MetaPlanStrategyKind`, `findCell`, `cellStat`, `snapshotCellContext`, `CellStat`, `sampleSnapshot`. M2: `PlanTarget`.
```ts
// src/stats/allocate.ts (pure, deterministic)
export interface AllocationInput { archetypeId: string; weight: number; min: number }   // weight finite ≥ 0, min integer ≥ 0, ids unique; else RangeError
export type InfeasibleReason = 'invalid_budget' | 'no_candidates' | 'budget_below_minimum' | 'zero_weight'
export type AllocationResult =
  | { ok: true; allocations: { archetypeId: string; matches: number }[]; dropped: string[] }   // allocations matches ≥ 1, sorted matches desc then id; dropped = ids that got 0
  | { ok: false; reason: InfeasibleReason; message: string; needed?: number }
export function allocate(budget: number, items: AllocationInput[]): AllocationResult
```
Algorithm (largest remainder, exact copy of the rules):
```
budget not an integer ≥ 1 → invalid_budget "The budget must be a whole number of matches, at least 1."
items empty → no_candidates "No archetype qualifies with these settings."
M = Σ min; M > budget → budget_below_minimum, needed = M,
  "A budget of {budget} matches cannot give {k} archetypes their minimum of {min} each ({M} needed)."  (k = items with min > 0; {min} = the common min, or "minimums" when they differ)
R = budget − M; W = Σ weight
R > 0 and W = 0 → zero_weight "No archetype has a weight to share the remaining {R} matches."
q_i = R × w_i / W; base_i = floor(q_i + 1e-9); L = R − Σ base_i
the L items with the largest (q_i − base_i) get +1; fractional parts within 1e-9 are equal and ties go to the smaller archetypeId
matches_i = min_i + base_i (+1); Σ matches = budget exactly
```
```ts
// src/stats/metaPlan.ts (pure)
export type MetaPlanStrategy =
  | { kind: 'share'; budget: number; topN: number | null; minShare: number; minPerTarget: number }
  | { kind: 'matchup_risk'; budget: number; topN: number | null; minShare: number; minPerTarget: number; deckArchetypeId: string; minCellMatches: number; unknownCells: 'minimum' | 'exclude' }
export const STRATEGY_DEFAULTS = { budget: 30, topN: 8, minShare: 0.02, minPerTarget: 1, minCellMatches: 10, unknownCells: 'minimum' } as const
export type CandidateStatus = 'weighted' | 'unknown_matchup' | 'below_threshold'
export interface Candidate { archetypeId: string; name: string; entries: number; classifiedEntries: number; cell: CellStat | null; status: CandidateStatus; weight: number; allocated: number }
export interface MetaTargetsDraft { strategy: MetaPlanStrategy; candidates: Candidate[]; result: AllocationResult; targets: PlanTarget[]; notes: string[] }
export function metaTargets(snapshot: MetaSnapshot, strategy: MetaPlanStrategy): MetaTargetsDraft
export function originParams(draft: MetaTargetsDraft): MetaPlanParams   // strategy fields + allocation (ok) or [] (infeasible)
```
Rules: candidates = snapshot archetypes with `entries > 0`, entries desc then id; those with `entries / classifiedEntries < minShare`, or beyond `topN`, are `below_threshold` (listed, not allocated). Unclassified entries are never a candidate. **share:** weight = `entries` (integers, exact). **matchup_risk:** cell = `findCell(snapshot.matchupCells, deckArchetypeId, id)` (mirror included); known when `cell.n ≥ minCellMatches`, weight = `entries × (L + T) / (W + L + T)` (non-win rate of the global cell); unknown → `unknown_matchup`: with `'minimum'` an item with weight 0 and min `minPerTarget`, with `'exclude'` no item. **Unknown never means 50%.** targets = allocations as `{ archetypeId, archetypeName: nameAtTime, targetMatches }` in allocation order; `[]` when infeasible. Notes (exact copy): "Unclassified entries ({u} of {total}) are never allocated." when u > 0; "{k} archetypes without enough matchup data got only the minimum." / "...were left out." per policy.

- [ ] **Step 1: Failing tests:**
  - allocate: `sum equals the budget` (budget 30, weights 40/30/20/10, min 1: R = 26, q = 10.4/7.8/5.2/2.6, base 10/7/5/2, L = 2 → +1 to the 0.8 and 0.6 parts → matches 11/9/6/4, Σ 30); `ties go to the smaller archetype id` (two equal weights, one leftover → `a-…` wins over `b-…`); `deterministic under input shuffles` (10 random permutations deep-equal); `budget below the minimum is infeasible with the needed total` (budget 5, 8 items min 1 → `needed 8`, message "A budget of 5 matches cannot give 8 archetypes their minimum of 1 each (8 needed)."); `invalid budget` (0, 2.5, NaN); `no candidates`; `zero weight with remainder`; `zero weight without remainder is fine` (budget = Σ min); `zero allocations are dropped`; `bad weight throws RangeError`.
  - metaTargets with `sampleSnapshot()`: `share strategy follows entries` (budget 10, topN null, minShare 0, min 1 → dragapult-ex 3, gardevoir-ex 3, charizard-ex 2, n-zoroark 2, in that order); `minShare and topN mark below_threshold`; `unclassified note`; `matchup_risk weights by the non-win rate of the global cell` (deck `dragapult-ex`, budget 30, topN null, minShare 0, `minCellMatches 4`: gardevoir-ex weight `30 × 8 / 20 = 12`, charizard-ex `20 × 4 / 8 = 10`, mirror `40 × 5 / 8 = 25`, n-zoroark unknown); `unknown matchup gets the minimum, never 50%` (n-zoroark `allocated === 1`, status `unknown_matchup`, weight 0); `exclude policy leaves it out`; `all-unknown matchups with minimum policy explain the zero weight` (`minCellMatches 1000`, budget 30 → `zero_weight`); `originParams carries the allocation`.
- [ ] **Step 2:** `yarn test src/stats/allocate.test.ts src/stats/metaPlan.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: deterministic largest-remainder allocation for meta plans`

---

### Task 9: Plans from a snapshot [Lane D, after T8]

**Files:** Create `src/pages/testing/MetaPlanBuilder.tsx`, `src/pages/testing/MetaPlanBuilder.test.tsx`, `src/components/testing/PlanOriginCard.tsx`. Modify `src/db/testingPlanRepo.ts`, `src/db/testingPlanRepo.test.ts`, `src/pages/testing/TestingPlanForm.tsx`, `src/pages/testing/TestingPlans.tsx`, `src/pages/testing/TestingPlans.test.tsx`, `src/pages/testing/TestingPlanDetail.tsx`, `src/pages/testing/TestingPlanDetail.test.tsx`.

**Interfaces:**
- Consumes (T1): `PlanOrigin`, `MetaPlanParams`, `useMetaSnapshots`, `useMetaSnapshot`, `snapshotHref`, `META_PATHS`, `sampleSnapshot`. T8: `metaTargets`, `originParams`, `STRATEGY_DEFAULTS`, `MetaPlanStrategy`. M3: `formatShare`.
```ts
// src/db/testingPlanRepo.ts
export type PlanOriginDraft = { kind: 'meta'; snapshotId: string; strategy: MetaPlanStrategyKind; params: MetaPlanParams }
export async function createPlan(input: PlanInput, origin?: PlanOriginDraft): Promise<TestingPlan>
// no origin → { kind: 'manual' } (unchanged); meta → the transaction (adds db.metaSnapshots) reads the snapshot, refuses a missing one
// with PlanValidationError('The snapshot behind these targets no longer exists'), and stores origin with methodology copied from the snapshot
// duplicatePlan copies the source's origin unchanged; updatePlan never changes origin (not in PLAN_KEYS)
// src/pages/testing/MetaPlanBuilder.tsx
export interface MetaPlanDraftState { metaDraft: { targets: PlanTarget[]; origin: PlanOriginDraft; snapshotName: string } }
export function MetaPlanBuilder(): JSX.Element   // route /testing/from-meta?snapshot=<id>
// src/components/testing/PlanOriginCard.tsx
export function PlanOriginCard(props: { plan: TestingPlan }): JSX.Element | null   // null for manual plans
```
**Builder** (mobile bento): 2×1 snapshot picker (`useMetaSnapshots`; none → 2×2 "No snapshots yet. Save one from the meta first." with a link to `/meta/snapshots`; provisional snapshot → warning line), 2×1 strategy chips "By meta share" / "By matchup difficulty", inputs (budget integer, top N chips 6 / 8 / 12 / All, minimum share %, minimum matches per target; for difficulty: "Your deck's archetype" select from snapshot archetypes, minimum matches per cell, unknown matchups chips "Give the minimum" / "Leave out"), 2×2 preview: one row per candidate (name, `formatShare(entries, classifiedEntries)`, cell `rateText` and n or "No data", status label, allocated matches), "Σ of budget matches", notes, infeasibility message in place of the total. "Continue" (disabled when infeasible) → `navigate('/testing/new', { state: MetaPlanDraftState })`. **TestingPlanForm:** when `location.state?.metaDraft` is present on `/testing/new`, targets are prefilled (still editable), a banner reads "Targets from snapshot <name>. Edit them freely; the original allocation is kept with the plan.", and save calls `createPlan(input, origin)`. Without state the form is unchanged. **TestingPlans:** action "From meta" → `META_PATHS.metaPlan`. **PlanOriginCard** in TestingPlanDetail: "From snapshot <name> · saved <date>" linking `snapshotHref`, or "Snapshot missing (deleted, or not synced to this device yet)" when `useMetaSnapshot` is null; strategy label, budget, the four methodology versions and mapping set; "Targets edited after allocation" when `plan.targets` differ from `origin.params.allocation`.

- [ ] **Step 1: Failing tests:**
  - repo: `createPlan without origin stays manual`; `meta origin copies the snapshot methodology, not the caller's`; `missing snapshot refused, nothing written`; `duplicatePlan keeps the meta origin`; `updatePlan of targets keeps origin and records a revision`; `deleting the snapshot later leaves the plan's targets and origin unchanged` (direct `db.metaSnapshots.delete` to simulate another device).
  - builder (mobile): `empty state links to snapshots`; `share strategy preview sums to the budget`; `unknown matchup shows No data and gets the minimum`; `infeasible budget explains and disables Continue`; `Continue opens the form with targets and banner, Save stores origin meta` (`db.testingPlans` row `origin.kind === 'meta'`, `origin.params.allocation` length 4); `desktop layout`.
  - list: `From meta opens the builder`.
  - detail: `meta plan shows snapshot, strategy and methodology`; `plan whose snapshot is missing says so`; `edited targets are flagged`; `manual plan shows no origin card`.
- [ ] **Step 2:** `yarn test src/db/testingPlanRepo.test.ts src/pages/testing` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: testing plans built from a meta snapshot`

---

### Task 10: Routes, entry points, bundle v5, docs and v1.8.0 [after T2 to T9]

**Files:** Modify `src/App.tsx` (routes), `src/App.test.tsx`, `src/pages/meta/MetaOverview.tsx`, `src/pages/meta/MetaOverview.test.tsx`, `src/utils/exportBundle.ts`, `src/utils/exportBundle.test.ts`, `src/db/restore.ts`, `src/db/restore.test.ts`, `src/pages/ExportCsv.tsx`, `src/pages/ExportCsv.test.tsx`, `DATA_MODEL.md`, `LIMITLESS_INTEGRATION.md`, `PLAN.md`, `src/constants/version.ts` (`v1.8.0`), `package.json` (`1.8.0`), `.claude/daily-update.md`.

**Interfaces:**
- Consumes: every page export of Tasks 2 to 9; `MetaSnapshot` (T1).
- Routes (before `/testing/:planId` and the `*` fallback): `/meta/matchups` → `MatchupMatrix`, `/meta/trends` → `MetaTrends`, `/meta/benchmark` → `Benchmark`, `/meta/archetypes/:id` → `ArchetypeDetail`, `/meta/snapshots` → `SnapshotList`, `/meta/snapshots/:id` → `SnapshotDetail`, `/testing/from-meta` → `MetaPlanBuilder`.
- MetaOverview: four `ActionTile`s after "Tournaments", mobile and desktop: "Matchups" (sub "Valid pairing record", `META_PATHS.matchups`), "Trends" ("Share by week"), "You vs the field" ("Benchmark"), "Snapshots" ("Frozen meta").
- Bundle: `BUNDLE_VERSION = 5`; `ExportBundle.metaSnapshots: MetaSnapshot[]`; `BundleInput.metaSnapshots?`; `RestorePayload.metaSnapshots` (default `[]`); `SnapshotShape = z.looseObject({ id, name, createdAt: string; methodology: looseObject; archetypes: array; matchupCells: array })`, malformed → "This backup has malformed meta snapshots and was not restored"; CODEBOOK entries for `metaSnapshots`, `Deck.archetypeId` / `DeckVersion.archetypeId`, and `TestingPlan.origin` meta. Restore merges `metaSnapshots` with combine `(local) => local` (an existing snapshot is never changed) inside the personal transaction. ExportCsv reads `db.metaSnapshots` and passes it; summary gains `metaSnapshots` count.

- [ ] **Step 1: Failing tests:**
  - `App.test.tsx`: `each M4 route renders its page` (7 paths); `/testing/from-meta is not taken by /testing/:planId`.
  - `MetaOverview.test.tsx`: `entry tiles link to matchups, trends, benchmark and snapshots` (mobile and desktop).
  - `exportBundle.test.ts`: `bundle v5 includes meta snapshots`; `deck and version archetypeId and a meta origin round-trip`; `malformed snapshots refuse the file`; `a bundle with version 6 is refused as newer`.
  - `restore.test.ts`: `v1, v2, v3 and v4 bundles restore with metaSnapshots untouched`; `restore never modifies an existing snapshot` (local `sampleSnapshot`, backup same id with another name → local kept); `missing snapshots are added`; `a meta plan whose snapshot is absent restores with its origin`.
  - `ExportCsv.test.tsx`: `export includes snapshots in the bundle`.
- [ ] **Step 2 to 4:** run → FAIL, implement, `yarn test` → PASS.
- [ ] **Step 5: Docs.** `DATA_MODEL.md`: schema v7 (`metaSnapshots`, no upgrade), `Deck.archetypeId` / `DeckVersion.archetypeId` and the effective rule, `MetaSnapshot` fields and immutability, `MethodologyVersion` strings, matrix definitions (orientation, ties, mirror storage `{ W: D, L: D, T: 2T, n: D + T }`, aggregate mirror / duplicate / unmapped rules, coverage, provisional), benchmarking definition and exclusions, `allocate()` algorithm and the two strategies with "unknown is never 50%", plan `origin` meta, bundle v5. `LIMITLESS_INTEGRATION.md`: how pairings and official aggregate matchups feed the matrix. `PLAN.md`: M4 done (v1.8.0), pending Chrome and sync checks. No em dashes.
- [ ] **Step 6: Verify** `yarn test && yarn lint && yarn build` → all pass, no new lint warnings; run `yarn test` twice more to catch flakes.
- [ ] **Step 7: Chrome check, 390 px first, then desktop** (controller with Mario, real cache): Overview tiles; matrix (cell sheet, mirror, include mirrors, top N, exclusions); trends; archetype detail from a Top archetypes row, open a decklist and Copy list; map a deck and a version in Decks, open "You vs the field" (live and snapshot); save a snapshot, reopen it after "Clear downloaded data" (unchanged); build a plan by share and by difficulty, try an infeasible budget, continue, edit a target, save, check the origin card; delete the snapshot (refused while used); export and restore. Confirm no new requests in the Network panel while browsing M4 views.
- [ ] **Step 8: Sync check (new synced table, spec 8):** against the Dexie Cloud dev database (Mario's), two browser profiles: snapshot created on A appears on B unchanged; plan from it on B; delete the snapshot on A while B is offline, then sync → B's plan shows "Snapshot missing" and keeps its targets; deck archetype set on both devices converges. If the dev database is unavailable, record it in the ledger as a scripted manual check pending Mario. Production schema only after this and a full export backup.
- [ ] **Step 9:** daily log in plain language (what Mario can now do).
- [ ] **Step 10: Commit** `docs: M4 connected testing data model, bundle v5 and v1.8.0`

---

## Self-review notes

- Spec coverage: matrix with 6.3 rules (T1 core, T2 page) · trends (T4) · archetype detail with cached decklists, reachable from Overview rows (T5) · benchmarking 6.10 with deck and version mapping (T3) · snapshots and methodology 6.9 (T1 types, T6, T7) · meta-driven plans with `allocate()` and user-editable targets (T8, T9) · v7 without upgrade, bundle v5, restore, historical integrity (T1, T6, T9, T10) · mobile bento and desktop for every view (T2 to T9) · sync check for the new synced table (T10). Excluded by design: card images, average list, AI (M5, M6).
- Decisions made here (Mario may veto): mirror counts stored as `{ W: D, L: D, T: 2T, n: D + T }`; aggregate mirror rows excluded and duplicate orientations counted once; snapshots cannot be renamed and cannot be deleted while a plan uses them; `duplicatePlan` keeps the meta origin; plan JSON templates carry no origin (imports stay manual); strategies `share` and `matchup_risk` with defaults budget 30, top 8, 2% share, 1 per target, 10 matches per cell; benchmark compares all finalized matches of the mapped versions (no date window); weekly buckets start on Monday (UTC).
