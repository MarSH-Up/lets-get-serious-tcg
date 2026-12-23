# Sync verification protocol (Dexie Cloud)

Scripted manual check that M1's data changes behave correctly with real multi-device sync. Unit and integration tests cover the logic on fake-indexeddb; this protocol covers what they cannot: two real clients and a real Dexie Cloud server. Expected handling follows the architecture spec, sections 6.1, 6.2, 6.15 and 12.2.

Mark M1 "done" only after Mario runs this protocol or explicitly defers it.

## Production rule

**No schema rollout to the production cloud database until this protocol passed on the development instance AND a full backup made with Export & backup exists.** Never run it against the production database.

## Setup

1. **Dedicated development database.** Mario creates it: `npx dexie-cloud create`. Use a throwaway email for the sign-in. Credentials (`dexie-cloud.json`, `dexie-cloud.key`) are never committed (they are git-ignored; check `git status`).
2. Put its URL in `.env.local` as `VITE_DEXIE_CLOUD_URL` (see `ENVIRONMENT.md`). Never use the production URL.
3. **Two browser profiles = two devices.** Use two separate Chrome profiles (or two different browsers) so IndexedDB is not shared.
   - **Device A**: runs the **v1.4.0 build** (old code, no `series` table, no reconciliation). Serve it from a checkout of the baseline commit f653776 (app v1.4.0) with `yarn dev --port 5174`.
   - **Device B**: runs the **M1 build** (this branch) with `yarn dev --port 5175`.
   - Run both with `yarn dev`, not `yarn build && yarn preview`: the console handle `db` is only defined by the dev server (`import.meta.env.DEV` in `src/db/database.ts`, same in v1.4.0).
4. Both builds point at the same development database and sign in with the same account.
5. Seed A with legacy data: at least 6 logs across 2 sessions, including a BO3 with 2 games sharing a `seriesId`, a BO3 with only game 1 logged (for S8), and 1 log whose session has been deleted (unresolvable: its `myDeckVersionId` must stay undefined).
6. Take a full export from A before starting. Keep it.

Notes for every scenario: inspect rows in the browser console with `db` (dev server only, see Setup 3), for example `await db.matchLogs.toArray()` and `await db.series.toArray()`, or in DevTools, Application, IndexedDB, `pokemon-tracker` (works in any build), or in History. Record ids so "identical ids" and "no duplicates" can be checked. Sync with Settings, Sync now, and wait for the state to reach in-sync.

## Scenarios

### S1. Legacy rows synced A to B are linked by reconciliation

| | |
|---|---|
| Steps | 1. On A, sync. 2. Open B (M1 build), sign in, sync. 3. Wait for in-sync and for reconciliation to run. |
| Expected detection | B receives A's logs with `myDeckVersionId` undefined. |
| Expected handling | Reconciliation (after in-sync) writes `myDeckId` / `myDeckVersionId` from the session for every log whose session resolves. The log with no session keeps `myDeckVersionId` undefined (there is no "unknown version" view in the UI; check the field). Legacy series show "Legacy · assumed finished" in History. No `series` rows are created. |
| Check | Counts match A. Linked values equal the session's deck and version. `await db.matchLogs.filter(m => !m.myDeckVersionId).count()` (or the IndexedDB view) equals the orphan count. `await db.series.count()` is 0. Re-run (reload B): nothing changes. |

### S2. Legacy row added on A after B reconciled gets linked on the next pass

| | |
|---|---|
| Steps | 1. With S1 done, add a new legacy log on A (old build) in an existing session. 2. Sync A. 3. Sync B. |
| Expected detection | New row arrives on B with `myDeckVersionId` / `seriesId` undefined. |
| Expected handling | The pass triggered by the in-sync state links it (`myDeckId`, `myDeckVersionId`, `seriesId`). Only undefined fields are written. |
| Check | The new row on B is linked without any manual action and does not alter older rows. |

### S3. Convergence with identical ids and no duplicate writes

| | |
|---|---|
| Steps | 1. After S1 and S2, sync both devices until idle. 2. Compare ids and field values for all `matchLogs` on A and B. 3. Sync again on both and watch for new changes. |
| Expected detection | Row sets and linked fields are identical on both devices. |
| Expected handling | Idempotent reconciliation: a pass over already-linked rows writes nothing. A and B reconcile to the same deterministic values, so they do not ping-pong. |
| Check | No extra rows (same count, same ids). `updatedAt`-style fields do not keep changing across extra syncs. Sync traffic goes quiet. If A (old build) also shows the linked fields after syncing, that is expected and harmless. |

