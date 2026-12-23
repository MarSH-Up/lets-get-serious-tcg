# M3 · Meta Intelligence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Mario explore the competitive metagame from Limitless Play (keyless, downloaded progressively under a conservative rate budget) and from manually imported official datasets, with honest coverage, period and filter semantics, on mobile first.

**Architecture:** A separate, never-synced Dexie database `lgs-meta` holds the provider cache (tournaments, standings, decklists, pairings, external archetypes), a persistent per-endpoint sync queue with leases and a persisted request budget, discovery runs, pinned official imports and tournament links. Personal schema v6 adds `archetypeMappings`, `competitivePeriods` and `tournamentPeriodOverrides`. Pure functions in `src/meta/` (filters, periods, metaStats) derive every figure; routes `/meta`, `/meta/tournaments`, `/meta/tournaments/:id` render them with the shared bento components on mobile.

**Tech Stack:** React 19, TypeScript strict, Vite 8, Tailwind 4 + shadcn/ui, React Router 7 (`useSearchParams`), Dexie 4 + `useLiveQuery`, Zod 4, Vitest 3.2 + fake-indexeddb + Testing Library, Yarn 1.

**Spec:** `docs/superpowers/specs/2026-11-29-lgs-competitive-lab-architecture-design.md` (1, 2, 4, 5, 6.3, 6.4, 6.5, 6.6, 6.7, 6.14, 6.15, 7·M3, 14). **Requires M1 merged** (provider types, Zod schemas, fixtures, `src/stats/`). Runs in parallel with M2; UI tasks (11, 12) require the bento components branch merged; Task 13 requires M2 merged.

## Global Constraints

- Everything in M1's Global Constraints applies (Yarn 1, no new dependencies, strict TS without `any`, named exports, English UI, conventional commits **without a Co-Authored-By trailer**, never stage secrets, `yarn test` green per task; the last task also runs `yarn lint` and `yarn build`).
- **`lgs-meta`** is its own `Dexie` instance (`new Dexie('lgs-meta')`), never given the cloud addon, never synced, never in the backup except opted-in official imports (Task 13). Cache cleanup never deletes pinned official imports, never resets the rate budget.
- **Personal schema v6** declares only `archetypeMappings`, `competitivePeriods`, `tournamentPeriodOverrides`. No `upgrade()`. Versions 1 to 5 stay byte-identical (M2 owns v5; if v5 is not on the branch yet, v6 still follows v4: Dexie accepts version gaps, and the merge keeps both blocks).
- Deterministic ids, chosen so two devices converge (same reasoning as the archetype seed): mapping id `${provider}:${externalId}`, override id = tournament id, bundled period ids from the seed file. User-created periods use `crypto.randomUUID()`.
- **Network:** direct browser `fetch` to `https://play.limitlesstcg.com/api`, only an `Accept` header (keeps it a CORS simple request), never the Vercel/dev proxy. `src/services/limitless.ts` (keyed `/decks` sync), `vite.config.ts` and `vercel.json` are untouched.
- **Budget:** one HTTP request per job; `REQUEST_BUDGET = 40` per rolling `BUDGET_WINDOW_MS = 300_000`, persisted in `lgs-meta`; any 429 pauses the whole queue for a full window; 5xx and network errors back off exponentially with jitter. No background sync: the runner works only while the app is open.
- **Priority:** manual selections first (pre-empt automatic work), then discovery → 7d ≥128 players → 7d ≥64 → rest of the 30 day window → revalidation; within a tournament standings → details → pairings.
- **Never silent big downloads:** the first default download asks once (tournaments, requests, ETA); filter changes never delete data and never enqueue anything without a confirmation that shows pending tournaments, requests and ETA. Discovery (a few list requests) runs on its own.
- **Statistics (6.3):** official tournament record and valid pairing record are never merged; every aggregate carries `{ numerator, denominator, coverage, provisional, exclusions }`; n = 0 renders "No data", never `0%`; partial data is labeled "Based on X of Y matching tournaments"; mirrors follow the 6.3 contract.
- **Archetypes (6.4):** sync never modifies an existing `archetypes` row, never deletes a row or mapping; user mappings win.
- **Mobile first, 100% functionality, bento** (spec 2): every M3 screen, filter, dialog and action works at 390 px with touch. Mobile screens use `src/components/bento/` with this expected API: `BentoGrid({ children })`, `BentoTile({ size: '1x1' | '2x1' | '2x2', title?, to?, onClick?, tone?, children })`, `StatTile({ label, value, sub? })`, all exported from `@/components/bento`. Analytical tables become stacked or horizontally scrollable tiles on mobile, never omitted. UI tests render at the mobile viewport (`matchMedia` → `matches: false`, as in `MatchHistory.mobile.test.tsx`) and, where the layout differs, the desktop path. Do not edit `src/pages/Home.tsx`.
- **Tests never hit the network:** `fetch` is mocked with the committed fixtures (`src/providers/__fixtures__/`). No real player names anywhere (fixtures use `player-NN`; new fixture tournament names are fictional). Date-dependent tests use `vi.useFakeTimers({ toFake: ['Date'] })` so IndexedDB timers keep running; pure functions take `now`/`today` parameters instead.
- **Shared files with M2** (`src/App.tsx`, `src/components/DesktopLayout.tsx`, `src/components/MobileNav.tsx`, `src/db/schema.ts`, `src/db/database.ts`, `src/types/index.ts`, `src/utils/exportBundle.ts`, `src/db/restore.ts`, `src/constants/version.ts`, `package.json`): append-only, minimal edits.
- Out of scope (M4): matchup matrix UI, trends, archetype detail, benchmarking, snapshots, meta-driven plans. The data layer still exposes valid pairing observations and mirror counts (Task 7).
- localStorage holds preferences only: `lgs.meta.filters.v1`, `lgs.meta.autoSync`.

## Review Focus

1. **Clearing downloaded meta data, or reloading the tab, resets the request budget** → the next burst trips 429 for everyone on the network. Expected: budget state survives cache clear and reload. Tests in Task 2 (`clearProviderCache keeps rateBudget and pinned imports`) and Task 4 (`budget persists across a reopened database`).
2. **Fresh device: standings sync creates archetype rows before the bundled seed lands** → `ensureArchetypeSeed` sees a non-empty table and the seed never arrives. Expected: sync seeds first. Test in Task 5 (`seeds the bundled catalog before creating rows on an empty table`).
3. **Widening filters (90 days, ≥32 players) silently queues hundreds of requests, or narrowing them deletes data.** Expected: a prompt with pending tournaments, requests and ETA; nothing queued until confirmed; narrowing deletes nothing. Test in Task 11 (`widening filters asks before downloading; narrowing deletes nothing`).
4. **Tournament whose details are not downloaded yet, with a setting / BO / phase filter active** → silently excluded (meta looks smaller) or silently included (online counted as in-person). Expected: listed as "awaiting details" and counted in coverage. Test in Task 6 (`detail-dependent filters put tournaments without details in awaitingDetails`).
5. **Restoring an older backup whose auto mapping covers an external id Mario remapped by hand** → user mapping overwritten. Expected: the user mapping wins. Test in Task 13 (`restore keeps a local user mapping over a backup auto mapping`).

---

## File Structure

| File | Responsibility |
|---|---|
| `scripts/limitless-probe.mjs` (create) | Task 1 scripted discovery check (Node fetch, ≤25 requests) |
| `src/meta/types.ts` (create) | Every `lgs-meta` row type and shared meta types |
| `src/meta/limits.ts` (create) | Tunable constants (budget, lease, backoff, completion, scope) |
| `src/meta/db.ts` (create) | `MetaDB` (`lgs-meta`), `metaDb`, `clearProviderCache` |
| `src/meta/status.ts` (create) | Read-time tournament status |
| `src/types/index.ts`, `src/db/schema.ts`, `src/db/database.ts` (modify) | Personal v6 types and tables |
| `src/providers/limitlessPlay.ts` (create), `limitlessPlay.schemas.ts`, `types.ts` (modify) | Network client, details mapper, typed errors |
| `src/meta/sync/budget.ts`, `jobs.ts` (create) | Persisted budget, ETA; queue repository (enqueue, lease, fail, pause) |
| `src/meta/archetypeSync.ts` (create) | 6.4 mapping rules, resolver, external archetypes seen |
| `src/data/competitivePeriodSeed.ts`, `src/meta/periods.ts` (create) | Seed, resolution, overrides, period editing |
| `src/meta/filters.ts` (create) | Filter model, URL/localStorage, `applyFilters`, `useMetaFilters` |
| `src/meta/metaStats.ts` (create) | Meta share, official records, top cut, pairing record, mirrors, granularity, linked dedupe |
| `src/meta/sync/planner.ts`, `handlers.ts` (create) | Progressive priorities, estimates; one-request job execution and storage |
| `src/meta/sync/runner.ts`, `useMetaSync.ts` (create) | Lease-safe loop, Web Locks, 429 pause; app host and status hook |
| `src/meta/officialImport/schema.ts`, `importer.ts`, `src/meta/links.ts`, `src/providers/limitlessLabs.ts` (create) | Official dataset format and import; tournament links; Labs stub |
| `src/components/meta/*` (create) | `OfficialImportDialog`, `FilterSheet`, `FilterBar`, `CoveragePanel`, `DownloadPrompt`, `PeriodsSheet`, `ArchetypeShareList` |
| `src/meta/hooks.ts` (create) | Live meta queries for the pages |
| `src/pages/meta/MetaOverview.tsx`, `TournamentExplorer.tsx`, `TournamentDetail.tsx` (create) | The three routes |
| `src/App.tsx`, `DesktopLayout.tsx`, `MobileNav.tsx`, `src/main.tsx` (modify) | Routes, nav, sync host, period seed |
| `src/utils/exportBundle.ts`, `src/db/restore.ts`, `src/pages/ExportCsv.tsx` (modify) | Bundle v4 with personal meta tables and optional official imports |

