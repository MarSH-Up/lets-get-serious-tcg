# Limitless Play integration notes

Discovery findings from live probes on 2026-11-28 and 2026-11-29. M1 shipped the contract (`src/providers/types.ts`), the Zod schemas and mappers (`src/providers/limitlessPlay.schemas.ts`) and anonymized fixtures. M3 (v1.7.0) adds the network client, the persistent sync queue and the manual official import: see **M3 runtime** at the end. Architecture context: spec sections 4, 6.3, 6.5 and 6.6.

## Endpoints

Base URL: `https://play.limitlesstcg.com/api`. Public without an access key:

| Endpoint | Returns |
|---|---|
| `GET /games` | Supported games |
| `GET /tournaments` | Tournament list (`limit`, page parameters; `limit=500` works) |
| `GET /tournaments/{id}/details` | Organizer, platform, phases, flags |
| `GET /tournaments/{id}/standings` | Per-player standings with deck and decklist |
| `GET /tournaments/{id}/pairings` | Per-round pairings |

`GET /games/PTCG/decks` requires the `X-Access-Key` header and is out of scope for the keyless provider.

## Fields

- **Tournament list item:** `id`, `game`, `name`, `date`, `format`, `players`, `organizerId`.
- **Details:** the list fields plus `organizer {id, name}`, `platform`, `isOnline`, `isPublic`, `decklists`, `multideck`, `phases[{phase, type, rounds, mode}]`. `mode` is `BO1` or `BO3`. `format` has only been observed as `"STANDARD"`.
- **Standings row:** `player` (username), `name` (display name), `country` (nullable), `placing` (`null` while the event runs), `record {wins, losses, ties}`, `drop` (nullable round number), `deck {id, name, icons[]}`, `decklist {pokemon[], trainer[], energy[]}` with `{count, set, number, name}` cards.
- **Pairing row:** `round`, `phase`, `table` (nullable), `player1`, `player2` (absent on some rows), `winner`, `games`. `winner` is a username, `0` for a tie, or `-1` for a double loss.

## Volumes (Standard, observed 2026-11-28)

| Window | Tournaments | 64+ players | 128+ players |
|---|---|---|---|
| 7 days | 88 | 29 | 10 |
| 30 days | 387 | 111 | 42 |
| 90 days | 1,204 | 379 | 158 |

A single 52 player event returned 52 standings rows and 115 pairing rows. Standings payloads are large because every row carries a full decklist (about 96 KB for 52 players).

## Pagination

`limit=500` works. One duplicate id was seen across pages because the list shifts while paging, so de-duplicate by `id` when merging pages.

## Rate limit

50 requests per 5 minutes, advertised in response headers:

```
ratelimit: "50-in-5min"; r=<remaining>; t=<seconds until reset>
ratelimit-policy: "50-in-5min"; q=50; w=300; pk=:<partition>:
```

A 429 status is the enforcement signal. The budget must be planned across a 90 day backfill (about 1,200 tournaments, each needing standings and pairings) rather than discovered by hitting the limit.

## CORS finding

Responses carry `access-control-allow-origin: *` but no `Access-Control-Expose-Headers` (checked with curl on 2026-11-29). Consequences for cross-origin browser JavaScript:

- `ratelimit`, `ratelimit-policy` and `Retry-After` are not CORS-safelisted, so they cannot be read.
- The response status (including 429) and body remain readable.
- The client therefore needs its own request budget (a local counter and timestamps) instead of trusting the headers.
- Through the same-origin Vercel rewrite the headers would be readable, but the budget would then be partitioned by Vercel egress IPs and shared across users. The dev proxy `/api/limitless` in `vite.config.ts` behaves like that rewrite and does not reproduce the browser CORS situation.

## Normalization decisions made in M1

