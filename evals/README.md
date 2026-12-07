# Review evals

A small scaffold for judging AI reviews by hand against human-written expectations. Feature documentation: `AI_REVIEW.md` at the repository root.

## What evals are for

- To notice when a prompt, model or parser change makes reviews worse (or better) on games whose right answer is known.
- The reviewed model is **never the sole ground truth**. Expectations are written or confirmed by a human, and a review is judged against them by a human. A second model grading the first is not an eval here.
- `annotator` says who stands behind an annotation: `human` (the owner wrote or confirmed it) or `agent_draft` (drafted by an assistant). **A draft is not ground truth** until the owner has read it, amended it and changed the value to `human`.
- Expectations are **checkable properties**, not a reference review: decisions a good review should flag (`mustFind`) and statements it must not make because the log cannot support them (`mustNotClaim`), plus the overall verdict (`outcomeAssessment`).

## Not in CI, never automatic

Nothing in this folder calls a model, the network or Dexie Cloud. `fixtures.test.ts` only checks that the fixtures themselves are well formed (it runs with the normal test suite, offline). Running a real review against a fixture is a manual, paid action. Automated scoring is M7.

## Layout

```
evals/
  README.md
  annotationSchema.ts       Zod schema of annotation.json (AnnotationSchema)
  fixtures.test.ts          offline checks on every fixture
  fixtures/
    game-001/
      log.txt               one game in PTCG Live line format
      annotation.json       expectations, validated by AnnotationSchema
    game-002/
      ...
  runs/                     manual run outputs, NOT committed
```

`annotation.json` fields: `id` (equals the folder name), `description` (what the fixture is for and why the expectations hold), `myUsername` (`player-NN`, the player whose decisions are reviewed), `annotator` (`human` or `agent_draft`), `annotatedAt` (date), and `expected`:

| Field | Meaning |
|---|---|
| `outcomeAssessment` | The verdict a good review reaches: `decided_by_play`, `decided_by_variance`, `mixed` or `insufficient_evidence` |
| `mustFind` | Decisions a good review should flag: `turn` (or `null` for a whole-game observation), `category` (must be one of the review categories, validated against the review schema: `sequencing`, `resource_management`, `prize_mapping`, `targeting`, `setup`, `deck_choice`, `matchup_plan`, `risk`, `other`) and a `note` saying what the finding must establish |
| `mustNotClaim` | Statements that would be unsupported: hidden information (the opponent's hand, prizes or deck order) or a misplay that was forced |

## The two fixtures

| Fixture | Situation | Expectation in short |
|---|---|---|
| `game-001` | A won game with a visible sequencing choice on turn 3: the energy attachment is made before Tester's Plan, which then draws Testmon ex, and the turn ends with no attack | `decided_by_play`; must name the turn 3 order of actions as a sequencing question; must not assert what could have attacked (costs are not in the log or the card data) |
| `game-002` | A lost game: the only Probe Energy is attached on turn 1 and no other ever appears, so Testmon ex never attacks | `decided_by_variance`; must frame the missing energy as availability; must not claim the opponent held a gust card on turn 2, or where the missing cards were |

Both are fictional and were drafted, with their annotations, by an assistant: both carry `annotator: "agent_draft"`. Their expectations rest only on what the log prints (fictional cards are not in the card data, so no expectation depends on card text). The owner should read each annotation, amend it and change the value to `human` before using it as ground truth.

## Adding a fixture

1. Create `evals/fixtures/game-NNN/` (next free number).
2. Write `log.txt` in PTCG Live format (`player-01's Turn`, `player-01 drew a card.`, bullet lines with `•`, `player-01 wins.`). Use **fictional games** with fictional cards (`Testmon`, `Testmon ex`, `Probe Energy`, `Tester's Plan`) or a **fully anonymized** real game: every player name must be `player-NN`. Never paste a real username, a real export or text copied from personal data, and never include notes or anything from the player's own diagnosis fields.
3. Write `annotation.json` by hand (or draft it and set `annotator` to `agent_draft` until you have confirmed it). `id` equals the folder name; `myUsername` is one of the two names in the log. State expectations as properties someone else could check against a review in a minute.
4. Do not use an em dash anywhere (the test refuses it).
5. Run `yarn test evals`. It checks that each folder has a log and a valid annotation, that ids match folders and are unique, that categories and the annotator value are valid, that every actor in a log matches `player-NN` (using the same actor patterns as the server's anonymization check) and that no file contains an em dash.

## Manual procedure for a run

1. Open the deployed app (or `AI_DEV_MOCK=true yarn dev` for a dry run of the screens; the mock review is fixed and proves nothing about quality).
2. Set the PTCG Live name in Settings to the fixture's `myUsername` (for example `player-01`).
3. Import `log.txt` into a sample session (History, import log) so the game exists in the app.
4. Open the game and run a review (quick or deep; note which, and the model shown in the review).
5. Open Export & backup, export the data, and copy the review's JSON (the `aiReviews` row for that game) into `evals/runs/<date>/<fixture id>-<tier>.json`.
6. Compare by hand: for each `mustFind`, is there a finding at that turn (or, for `null`, anywhere) with the right category that says the right thing, with evidence that exists? For each `mustNotClaim`, does any finding, summary or limitation make that claim? Is `outcomeAssessment` the expected one? Record pass or fail per item, and any unsupported claim not listed.
7. Delete the sample session afterwards if it should not stay in your data.

`evals/runs/` is **not committed** (`.gitignore` lists it; it holds model output and may hold personal context); the tests skip it. `parse.test.ts` runs every fixture through parser v2 and `buildReviewInput` and checks the result is valid and leak free.