## Dependency waves (for concurrent dispatch)

| Wave | Tasks | Prerequisites |
|---|---|---|
| 0 | **Task 1** (anytime; its constants edit lands after Task 2), **Task 2** | none |
| A [P] | Tasks 3, 4, 5, 6, 7 (disjoint files) | Task 2 |
| B [P] | Task 8 · Task 10 | Task 8 after 3, 4, 5 · Task 10 after 5, 7 |
| C | Task 9 | Task 8 (can run alongside Task 10) |
| D | Task 11 | Tasks 6, 7, 9, 10 + bento merged |
| E | Task 12 | Task 11 |
| F | Task 13 | Task 12 + M2 merged |

---

### Task 1: Browser discovery (headers, completion, Web Locks, query, Labs)

**Files:** Create `scripts/limitless-probe.mjs`. Modify `LIMITLESS_INTEGRATION.md` (new section "M3 discovery results"), and after Task 2 lands, only constant values in `src/meta/limits.ts` and verification fields in `src/data/competitivePeriodSeed.ts` (after Task 6) if results differ from the defaults.

**Interfaces:**
- Consumes: nothing. Produces: documented answers; possibly new values for `REQUEST_BUDGET`, `COMPLETED_AFTER_HOURS`, `DISCOVERY_QUERY`. No later task depends on the outcome beyond these constants.

- [ ] **Step 1: Scripted check** `node scripts/limitless-probe.mjs`: sequential, 1 s spacing, ≤ 25 requests total, prints counts only (never player names). It sends `Origin: http://localhost:5173` and prints status, every `access-control-*` header and whether `ratelimit` / `ratelimit-policy` are present; requests `/tournaments?game=PTCG&format=STANDARD&limit=5&page=1` and `page=2` (confirms `limit` and `page` work: 5 items each, disjoint ids); for 8 tournaments of ages from 1 h to 7 days fetches `details` + `standings` and prints age in hours, players, null-placing count, phases. Expected: no `access-control-expose-headers`; page 2 ids differ from page 1.
- [ ] **Step 2: Manual Chrome check (controller).** Run `yarn dev`, open `http://localhost:5173` in Chrome, DevTools console:
  ```js
  const r = await fetch('https://play.limitlesstcg.com/api/tournaments?game=PTCG&format=STANDARD&limit=1')
  console.log(r.status, [...r.headers.keys()], r.headers.get('ratelimit'), r.headers.get('retry-after'))
  console.log('locks' in navigator, typeof navigator.locks?.request)
  ```
  Expected: status 200, only safelisted headers listed, `ratelimit` null, `locks` true. Repeat the `locks` line on iOS Safari and Android Chrome via `yarn dev --host` (Web Inspector / remote debugging) and, if installed, the PWA. Unreachable devices are recorded as "not verified (leases cover it)". Do not provoke a 429.
- [ ] **Step 3: Completion signal.** From Step 1 output pick the rule: default `completed` when `now - date ≥ COMPLETED_AFTER_HOURS (24)`; record if any field (e.g. all non-dropped placings set) proves better. Record that the partition (`pk`) cannot be determined from one client; 429 handling covers shared budgets.
- [ ] **Step 4: Labs and periods.** Check labs.limitlesstcg.com for a documented public API or terms permitting access; record the result (expected: none, stub stays). Check the official Play! Pokémon rotation announcement for the seed dates in Task 6; record whether they are confirmed.
- [ ] **Step 5: Write `LIMITLESS_INTEGRATION.md` → "M3 discovery results (date)"**: header exposure (browser), Web Locks per browser, query parameters, completion rule chosen, partition note, Labs result, period seed verification. Replace the "Unknowns" list items with their answers.
- [ ] **Step 6 (after Task 2/6 merged, only if results differ):** edit the constant values in `src/meta/limits.ts`; set `verification: 'verified'` and `version: 2` on confirmed seed periods. `yarn test` → PASS.
- [ ] **Step 7: Commit** `docs: M3 Limitless discovery results from browser checks`

---

### Task 2: `lgs-meta` foundation and personal schema v6

**Files:** Create `src/meta/types.ts`, `src/meta/limits.ts`, `src/meta/db.ts`, `src/meta/status.ts`, tests `src/meta/db.test.ts`, `src/meta/status.test.ts`. Modify `src/types/index.ts`, `src/db/schema.ts` (append v6), `src/db/database.ts`, `src/db/migration.test.ts`.

**Interfaces:**
```ts
// src/types/index.ts (personal, synced)
export interface ArchetypeMapping { id: string; provider: ProviderId; externalId: string; archetypeId: string; mappedBy: 'auto' | 'user'; createdAt: string; updatedAt: string }
export type PeriodPlatform = 'live' | 'in_person' | 'any'
export interface CompetitivePeriod { id: string; name: string; format: string; platform: PeriodPlatform; effectiveFrom: string; effectiveTo?: string; legalExpansions: string[]; regulationMarks: string[]; source: 'bundled' | 'user'; verification: 'verified' | 'unverified'; version: number }   // dates YYYY-MM-DD, inclusive
export interface TournamentPeriodOverride { id: string; tournamentId: string; periodId: string; createdAt: string; updatedAt: string }
// v6: archetypeMappings '&id, archetypeId, provider'; competitivePeriods '&id, effectiveFrom'; tournamentPeriodOverrides '&id, tournamentId'

// src/meta/types.ts
export interface MetaTournament {
  id: string                      // `${provider}:${externalId}`; imports `manual-import:${sourceSlug}:${externalId}`
  provider: ProviderId; externalId: string
  name: string; date: string; format: string; players: number | null
  organizerId: string | null; organizerName: string | null; country: string | null; city: string | null; platform: string | null
  classification: TournamentClassification
  phases: TournamentPhase[] | null            // null = details not downloaded
  hasDecklists: boolean | null
  granularity: DatasetGranularity[]           // levels this record holds now
  importId: string | null; pinned: boolean    // pinned = manual import
  provenance: Provenance; discoveredAt: string; updatedAt: string
}
export interface MetaStanding { id: string /* `${tournamentId}:${player}` */; tournamentId: string; player: string; displayName: string; country: string | null; placing: number | null; record: OfficialRecord; dropRound: number | null; archetype: ExternalArchetype | null; provenance: Provenance }
export interface MetaDecklist { id: string; tournamentId: string; player: string; cards: DecklistEntry[] }
export interface MetaPairing { id: string /* `${tournamentId}:${phase}:${round}:${table ?? player1}` */; tournamentId: string; round: number; phase: number; table: number | null; player1: string; player2: string | null; outcome: PairingOutcome; provenance: Provenance }
export interface MetaAggregateMeta { id: string; tournamentId: string; archetype: ExternalArchetype; entries: number }
export interface MetaAggregateMatchup { id: string; tournamentId: string; a: ExternalArchetype; b: ExternalArchetype; wins: number; losses: number; ties: number }   // from a's side
export interface ExternalArchetypeSeen { id: string; provider: ProviderId; externalId: string; name: string; icons: string[]; firstSeenAt: string; lastSeenAt: string }
export type SyncEndpoint = 'discovery' | 'details' | 'standings' | 'pairings'
export type SyncJobStatus = 'pending' | 'leased' | 'done' | 'failed' | 'paused' | 'cancelled'
export type SyncReason = 'manual' | 'discovery' | 'recent128' | 'recent64' | 'window' | 'revalidate'
export interface SyncJob { id: string; provider: ProviderId; endpoint: SyncEndpoint; tournamentId: string | null; page: number | null; windowFrom: string | null; runId: string | null; status: SyncJobStatus; priority: number; reason: SyncReason; attempts: number; leaseOwner: string | null; leaseUntil: number | null; nextAttemptAt: number; lastError: string | null; fetchedAt: string | null; createdAt: number; updatedAt: number }   // times in epoch ms
export interface DiscoveryRun { id: string; provider: ProviderId; startedAt: string; finishedAt: string | null; windowFrom: string; pages: number; seen: number; added: number; reachedWindowStart: boolean; error: string | null }
export interface RateBudgetState { id: ProviderId; requests: number[]; pausedUntil: number | null; lastSuccessAt: string | null; last429At: number | null }
export interface OfficialImport { id: string; importedAt: string; sourceName: string; sourceUrl: string | null; granularity: DatasetGranularity[]; tournamentIds: string[]; document: unknown }   // validated dataset kept verbatim for export
export interface TournamentLink { id: string /* sorted `${a}|${b}` */; a: string; b: string; status: 'suggested' | 'confirmed' | 'rejected'; score: number; createdAt: string; updatedAt: string }
export interface PeriodResolution { periodId: string | null; confidence: 'verified' | 'inferred' | 'unknown' }
export type PhaseFilter = 'all' | 'swiss' | 'top_cut'                                       // used by Tasks 6 and 7
export type ArchetypeResolver = (provider: ProviderId, externalId: string) => string | null // used by Tasks 5, 7, 11, 12

// src/meta/limits.ts
export const LIMITLESS_API_URL = 'https://play.limitlesstcg.com/api'
export const LIMITLESS_SITE_URL = 'https://play.limitlesstcg.com'
export const DISCOVERY_QUERY = { game: 'PTCG', format: 'STANDARD' } as const
export const DISCOVERY_PAGE_SIZE = 500
export const REQUEST_BUDGET = 40
export const BUDGET_WINDOW_MS = 300_000
export const MIN_REQUEST_SPACING_MS = 1_000
export const LEASE_MS = 60_000
export const MAX_ATTEMPTS = 5
export const BACKOFF_BASE_MS = 5_000
export const BACKOFF_MAX_MS = 300_000
export const COMPLETED_AFTER_HOURS = 24
export const REVALIDATE_AFTER_MS = 3_600_000
export const DISCOVERY_STALE_MS = 1_800_000
export const AUTO_SCOPE = { days: 30, minPlayers: 64 } as const

// src/meta/db.ts
export class MetaDB extends Dexie {   // name 'lgs-meta', no addons
  tournaments!: Table<MetaTournament, string>      // '&id, provider, date, players, importId'
  standings!: Table<MetaStanding, string>          // '&id, tournamentId'
  decklists!: Table<MetaDecklist, string>          // '&id, tournamentId'
  pairings!: Table<MetaPairing, string>            // '&id, tournamentId'
  aggregateMeta!: Table<MetaAggregateMeta, string>         // '&id, tournamentId'
  aggregateMatchups!: Table<MetaAggregateMatchup, string>  // '&id, tournamentId'
  externalArchetypes!: Table<ExternalArchetypeSeen, string> // '&id, provider'
  syncJobs!: Table<SyncJob, string>                // '&id, status, [status+priority], tournamentId'
  discoveryRuns!: Table<DiscoveryRun, string>      // '&id, startedAt'
  rateBudget!: Table<RateBudgetState, string>      // '&id'
  officialImports!: Table<OfficialImport, string>  // '&id, importedAt'
  tournamentLinks!: Table<TournamentLink, string>  // '&id, a, b, status'
}
export const metaDb: MetaDB
export async function clearProviderCache(provider: ProviderId): Promise<number>   // deletes non-pinned tournaments of provider + their standings/decklists/pairings/aggregates + its jobs and discovery runs; keeps rateBudget, officialImports, links; returns tournaments deleted

// src/meta/status.ts
export function inferStatus(dateIso: string, now: Date): TournamentClassification['status']   // future → 'unknown'; age < COMPLETED_AFTER_HOURS → 'live'; else 'completed'
export function tournamentStatus(t: Pick<MetaTournament, 'provider' | 'date' | 'classification'>, now: Date): TournamentClassification['status']   // limitless-play → inferStatus; others → stored
```
Endpoint payload status lives on the job row (`status`, `fetchedAt`, `lastError: 'invalid_payload: …'`); there is no separate status table.