- Provider output is normalized and Zod-validated; an invalid payload fails only that endpoint.
- Pairing outcome mapping: `winner` equal to `player1` or `player2` gives a win for that side; `0` gives `tie`; `-1` with two players gives `doubleLoss`; a row without `player2` gives `bye` whatever `winner` says; anything else (unknown string, missing, other numbers) gives `unknown`.
- Only `player1Win`, `player2Win` and `tie` belong to the valid competitive pairing record. `doubleLoss`, `bye` and `unknown` are excluded from matchup statistics and counted separately.
- Standings `record` stays the official tournament record and is never merged with the valid pairing record.
- Classification axes are independent. The tournament list does not carry setting, official or status, so the list mapper emits `unknown` for all three. Details expose `isOnline`; a completion signal has not been found.
- Everything observed on the public API is community or online play. Official events (Regionals, International Championships, Worlds) are on Limitless Labs, which has no documented public API.

## Unknowns to settle in M3 discovery

1. **Partition semantics.** What `pk=:<partition>:` partitions on (client IP, key, user agent, global) and whether the 50 request budget is shared between users behind the same egress.
2. **Completion signal.** How to tell a finished tournament from a live one. `placing` is `null` while running, but in the capture of a 52 player, 6 round event 31 rows had `placing: null`, so a null placing alone cannot tell a live event from a finished one with partial placings.
3. **Web Locks on target mobile browsers.** Cross-tab coordination of the request budget depends on the Web Locks API; support and behavior on the target iOS and Android browsers and installed PWAs must be verified.
4. **Limitless Labs access paths.** Whether any legitimate, documented way exists to obtain official event data; until then `limitless-labs` is a `not_configured` stub and official views say "Source not configured".
5. **Browser-side confirmation of header exposure.** Re-check from real browser JavaScript (not curl) that the rate limit headers are unreadable cross-origin, and whether they differ on 429 responses.

## M3 discovery results (2026-11-29)

Status: scripted part done, browser part pending browser confirmation. No runtime constant has been changed on unconfirmed data. The constants in the planned `src/meta/limits.ts` stay at the plan defaults (`REQUEST_BUDGET = 40`, `BUDGET_WINDOW_MS = 300_000`, `COMPLETED_AFTER_HOURS = 24`).

### Scripted check (Node, `node scripts/limitless-probe.mjs`)

The script sends `Origin: http://localhost:5173` and `Accept`, spaces requests by 1 s, caps itself at 25 requests (flags `--tournaments N`, `--max-requests N`) and prints counts only. The run below used a reduced sample (`--tournaments 3 --max-requests 10`, 9 requests). The full run (`node scripts/limitless-probe.mjs`, up to 19 requests) is still recommended once from the product owner's network to widen the age sample.

| Check | Result |
|---|---|
| Status | 200 |
| `access-control-allow-origin` | `*` (the only `access-control-*` header) |
| `access-control-expose-headers` | absent, as expected |
| `ratelimit` / `ratelimit-policy` | present (`"50-in-5min"; r=49; t=300`); `retry-after` absent on 200 |
| `limit=5` honored | yes, 5 items on page 1 and on page 2 |
| `page` honored | yes, page 1 and page 2 ids are disjoint |
| `limit=100` | 100 items; the oldest was about 217 h old, so one list call spans more than 7 days of Standard events |

Completion sample (counts only, no names; all three events were Standard):

| Age (h) | Players | Null placings | Null placings that also dropped | Phases | Online |
|---|---|---|---|---|---|
| 9.9 | 10 | 0 | 0 | SWISS:4, SINGLE_ELIMINATION:2 | no |
| 11.9 | 52 | 31 | 31 | SWISS:6 | yes |
| 72.9 | 101 | 0 | 0 | SWISS:5 | yes |

Observations:

- The 11.9 h old, 52 player event is the same shape as the earlier capture: 31 null placings, and every one of those rows has a `drop` round. In this sample, null placing is explained by a drop, so "all non-dropped players have a placing" is a candidate completion signal that is stronger than a bare null count. One sample is not enough to adopt it.
- The 9.9 h event (Swiss plus single elimination, every placing set) looks finished, yet the 24 h rule would classify it as live. The 73 h event is also finished and is fine under the rule. So the sample is evidence that the 24 h cutoff may be conservative, not support for it. The error is in the safe direction (a finished event is revalidated or treated as provisional a little longer). The full script run should settle whether to lower `COMPLETED_AFTER_HOURS`.
- Rule kept for now, pending the full run: `completed` when `now - date >= COMPLETED_AFTER_HOURS` (24). The date is the event start, so the age check is conservative for multi-day events.
- Not tested: an event that is still running. The sample contained none, and the age cutoff was not stressed below 9.9 h.

