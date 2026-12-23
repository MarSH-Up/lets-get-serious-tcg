Date: 2026-08-17
Developer: Mario

- Discussed next-round improvements; chose data quality (opponent archetype normalization + confidence intervals) as focus
- Implemented opponent archetype normalization: new archetypes table (DB v2) with bundled seed of 25 meta archetypes and Pokemon sprites
- Opponent deck input in Quick Log and Full Log is now a visual picker (sprites + search + create custom), linked matches store opponentArchetypeId
- Added Limitless API sync in Settings (paste key, sync meta archetypes) with dev/prod proxy for CORS
- Added merge tool (Settings > Merge logged opponents) to link old free-text opponents to archetypes
- Dashboard and Stats matchups now group by archetype with sprites, falling back to raw text for unmigrated logs
- CSV export includes opponent_archetype_id; DATA_MODEL.md updated
- Added vitest (~3.2.4) with 15 unit tests (seed integrity, Limitless mapping, merge grouping); removed stale package-lock.json
- Custom archetypes now open a dialog with name + up to 2 Pokemon, with live sprite preview from the CDN
- Decks now have optional Pokemon (up to 2) with the same live preview; sprites show in Decks list, active session panel and Deck performance
- Version label defaults to v1.0.0 everywhere it was empty or required; creating a session preselects the version when the deck has only one; inline "+ Add deck" also creates v1.0.0 automatically
- Verified live in Chrome: deck creation with sprites, session with preselected version, custom archetype "Klawf Stall" with Klawf sprite; 15/15 tests, build green, no new lint errors
- Bundled a full Pokemon index (1351 species and forms, from PokeAPI, static 24KB file) so search never depends on a curated list
- Pokemon fields are now autocomplete: typing "zoro" suggests zoroark / zoroark-hisui with sprites; verified live creating "Zoroark Box" archetype
- Made "Delete deck" visible (red tint, both layouts); confirm copy now says logged matches are kept (they always were: logs store name snapshots, not references)
- Deleting the active session's deck is now blocked with a toast until the session ends; verified both paths live in Chrome
- Fixed BO3 counting: the games of a match now share a seriesId, so History shows one entry per match (expandable to G1/G2/G3) and a 2-1 counts as one win instead of 2W-1L in every win rate
- Existing logs were auto-grouped into matches on first load (grouped by session + round + opponent, split when the game number restarts); nothing is deleted
- Fixed a data-corruption bug: editing an old log used to overwrite its deck, date and location with whatever session was active (or blank them out). Editing now only changes the fields on the form
- Added delete: per match from History (removes all its games) and per game from the edit screen, both with confirmation
- Edit screen now shows which date and deck the log belongs to; CSV gained a series_id column
- Added PTCG Live log import: paste one game or a whole BO3 ("Log 1/2/3") and it reads result, coin flip, turns, prize trade, opening hand, the prize cards you picked up, and the opponent Pokemon (which suggests the archetype). You confirm setup quality and brick level, then it saves as one match
- Your PTCG Live username goes in Settings; it is how the parser knows which side of the log is you
- The raw log is stored on each game so it can be re-analysed when the parser improves
- Honest limitation documented: unseen cards are "prized OR still in deck", the log cannot separate them; only the prizes actually picked up are exact
- Verified the BO3 fix live in Chrome: a 2-1 best-of-three now shows as ONE entry in History (1 match / 3 games, win rate 100%, day header 1W-0L), expanding it lists G1/G2/G3 each with its own edit link
- Found and fixed a new bug while verifying: a game LOST inside a series you WON could not be edited, because the form demanded a loss cause that the app itself never stored for won series. The diagnosis describes the match, not the game
- Added render tests for History and the edit screen (jsdom + Testing Library): 80 tests total, including a regression test proven to fail without the edit fix
- Added the full JSON export: every match grouped by series, decklists with version diffs, sessions, archetypes, and a codebook that tells an analysis tool what each field means and which ones are self-reported. This is also the first real backup of the app, with restore that merges by id
- Added Wilson confidence intervals to the stats, so a 2-0 now reads "100% (34-100%, small)" instead of pretending to be a 100% win rate
- Added a verdict on each deck version hypothesis (held up / rejected / not enough data) so the export can show whether a list change did what it was supposed to
- Added undo to match deletion after I destroyed a test match with a stray click; deleting now returns the rows and the toast offers to put them back
- Bumped the app version to v1.4.0 (shown in the sidebar footer and in Settings)
- UX pass: removed the fake search box and the dead "Import from Limitless" button that sat on every screen, and replaced the top bar with something real — which session and deck you are logging into, plus a working "Import game log" button
- Sidebar: "Sessions" was really "new session" so it now says so, and Export is reachable from the nav since it is the backup
- History rows now say "3 games ▸" instead of a bare arrow, and highlight on hover, so it is obvious a best-of-three opens up
- Renamed the export entry points from "Export CSV" to "Export data / Export & backup", since that screen is no longer only CSV
- Fixed a label that said "Last 3 matches" while showing one result token
- Spike on multi-device sync: MongoDB is out (Atlas Device Sync reached end of life on 2025-09-30, so it would need the backend Mario does not want). Went with Dexie Cloud because the app is already 100% Dexie
- Confirmed the existing uuid ids satisfy Dexie Cloud's only hard rule (globally unique strings), the addon installs under yarn 1, and with the sync flag off the app behaves exactly as before
- Measured the cost: the addon adds 73 KB gzipped to the bundle because it pulls in rxjs and yjs
- Added dexie-cloud.json and dexie-cloud.key to .gitignore so the credentials can never be committed
- Next step needs Mario: run `npx dexie-cloud create` (asks for email plus a one-time code), then whitelist the app origins
- Wired multi-device sync: the Dexie Cloud database is created and the app now has a "Sync across devices" section in Settings (sign in, sync now, sign out) plus a status dot in the top bar that says whether this device is caught up or is local only
- Confirmed the addon coexists with the three existing schema versions: the app opens with no console errors and the local data is untouched
- Sync only activates when VITE_DEXIE_CLOUD_URL is set, so any build without it is the same fully local app as before
- Added sample data: a "Load sample data" button in Settings creates a believable fortnight of testing (12 matches, 19 games, two sessions, one deck with two versions and a hypothesis that got rejected). Everything it creates is tagged and there is a Remove button that takes it back out without touching real data
- Verified sync end to end: the sample matches uploaded to the account and the server acknowledged them, with every pending change queue empty
- IMPORTANT discovery for the production rollout: switching sync on makes the app open a DIFFERENT local database, so data that was already on a device looks like it disappeared. The fix is to export the backup bundle BEFORE signing in, then restore it after
- Added a Sessions list (nav: Sessions) which did not exist before: every session with its date, type, location, goal, record counted in matches, and a strip of how the day went
- Deleting a whole session is now possible from there. The confirmation states exactly what goes ("this session and the 5 matches logged in it (12 games)"), deleting the live session also stops logging into it, and the toast offers Undo which puts the session and every game back
- Decks are never touched by a session delete
- Prettier would not have fixed the lint warnings: none of them are formatting, and eslint --fix resolves zero of them
- Found and fixed a real bug those warnings were pointing at: matches arriving from another device landed in the database but the screen kept showing stale data until you navigated or reloaded, which defeats half the point of syncing
- Moved the four data hooks to live queries so every screen now updates by itself when data changes, wherever the change came from, and rewrote the viewport hook to read the window directly
- Added regression tests that render the real History against a real database and prove it reacts to matches appearing, disappearing and a best-of-three filling in; verified they fail with the old hook and pass with the new one