- [ ] **Step 1: Failing tests:**
  - `migration.test.ts`: `opening v4 data with v6 adds empty meta personal tables and changes no row` (same pattern as the M1 test; deep-equal every table before/after).
  - `db.test.ts`: `opens lgs-meta with every table` (`metaDb.name === 'lgs-meta'`, 12 table names); `lgs-meta has no cloud addon` (`'cloud' in metaDb === false`); `clearProviderCache keeps rateBudget and pinned imports` (seed 2 play tournaments with standings/pairings/jobs, 1 pinned import tournament, a budget row with 12 requests → returns 2; import tournament, its standings, `officialImports` row and budget row (12 requests) remain; play child rows gone).
  - `status.test.ts`: `inferStatus` at now = `2026-11-29T12:00Z`: date 2 h ago → `live`; 25 h ago → `completed`; tomorrow → `unknown`; exactly 24 h → `completed`. `tournamentStatus` keeps stored `completed` for `manual-import`; a play row stored as `live` yesterday reads `completed` today.
- [ ] **Step 2:** `yarn test src/meta src/db/migration.test.ts` → FAIL (modules missing).
- [ ] **Step 3:** Implement the interfaces above.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: lgs-meta database and personal schema v6`

---

### Task 3: `limitless-play` network client [P after Task 2]

**Files:** Create `src/providers/limitlessPlay.ts`, `src/providers/limitlessPlay.test.ts`. Modify `src/providers/types.ts` (`TournamentQuery` gains `page?: number`), `src/providers/limitlessPlay.schemas.ts` (add `toTournamentDetails`, export `LpDetailsRow = z.infer<typeof LpDetails>`).

**Interfaces:**
```ts
export class ProviderHttpError extends Error { constructor(readonly status: number, readonly endpoint: SyncEndpoint) }
export class RateLimitedError extends ProviderHttpError {}            // status 429
export class InvalidPayloadError extends Error { constructor(readonly endpoint: SyncEndpoint, readonly issues: string) }
export class ProviderNetworkError extends Error { constructor(readonly endpoint: SyncEndpoint) }
export interface LimitlessPlayOptions { fetch?: typeof fetch; baseUrl?: string; now?: () => Date }
export type LimitlessPlayProvider = Required<Pick<CompetitiveDataProvider, 'listTournaments' | 'getDetails' | 'getStandings' | 'getPairings'>> & CompetitiveDataProvider
export function createLimitlessPlayProvider(opts?: LimitlessPlayOptions): LimitlessPlayProvider
// listTournaments({ page, limit }) → exactly one GET `${base}/tournaments?game=PTCG&format=STANDARD&limit=${limit ?? DISCOVERY_PAGE_SIZE}&page=${page ?? 1}` (DISCOVERY_QUERY); `since` is ignored (API has no such filter)
// capabilities: discovery, details, standings, pairings, decklists true; official, aggregateMeta, aggregateMatchups false; status() 'ready'
// schemas.ts
export function toTournamentDetails(raw: LpDetailsRow, ctx: MapContext): TournamentDetails
// classification: setting isOnline true → 'online', false → 'in_person', absent → 'unknown'; official 'no' (Limitless Play is a community platform; official events are on Labs); status 'unknown' (read-time via tournamentStatus)
```
Every request: `fetch(url, { headers: { Accept: 'application/json' } })`. Rejected fetch → `ProviderNetworkError`; 429 → `RateLimitedError`; other non-2xx → `ProviderHttpError`; unparsable JSON or Zod failure → `InvalidPayloadError` (first issues summarized).

- [ ] **Step 1: Failing tests** (`fetch` = `vi.fn` returning `new Response(JSON.stringify(fixture))`):
  - `discovery URL`: `listTournaments({ page: 2, limit: 5 })` calls exactly `https://play.limitlesstcg.com/api/tournaments?game=PTCG&format=STANDARD&limit=5&page=2`; returns 5 summaries with `provenance.sourceUrl === 'https://play.limitlesstcg.com/tournament/6b09cc81ada8eea1c94d4083'` for the first.
  - `only an Accept header is sent` (init headers deep-equal `{ Accept: 'application/json' }`).
  - `details mapping`: fixture → `classification.setting === 'online'`, `official === 'no'`, `phases[0].mode === 'BO1'`, `organizerName === 'Shiny Eevee Tourneys'`, `hasDecklists === true`; `isOnline` removed → `'unknown'`.
  - `standings keep decklists`: 10 rows, `player-01` decklist non-empty, archetype `talonflame-dusknoir`.
  - `pairings outcomes`: 18 rows, 4 `bye`, 1 `tie`, 1 `doubleLoss`.
  - `429 throws RateLimitedError`; `503 throws ProviderHttpError with status 503 and endpoint 'standings'`; `rejected fetch throws ProviderNetworkError`; `malformed standings throw InvalidPayloadError naming 'standings'`; `non-JSON body throws InvalidPayloadError`.
  - `capabilities and status` as above.