### Browser check (pending browser confirmation)

Run `yarn dev`, open `http://localhost:5173` (or the deployed origin) in Chrome, and paste this in the DevTools console. It makes one request. Do not provoke a 429.

```js
const r = await fetch('https://play.limitlesstcg.com/api/tournaments?game=PTCG&format=STANDARD&limit=1', { headers: { Accept: 'application/json' } })
console.log(r.status, [...r.headers.keys()], r.headers.get('ratelimit'), r.headers.get('retry-after'))
console.log('locks' in navigator, typeof navigator.locks?.request)
```

Expected: status 200, header list contains only CORS-safelisted names, `ratelimit` and `retry-after` are `null`, `locks` is `true` and `function`. For iOS Safari and Android Chrome, run only the second `console.log` line through `yarn dev --host` (Web Inspector or remote debugging), and again in the installed PWA if there is one. A device that cannot be reached is recorded as "not verified (leases cover it)".

| Item | Expected | Result |
|---|---|---|
| Header list in desktop Chrome (cross-origin) | safelisted only | pending browser confirmation |
| `ratelimit` / `retry-after` readable | `null` / `null` | pending browser confirmation |
| Web Locks, desktop Chrome | `true`, `function` | pending browser confirmation |
| Web Locks, iOS Safari | `true`, `function` | pending browser confirmation |
| Web Locks, Android Chrome | `true`, `function` | pending browser confirmation |
| Web Locks, installed PWA | `true`, `function` | pending browser confirmation |

What would change after confirmation:

- If any header such as `ratelimit` turns out readable, the client could read the remaining budget, but the local budget stays as the primary control; no constant changes, only a note.
- If Web Locks is missing on a target browser, the runner relies on the persisted lease alone there; record the browser in the table. No constant changes.
- `REQUEST_BUDGET`, `BUDGET_WINDOW_MS` and `DISCOVERY_QUERY` change only if the browser shows a different limit or the query parameters behave differently. Expected: they do not change.
- `COMPLETED_AFTER_HOURS` changes only if the full script run shows finished events younger than 24 h that the rule would wrongly treat as live (it would then be reduced) or live events older than 24 h (not expected).

### Partition note

`pk=:<partition>:` cannot be determined from one client. A single machine only ever sees its own partition value, and the sample cannot tell IP, key, user agent or global partitioning apart. The client therefore assumes the budget may be shared, uses a margin (40 of 50 per window) and pauses the whole queue for a full window on any 429.

### Labs and rotation periods (pending, requires a human read of the sites)

| Item | Expected | Result |
|---|---|---|
| labs.limitlesstcg.com documented public API or terms allowing access | none; `limitless-labs` stays a `not_configured` stub | pending browser confirmation |
| Official Play! Pokemon rotation announcement for the Task 6 seed dates | dates match the seed | pending browser confirmation; seed periods are not set to `verification: 'verified'` until then |

### Unknowns status

1. Partition semantics: not determinable from one client (see Partition note); handled by the margin and the 429 pause.
2. Completion signal: age rule kept; "null placings all belong to dropped players" noted as a candidate.
3. Web Locks on mobile browsers: pending browser confirmation.
4. Limitless Labs access: pending browser confirmation.
5. Browser-side header exposure: curl and Node agree (no `access-control-expose-headers`); the browser result is pending browser confirmation.

## M3 runtime (v1.7.0)

What the app does now. Constants live in `src/meta/limits.ts`; storage in `lgs-meta` (see `DATA_MODEL.md`).

### Provider