### S4. Concurrent offline match creation on both devices

| | |
|---|---|
| Steps | 1. Put both devices offline. 2. Create a match on A and a different match on B in the same session. 3. Bring both online and sync. |
| Expected detection | n/a: ids are uuids, so there is no collision. |
| Expected handling | Both matches are kept on both devices. |
| Check | Both devices show both matches; no row lost or overwritten. |

### S5. Series row and its games arrive in separate syncs

| | |
|---|---|
| Steps | 1. On B, create a BO3 series (creates the `series` row and its games in one transaction). 2. Reproduce a split arrival: on a third clean M1 profile (or A after upgrading), sync while partially connected, or take the network offline mid-sync with DevTools throttling so the row and the games land in different syncs. If it cannot be forced, record "not reproducible" and rely on the unit test. |
| Expected detection | Row first: `groupIntoSeries` adds `row_games_mismatch` to the series' `suspicious` list while the verified row has no games, or (for a `decided` row) while the games present do not decide the match. Games first: there is no row yet, so the games look like a legacy series ("Legacy · assumed finished", possibly `bo3_undecided`); no `row_games_mismatch`. |
| Expected handling | Row first: History shows "Check this match" with the reason as visible text; the match is left out of every figure and disclosed as "1 match needs attention, excluded (see History)". Games first: counted as a legacy match until the row lands. Re-evaluated live in both cases: once both have arrived the series is verified and counted, with no reload. |
| Check | During the gap the flag or legacy label is present as described; after the second sync it is gone and the record matches the source device. |

### S6. Conflicting active sessions

| | |
|---|---|
| Steps | 1. Offline on both devices. 2. Start a session on A and a different session on B (each becomes active). 3. Go online and sync both. |
| Expected detection | More than one session has `isActive` after sync. |
| Expected handling | The session with the most recent `createdAt` is treated as the active one. A banner offers to end the others. Nothing is ended automatically. |
| Check | Banner appears on both devices; both sessions still exist; choosing to end the others ends only those. |

### S7. Restore of an older backup on A while B has newer rows

| | |
|---|---|
| Steps | 1. Take backup X on A. 2. On B, edit some rows (change a note, add a log) and sync to A. 3. On A, restore backup X. 4. Sync both. |
| Expected detection | Backup rows overlap rows that are newer elsewhere. |
| Expected handling | Merge rule per row `{ ...localRow, ...backupRow }`: backup fields win, fields the backup lacks are kept, missing rows are added, nothing is deleted. Reconciliation runs after the restore. |
| Check | Rows edited on B keep fields the backup did not have; the log added on B still exists; edited values that the backup contains revert to the backup value, on both devices after sync; no deletions. |

### S8. Undo on A after B modified the same series

| | |
|---|---|
| Steps | Needs the M1 build on both sides: upgrade A to the M1 build first (or use a third M1 profile in place of A). Use a suspicious legacy series: a BO3 with only game 1 logged (1-0) on the old build shows "Check this match" and a Fix button. (A verified series has no UI to change its end; the correction flow on a legacy series is the way to change one.) 1. On A, Fix that series in History: choose "Ended by time" and save. Do not dismiss the Undo toast; it stays 10 seconds, so have step 2 ready before you start. 2. On B, sync, then edit the game of that series (History, open the game, change its note, save) and sync B. 3. Sync A, then press Undo on A. If the 10-second window cannot be met, record "not reproducible" and rely on the undo-conflict unit tests in `src/db/seriesRepo.test.ts`. |
| Expected detection | The series row's `updatedAt` / game rows no longer match the post-change snapshot. |
| Expected handling | Undo is refused with an explanation. Nothing is overwritten. |
| Check | Series on A keeps B's edit; message shown; no partial restore. |

### S10. Old-build device deletes a new-format match