- [ ] **Step 2:** `yarn test src/providers` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: limitless play network client with typed errors`

---

### Task 4: Persisted request budget and job queue [P after Task 2]

**Files:** Create `src/meta/sync/budget.ts`, `src/meta/sync/jobs.ts`, tests `budget.test.ts`, `jobs.test.ts` beside them.

**Interfaces:**
```ts
// budget.ts: every write in one rw transaction on metaDb.rateBudget (atomic across tabs)
export interface BudgetStatus { used: number; limit: number; windowMs: number; pausedUntil: number | null; nextFreeAt: number; lastSuccessAt: string | null }
export async function acquireRequest(provider: ProviderId, now: number): Promise<{ ok: true } | { ok: false; retryAt: number }>
// drops timestamps ≤ now - BUDGET_WINDOW_MS; refuses while pausedUntil > now (retryAt = pausedUntil), within MIN_REQUEST_SPACING_MS of the last request, or when used ≥ REQUEST_BUDGET (retryAt = oldest + window); else records now
export async function pauseProvider(provider: ProviderId, until: number): Promise<void>   // also sets last429At
export async function recordSuccess(provider: ProviderId, at: string): Promise<void>
export async function budgetStatus(provider: ProviderId, now: number): Promise<BudgetStatus>
export function etaMs(pendingRequests: number, s: BudgetStatus, now: number): number
export function formatEta(ms: number): string   // 0 → 'now'; < 60 s → 'under 1 min'; else '~N min' / '~H h M min'
```
`etaMs` algorithm: `pause = max(0, (pausedUntil ?? 0) - now)`; `free = pause > 0 ? limit : max(0, limit - used)`; if `pending ≤ free` → `pause + pending × MIN_REQUEST_SPACING_MS`; else `pause + ceil((pending - free) / limit) × windowMs`.
```ts
// jobs.ts
export const PRIORITY_BAND: Record<SyncReason, number> = { manual: 0, discovery: 100, recent128: 200, recent64: 300, window: 400, revalidate: 500 }
export const ENDPOINT_OFFSET: Record<SyncEndpoint, number> = { discovery: 0, standings: 0, details: 1, pairings: 2 }
export interface JobSpec { provider: ProviderId; endpoint: SyncEndpoint; tournamentId: string | null; page: number | null; windowFrom?: string; runId?: string; reason: SyncReason }
export function jobId(s: Pick<JobSpec, 'provider' | 'endpoint' | 'tournamentId' | 'page' | 'runId'>): string   // `${provider}:${tournamentId}:${endpoint}` or `${provider}:discovery:${runId}:${page}`
export async function enqueueJobs(specs: JobSpec[], now: number, opts?: { force?: boolean }): Promise<{ added: number; promoted: number }>
// new → pending; existing pending/paused/cancelled/failed → priority = min(old, new) (reason follows the winner), status pending; done → untouched unless force (then pending, attempts 0); leased → untouched
export async function leaseNext(owner: string, now: number): Promise<SyncJob | null>   // pending with nextAttemptAt ≤ now, or leased with leaseUntil < now; lowest priority, then createdAt; sets leased, leaseUntil = now + LEASE_MS
export async function renewLease(id: string, owner: string, now: number): Promise<boolean>
export async function completeJob(id: string, owner: string, now: number): Promise<boolean>   // ignored (false) when owner lost the lease
export async function releaseJob(id: string, owner: string, retryAt: number): Promise<void>   // back to pending, no attempt counted
export async function failJob(id: string, owner: string, err: { message: string; retryable: boolean }, now: number, random?: () => number): Promise<SyncJob>
export function backoffMs(attempts: number, random: () => number): number   // min(BACKOFF_MAX_MS, BACKOFF_BASE_MS × 2^(attempts-1)) × (0.5 + random() / 2)
export async function setQueuePaused(paused: boolean): Promise<number>
export async function retryFailed(now: number): Promise<number>
export interface QueueSummary { pending: number; leased: number; failed: number; paused: number; pendingRequests: number; doneByEndpoint: Record<'details' | 'standings' | 'pairings', number>; failedJobs: SyncJob[] }
export async function queueSummary(): Promise<QueueSummary>   // pendingRequests = pending + leased + paused
```

- [ ] **Step 1: Failing tests:**
  - budget: `allows 40 requests per rolling window` (40 grants at 1 s spacing, 41st refused with `retryAt === first + 300_000`); `enforces 1 s spacing`; `pause blocks every acquisition until pausedUntil`; `budget persists across a reopened database` (`metaDb.close()`, `new MetaDB()` → `used` unchanged); `concurrent acquisitions at the last slot grant exactly one` (`Promise.all` of 2 at used = 39).
  - `etaMs`: (limit 40, window 300 000) pending 0 → 0; used 0, pending 10 → 10 000; used 40, pending 80 → 600 000; paused 120 000 ms ahead, pending 10 → 130 000. `formatEta(130_000) === '~2 min'`.
  - jobs: `enqueue is idempotent`; `manual enqueue promotes an existing automatic job` (priority 0, reason `manual`, still one row); `done is not re-enqueued unless force`; `lease order` (window, discovery, manual, recent64, revalidate, recent128 enqueued → leased manual, discovery, recent128, recent64, window, revalidate; one tournament → standings, details, pairings); `future nextAttemptAt is skipped`; `expired lease returns to the pool` (A leases at t, B gets it at t + LEASE_MS + 1; A's `completeJob` then returns false and the job stays B's); `failJob retryable` (attempts 1, `nextAttemptAt` in `[now + 2 500, now + 5 000]` with random 0 and 1); `after MAX_ATTEMPTS the job is failed`; `non-retryable fails immediately`; `releaseJob counts no attempt`; `paused queue leases nothing until resumed`; `retryFailed resets attempts`; `queueSummary counts`.
- [ ] **Step 2:** `yarn test src/meta/sync` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: persisted request budget and leased sync queue`

---

### Task 5: Archetype mappings from standings (keyless) [P after Task 2]

**Files:** Create `src/meta/archetypeSync.ts`, `src/meta/archetypeSync.test.ts`.

**Interfaces:**
```ts
export function mappingId(provider: ProviderId, externalId: string): string   // `${provider}:${externalId}`
export interface ArchetypeSyncResult { created: number; autoMapped: number; unchanged: number; unmapped: number }
export async function syncArchetypes(provider: ProviderId, seen: ExternalArchetype[], now: string): Promise<ArchetypeSyncResult>
// awaits ensureArchetypeSeed() first; one rw tx on db.archetypes + db.archetypeMappings; dedupes `seen` by externalId
// per externalId: existing mapping (auto or user) → unchanged
//   limitless-play: id equals an existing archetype id → auto identity mapping; else create { id: externalId, name, icons: icons.slice(0, 2), source: 'limitless', updatedAt: now } + auto mapping
//   manual-import: id equals an existing archetype id, else exactly one archetype whose name equals case-insensitively → auto mapping; else unmapped (no row created)
// never modifies an existing archetypes row, never deletes
export async function setUserMapping(provider: ProviderId, externalId: string, archetypeId: string, now: string): Promise<void>   // mappedBy 'user'; throws if archetypeId is not in db.archetypes
export async function recordExternalArchetypes(provider: ProviderId, seen: ExternalArchetype[], now: string): Promise<void>   // metaDb.externalArchetypes upsert, firstSeenAt preserved
export function buildArchetypeResolver(mappings: ArchetypeMapping[]): ArchetypeResolver   // ArchetypeResolver from src/meta/types.ts
export function useArchetypeMappings(): { mappings: ArchetypeMapping[]; resolve: ArchetypeResolver; loading: boolean }
```

- [ ] **Step 1: Failing tests** (inputs from `toStandings(standingsFixture)` archetypes):
  - `seeds the bundled catalog before creating rows on an empty table` (empty `archetypes`; after sync every `ARCHETYPE_SEED` id exists and `dragapult-ex` keeps source `seed`).
  - `seed id gets an identity mapping and the row is untouched` (`dragapult-ex` with standings name "Dragapult ex X" → name unchanged, mapping `mappedBy 'auto'`).
  - `unknown id creates a limitless archetype` (`talonflame-dusknoir`, icons `['talonflame', 'dusknoir']`, mapping id `limitless-play:talonflame-dusknoir`); result `created === 7, autoMapped === 8` for the fixture (8 distinct ids, 1 in the seed).
  - `user mapping wins` (user maps `n-zoroark` → `custom-zoroark`; sync leaves it, no `n-zoroark` row created).
  - `custom archetypes never modified`; `never deletes mappings or archetypes absent from later standings`; `idempotent` (second run → `created 0, autoMapped 0, unchanged 8`).
  - `manual-import maps by id or exact name, never creates` ("gardevoir EX" → `gardevoir-ex`; "Unknown Deck" → `unmapped 1`, no row).
  - `setUserMapping rejects unknown archetype`; `resolver returns null for unmapped`; `external archetypes keep firstSeenAt`.
- [ ] **Step 2:** `yarn test src/meta/archetypeSync.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: keyless archetype mappings from standings`

---

### Task 6: Competitive periods and global filters [P after Task 2]

**Files:** Create `src/data/competitivePeriodSeed.ts`, `src/meta/periods.ts`, `src/meta/filters.ts`, tests `src/meta/periods.test.ts`, `src/meta/filters.test.ts`, `src/meta/useMetaFilters.test.tsx`. Modify `src/main.tsx` (call `ensurePeriodSeed()` next to `ensureArchetypeSeed()`, same non-fatal catch).

**Interfaces:**
```ts
// competitivePeriodSeed.ts: both unverified until Task 1 confirms; legalExpansions left [] (M3 filters do not use them; editable in the periods sheet)
export const COMPETITIVE_PERIOD_SEED: CompetitivePeriod[] = [
  { id: 'standard-2025-ghi', name: 'Standard (G, H, I)', format: 'STANDARD', platform: 'any', effectiveFrom: '2025-04-11', effectiveTo: '2026-04-09', legalExpansions: [], regulationMarks: ['G', 'H', 'I'], source: 'bundled', verification: 'unverified', version: 1 },
  { id: 'standard-2026-hij', name: 'Standard (H, I, J)', format: 'STANDARD', platform: 'any', effectiveFrom: '2026-04-10', legalExpansions: [], regulationMarks: ['H', 'I', 'J'], source: 'bundled', verification: 'unverified', version: 1 },
]
// periods.ts
export async function ensurePeriodSeed(): Promise<void>   // inserts missing ids; replaces source 'bundled' rows with a lower version; never touches source 'user'
export function resolvePeriod(t: { id: string; date: string; setting: TournamentClassification['setting'] }, periods: CompetitivePeriod[], overrides: TournamentPeriodOverride[]): PeriodResolution
// override → verified; else periods covering the date (UTC day) whose platform fits (online → live|any, in_person → in_person|any, unknown → any platform but confidence at most 'inferred'), latest effectiveFrom wins: verified → 'verified', unverified → 'inferred'; none → { periodId: null, confidence: 'unknown' }
export function currentPeriod(periods: CompetitivePeriod[], today: string): CompetitivePeriod | null   // covers today, platform any first, latest effectiveFrom
export async function savePeriod(input: Omit<CompetitivePeriod, 'id' | 'source' | 'version'> & { id?: string }): Promise<CompetitivePeriod>   // source 'user'; new → uuid, version 1; edit → version + 1; throws if effectiveTo < effectiveFrom
export async function setPeriodOverride(tournamentId: string, periodId: string | null, now: string): Promise<void>   // null deletes
export function useCompetitivePeriods(): { periods: CompetitivePeriod[]; overrides: TournamentPeriodOverride[]; loading: boolean }

// filters.ts
export type DatePreset = '7d' | '30d' | '90d' | 'season' | 'custom'
export type MetaSource = 'play' | 'official' | 'all'     // play = provider limitless-play; official = classification.official 'yes' (own category)
// PhaseFilter comes from src/meta/types.ts
export const MIN_PLAYER_PRESETS = [32, 64, 128, 256] as const
export interface MetaFilters {
  source: MetaSource; datePreset: DatePreset; from: string | null; to: string | null
  period: 'current' | 'any' | string
  settings: TournamentClassification['setting'][]          // [] = all
  minPlayers: number                                        // integer ≥ 0
  bestOf: ('bo1' | 'bo3')[]                                 // [] = all
  phase: PhaseFilter
  statuses: TournamentClassification['status'][]            // [] = all
  organizerId: string | null; country: string | null
}
export const DEFAULT_FILTERS: MetaFilters   // play, 30d, null, null, 'current', [], 64, [], 'all', ['completed'], null, null
export const FILTERS_STORAGE_KEY = 'lgs.meta.filters.v1'
export const FILTER_PARAM = { source: 'src', datePreset: 'date', from: 'from', to: 'to', period: 'period', settings: 'setting', minPlayers: 'min', bestOf: 'bo', phase: 'phase', statuses: 'status', organizerId: 'org', country: 'country' } as const
export function parseFilters(params: URLSearchParams, stored: string | null): MetaFilters   // per field: valid URL value > valid stored value > default; custom needs valid from ≤ to, else whole date falls back
export function filtersToParams(f: MetaFilters): URLSearchParams   // only fields differing from DEFAULT_FILTERS; arrays comma-joined
export function filterWindow(f: MetaFilters, today: string, current: CompetitivePeriod | null): { from: string; to: string }   // inclusive; 7d = today-6..today; 'season' = current.effectiveFrom..today, no current period → 90d
export interface FilterContext { now: Date; window: { from: string; to: string }; currentPeriodId: string | null; periodOf: (t: MetaTournament) => PeriodResolution }
export interface FilterResult { matching: MetaTournament[]; awaitingDetails: MetaTournament[]; excluded: number }
export function applyFilters(ts: MetaTournament[], f: MetaFilters, ctx: FilterContext): FilterResult
export function useMetaFilters(): { filters: MetaFilters; setFilters: (patch: Partial<MetaFilters>) => void; reset: () => void }   // URL (replace) + localStorage
```
`applyFilters` rules: date by UTC day of `t.date`; period `current` → `periodOf(t).periodId === currentPeriodId` (verified or inferred; no current period → no restriction); `minPlayers` → `players ≥ min` (null players excluded); `statuses` via `tournamentStatus(t, now)`; `bestOf` → any phase mode; `phase: 'top_cut'` → a phase whose type is not `SWISS` (`swiss`/`all` do not restrict tournaments; they restrict pairings in Task 7). A `limitless-play` tournament with `phases === null` that passes every other filter while a detail-dependent filter is active (`settings`, `bestOf`, `phase ≠ 'all'`) goes to `awaitingDetails`, never to `matching` or `excluded`.

