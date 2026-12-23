# Let's Get Serious

A personal, local-first Pokémon TCG match tracker that is growing into a competitive testing lab.

It started as a mobile match logger. It now connects decks and their versions, testing hypotheses, match results and the competitive metagame, so that the question it answers is not only "how did I do?" but "what should I test next, did it work, and how do my results compare with the field?".

```mermaid
flowchart LR
  A["Meta analysis<br/>what the field plays"] --> B["Hypothesis<br/>what should improve"]
  B --> C["Deck version<br/>the list that tests it"]
  C --> D["Testing plan<br/>matches per matchup"]
  D --> E["Testing<br/>log each match"]
  E --> F["Analysis<br/>records and intervals"]
  F --> G{"Decision<br/>yours, never computed"}
  G -->|"next idea"| A
```

**Version:** v1.10.0 · **Status:** in active development, single developer, not a published product.

> **Where the code is.** `main` holds the v1.4.0 baseline. Everything described here lives on `feature/m3-meta-intelligence`, which contains milestones M1 to M6 and has not been merged yet.

## What it does today

**Logging**
- Quick log and full log of a match, with best-of-three kept as one match (a 2-1 is one win, not 2W-1L).
- Explicit match endings: decided, time, concession, administrative result, intentional draw, abandoned.
- Import of a Pokémon TCG Live game log: result, turn order, turns, prizes taken and the opponent's Pokémon.
- History with edit, delete and undo; sessions with their own record.

**Decks**
- Decks with versions, card lists and a diff between versions.
- A hypothesis per version ("what is this list testing?") with a verdict set by the player.

**Testing Lab**
- Testing plans: a hypothesis about one deck version plus how many matches to play against each archetype.
- Progress per matchup, analysis with confidence intervals, and comparison against a baseline version.
- Plans as JSON templates, and plans drafted from a saved metagame snapshot.

**Meta**
- A local cache of public Limitless Play tournament data, downloaded through a rate-limited queue.
- Tournament explorer, matchup matrix, trends, archetype pages and saved snapshots.
- "You vs the field": your record in a matchup next to the global record of that same matchup.
- Manual import of official event datasets.

**Data**
- Everything is stored on the device (IndexedDB). No account is needed.
- Optional multi-device sync through Dexie Cloud.
- Full export and backup as JSON (with restore that merges by id) and CSV.
- Sample data that can be loaded and removed from Settings.

**Built but not in use**
- Card knowledge: the builder and lookups exist; the card data file has not been built yet.
- AI review of a single game: complete, switched off, and currently paused.

## How it works, with examples

### One loop, one worked example

The sample data that ships with the app walks through the whole loop once:

| Step | In the example |
|---|---|
| Hypothesis of v1.0.0 | "One Boss is enough with Kirlia draw to find it" |
| What happened | Two prize trades lost where a second gust would have closed the game. Verdict: **Rejected** |
| Hypothesis of v1.1.0 | "A second Boss plus Counter Catcher fixes the prize trade" |
| Testing plan | 4 matches against Charizard ex, 2 against Gholdengo ex, with v1.0.0 as the baseline |
| Decision | Still open: the plan is active and the verdict waits for the player |

### A best-of-three is one match

Every row in the database is a game. Games of the same match share a series, and every win rate counts the series.

```mermaid
flowchart LR
  subgraph S["One series = one match"]
    direction LR
    G1["Game 1<br/>Win"] --> G2["Game 2<br/>Loss"] --> G3["Game 3<br/>Win"]
  end
  S --> R["Match result<br/>Win, 2-1"]
  R --> W["Counts as 1 win in 1 match<br/>not 2 wins in 3 games"]
```

How the match ended decides where the result comes from:

```mermaid
flowchart TD
  E{"How did the match end?"}
  E -->|"Decided, or time was called"| A["The games decide<br/>1-0 at time is a win, 1-1 is a tie"]
  E -->|"Concession, administrative result,<br/>intentional draw"| B["The recorded result decides<br/>no game is invented to explain it"]
  E -->|"Abandoned"| C["Not a finished match<br/>left out of every statistic"]
```

### Progress is not evidence

A plan says how many matches to play against each archetype. Progress caps each target at its own quota, so a surplus against one deck never hides a gap against another.