`src/providers/limitlessPlay.ts` calls `https://play.limitlesstcg.com/api` directly from the browser with `fetch` and only an `Accept` header, which keeps every request a CORS simple request. It never goes through the Vercel rewrite or the dev proxy (those stay for the keyed `/decks` archetype sync in `src/services/limitless.ts`). Every payload is Zod-validated; an invalid one fails only that endpoint (`InvalidPayloadError`). A 429 raises `RateLimitedError`, any other non-2xx `ProviderHttpError`. Discovery lists `game=PTCG&format=STANDARD` with `limit=500` and pages back to the window start, de-duplicating by id.

`limitless-labs` is a `not_configured` stub: official views say "Source not configured", never an empty dashboard. Official data enters only through the manual import below.

### Queue

`syncJobs` is a persistent queue in which **one job is one HTTP request** (`discovery` page, `details`, `standings` or `pairings` of one tournament). A runner leases a job (`LEASE_MS` = 60 s, renewed every 20 s while it runs, abandoned after 120 s as a retryable failure); every state change checks the lease owner inside one transaction, so a runner whose lease expired can never overwrite the new owner's work. Web Locks (`lgs-meta-sync`) only keeps one loop per browser profile; without Web Locks the leases alone keep concurrent tabs correct. Each endpoint stores independently: a pairings failure never hides standings.

- Errors: 4xx and invalid payloads fail at once; 5xx, network errors and timeouts retry with jittered exponential backoff (5 s base, 5 min cap) up to 5 attempts.
- Pause: a persisted queue-wide flag. While it is set nothing is leased.
- No background sync: the loop runs only while the app is open and the queue has runnable work.
- Reloads resume: jobs, leases and the budget are stored, so a reload mid-download continues where it was and never resets the budget.

### Budget

Rate limit headers cannot be read cross-origin (see CORS finding), so the client counts its own requests: `REQUEST_BUDGET` = 40 requests per rolling `BUDGET_WINDOW_MS` = 5 min (a margin under the advertised 50), at least `MIN_REQUEST_SPACING_MS` = 1 s apart. Timestamps are stored in `rateBudget` and updated in one transaction, so tabs share one budget and reloads or cache clears never reset it. Any 429 pauses the provider for a full window and puts the job back. Download prompts show the tournaments, requests and the ETA under the current budget.

### Priorities

Lower runs first. Bands: `manual` 0 (a selection in the Explorer, or a refresh, pre-empts all automatic work), `discovery` 100, `recent128` 200 (last 7 days, 128+ players), `recent64` 300 (last 7 days, 64+ players), `window` 400 (the rest of the 30 day automatic scope, or a widened window the user accepted), `revalidate` 500. Within a tournament: standings, then details, then pairings. A job enqueued again keeps the better priority.

Automatic scope: Limitless Play, last 30 days, 64+ players, and only after the user answered the consent prompt on `/meta` with Start. Widening the window (for example 90 days or 32+ players) shows a prompt with the counts and ETA and starts nothing until accepted. A failed or cancelled job is never revived automatically; it needs a manual retry.

### Completion rule

A Limitless Play tournament reads as `completed` when its start date is at least `COMPLETED_AFTER_HOURS` (24 h) old, `live` when younger, `unknown` when in the future (see M3 discovery results for why the rule is kept). Live or not-yet-completed tournaments are revalidated: a standings or pairings endpoint whose job is done and was fetched more than `REVALIDATE_AFTER_MS` (1 h) ago is planned again, forced, in the `revalidate` band (after all other automatic work). Once a tournament reads as completed, an endpoint last fetched before the completion moment (start + 24 h) is downloaded one final time; after that a finished tournament is not revalidated unless refreshed by hand. The app host (`MetaSyncHost`) looks for due revalidations when the app opens and every `REVALIDATE_CHECK_MS` (5 min) while it stays open, never while downloads are paused, and only for endpoints already downloaded (never a new download). The tournament detail offers Refresh for live and completed Limitless Play tournaments, and its Metagame tab reads "Provisional" while the tournament is live. "N pages downloaded" never means the window is complete: discovery reports complete only once a page reaches the window start.

### Official dataset format

Manual imports (Import official dataset on `/meta`) take a JSON file in format `lgs-official-dataset`, version 1 (`src/meta/officialImport/schema.ts`). Each tournament declares its data levels in `granularity`; every declared level must carry its section and every section must be backed by its level, so views never compute an analysis from data the dataset does not claim to hold. Views without the needed level say "Not available for this dataset".