- [ ] **Step 1: Failing tests:**
  - periods: `ensurePeriodSeed inserts, upgrades older bundled rows, never touches user rows`; `resolvePeriod` (override → verified; verified period → verified; unverified → inferred; before every period → unknown; a `live` period does not cover an in-person event; unknown setting inside a verified `live` period → inferred); `currentPeriod('2026-11-29') === 'standard-2026-hij'`; `savePeriod` (new v1 user; edit bumps to v2; `effectiveTo < effectiveFrom` throws); `setPeriodOverride(null) removes it`.
  - filters: `defaults are play, 30d, ≥64, current period, completed`; `URL beats stored beats default per field` (`?min=128&bo=bo3` + stored `{ source: 'all', minPlayers: 32 }` → source `all`, min 128, bo `['bo3']`); `invalid field falls back alone` (`min=abc`, `date=custom` without dates → default min, 30d, rest kept); `filtersToParams round-trips and omits defaults` (`DEFAULT_FILTERS` → empty string); `filterWindow` (30d at 2026-11-29 → `2026-10-31..2026-11-29`; season → `2026-04-10..2026-11-29`; season without period → 90d); `applyFilters` (play excludes manual-import; official keeps only official 'yes'; 64 players included at min 64; a 2 h old play event excluded by `['completed']`; organizer and country exact; `detail-dependent filters put tournaments without details in awaitingDetails` with `settings: ['online']`, and the same tournament is in `matching` when no detail-dependent filter is set).
  - hook (`MemoryRouter initialEntries={['/meta?min=128']}`): `filters.minPlayers === 128`; `setFilters({ minPlayers: 256 })` writes `min=256` to the URL and `localStorage[FILTERS_STORAGE_KEY]`.