| Opponent | Planned | Played | Counts toward progress |
|---|---:|---:|---:|
| Charizard ex | 4 | 5 | 4 |
| Gholdengo ex | 2 | 1 | 1 |
| Raging Bolt ex (not a target) | | 2 | 0, shown as off-plan |
| **Total** | **6** | | **5 of 6 = 83%** |

The fifth Charizard match still counts in the record and the win rate. It just cannot stand in for the missing Gholdengo match. And reaching 100% only means the matches were played: whether the hypothesis held is read from the results.

### Small samples say so

Every win rate carries a Wilson 95% interval, and anything under 10 matches is flagged.

| Record | Win rate | 95% interval | Reads as |
|---|---:|---:|---|
| 2-0 | 100% | 34% to 100% | Small sample: a headline, not a finding |
| 1-1 | 50% | 9% to 91% | Small sample |
| 5-5 | 50% | 24% to 76% | Ten matches, still wide |
| 9-1 | 90% | 60% to 98% | Clearly above even |
| 0-0 | No data | | Never shown as 0% or 50% |

### You against the field, on the same matchup

The benchmark compares your record in a matchup with the global record of that exact matchup, never with the opponent's overall win rate.

| | Record | Win rate |
|---|---:|---:|
| You, Gardevoir into Charizard | 3-1 | 75% (30% to 95%, small sample) |
| The field, Gardevoir into Charizard | 412-455-23 | 46% |

The numbers above are illustrative. In the global table, a tie counts as a non-win for both sides, so the two halves of a matchup add up to less than 100% whenever there are ties.

### Where your data lives

```mermaid
flowchart LR
  LP["Limitless Play<br/>public tournament data"] -- "downloads" --> M
  subgraph Device["Your device"]
    direction TB
    UI["The app"]
    M[("lgs-meta<br/>tournament cache, safe to clear")]
    P[("pokemon-tracker<br/>matches, decks, plans, snapshots")]
    UI --- M
    UI --- P
  end
  P -. "sync, optional" .-> DC["Dexie Cloud<br/>your own database"]
  P -- "export" --> BK["Backup file<br/>JSON or CSV"]
  UI -. "AI review, switched off" .-> FN["Server functions"]
```

Two rules follow from this picture. The tournament cache never syncs and can be deleted at any time, so anything personal that depends on it (a plan, a snapshot) stores its own frozen copy. And with sync off, nothing leaves the device except the public requests to Limitless Play.

### How the personal data fits together

```mermaid
erDiagram
  DECK ||--o{ DECK_VERSION : "has"
  DECK_VERSION ||--o{ SESSION : "is played in"
  DECK_VERSION ||--o{ TESTING_PLAN : "is tested by"
  SESSION ||--o{ SERIES : "contains"
  SERIES ||--o{ GAME : "has up to 3"
  TESTING_PLAN |o--o{ SERIES : "counts"
  ARCHETYPE |o--o{ SERIES : "is the opponent in"
  META_SNAPSHOT |o--o{ TESTING_PLAN : "drafts targets for"

  DECK_VERSION {
    string versionLabel
    string hypothesis
    string hypothesisVerdict
  }
  TESTING_PLAN {
    string hypothesis
    string format
    list targets
    string verdict
  }
  SERIES {
    int bestOf
    string end
    string resultOverride
  }
  GAME {
    string result
    string firstOrSecond
    string gameLog
  }
```

Relations use ids, never names: two decks can share a version label without their results mixing. A plan stores no counters, so progress and rates are always computed from the matches that carry its id.

### How tournament data gets in

```mermaid
sequenceDiagram
  participant You
  participant App
  participant Queue as Download queue
  participant LP as Limitless Play
  participant Cache as Local cache
  You->>App: Open Meta (last 30 days, 64 players or more)
  App->>Queue: One job per tournament and endpoint
  loop At most 40 requests every 5 minutes
    Queue->>LP: Standings, details, pairings
    LP-->>Cache: Checked, then stored
  end
  Cache-->>App: Shares, matrix and trends, with coverage
  You->>App: Save a snapshot
  App-->>You: A frozen copy that later downloads never change
```