| | |
|---|---|
| Steps | 1. On B (M1 build), log a match (BO1 or BO3) so it gets a verified `decided` row. Sync B, then sync A. 2. On A (v1.4.0), delete that match in History; the old build deletes its games only, it does not know the `series` table. Sync A. 3. Sync B. |
| Expected detection | On B the row is left with no games: `row_games_mismatch`. |
| Expected handling | History on B shows "Check this match" with the visible reason ("The games do not match how this match ended, so it is left out of your stats ...") and a **Delete** button. The match is excluded from every figure (Home, Stats, History, deck stats, Sessions) and disclosed as "1 match needs attention, excluded (see History)". Delete removes the row; Undo puts it back. |
| Check | Before the delete: figures on B equal those of A, the footnote shows 1. After Delete on B and a sync: the row is gone (`await db.series.get(id)` is undefined) and the footnote is gone. |

### S9. Plan deleted on A while B assigns a series (M2 placeholder)

| | |
|---|---|
| Steps | To run once M2 ships. 1. A and B both have plan P. 2. Offline both. 3. On A delete P; on B assign a series to P. 4. Sync. |
| Expected detection | `series.testingPlanId` points to no plan. |
| Expected handling | Treated as "no plan" in stats; History shows "plan missing" with a clear action. |
| Check | Not applicable in M1. Mark "deferred to M2". |

## M4: meta snapshots and deck archetypes (pending, needs Mario's development database)

Status: **pending manual check**. Not run: the Dexie Cloud development database was not available when M4 was integrated (v1.8.0). Schema v7 adds the synced table `metaSnapshots` (no upgrade function) and the optional `Deck.archetypeId` / `DeckVersion.archetypeId` fields. Do not roll schema v7 out to the production cloud database before these scenarios pass on the development instance and a full export backup exists.

Setup: as above, but both profiles run the M4 build (this branch, v1.8.0), signed in to the development database with the same account. Device A and device B are two browser profiles. Each device needs some meta data downloaded (Meta, Start the default download, or a small Tournaments selection) and one deck with a version.

### M4-S1. A snapshot created on A appears on B unchanged

| | |
|---|---|
| Steps | 1. On A, Meta, Top archetypes, Save snapshot, save. 2. Sync A, then B. 3. On B open Meta, Snapshots, and the new snapshot. |
| Expected handling | B shows the snapshot with the same name, date, filters, coverage, archetype rows and matrix cells as A. It renders from the snapshot alone, even if B's downloaded data differs (try Coverage, "Clear downloaded data" on B first). |
| Check | `await db.metaSnapshots.toArray()` on both devices: same ids and identical rows. |

### M4-S2. A plan made on B from A's snapshot

| | |
|---|---|
| Steps | 1. On B, from the snapshot of M4-S1, tap "Plan from this snapshot" (strategy "share"), continue, save. 2. Sync B, then A. |
| Expected handling | A shows the plan with its targets and its origin card naming the snapshot. |
| Check | The plan row has `origin.kind === 'meta'` and `origin.snapshotId` equal to the snapshot id on both devices. On A, the snapshot page's "Delete snapshot" is refused before any confirm step: it reads "Cannot delete this snapshot: plans were made from it. Delete or change them first." and links the plan. |

### M4-S3. Snapshot deleted on A while B is offline and has a plan from it