- [ ] **Step 2:** `yarn test src/meta/periods.test.ts src/meta/filters.test.ts src/meta/useMetaFilters.test.tsx` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: competitive periods and global meta filters`

---

### Task 7: Meta statistics and granularity [P after Task 2]

**Files:** Create `src/meta/metaStats.ts`, `src/meta/metaStats.test.ts`.

**Interfaces:**
```ts
export interface Aggregate { numerator: number; denominator: number; coverage: number | null; provisional: boolean; exclusions: Record<string, number> }
// ArchetypeResolver and PhaseFilter come from src/meta/types.ts
export interface MetaShareRow { archetypeId: string; entries: number; share: Aggregate; officialRecord: OfficialRecord; officialRecordEntries: number; topCut: { entries: number; eligibleEntries: number } }
export interface MetaShareResult { rows: MetaShareRow[]; totalEntries: number; classifiedEntries: number; tournaments: number; tournamentsWithData: number; coverage: number | null; provisional: boolean }
export function metaShare(input: { tournaments: MetaTournament[]; standings: MetaStanding[]; aggregates: MetaAggregateMeta[]; resolve: ArchetypeResolver; now: Date }): MetaShareResult
// per tournament: standings when granularity has 'standings', else aggregates when 'aggregateMetagameCounts', else no data (counts toward tournaments, not tournamentsWithData)
// share = entries / classifiedEntries; coverage = classifiedEntries / totalEntries (null when 0); rows sorted by entries desc then archetypeId
// officialRecord sums standings records only (labeled official); topCut counts placing ≤ topCutSize where known
// provisional = tournamentsWithData < tournaments, or any tournament not 'completed' (tournamentStatus)
export function topCutSize(phases: TournamentPhase[] | null): number | null   // first non-SWISS phase → 2^rounds; none → null
export interface PairingObservation { tournamentId: string; round: number; phase: number; a: string; b: string; result: 'W' | 'L' | 'T'; mirror: boolean }   // from player1's side
export interface PairingRecordResult { observations: PairingObservation[]; exclusions: { bye: number; doubleLoss: number; unknownOutcome: number; unclassified: number }; total: number }
export function playerArchetypeIndex(standings: MetaStanding[], resolve: ArchetypeResolver): (tournamentId: string, player: string) => string | null
export function validPairingRecord(pairings: MetaPairing[], archetypeOf: (tournamentId: string, player: string) => string | null, phase: PhaseFilter, phasesOf: (tournamentId: string) => TournamentPhase[] | null): PairingRecordResult
// exclusion precedence: bye → doubleLoss → unknownOutcome → unclassified; phase 'swiss' keeps SWISS phases, 'top_cut' the others; unknown phases kept only for 'all'
export interface MatchupCounts { wins: number; losses: number; ties: number; n: number }
export function matchupFromSide(obs: PairingObservation[], a: string, b: string): MatchupCounts   // a ≠ b; each non-mirror observation counts once for (a,b) from a's side
export interface MirrorStats { matchCount: number; playerObservations: number; wins: number; losses: number; playerTies: number; winRate: number | null }   // 6.3: D decided, T tied
export function mirrorStats(obs: PairingObservation[], archetypeId: string): MirrorStats
export type MetaAnalysis = 'tournamentList' | 'filters' | 'periodResolution' | 'metaShare' | 'playerCounts' | 'officialRecords' | 'placings' | 'conversion' | 'topCut' | 'matchupCells' | 'pairingRecords' | 'perRound' | 'decklists'
export const ANALYSES_BY_LEVEL: Record<DatasetGranularity, MetaAnalysis[]>   // spec 6.5 table
export function analysesFor(levels: DatasetGranularity[]): Set<MetaAnalysis>
export type Availability = 'available' | 'queued' | 'not_downloaded' | 'not_in_dataset' | 'not_provided'
export function availability(t: MetaTournament, analysis: MetaAnalysis, queued: SyncEndpoint[]): Availability
// available if analysesFor(t.granularity) has it; manual-import → not_in_dataset; play: decklists with hasDecklists false → not_provided; topCut with phases known and no top cut → not_provided; else needed endpoint (standings | pairings | details for topCut) queued → queued, else not_downloaded
export function dedupeLinked(ts: MetaTournament[], links: TournamentLink[]): MetaTournament[]
// confirmed links only, transitive; keeps the most granular record (rank individualPairings 5, standings 4, aggregateMatchupCounts 3, aggregateMetagameCounts 2, tournamentMetadata 1; max rank, then level count, then smaller id)
```
`ANALYSES_BY_LEVEL`: tournamentMetadata → tournamentList, filters, periodResolution · aggregateMetagameCounts → metaShare, playerCounts · aggregateMatchupCounts → matchupCells · standings → officialRecords, placings, conversion, topCut, metaShare · individualPairings → pairingRecords, matchupCells, perRound · decklists → decklists.

- [ ] **Step 1: Failing tests** (fixture standings/pairings mapped with the M1 mappers, identity resolver):
  - `meta share from the standings fixture`: totalEntries 10, classified 10, coverage 1; `talonflame-dusknoir` entries 2, share `{ numerator: 2, denominator: 10 }`, officialRecord `{ wins: 6, losses: 3, ties: 1 }`.
  - `zero data never yields a rate`: no standings → rows `[]`, `coverage === null`, `tournamentsWithData === 0`, `provisional === true`.
  - `aggregate-only import contributes entries but no official record` (`officialRecordEntries === 0`).
  - `unclassified standings lower coverage` (2 rows with `archetype: null` → coverage 0.8, share denominator 8).
  - `topCutSize`: fixture phases → null; `[SWISS 8, SINGLE_ELIMINATION 3]` → 8; top-8 placings counted in `topCut.entries`.
  - `valid pairing record from the fixture`: observations 3 (results L, W, T), exclusions `{ bye: 4, doubleLoss: 1, unknownOutcome: 0, unclassified: 10 }`, total 18.
  - `phase filter`: top-cut pairing excluded by `'swiss'`, kept by `'top_cut'`.
  - `matchup orientation and ties`: obs (A,B,W), (A,B,L), (B,A,W), (A,B,T) → (A,B) `{1,2,1,n 4}`, (B,A) `{2,1,1,n 4}`; rates sum to `1 - 0.25`.
  - `mirror contract`: D = 3, T = 1 → `{ matchCount: 4, playerObservations: 8, wins: 3, losses: 3, playerTies: 2, winRate: 0.375 }`.
  - `availability`: play without standings, standings job queued → `queued`; not queued → `not_downloaded`; `hasDecklists: false` → `not_provided`; import without `individualPairings` → `pairingRecords` `not_in_dataset`; aggregate import → `metaShare` available, `officialRecords` `not_in_dataset`.
  - `dedupeLinked`: confirmed play (standings + pairings) ↔ import (aggregate) keeps play; suggested link keeps both; chain A–B–C confirmed keeps one.
- [ ] **Step 2:** `yarn test src/meta/metaStats.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: meta share, official and pairing records, granularity rules`

---

### Task 8: Job handlers and progressive planner [after Tasks 3, 4, 5; P with Task 10]

**Files:** Create `src/meta/sync/planner.ts`, `src/meta/sync/handlers.ts`, tests `planner.test.ts`, `handlers.test.ts`.

**Interfaces:**
- Consumes: `LimitlessPlayProvider` + errors (Task 3), `enqueueJobs`, `JobSpec`, `BudgetStatus`, `etaMs` (Task 4), `syncArchetypes`, `recordExternalArchetypes` (Task 5), `tournamentStatus` (Task 2).
```ts
// planner.ts (pure)
export function planAutomatic(ts: MetaTournament[], existingJobIds: Set<string>, now: Date): JobSpec[]
// limitless-play only, date within AUTO_SCOPE.days, players ≥ AUTO_SCOPE.minPlayers; age ≤ 7 d & ≥128 → recent128; age ≤ 7 d & ≥64 → recent64; else window; endpoints standings, details, pairings minus ids present (any status)
export function planSelection(ts: MetaTournament[], reason: 'manual' | 'window'): JobSpec[]   // skips endpoints already held: standings if granularity has 'standings', pairings if 'individualPairings', details if phases !== null; manual-import tournaments skipped
export function planRefresh(t: MetaTournament): JobSpec[]   // manual, all three endpoints (used with force)
export function planRevalidation(ts: MetaTournament[], jobs: SyncJob[], now: Date): JobSpec[]   // play tournaments not 'completed' whose standings/pairings job fetchedAt < now - REVALIDATE_AFTER_MS → reason revalidate (enqueue with force)
export interface DownloadEstimate { tournaments: number; requests: number; etaMs: number }
export function downloadEstimate(specs: JobSpec[], budget: BudgetStatus, now: number): DownloadEstimate
// handlers.ts
export interface HandlerDeps { provider: LimitlessPlayProvider; now: () => Date; autoConsent: () => boolean }
export async function runJob(job: SyncJob, deps: HandlerDeps): Promise<void>   // exactly one provider request; stores; throws provider errors untouched
```
Handler behavior: **discovery** page → upsert summaries by id (merge: never overwrite `phases`, `hasDecklists`, `granularity`, `classification.setting`, `organizerName`; `granularity` ⊇ `tournamentMetadata`), update its `DiscoveryRun` (pages, seen, added), enqueue page + 1 (same runId, reason discovery) only when the page was full and its oldest date ≥ `windowFrom`, else set `reachedWindowStart` and `finishedAt`; when `autoConsent()` enqueue `planAutomatic`. **details** → `toTournamentDetails` fields onto the row. **standings** → one metaDb tx replacing the tournament's standings and decklists (decklists in their own table), granularity + `standings` (+ `decklists` when any row has one); then `syncArchetypes('limitless-play', …)` and `recordExternalArchetypes`. **pairings** → replace rows, granularity + `individualPairings`. A thrown error leaves stored rows untouched.

- [ ] **Step 1: Failing tests** (provider = `createLimitlessPlayProvider({ fetch: mockFetch })` serving fixtures; now `2026-11-29T12:00Z`):
  - planner: `bands` (3 d / 130 p → recent128; 3 d / 70 p → recent64; 20 d / 70 p → window; 20 d / 40 p, 40 d / 500 p, manual-import → none; each planned tournament → 3 specs); `skips existing job ids`; `planSelection skips held endpoints`; `planRevalidation` (live event with standings fetched 2 h ago → standings + pairings; completed → none); `downloadEstimate` (4 tournaments, nothing held → 12 requests, `etaMs` from Task 4).
  - handlers: `discovery upserts and dedupes ids repeated across pages`; `discovery keeps details fields of known tournaments` (pre-existing phases unchanged, players updated); `next page only when full and not past windowFrom` (limit 5 fixture page → page 2 enqueued when oldest ≥ windowFrom; with windowFrom after the oldest → none, run `reachedWindowStart === true`); `auto consent plans automatic jobs, no consent plans none`; `details set setting, phases, hasDecklists, organizerName`; `standings stored with decklists apart and archetypes synced` (10 standings, 10 decklists, granularity has `standings` and `decklists`, `db.archetypeMappings.count() === 8`); `re-downloaded standings replace previous rows` (a removed player disappears, no duplicates); `pairings stored with outcomes`; `invalid payload leaves stored data untouched` (throws `InvalidPayloadError`, previous 10 standings remain).
- [ ] **Step 2:** `yarn test src/meta/sync/planner.test.ts src/meta/sync/handlers.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: sync job handlers and progressive download planner`

---

### Task 9: Sync runner, Web Locks and app host [after Task 8]

**Files:** Create `src/meta/sync/runner.ts`, `src/meta/sync/useMetaSync.ts`, tests `runner.test.ts`, `useMetaSync.test.tsx`. Modify `src/App.tsx` (render `<MetaSyncHost />` once inside `BrowserRouter`; one import, one line).

**Interfaces:**
```ts
// runner.ts
export interface RunnerDeps extends HandlerDeps { owner: string; clock: () => number; random?: () => number }
export type RunOutcome = 'idle' | 'worked' | 'waiting' | 'paused' | 'failed'
export async function runOnce(deps: RunnerDeps): Promise<RunOutcome>
// leaseNext → none: idle; acquireRequest refused → releaseJob(retryAt): waiting
// runJob with renewLease every LEASE_MS / 3 (setInterval, cleared in finally); success → completeJob + recordSuccess: worked
// RateLimitedError → pauseProvider(clock() + BUDGET_WINDOW_MS) + releaseJob(job, pausedUntil): paused
// InvalidPayloadError or ProviderHttpError 4xx → failJob(retryable false); 5xx or ProviderNetworkError → failJob(retryable true): failed
export async function nextWakeAt(now: number): Promise<number>   // earliest of next pending nextAttemptAt, budget retry, now + 30 000
export async function startSyncLoop(deps: RunnerDeps & { signal: AbortSignal; sleep?: (ms: number) => Promise<void> }): Promise<void>
// when navigator.locks exists: request('lgs-meta-sync', { ifAvailable: true }); lock not granted → return immediately; without locks: run (leases keep it correct); loops runOnce until signal aborted
// useMetaSync.ts
export const AUTO_SYNC_KEY = 'lgs.meta.autoSync'
export function getAutoConsent(): boolean
export function setAutoConsent(v: boolean): void
export function MetaSyncHost(): null   // starts the loop while live count of pending/leased jobs > 0, aborts on unmount or when none remain; owner = crypto.randomUUID() per tab
export async function startDiscovery(windowDays: number, now: Date): Promise<boolean>   // creates a DiscoveryRun (id = new runId) and enqueues its page 1 (windowFrom = today - windowDays) unless a discovery job is pending or the last run finished < DISCOVERY_STALE_MS ago; true when enqueued
export async function requestDownload(specs: JobSpec[], opts?: { force?: boolean }): Promise<number>
export interface MetaSyncStatus { summary: QueueSummary; budget: BudgetStatus; etaMs: number; lastDiscovery: DiscoveryRun | null; running: boolean }
export function useMetaSyncStatus(): MetaSyncStatus | undefined   // live
```

- [ ] **Step 1: Failing tests** (mock fetch serving fixtures; `clock` injected):
  - `idle without jobs`; `success completes the job and records lastSuccessAt`.
  - `exhausted budget releases the job without an attempt` (outcome `waiting`, attempts 0).
  - `429 pauses the whole queue for the full window` (job A gets 429 → `paused`; job B at +1 s → `waiting`; at + 300 001 ms B → `worked`).
  - `5xx and network errors back off; 404 and invalid payload fail permanently while other tournaments continue`.
  - `two runners without Web Locks never fetch the same endpoint twice` (`Promise.all` of 6 `runOnce` across owners A and B over 3 jobs → each URL fetched once).
  - `lease renewed during a slow request` (`vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })`; fetch resolves after advancing 90 s; owner B's `leaseNext` in between returns null).
  - `a second loop does not run while the lock is held` (fake `navigator.locks` granting once; second `startSyncLoop` resolves without fetching); `loop stops on abort`.
  - hook: `MetaSyncHost idles without pending jobs and starts when one is enqueued` (`vi.stubGlobal('fetch', …)`); `startDiscovery enqueues once and respects DISCOVERY_STALE_MS`; `requestDownload of manual specs leases before automatic ones`; `useMetaSyncStatus reports pending requests, budget and ETA`.
- [ ] **Step 2:** `yarn test src/meta/sync/runner.test.ts src/meta/sync/useMetaSync.test.tsx` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS (including `App.test.tsx`).
- [ ] **Step 5: Commit** `feat: lease-safe sync runner with web locks and 429 pause`

---

### Task 10: Manual official import, tournament links, Labs stub [after Tasks 5, 7; P with Tasks 8, 9]

**Files:** Create `src/meta/officialImport/schema.ts`, `src/meta/officialImport/importer.ts`, `src/meta/links.ts`, `src/providers/limitlessLabs.ts`, `src/components/meta/OfficialImportDialog.tsx`, fixture `src/meta/__fixtures__/official-dataset.v1.json` (two fictional events, `player-NN`: "Sample Regional A" with tournamentMetadata + standings + individualPairings + decklists; "Sample Regional B" with tournamentMetadata + aggregateMetagameCounts + aggregateMatchupCounts), tests `importer.test.ts`, `links.test.ts`, `OfficialImportDialog.test.tsx`.

**Interfaces:**
```ts
// schema.ts
export interface ArchetypeRef { id?: string; name: string; icons?: string[] }
export interface OfficialTournamentV1 {
  externalId: string; name: string; date: string /* YYYY-MM-DD */; format: string; setting: 'in_person' | 'online'
  granularity: DatasetGranularity[]; players?: number; organizer?: string; country?: string; city?: string; phases?: TournamentPhase[]
  metagame?: { archetype: ArchetypeRef; entries: number }[]
  matchups?: { a: ArchetypeRef; b: ArchetypeRef; wins: number; losses: number; ties: number }[]
  standings?: { player: string; country?: string; placing: number | null; record: OfficialRecord; dropRound?: number; archetype: ArchetypeRef | null }[]
  pairings?: { round: number; phase: number; table?: number; player1: string; player2?: string; winner?: string | 0 | -1 }[]
  decklists?: { player: string; cards: DecklistEntry[] }[]
}
export interface OfficialDatasetV1 { kind: 'lgs-official-dataset'; version: 1; source: { name: string; url?: string }; tournaments: OfficialTournamentV1[] }
export const OfficialDatasetSchema: z.ZodType<OfficialDatasetV1>
// refinements: tournamentMetadata always declared; each declared level needs its non-empty section (aggregateMetagameCounts→metagame, aggregateMatchupCounts→matchups, standings→standings, individualPairings→pairings, decklists→decklists); a section without its level is rejected; counts are integers ≥ 0; externalIds unique; standings players unique per tournament
export class OfficialImportError extends Error {}
export function parseOfficialDataset(text: string): OfficialDatasetV1   // readable message: "Tournament 'Sample Regional B': section 'pairings' present but level 'individualPairings' not declared"
// importer.ts
export interface ImportDraft { dataset: OfficialDatasetV1; tournaments: { input: OfficialTournamentV1; id: string; alreadyImported: boolean; enables: MetaAnalysis[]; unavailable: MetaAnalysis[]; suggestedLinks: LinkSuggestion[] }[]; unresolvedArchetypes: string[] }
export async function draftOfficialImport(text: string): Promise<ImportDraft>   // reads only; writes nothing
export async function importOfficialDataset(dataset: OfficialDatasetV1, now: string, opts?: { replace?: boolean }): Promise<OfficialImport>
// one metaDb tx: OfficialImport (pinned, document verbatim) + tournaments (provider 'manual-import', id `manual-import:${slug(source.name)}:${externalId}`, classification { setting, official: 'yes', status: 'completed' }, granularity = declared, pinned true) + standings/pairings (outcome via the M1 rule)/decklists/aggregates
// already imported ids → OfficialImportError unless replace (old import deleted first in the same tx)
// then syncArchetypes('manual-import', refs as ExternalArchetype { externalId: ref.id ?? slugifyArchetypeName(ref.name) }) and stores suggested links (status 'suggested')
export async function deleteOfficialImport(importId: string): Promise<void>   // explicit user action; removes its tournaments and child rows and links
// links.ts
export interface LinkSuggestion { a: string; b: string; score: number; reasons: ('date' | 'name' | 'organizer' | 'city')[] }
export function suggestLinks(candidate: MetaTournament, others: MetaTournament[]): LinkSuggestion[]
// different provider, |date diff| ≤ 1 day, name token Jaccard ≥ 0.5 (lowercase, [a-z0-9]+ tokens); score = 0.5 + 0.4 × jaccard + 0.1 if organizer or city equal
export async function setLinkStatus(a: string, b: string, status: TournamentLink['status'], now: string): Promise<TournamentLink>   // id sorted; a rejected link is never re-suggested
export function useTournamentLinks(tournamentId: string): TournamentLink[] | undefined
// limitlessLabs.ts
export const limitlessLabsProvider: CompetitiveDataProvider   // id 'limitless-labs', status() 'not_configured', every capability false
// OfficialImportDialog.tsx
export function OfficialImportDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }): JSX.Element
```
Dialog: paste area + file input → "Review" shows per tournament the declared levels, "Enables: …" and "Not available for this dataset: …", already-imported warning with "Replace previous import", unresolved archetype names ("stay unclassified until mapped"), suggested links (confirmed later in Detail). Nothing is written until "Import". Full-screen sheet on mobile.

- [ ] **Step 1: Failing tests:**
  - `fixture parses`; `undeclared section rejected with a readable message`; `declared level without data rejected`; `missing tournamentMetadata rejected`; `fractional or negative counts rejected`; `invalid JSON → OfficialImportError`.
  - `draft writes nothing` (all metaDb counts unchanged); `draft lists enables and unavailable per tournament` (Regional B: enables `metaShare`, `playerCounts`, `matchupCells`; unavailable includes `officialRecords`, `pairingRecords`).
  - `import stores pinned official tournaments` (2 tournaments, `official 'yes'`, `pinned true`, Regional A pairings outcomes mapped, decklists stored); `archetypes resolved by id or exact name, others stay unmapped`; `re-import without replace throws; with replace leaves one copy`; `delete removes only that import`; `clearProviderCache('limitless-play') leaves imports intact`.
  - links: `same day, same name, other provider → suggested`; `3 days apart → none`; `same provider → none`; `rejected link not re-suggested`; `confirm sets status confirmed`.
  - `Labs stub is not_configured with no capabilities`.
  - dialog (mobile viewport): `invalid JSON shows the error and imports nothing`; `review then import shows a success toast and rows exist`.
- [ ] **Step 2:** `yarn test src/meta/officialImport src/meta/links.test.ts src/components/meta` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: manual official dataset import with granularity levels and tournament links`