The queue survives reloads, pauses for a full window after a rate-limit answer, and a partial download is always labelled as partial rather than presented as the whole meta.

### Planned: which imported games count for a hypothesis

This is the next piece of work (Testing Lab v2). The design is drafted and not yet approved, so the diagram shows the intent, not shipped behaviour.

Opponents on the Live ladder are not the Regional field. With 100 imported games at 40-60, the question that matters is how the list does against the decks the plan declared in advance:

```mermaid
flowchart TD
  L["A Live log you chose to paste"] --> Q{"Ended by concession with<br/>zero prizes taken by both players?"}
  Q -->|"Yes"| I["Ignored<br/>kept in History, out of every figure"]
  Q -->|"No"| O{"Opponent archetype,<br/>read from the log"}
  O -->|"One of the plan's targets"| T["Counts for the hypothesis<br/>32-15 · 68.09%"]
  O -->|"Known, not a target"| X["Outside targets<br/>8-45 · 15.09%"]
  O -->|"Unclear"| U["Unconfirmed<br/>waits for the player"]
  T --> A["All computable games<br/>40-60 · 40.00%"]
  X --> A
  U --> A
```

The classification never looks at who won. Targets are fixed before the campaign starts, so a loss cannot be argued out of the sample afterwards.

## Statistics you can trust

The numbers follow a few fixed rules, implemented once in `src/stats/`:

- Every figure shows its denominator. No data is shown as "No data", never as 0% or 50%.
- Match win rate is `W / (W + L + T)`, with a Wilson 95% interval and a small-sample flag below 10 matches.
- Counts are summed first and rates computed after; percentages are never averaged.
- Completing a plan is not evidence. Verdicts are always set by the player, never computed.
- An assumption (legacy data, inferred values) is never presented as verified.

Definitions are in [`DATA_MODEL.md`](DATA_MODEL.md).

## Getting started

Requirements: Node 22.18 or later (developed on Node 24) and Yarn 1.

```bash
yarn install
yarn dev
```

Open the address Vite prints. No environment variable is needed: without configuration the app is fully local.

To see it with data, go to **Settings** and tap **Load sample data**. It creates two weeks of testing (a deck with two versions, a plan and a rejected hypothesis) and can be removed again without touching real data.

### Scripts

| Command | What it does |
|---|---|
| `yarn dev` | Development server |
| `yarn build` | Type check and production build into `dist/` |
| `yarn test` | Test suite (Vitest, offline, no network) |
| `yarn lint` | ESLint |
| `yarn preview` | Serve the production build locally |
| `yarn cards:probe` | Maintainer only: probe the card data source |
| `yarn cards:build` | Maintainer only: build the card data file (about 25 minutes, needs network) |

### Configuration

All variables are optional and documented in [`ENVIRONMENT.md`](ENVIRONMENT.md). `.env.example` lists them without values.

- `VITE_DEXIE_CLOUD_URL` turns on multi-device sync. Without it the app never contacts a sync server.
- The server-only variables belong to AI review and are unused while it is off.

Never commit `.env`, `dexie-cloud.json` or `dexie-cloud.key`; they are git-ignored.

## Project layout

```
src/
  pages/        Screens (Home, History, Stats, Decks, Sessions, Settings)
  pages/testing Testing Lab
  pages/meta    Meta screens
  components/   Shared UI, including the mobile bento components
  db/           Dexie schema and the repositories that own every write
  stats/        The single implementation of every statistic
  meta/         Limitless cache, sync queue, matrix, snapshots
  cards/        Card knowledge format, lookups and builder logic
  ai/           AI review client side: parser, anonymization, tools
  utils/        Series grouping, export and restore, log parsing
shared/ai/      Contracts shared by the app and the server functions
server/ai/      AI review server logic
api/ai/         Vercel functions (thin entry points)
scripts/        Maintainer scripts (card data, Limitless probe)
evals/          Hand-annotated fixtures for judging AI reviews
docs/           Design specs, implementation plans, sync checks
```

## Tech stack

React 19, TypeScript, Vite 8, Tailwind 4 with shadcn/ui, React Router 7, Zod 4, Zustand, Dexie (IndexedDB) with the optional Dexie Cloud addon. Tests run on Vitest with fake-indexeddb and Testing Library. Hosting is Vercel: a static app plus two serverless functions that exist only for AI review.