| | |
|---|---|
| Steps | 1. Save a second snapshot on A and sync both. 2. Take B offline. 3. On B, build and save a plan from the second snapshot. 4. On A (online), delete the second snapshot (allowed: A does not know B's plan yet). 5. Bring B online and sync both. |
| Expected handling | Both devices converge: the snapshot is gone and B's plan stays, keeps its targets and its origin, and its origin card reads "Snapshot missing". Nothing crashes on the plan, the plan list or the plan form. |
| Check | `await db.metaSnapshots.get(id)` is undefined on both; the plan row is unchanged on both. |

### M4-S4. Deck archetype set on both devices converges

| | |
|---|---|
| Steps | 1. Take both devices offline. 2. On A set the deck's competitive archetype to X (Decks, Set competitive archetype); on B set the same deck's archetype to Y and a version's override to Z. 3. Bring both online and sync. |
| Expected handling | Both devices end with the same `Deck.archetypeId` (last write wins, X or Y) and the version override Z on both. "You vs the field" shows the same archetype on both. |
| Check | `await db.decks.get(id)` and `await db.deckVersions.get(versionId)` match on both devices. |

### M4-S5. Restore of an older backup with snapshots present

| | |
|---|---|
| Steps | 1. With snapshots on A, restore an export made before M4 (bundle v4) on A. 2. Sync both. |
| Expected handling | No snapshot changes or disappears on either device; the restore only adds or merges the backup's rows. |
| Check | `await db.metaSnapshots.toArray()` identical before and after on both devices. |

### M4-S6. A snapshot over 1 MB syncs intact

| | |
|---|---|
| Steps | 1. On A, set the Meta filters wide (90 days, All sources, phase all) until the save sheet shows "Large snapshot" and the button reads "Save anyway"; save. 2. Sync A, then B. 3. On B, restore a full export that holds the same snapshot. |
| Expected handling | B receives the snapshot byte for byte; the restore on B adds nothing (the snapshot exists) and changes nothing. Note how long the sync took and whether Dexie Cloud reported any error. |
| Check | `JSON.stringify(await db.metaSnapshots.get(id)).length` equal on both devices. If Dexie Cloud refuses or truncates the row, record the size: it decides whether a hard size cap is needed. |

### M4-S7. Clear all data on one device

| | |
|---|---|
| Steps | 1. Both devices hold the same snapshots and a meta plan from one of them. 2. On A, Settings, Clear all data. 3. Sync both. |
| Expected handling | To be observed: whether `metaSnapshots.clear()` on A also removes B's snapshots. B never crashes: a meta plan whose snapshot is gone keeps its targets and reads "Snapshot missing". |
| Check | `await db.metaSnapshots.count()` on B after the sync. **Follow-up for the owner:** if B's snapshots are removed, the Clear all data dialog must say that it deletes them on every synced device. |

### M4-S8. One device still on v1.7.0

| | |
|---|---|
| Steps | 1. B runs v1.7.0 (schema v6, no `metaSnapshots` table); A runs v1.8.0 or later. 2. On A, save a snapshot, set a deck's competitive archetype and a version override, and save a plan from the snapshot. 3. Sync both. 4. On B, edit that deck (rename it) and that plan (change its hypothesis); sync both. |
| Expected handling | B does not crash and ignores what it does not know. Its edits keep the fields it did not show: after the sync A still has the deck's `archetypeId`, the version's override and the plan's `origin` (kind meta, snapshot id, methodology). |
| Check | On A, `await db.decks.get(deckId)`, `await db.deckVersions.get(versionId)` and `await db.testingPlans.get(planId)` keep those fields after B's edits. |

### M4-S9. A restore brings back a snapshot deleted elsewhere

| | |
|---|---|
| Steps | 1. On A, export a full backup that holds snapshot S. 2. Delete S on A (no plan uses it); sync both, so S is gone on B too. 3. On B, restore the backup; sync both. |
| Expected handling | Expected by design: S comes back, unchanged, on both devices (a restore adds every snapshot that is missing). Written down so it is not mistaken for a sync bug. |
| Check | `await db.metaSnapshots.get(S)` equals the exported row on both devices. |

## M6: AI reviews (pending, needs Mario's development database)

Status: **pending manual check**. Not run: the Dexie Cloud development database was not available when M6 was integrated (v1.10.0). Schema v8 adds the synced table `aiReviews` (no upgrade function). Do not roll schema v8 out to the production cloud database before these scenarios pass on the development instance and a full export backup exists. These scenarios need no OpenAI key: run both devices with `AI_DEV_MOCK=true yarn dev --port 5174` and `AI_DEV_MOCK=true yarn dev --port 5175` (the dev mock answers every review with a fixed one), and set the PTCG Live name to `player-01` in Settings on both. Point both at the development database only: dev-mock reviews are real rows and sync wherever the dev server is signed in, so never run `AI_DEV_MOCK=true` with the production `VITE_DEXIE_CLOUD_URL`.

Setup: as above, but both profiles run the M6 build (this branch, v1.10.0), signed in to the development database with the same account. On A, import `evals/fixtures/game-001/log.txt` (Import log) as one game, **linked to a deck version whose card list does not list `Tester's Plan`**, and sync both devices, so both hold the same game. The deck version is needed for the mock's second finding: its `get_my_matches` call needs a deck version (or a plan or an opponent archetype), and without one only `f1` comes back, so S-AI2 cannot be run. Leaving `Tester's Plan` out keeps the game whole: with no card artifact the status reports `cardDataVersion` `none`, and the app then removes that card's log lines and leaves it out of the deck list sent. Consent to AI review on each device (consent is per device and never syncs).

### S-AI1. A review made on device A appears on B with its findings

| | |
|---|---|
| Steps | 1. On A, History, the game, Review with AI, run the review. 2. Sync A, then B. 3. On B open the same game's review. |
| Expected handling | B shows the same summary, findings, evidence and "Data the reviewer used" as A, without running anything (no request leaves B). |
| Check | `await db.aiReviews.toArray()` on both devices: one row, same id, identical content. |

### S-AI2. Feedback on different findings, both devices offline, converges with both kept

| | |
|---|---|
| Steps | 0. Check that the review of S-AI1 has two findings, `f1` and `f2` (it does only when the game is linked to a deck version, see Setup). 1. With S-AI1 done, take both devices offline (DevTools, Network, Offline). 2. On B, answer finding f1 (for example Agree). 3. On A, answer finding f2 (for example Disagree, with a note). 4. Bring both online and sync A, then B, then A again. |
| Expected handling | Both answers survive on both devices: feedback is written per finding (`feedback.f1`, `feedback.f2`), so the two edits merge instead of one overwriting the other. |
| Check | `(await db.aiReviews.toArray())[0].feedback` on both devices holds `f1` from B and `f2` from A, each with its own `at`. |

### S-AI3. A game deleted on A removes its review on B after sync

| | |
|---|---|
| Steps | 1. With a review stored on both devices, delete the game (or its match) from History on A and do not undo. 2. Sync A, then B. |
| Expected handling | The review was deleted in the same transaction as the game on A; after sync B has neither the game nor the review. |
| Check | `await db.aiReviews.count()` is 0 on both devices; `await db.matchLogs.get(<game id>)` is undefined on both. |

### S-AI4. A review created on B for a game deleted on A while B was offline

| | |
|---|---|
| Steps | 1. Import a second game on A and sync both. 2. Take B offline. 3. On A, delete that game; sync A. 4. On B (still offline), review that game with the dev mock (needs the local dev server only). 5. Bring B online and sync both. |
| Expected handling | The game is gone on both devices. B's review syncs as an orphan: it is hidden (History has no game to open it from, and `/history/<game id>/review` explains the game is not on this device); it is not deleted, and nothing crashes. "Clear all data" removes it. |
| Check | `await db.aiReviews.where('gameId').equals(<game id>).count()` is 1 on both devices; History and the review route render without errors. |

## Results

Fill one row per scenario per run. Record the build (git SHA or tag) of each device.

| Date | Build (A / B) | Scenario | Pass / fail | Notes |
|---|---|---|---|---|
|  | v1.4.0 / M1 | S1 |  |  |
|  | v1.4.0 / M1 | S2 |  |  |
|  | v1.4.0 / M1 | S3 |  |  |
|  | v1.4.0 / M1 | S4 |  |  |
|  | v1.4.0 / M1 | S5 |  |  |
|  | v1.4.0 / M1 | S6 |  |  |
|  | v1.4.0 / M1 | S7 |  |  |
|  | M1 / M1 | S8 |  |  |
|  | v1.4.0 / M1 | S10 |  |  |
|  | n/a | S9 | deferred to M2 |  |
|  | M4 / M4 | M4-S1 | pending (dev database not available) |  |
|  | M4 / M4 | M4-S2 | pending |  |
|  | M4 / M4 | M4-S3 | pending |  |
|  | M4 / M4 | M4-S4 | pending |  |
|  | M4 / M4 | M4-S5 | pending |  |
|  | M4 / M4 | M4-S6 | pending |  |
|  | M4 / M4 | M4-S7 | pending |  |
|  | v1.7.0 / M4 | M4-S8 | pending |  |
|  | M4 / M4 | M4-S9 | pending |  |
|  | M6 / M6 | S-AI1 | pending (dev database not available) |  |
|  | M6 / M6 | S-AI2 | pending |  |
|  | M6 / M6 | S-AI3 | pending |  |
|  | M6 / M6 | S-AI4 | pending |  |

Outcome: all of S1 to S8 and S10 pass (or are explicitly deferred by Mario) AND a full export backup exists, then the schema may be rolled out to the production cloud database.