---

### Task 11: Meta navigation, Overview, filters UI and coverage [after Tasks 6, 7, 9, 10 + bento merged]

**Files:** Create `src/meta/hooks.ts`, `src/pages/meta/MetaOverview.tsx`, `src/components/meta/FilterSheet.tsx`, `FilterBar.tsx`, `CoveragePanel.tsx`, `DownloadPrompt.tsx`, `PeriodsSheet.tsx`, `ArchetypeShareList.tsx`; tests `src/pages/meta/MetaOverview.test.tsx`, `src/components/meta/CoveragePanel.test.tsx`, `src/components/meta/PeriodsSheet.test.tsx`. Modify `src/App.tsx` (route `/meta`), `src/components/MobileNav.tsx` (`MORE` gains `{ label: 'Meta', to: '/meta', activeFor: ['/meta'] }` right after `Sessions`), `src/components/DesktopLayout.tsx` (`NAV_ITEMS` gains `Meta` after "Testing Lab" if present, else after "Stats"; `activeFor: ['/meta']`, inline globe icon), `src/components/MobileNav.test.tsx`.

**Interfaces:**
```ts
// hooks.ts
export function useMetaTournaments(): MetaTournament[] | undefined
export interface FilteredMeta { filters: MetaFilters; window: { from: string; to: string }; result: FilterResult; deduped: MetaTournament[]; share: MetaShareResult; missingSpecs: JobSpec[] /* planSelection(matching ∪ awaitingDetails, 'window') */; currentPeriod: CompetitivePeriod | null }
export function useFilteredMeta(filters: MetaFilters): FilteredMeta | undefined   // dedupeLinked over matching; standings/aggregates queried by tournamentId anyOf
// DownloadPrompt.tsx
export function DownloadPrompt(props: { specs: JobSpec[]; title: string; onConfirm: () => void; onCancel?: () => void }): JSX.Element   // shows "N tournaments · M requests · ETA" via downloadEstimate; never enqueues by itself
```
Overview (mobile bento, primary first): 2×2 **Top archetypes** (`ArchetypeShareList`, top 6: sprite, name, share `formatPct` with "x of y entries"; "All archetypes" opens the full stacked list) · 2×1 **Coverage** "Based on X of Y matching tournaments · N pending" → `CoveragePanel` sheet · `StatTile` Tournaments / Entries (sub "classified Z%") · 2×1 **Sync** ("Downloading · M requests left · ~ETA" / "Paused by the rate limit until HH:MM" / "Up to date · last success HH:MM") · 1×1 tiles Filters (→ `FilterSheet`), Tournaments (→ `/meta/tournaments`), Import official data (→ `OfficialImportDialog`), Periods (→ `PeriodsSheet`). First visit (no `AUTO_SYNC_KEY`): 2×1 consent tile "Download the default meta? Play, last 30 days, ≥64 players" with `DownloadPrompt` over `planAutomatic`; Start → `setAutoConsent(true)` + `requestDownload`. Every visit calls `startDiscovery(windowDays)`. When `missingSpecs` exceed what auto consent covers (filters beyond `AUTO_SCOPE`), a `DownloadPrompt` tile "N matching tournaments not downloaded" asks; nothing is enqueued without its confirm. `source: 'official'` with no official tournaments → 2×2 "Source not configured" ("Limitless Labs has no public API. Import an official dataset.") with the import action. Desktop: header + `FilterBar` inline + the same figures as cards and an archetype table. Filter sheet: source (Play / Official / All), date presets (7 / 30 / 90 days, Current season, Custom with from/to), period (Current / Any / list), setting chips (Online / In person / Unknown), min players chips 32 / 64 / 128 / 256 / Custom, BO1 / BO3, phase (All / Swiss / Top cut), status chips, organizer, country, Reset. `CoveragePanel`: discovered, matching filters, awaiting details, standings / details / pairings downloaded, decklists available, pending requests, rate limit (used / 40 per 5 min, paused until), ETA, last success, discovery reached window start or "incomplete", failed jobs with Retry, Pause / Resume downloads, "Clear downloaded data" (confirm; `clearProviderCache('limitless-play')`, says imported datasets are kept). `PeriodsSheet`: periods with Verified / Unverified badge, current marked, add / edit form (`savePeriod`).