There is no backend of our own and no paid data service.

## Quality

As of v1.10.0:

- `yarn test`: about 2,600 tests in 150 files, all passing.
- `yarn build`: passing.
- `yarn lint`: 18 known errors in older screens (mostly `src/pages/Stats.tsx`). New work is expected not to add any.

What has **not** been verified yet is listed honestly in [`PLAN.md`](PLAN.md): the real two-device sync checks, the browser checks of several milestones, and everything that needs the owner's accounts.

## Privacy

- Match data, decks, plans and pasted game logs stay on the device unless sync is turned on, in which case they go to the owner's own Dexie Cloud database.
- The Meta screens read public tournament data from Limitless Play. Nothing personal is sent.
- AI review is off. When it was built, it anonymized player names on the device before anything left it; see [`AI_REVIEW.md`](AI_REVIEW.md).

## Roadmap

| Milestone | Scope | State |
|---|---|---|
| M1 | Data integrity: series, version identity, reconciliation | Done (v1.5.0) |
| M2 | Testing Lab: manual plans, progress, baseline analysis | Done (v1.6.0) |
| M3 | Meta foundation: Limitless cache, archetype mapping, official import | Done (v1.7.0) |
| M4 | Connected testing: matchup matrix, benchmark, snapshots, plans from the meta | Done (v1.8.0) |
| M5a | Card knowledge foundation | Done (v1.9.0), data file not built |
| M6 | AI review of one game | Done (v1.10.0), off and paused |
| **Testing Lab v2** | Import of selected Live logs, automatic scope against a plan's target archetypes, hypothesis analytics | **Next. Design drafted, awaiting approval** |
| M7, M5b, M8 | Strategic review, deck intelligence, player intelligence | Not designed. M7 is paused |

Priorities changed on 2026-12-22: Testing Lab becomes the core of the app, and AI review work waits. `PLAN.md` will be updated when the Testing Lab v2 design is approved.

## Documentation

| Document | What it covers |
|---|---|
| [`PLAN.md`](PLAN.md) | Status of each milestone and what is still unverified |
| [`DATA_MODEL.md`](DATA_MODEL.md) | Tables, fields, statistics definitions, backup format |
| [`ENVIRONMENT.md`](ENVIRONMENT.md) | Every environment variable and how to set it |
| [`LIMITLESS_INTEGRATION.md`](LIMITLESS_INTEGRATION.md) | The Limitless Play API, rate limits and open confirmations |
| [`CARD_KNOWLEDGE.md`](CARD_KNOWLEDGE.md) | Card data source, licence, builder and owner checklist |
| [`AI_REVIEW.md`](AI_REVIEW.md) | AI review design, safeguards and owner checklist |
| [`docs/sync-verification.md`](docs/sync-verification.md) | Two-device sync scenarios to run by hand |
| [`docs/superpowers/specs/`](docs/superpowers/specs/) | Architecture spec (M1 to M8) and the Testing Lab v2 design |
| [`docs/superpowers/plans/`](docs/superpowers/plans/) | Implementation plan of each milestone |
| [`ESTADO_ACTUAL.md`](ESTADO_ACTUAL.md) | Status snapshot of 2026-12-22, in Spanish |

The interface and most documents are in English. The Testing Lab v2 design and the status snapshot are in Spanish.

## Working on it

- Branches: `feature/`, `fix/`, `chore/`, `hotfix/`. Changes reach `main` through pull requests.
- Commits follow the conventional prefixes (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`) and say what changed for the player.
- Before finishing a change: `yarn test`, `yarn build`, and `yarn lint` compared with the known baseline.
- Database changes declare indexes and tables only. Existing rows are never rewritten in an upgrade, because synced data must not be transformed on one device.
- Nothing deploys automatically.

## Licence and trademarks

No licence has been chosen; all rights are reserved by the author for now.

This is an unofficial fan project. It is not affiliated with, endorsed or sponsored by Nintendo, Creatures Inc., GAME FREAK inc. or The Pokémon Company. Pokémon and Pokémon character names are trademarks of their respective owners.