Date: 2026-11-29
Developer: Mario

- Reviewed and approved the Competitive Lab roadmap (M1 to M8): testing plans, meta intelligence from Limitless, card knowledge, AI match review, player intelligence
- The project now has its own git history, with personal data exports, credentials and real usernames kept out
- Every match now knows exactly which deck and version it was played with, even for old logs (linked through their session, never guessed by name)
- A best-of-three is now saved all at once or not at all, so a half-saved match can no longer happen
- When logging a match you can say how it ended: decided, time, concession, administrative result, intentional draw, or abandoned. A 1-0 or 1-1 by time counts correctly, and abandoned matches no longer count in any statistic
- Old matches are marked "Legacy, assumed finished"; suspicious ones (for example a best-of-three with only one game) are flagged in History and can be fixed by hand, with undo
- All win rates now come from one place and use the same rule; screens show "No data" instead of 0% when nothing was played
- Deck versions now show match win rate per version, even when two decks share a version name
- A best-of-one tie now counts as a finished match
- Backups are now version 2: they include how each match ended, restoring an older backup never erases newer information, and broken backup files are refused
- Mobile is now the priority: every feature must work on the phone. Fixed the History chips, buttons and correction dialog for small screens; a full mobile audit found older gaps (Stats and Sessions hard to reach on the phone, Import log layout) to fix before Testing Lab
- Prepared the foundation to read tournament data from Limitless Play without an API key, and documented the environment variables and how to check multi-device sync
- App version is now v1.5.0 (not deployed)
- Backups are now version 4: they also carry your archetype mappings, your competitive periods and the periods you picked by hand for tournaments. Older backups (versions 1 to 3) still restore and leave those untouched
- The export screen can now include your hand-imported official results ("Include imported official datasets"); restoring brings back the ones missing on this device and skips those already there. Downloaded Limitless tournament data never goes in the backup, since it can be downloaded again
- Restoring a backup never replaces an archetype mapping you chose by hand with an automatic one
- Fixed: restoring an older backup over an existing testing plan no longer wipes its revision history
- Documented how tournament downloads work (request budget, queue order, when a tournament counts as finished) and the official results file format, with an example
- New Meta section, on the phone and on desktop: see which archetypes are most played in recent Limitless Play tournaments, with each share, how many entries it is based on, and "No data" instead of 0% when there is nothing to count
- Meta filters: source, dates or competitive period, minimum players, online or in person, best-of, phase, status, organizer and country. A shared link keeps its filters
- The app asks once before the first big download and shows how many tournaments, requests and minutes it will take. It now waits until it has found the tournaments before letting you say yes, and offers Retry if finding them failed. Widening the filters asks again before downloading more; narrowing them never deletes anything
- Downloads stay within Limitless limits (40 requests every 5 minutes, and a full 5 minute pause if Limitless asks to slow down) and only run while the app is open. From Coverage you can pause, resume, retry failed downloads or clear the downloaded data, and each of these now tells you when it fails
- Coverage shows what the figures are based on: tournaments found, details, standings, pairings and decklists downloaded, pending requests and the time left
- Tournaments list: browse every matching tournament, see what is already downloaded, select several and download them after seeing the request count and time
- Tournament page: standings with the official record, metagame share, pairings by round (byes and double losses counted apart), decklists and top cut. You can change an archetype mapping or the tournament's period, and confirm or reject "same event" suggestions. Going back keeps your filters
- Live tournaments keep updating: an event still being played is downloaded again every hour until it finishes, plus once after, can be refreshed by hand, and its metagame reads "Provisional"
- Competitive periods (rotations) can be viewed and edited, and a tournament can be pinned to a period by hand
- Official results can be imported by hand from a JSON file. The import screen now lists past imports and can delete one after you confirm, which removes it from every view and from future backups
- A connection that drops in the middle of a download is now retried on its own instead of failing for good
- App version is now v1.7.0 (not deployed)
- Clicking a player's name in a tournament's standings opens that player's decklist
- Second on-screen check of the Meta section on desktop and phone size: tournament list, decklists, copy list, official import and its delete, filters and empty states all behave as expected; two small visual touch-ups (dates stay on one line, shorter Filters tile text)