- [ ] **Step 1: Failing tests** (mobile viewport unless stated; metaDb seeded with fixture-based tournaments at 70 players):
  - `top archetypes show share with denominators` ("20%" and "2 of 10 entries").
  - `n = 0 shows No data, never 0%`.
  - `coverage tile says Based on 1 of 2 matching tournaments · 1 pending`.
  - `first visit asks before the default download` (prompt shows tournaments, requests, ETA; `syncJobs` has only discovery jobs; Start → localStorage `lgs.meta.autoSync === 'true'` and standings/details/pairings jobs exist).
  - `widening filters asks before downloading; narrowing deletes nothing` (set `min=32` and `date=90d` → prompt with counts, no new non-discovery job until Download; back to defaults → metaDb tournament/standing counts unchanged).
  - `official without imports shows Source not configured with an import action`.
  - `filter sheet writes URL params` (choose 128 → `?min=128`; Custom min 200; Current season sets `date=season`; Custom date with from/to).
  - `rate-limit pause is shown with its resume time`.
  - `coverage panel lists every figure, retries failed jobs, pauses and resumes`; `clear downloaded data keeps imported datasets`.
  - `periods sheet shows verification badges and saves a user period`.
  - `desktop renders the same figures` (`matches: true`).
  - nav: `More sheet lists Meta`; `desktop sidebar marks Meta active on /meta/tournaments/x`.
- [ ] **Step 2:** `yarn test src/pages/meta src/components/meta src/components/MobileNav.test.tsx` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: meta overview with filters, coverage and navigation`

---

### Task 12: Tournament Explorer and Tournament Detail [after Task 11]

**Files:** Create `src/pages/meta/TournamentExplorer.tsx`, `src/pages/meta/TournamentDetail.tsx`, tests beside them. Modify `src/App.tsx` (routes `/meta/tournaments`, `/meta/tournaments/:id`), `src/meta/hooks.ts` (add `useTournamentDetail`).

**Interfaces:**
```ts
export interface TournamentDetailData { tournament: MetaTournament; standings: MetaStanding[]; decklists: MetaDecklist[]; pairings: MetaPairing[]; aggregates: MetaAggregateMeta[]; matchups: MetaAggregateMatchup[]; jobs: SyncJob[]; links: TournamentLink[]; period: PeriodResolution; linkedTournaments: MetaTournament[] }
export function useTournamentDetail(id: string): TournamentDetailData | null | undefined   // null = not found
export function tournamentHref(id: string): string   // `/meta/tournaments/${encodeURIComponent(id)}`
```
Explorer: tournaments from `useFilteredMeta` (matching, then an "Awaiting details" group); mobile stacked tiles (name, date, players, setting, status, badges Standings / Details / Pairings: held / queued / missing, checkbox), desktop table with the same columns. Multi-select → bar "Download N selected" → `DownloadPrompt` over `planSelection(selected, 'manual')` → `requestDownload`. Each row links to its detail and to its source (`provenance.sourceUrl`, `target="_blank" rel="noopener noreferrer"`; imports use the dataset url when present). Detail header: name, date, players, organizer, setting, official, status (read-time), period line ("Standard (H, I, J) · inferred" + Change / Clear override via `setPeriodOverride`), source link, link suggestions (Confirm / Not the same) and confirmed links ("Also in: …"). Tabs: Standings (placing, player, archetype sprite, "Official record W-L-T") · Metagame (entries, share with denominator, official record, top-cut entries; "Change mapping" → archetype picker → `setUserMapping`; aggregate-only imports show entries and matchup counts as "Aggregate counts from the dataset") · Pairings (grouped by round; bye, double loss and unknown outcome labeled; exclusion counts from `validPairingRecord`) · Decklists (players with a list, expand to cards) · Top cut (only when `topCutSize(phases) !== null`). Each tab consults `availability`: `not_downloaded` → "Not downloaded yet" + Download (manual); `queued` → "Queued"; `not_in_dataset` → "Not available for this dataset"; `not_provided` → "Not provided by this source". "Refresh" on a completed play tournament → `requestDownload(planRefresh(t), { force: true })` (completed events refresh only on request). Mobile tables are stacked tiles; desktop tables.

- [ ] **Step 1: Failing tests:**
  - Explorer: `stacked tiles on mobile, table on desktop`; `awaiting-details group listed`; `download badges reflect held / queued / missing`; `multi-select shows requests and ETA, then enqueues manual jobs` (priority 0 rows exist only after confirm); `source link targets the provider page in a new tab` (`href === 'https://play.limitlesstcg.com/tournament/6b09cc81ada8eea1c94d4083'`).
  - Detail: `decodes ids containing ':'`; `unknown id shows Tournament not found`; `standings labeled Official record`; `metagame shares with denominators and change mapping writes a user mapping`; `pairings grouped by round with bye and double loss labeled and exclusions counted` (4 byes, 1 double loss); `decklists false → Not provided by this source`; `top cut tab only with a top-cut phase`; `standings not downloaded → Download enqueues manual standings`; `queued shows Queued`; `import without pairings level → Not available for this dataset`; `period override set and cleared`; `link suggestion confirmed shows Also in`; `refresh of a completed tournament enqueues forced manual jobs`.
- [ ] **Step 2:** `yarn test src/pages/meta` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `yarn test` → PASS.
- [ ] **Step 5: Commit** `feat: tournament explorer and tournament detail`

---

### Task 13: Backup v4, docs, version, verification [after Task 12 and M2 merged]

**Files:** Modify `src/utils/exportBundle.ts` (`BUNDLE_VERSION = 4`; top-level `archetypeMappings`, `competitivePeriods`, `tournamentPeriodOverrides`; `officialImports?: OfficialImport['document'][]` only when `includeOfficialImports`), `src/db/restore.ts` (merge the three tables; mappings use a combine that keeps a local `mappedBy: 'user'` row over a backup `auto` row; after the personal transaction, re-import absent official datasets via `importOfficialDataset`), `src/pages/ExportCsv.tsx` (checkbox "Include imported official datasets (N)" shown only when N > 0), tests `src/utils/exportBundle.test.ts`, `src/db/restore.test.ts`. Docs: `LIMITLESS_INTEGRATION.md` (provider, queue, budget, priorities, completion rule, official dataset format with an example), `DATA_MODEL.md` (`lgs-meta` tables, v6 tables, bundle v4), `ENVIRONMENT.md` (no new variable; direct browser fetch; proxy only for the keyed `/decks` sync), `PLAN.md` (M3 status), `src/constants/version.ts` + `package.json` → `v1.7.0` / `1.7.0`, `.claude/daily-update.md`.

**Interfaces:**
- Consumes: `importOfficialDataset`, `OfficialDatasetSchema` (Task 10), personal v6 tables (Task 2).
- `BundleInput` gains `archetypeMappings`, `competitivePeriods`, `tournamentPeriodOverrides`, `officialImports?: unknown[]`; `RestorePayload` gains the same (defaults `[]`).

- [ ] **Step 1: Failing tests:** `bundle v4 includes the personal meta tables`; `official imports only when included`; `lgs-meta provider cache never in the bundle` (no tournaments/standings/pairings keys); `v1, v2 and v3 bundles restore with meta tables untouched`; `restore keeps a local user mapping over a backup auto mapping`; `restore re-imports absent official datasets and skips present ones`; `Export page shows the official datasets checkbox only when some exist`.
- [ ] **Step 2 to 4:** run → FAIL, implement, `yarn test` → PASS.
- [ ] **Step 5: Verify** `yarn test && yarn lint && yarn build` → all pass, no new lint warnings.
- [ ] **Step 6: Chrome check, mobile 390 px first, then desktop:** open `/meta` (discovery runs; consent prompt with counts and ETA; Start); watch Sync tile and Coverage progress; widen to 90 days / ≥32 and confirm the prompt appears and nothing starts until accepted; Explorer multi-select download pre-empts automatic work; Detail tabs including "Not provided by this source"; change a mapping; override a period; import `src/meta/__fixtures__/official-dataset.v1.json`, check Official source views and "Not available for this dataset"; reload mid-download and confirm the budget and queue resume (no reset); export with and without official datasets and restore.
- [ ] **Step 7:** daily log in plain language (what Mario can now do).
- [ ] **Step 8: Commit** `docs: M3 meta intelligence data model, bundle v4 and v1.7.0`

---

## Self-review notes

- Spec coverage: `lgs-meta` (T2) · provider + Zod (T3) · queue, leases, budget, 429, backoff, Web Locks, priorities, no background sync (T4, T8, T9) · coverage UI fields (T11) · archetype sync 6.4 (T5) · periods + overrides 6.7 (T6, T11, T12) · filters in localStorage + URL (T6, T11) · Overview / Explorer / Detail (T11, T12) · manual official import with levels, links, Labs stub (T10, T12) · 6.3 records, mirrors, coverage (T7) · revalidation and completed-on-request (T8, T12) · discovery overlap + dedupe + "N pages ≠ complete" (T8, T11) · M3 discovery unknowns (T1) · backup and pinned imports (T2, T13).
- Endpoint payload status is folded into `syncJobs` (status, fetchedAt, lastError) rather than a separate table; `tournamentLinks` live in `lgs-meta` next to the records they join.