| Level | Section |
|---|---|
| `tournamentMetadata` | the tournament fields themselves (always required) |
| `aggregateMetagameCounts` | `metagame[]`: `{ archetype, entries }` |
| `aggregateMatchupCounts` | `matchups[]`: `{ a, b, wins, losses, ties }` |
| `standings` | `standings[]`: `{ player, country?, placing, record, dropRound?, archetype }` |
| `individualPairings` | `pairings[]`: `{ round, phase, table?, player1, player2?, winner? }` |
| `decklists` | `decklists[]`: `{ player, cards[] }` |

An archetype is `{ id?, name, icons? }`: it resolves by id, then by exact name; anything else stays unclassified until mapped. Imports are idempotent by tournament identity (`manual-import:<source>:<externalId>`): importing the same tournaments again asks for "Replace previous import". Imports are pinned (cache cleanup never deletes them), removed only by an explicit delete (Delete import, listed under Imported datasets in the import sheet, with a confirm step), and can be included in the full export. Example (aggregate-only tournament; the full sample with standings, pairings and decklists is `src/meta/__fixtures__/official-dataset.v1.json`):

```json
{
  "kind": "lgs-official-dataset",
  "version": 1,
  "source": { "name": "Sample Official Results", "url": "https://example.org/sample-results" },
  "tournaments": [
    {
      "externalId": "sample-regional-b",
      "name": "Sample Regional B",
      "date": "2026-11-22",
      "format": "STANDARD",
      "setting": "in_person",
      "granularity": ["tournamentMetadata", "aggregateMetagameCounts", "aggregateMatchupCounts"],
      "players": 120,
      "metagame": [
        { "archetype": { "id": "dragapult-ex", "name": "Dragapult ex" }, "entries": 30 },
        { "archetype": { "name": "Raging Bolt ex" }, "entries": 15 }
      ],
      "matchups": [
        { "a": { "id": "dragapult-ex", "name": "Dragapult ex" }, "b": { "name": "Raging Bolt ex" }, "wins": 10, "losses": 8, "ties": 2 }
      ]
    }
  ]
}
```

## M4: how the downloaded data feeds the matchup matrix (v1.8.0)

M4 adds no request: the matrix, trends, archetype page, benchmark and snapshots read only what M3 already stored in `lgs-meta`, and never enqueue a download. Missing data shows as coverage ("Based on X of Y matching tournaments") with links to `/meta` and `/meta/tournaments`, where the download prompts live. The request budget stays 40 per 5 minutes.

- **Limitless Play pairings** (`pairings` endpoint, `individualPairings`) are the main source. Each pairing is turned into one match between the two players' archetypes, read from their standings and resolved through the archetype mappings. It counts in the "Valid pairing record" only with two players, both archetypes classified and a known outcome. Byes, double losses, unknown outcomes, unclassified players, other-phase rounds and multideck events are excluded and counted (`validPairingRecord`, `src/meta/metaStats.ts`). Tournaments whose details are not downloaded yet (multideck unknown) are kept.
- **Official aggregate matchup counts** (`aggregateMatchupCounts` in an imported `lgs-official-dataset`) feed the matrix only for a tournament that has no individual pairings. Each row `{ a, b, wins, losses, ties }` adds wins, losses and ties from a's side and the flip to (b, a). When a dataset carries both orientations of a pair, only one counts (the other is a duplicate). Mirror rows and rows with an archetype that does not resolve are excluded and counted, since the dataset's mirror semantics are unknown. Aggregate rows have no phase, so with a Swiss or Top cut filter they are left out and counted as "without phase".
- **Standings** keep feeding the meta share and the official tournament record ("Official record"). That record is never merged with the valid pairing record and never appears in a matrix cell.
- A tournament reads as provisional while it is live (the M3 completion rule), and so do the matrix figures that include it.

The full matrix definitions (orientation, ties, mirrors, coverage) are in `DATA_MODEL.md`, section Connected testing (M4).