Date: 2026-11-30
Developer: Mario

- Connected testing (M4) is wired into the app. The Meta page now has four new tiles: Matchups (how each archetype does against each other one, from tournament pairings), Trends (share and win rate week by week), You vs the field (your own results with a deck against the same matchups in the field) and Snapshots
- The Meta page can save a snapshot of what it shows ("Save snapshot" next to All archetypes) and opens it right away; a saved snapshot never changes afterwards, even after clearing downloaded data
- Matchups, Trends and the archetype page now describe mirror matches with the same words and numbers, and share one "Include mirrors" switch
- An archetype page now says plainly that decklists without a standing belong to no archetype
- Clear all data in Settings also removes saved snapshots
- Backups now include saved snapshots, deck archetypes and where a plan came from. Restoring an older backup still works, never changes a saved snapshot, and keeps a plan made from a snapshot even when that snapshot is gone
- Documented how the matchup numbers, snapshots, benchmark and plans from the meta are computed, and listed the cloud sync checks for snapshots that still need Mario's test database
- App version is now v1.8.0 (not deployed)

Date: 2026-12-07
Developer: Mario

- Card knowledge (M5a) is wired into the app. Settings has a new "Card data" section: tap "Check card data" to see which card data the app has (version, source and licence, how many cards and sets, and which cards are incomplete). It only loads when tapped
- The real card data file has not been built yet because it needs internet access from Mario's machine, so for now the section says card data is not available on this build yet. Nothing else in the app depends on it
- Wrote CARD_KNOWLEDGE.md: where the card data comes from, its licence, how to build and refresh it, what is known to be missing, and a list of things Mario still has to confirm after the first real build
- Card knowledge is ready for the AI review (M6) to use as soon as the file exists
- App version is now v1.9.0 (not deployed)
- Backups are checked more carefully: a backup with a damaged saved snapshot is refused as a whole, and a damaged snapshot already on the device shows as "This snapshot cannot be read" with a Delete button instead of breaking the Snapshots page
- Clear all data in Settings now says it also deletes saved meta snapshots, and points to the full export (JSON) as the backup to make first
- The full export now works for someone who only has saved snapshots, plans or archetype choices; restoring says that saved snapshots are never changed, and warns about any restored snapshot larger than 1 MB

Date: 2026-12-08
Developer: Mario

- AI review (M6) is wired into the app. In History, a game that has an imported PTCG Live log now shows "Review with AI"; it opens that game's review screen. Games without a log show nothing new
- Settings has a new "AI review" section that says whether AI review is available and lets Mario turn the consent on or off for this device. There is no place to type a key: the key lives only on the server
- AI review stays off for real use. It waits for Mario's checklist in AI_REVIEW.md: the sync checks, the OpenAI project with an enforced spending limit, the Vercel settings and, before anything else, the check that a sign-in from another database is refused. Until then only the local practice mode works (start the app with AI_DEV_MOCK=true), which shows a fixed sample review and costs nothing
- Backups now include AI reviews with Mario's answers to each finding. Restoring keeps the newer answer for each finding, and older backups still restore as before
- Clear all data also deletes AI reviews, and removing the sample data deletes the reviews of the sample games
- The consent text changed earlier to say exactly what is sent, so every device will ask for consent again
- Updated AI_REVIEW.md, ENVIRONMENT.md, DATA_MODEL.md, PLAN.md and the sync checklist (four new AI review sync checks for Mario's test database)
- App version is now v1.10.0 (not deployed)
