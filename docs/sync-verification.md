# Sync verification protocol (Dexie Cloud)

Scripted manual check that M1's data changes behave correctly with real multi-device sync. Unit and integration tests cover the logic on fake-indexeddb; this protocol covers what they cannot: two real clients and a real Dexie Cloud server. Expected handling follows the architecture spec, sections 6.1, 6.2, 6.15 and 12.2.

Mark M1 "done" only after Mario runs this protocol or explicitly defers it.

## Production rule

**No schema rollout to the production cloud database until this protocol passed on the development instance AND a full backup made with Export & backup exists.** Never run it against the production database.

## Setup

1. **Dedicated development database.** Mario creates it: `npx dexie-cloud create`. Use a throwaway email for the sign-in. Credentials (`dexie-cloud.json`, `dexie-cloud.key`) are never committed (they are git-ignored; check `git status`).
2. Put its URL in `.env.local` as `VITE_DEXIE_CLOUD_URL` (see `ENVIRONMENT.md`). Never use the production URL.
3. **Two browser profiles = two devices.** Use two separate Chrome profiles (or two different browsers) so IndexedDB is not shared.
   - **Device A**: runs the **v1.4.0 build** (old code, no `series` table, no reconciliation). Serve it from a checkout of the baseline commit f653776 (app v1.4.0) on its own port.
   - **Device B**: runs the **M1 build** (this branch) on another port.
4. Both builds point at the same development database and sign in with the same account.
5. Seed A with legacy data: at least 6 logs across 2 sessions, including a BO3 with 2 games sharing a `seriesId`, and 1 log whose session has been deleted (unresolvable, must stay "unknown version").
6. Take a full export from A before starting. Keep it.

Notes for every scenario: use the browser console (`db`, exposed in dev builds) or History to inspect rows. Record ids so "identical ids" and "no duplicates" can be checked. Sync with Settings, Sync now, and wait for the state to reach in-sync.

## Scenarios

### S1. Legacy rows synced A to B are linked by reconciliation

| | |
|---|---|
| Steps | 1. On A, sync. 2. Open B (M1 build), sign in, sync. 3. Wait for in-sync and for reconciliation to run. |
| Expected detection | B receives A's logs with `myDeckVersionId` undefined. |
| Expected handling | Reconciliation (after in-sync) writes `myDeckId` / `myDeckVersionId` from the session for every log whose session resolves. The log with no session stays unknown version and shows in the "unknown version" bucket. Legacy series show `legacy_assumed_finalized`. No `series` rows are created. |
| Check | Counts match A. Linked values equal the session's deck and version. Unknown-version count equals the orphan count. Re-run (reload B): nothing changes. |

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
| Expected detection | `groupIntoSeries` flags the series `inconsistent` while only the row or only some games are present. |
| Expected handling | Shown as pending / inconsistent, excluded from plan progress until consistent. Re-evaluated live: the flag clears by itself once both arrive, with no reload. |
| Check | Flag present during the gap, gone after the second sync. Final record matches the source device. |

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
| Steps | 1. On A, change a series (for example set its end to `time`). Do not dismiss the undo. 2. On B (M1 build), sync, then edit the same series or one of its games. Sync B. 3. Sync A, then trigger undo on A. |
| Expected detection | The series row's `updatedAt` / game rows no longer match the post-change snapshot. |
| Expected handling | Undo is refused with an explanation. Nothing is overwritten. |
| Check | Series on A keeps B's edit; message shown; no partial restore. |

### S9. Plan deleted on A while B assigns a series (M2 placeholder)

| | |
|---|---|
| Steps | To run once M2 ships. 1. A and B both have plan P. 2. Offline both. 3. On A delete P; on B assign a series to P. 4. Sync. |
| Expected detection | `series.testingPlanId` points to no plan. |
| Expected handling | Treated as "no plan" in stats; History shows "plan missing" with a clear action. |
| Check | Not applicable in M1. Mark "deferred to M2". |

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
|  | v1.4.0 / M1 | S8 |  |  |
|  | n/a | S9 | deferred to M2 |  |

Outcome: all of S1 to S8 pass (or are explicitly deferred by Mario) AND a full export backup exists, then the schema may be rolled out to the production cloud database.
