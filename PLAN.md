# Pokemon TCG Match Tracker — MVP Project Plan

**Goal:** Mobile-first web app to log Pokemon TCG matches during league rounds or testing sessions. Register a match in 20–60 seconds, store everything locally, export to CSV.

**Target:** Functional MVP in 1–2 days. No analytics in-app. No backend. No cloud sync.

---

## Stack Decision

| Layer | Choice | Why |
|---|---|---|
| Framework | React + TypeScript (strict) | Required |
| Build | Vite | Required |
| Styling | Tailwind CSS | Required |
| Database | **Dexie.js** (IndexedDB wrapper) | See note below |
| State | Zustand | Lightweight, no boilerplate, persists active session |
| Router | React Router v6 | Simple SPA routing |
| Forms | React Hook Form + Zod | Fast forms, typed validation |

### Why Dexie.js, not MongoDB

MongoDB requires a backend or a cloud account (MongoDB Atlas App Services). Neither fits a no-backend, offline-first requirement.

Dexie.js wraps IndexedDB:
- Runs entirely in the browser, no account needed
- ~1 GB storage limit (vs ~5 MB for localStorage)
- MongoDB-like query API: `.where()`, `.equals()`, `.filter()`
- First-class TypeScript support
- Works offline by definition
- Zero config, `npm install dexie`

If cloud sync is ever needed later, PouchDB + CouchDB is a drop-in upgrade path, but that's out of scope for MVP.

---

## Entities & Types

```typescript
// Session
interface Session {
  id: string                   // uuid
  type: SessionType            // 'league' | 'testing' | 'tournament' | 'online'
  location: string
  sessionDate: string          // ISO date string
  myDeckId: string
  myDeckVersionId: string
  goal?: string
  notes?: string
  isActive: boolean
  createdAt: string
}

// Deck
interface Deck {
  id: string
  name: string
  archetype: string
  createdAt: string
}

// DeckVersion
interface DeckVersion {
  id: string
  deckId: string
  versionLabel: string         // e.g. "v1", "Pre-Regionals"
  cardList?: string            // pasted decklist as raw text
  hypothesis?: string
  intendedMeta?: string
  notes?: string
  createdAt: string
}

// MatchLog
interface MatchLog {
  id: string
  sessionId: string

  // Denormalized session context (for CSV export without joins)
  sessionDate: string
  sessionType: SessionType
  location: string
  myDeck: string               // deck name at log time
  myDeckVersion: string        // version label at log time

  // Required fields
  opponentDeck: string
  opponentDeckConfidence: OpponentConfidence  // 'certain' | 'likely' | 'unsure'
  result: MatchResult          // 'win' | 'loss' | 'tie'
  firstOrSecond: 'first' | 'second'
  setupQuality: SetupQuality   // 1-5 scale enum
  brickLevel: BrickLevel       // 'none' | 'mild' | 'moderate' | 'heavy'
  primaryCause: string         // enum — see constants
  avoidableLoss: boolean

  // Optional fields
  format?: GameFormat           // 'standard' | 'expanded' | 'unlimited'
  roundNumber?: number
  gameNumber?: number
  secondaryCause?: string
  pilotScore?: number           // 1-5
  matchupFamiliarity?: Familiarity  // 'new' | 'some' | 'comfortable' | 'expert'
  prizeImpactLevel?: PrizeImpact    // 'none' | 'minor' | 'major' | 'decisive'
  prizeIssueType?: string
  prizePlayaroundQuality?: PlayaroundQuality
  keyPrizedCards?: string
  turningPoint?: string
  keyDecision?: string
  deadCard?: string
  standoutCard?: string
  notes?: string

  createdAt: string
}

// Enums (as string unions)
type SessionType = 'league' | 'testing' | 'tournament' | 'online'
type MatchResult = 'win' | 'loss' | 'tie'
type OpponentConfidence = 'certain' | 'likely' | 'unsure'
type SetupQuality = 1 | 2 | 3 | 4 | 5
type BrickLevel = 'none' | 'mild' | 'moderate' | 'heavy'
type GameFormat = 'standard' | 'expanded' | 'unlimited'
type Familiarity = 'new' | 'some' | 'comfortable' | 'expert'
type PrizeImpact = 'none' | 'minor' | 'major' | 'decisive'
type PlayaroundQuality = 'ignored' | 'attempted' | 'well_played'
```

---

## Primary Cause Enum (constant list)

These are dropdown options for `primaryCause` and `secondaryCause`:

- `setup_brick` — Couldn't set up
- `prize_trade_lost` — Lost prize trade
- `misplay` — Pilot error
- `outpaced` — Opponent was faster
- `matchup_disadvantage` — Bad matchup
- `list_issue` — Wrong list for meta
- `prized_key_card` — Key card was prized
- `opponent_luck` — Opponent opened perfectly
- `correct_loss` — Everything played correctly, lost anyway

---

## Project Structure

```
lets-get-serious/
├── index.html
├── vite.config.ts
├── tailwind.config.ts
├── tsconfig.json
├── package.json
├── PLAN.md
└── src/
    ├── main.tsx
    ├── App.tsx
    │
    ├── types/
    │   └── index.ts             # All interfaces and type unions
    │
    ├── constants/
    │   └── enums.ts             # Dropdown option arrays for all enums
    │
    ├── db/
    │   └── database.ts          # Dexie schema and db instance
    │
    ├── hooks/
    │   ├── useActiveSession.ts  # Zustand slice for active session
    │   ├── useDecks.ts          # CRUD for decks + versions via Dexie
    │   └── useMatches.ts        # CRUD for match logs via Dexie
    │
    ├── utils/
    │   └── exportCsv.ts         # CSV serialization and download trigger
    │
    ├── components/
    │   └── ui/
    │       ├── BigButton.tsx    # Large tap-friendly button
    │       ├── SelectField.tsx  # Styled dropdown
    │       ├── TextField.tsx    # Styled text input
    │       ├── TextareaField.tsx
    │       └── RadioGroup.tsx   # For first/second, result
    │
    └── pages/
        ├── Home.tsx             # Active session banner + 4 action buttons
        ├── CreateSession.tsx    # Session creation form
        ├── QuickLogMatch.tsx    # Required fields only — target 30s
        ├── FullLogMatch.tsx     # All fields — optional deeper log
        ├── MatchHistory.tsx     # List of matches, edit + duplicate
        ├── DeckVersions.tsx     # Create deck + versions, paste decklist
        └── ExportCsv.tsx        # Export all / by session
```

---

## Screens Detail

### Home
- Banner showing active session (deck, version, type, location)
- Button: **Quick Log Match** (primary, large)
- Button: Full Log Match (secondary)
- Button: Match History
- Button: Deck Versions
- Button: Export CSV
- Button: End Session / Create New Session

### Create Session
1. Session Type — dropdown (league / testing / tournament / online)
2. My Deck — dropdown populated from saved decks + "Add New"
3. My Deck Version — dropdown filtered by selected deck + "Add New"
4. Location — text input
5. Session Date — date picker (defaults to today)
6. Goal — optional textarea
7. **Start Session** button → sets active session in Zustand + Dexie

### Quick Log Match (target: 30 seconds)
Required fields only, in order of importance:
1. Opponent Deck — text input with autocomplete from history
2. Result — 3 big tap buttons: WIN / LOSS / TIE
3. First or Second — 2 big tap buttons: FIRST / SECOND
4. Setup Quality — 1–5 tap buttons labeled (1=bricked, 5=perfect)
5. Brick Level — 4 tap buttons (none / mild / moderate / heavy)
6. Primary Cause — dropdown
7. Avoidable Loss — YES / NO toggle
8. Prize Impact (optional) — dropdown, collapsible
9. Critical Spot (optional) — text, collapsible
10. **Save** → back to Home

### Full Log Match
Everything in Quick Log Match plus all optional fields exposed.

### Match History
- List sorted by `createdAt` desc
- Each item: opponent deck | result | round | date
- Tap → edit form (same as full log form pre-filled)
- Duplicate button → pre-fills quick log form with same session/deck context

### Deck Versions
- List of decks with versions nested
- Create Deck: name + archetype
- Create Version: label + hypothesis + intended meta + paste decklist + notes
- Edit / Archive (soft delete)

### Export CSV
- Export All Matches button → downloads full CSV
- Export by Session → dropdown of sessions → downloads filtered CSV
- Shows row count before export

---

## Dexie Database Schema

```typescript
// src/db/database.ts
import Dexie, { Table } from 'dexie'
import type { Session, Deck, DeckVersion, MatchLog } from '../types'

class PokemonTrackerDB extends Dexie {
  sessions!: Table<Session>
  decks!: Table<Deck>
  deckVersions!: Table<DeckVersion>
  matchLogs!: Table<MatchLog>

  constructor() {
    super('pokemon-tracker')
    this.version(1).stores({
      sessions:     '&id, isActive, createdAt',
      decks:        '&id, name, createdAt',
      deckVersions: '&id, deckId, createdAt',
      matchLogs:    '&id, sessionId, createdAt, result',
    })
  }
}

export const db = new PokemonTrackerDB()
```

---

## CSV Format

```
id, session_id, session_date, session_type, location,
my_deck, my_deck_version,
opponent_deck, opponent_deck_confidence,
format, round_number, game_number,
result, first_or_second,
setup_quality, brick_level, primary_cause, secondary_cause,
avoidable_loss, pilot_score, matchup_familiarity,
prize_impact_level, prize_issue_type, prize_playaround_quality, key_prized_cards,
turning_point, key_decision, dead_card, standout_card,
notes, created_at
```

All fields present even if empty (empty string for optionals). Boolean fields: `true`/`false`. Numeric fields: raw number.

---

## Mock Data

Seed on first load (if db is empty):

- 2 Decks: "Charizard ex" (archetype: `charizard-ex`) and "Lost Zone Box" (archetype: `lzb`)
- 1 Version each: `v1 — Pre-League`
- 1 Active Session: type `league`, location `Liga Semanal`, today's date
- 5 MatchLogs mixed results against `Gardevoir ex`, `Regidrago VSTAR`, `Iron Hands ex`

---

## Zustand Store Shape

```typescript
interface ActiveSessionStore {
  activeSession: Session | null
  activeDeck: Deck | null
  activeVersion: DeckVersion | null
  setActiveSession: (s: Session, d: Deck, v: DeckVersion) => void
  clearSession: () => void
}
```

Persisted via `zustand/middleware/persist` with localStorage (tiny, just IDs + labels).

---

## Build Sequence (Day 1 → Day 2)

### Day 1 — Core Data Flow
- [ ] Scaffold Vite + React + TS + Tailwind
- [ ] Install: `dexie`, `zustand`, `react-router-dom`, `react-hook-form`, `zod`, `uuid`
- [ ] Define all types in `src/types/index.ts`
- [ ] Define all enum constants in `src/constants/enums.ts`
- [ ] Set up Dexie DB + seed mock data
- [ ] Set up Zustand active session store
- [ ] Build base UI components (BigButton, SelectField, TextField, RadioGroup)
- [ ] Build Create Session page
- [ ] Build Quick Log Match page
- [ ] Wire up Home page with active session banner

### Day 2 — History, Decks, Export
- [ ] Build Match History page (list + edit)
- [ ] Build Deck Versions page (CRUD)
- [ ] Build Export CSV page + download utility
- [ ] Add autocomplete to opponent deck field from history
- [ ] Test full flow: create session → log 3 matches → export CSV
- [ ] Responsive QA on mobile viewport

---

## V2 — PokeWallet API Integration

**API:** `https://api.pokewallet.io` — REST, JSON, requires `X-API-Key` header.
**Key endpoint:** `GET /search?q={query}` — search cards by name, returns pricing + metadata.
**Auth:** Store key in `VITE_POKEWALLET_API_KEY` env var.
**Rate limits:** Free tier 100 req/hr / 1,000 req/day.

**Planned use cases for v2:**
- Deck builder: search cards by name when creating a DeckVersion instead of pasting raw text
- Quick Log: autocomplete opponent deck name with official card images
- DeckVersion view: render full card art from the API for the saved decklist

> Note: API key will be exposed in the browser bundle — acceptable for a personal tool. Do not commit keys.

---

## Out of Scope (do not build)

- Analytics, charts, or aggregations in-app
- Cloud sync
- Authentication / login
- Push notifications
- Filters or search in history
- Prize card detail tracking beyond impact level
- Per-turn notes
- Image uploads
- PWA / offline install (nice to have later)

---

## Stats System — Implementation Plan

The goal is a **computed stats layer** on top of the existing match log model. Three tiers of information:

1. **Observed data** — what the user logs after each game (already implemented)
2. **Derived metrics** — win rates, loss attribution, etc. computed from observed data
3. **Probability estimates** — computed from deck composition and card roles

The system should stay fast to log. New fields must be optional and derived automatically where possible.

Reference document: `pokemon_tracker_stats_plan.md`

---

### Phase 1 — Opponent Archetype Normalization ✅

**Problem:** `opponentDeck` is free text. "Charizard", "Char ex", "Charizard ex" all represent the same archetype. This makes matchup analytics unreliable and grouped win-rate stats noisy.

**Approach:** Maintain a canonical `META_ARCHETYPES` list of known Standard meta decks. Surface it as autocomplete suggestions in the opponent deck input — on top of existing history-based suggestions. The user still types freely but is nudged toward canonical names.

**Changes:**

| File | Change |
|---|---|
| `src/constants/enums.ts` | Add `META_ARCHETYPES` — array of `{ value, label }` for ~25 known archetypes |
| `src/pages/QuickLogMatch.tsx` | Update `handleOpponentChange` to merge archetype suggestions + history suggestions; archetype matches surface first |
| `src/pages/FullLogMatch.tsx` | Add the same autocomplete (previously had plain Input with no suggestions) |

**What this unlocks:**
- Reliable matchup win-rate analysis: `P(win | opponentDeck = X)`
- Opponent distribution per location and session type
- Meta read across sessions with normalized archetype names

**What it does NOT do:** Force normalization. The user can still log any free text. The list guides without constraining.

---

### Phase 2 — Role Tagging on Deck Cards ✅

**Problem:** `DeckCard` has no semantic context. Without knowing what each card does, we cannot compute role-based prize probabilities, opening consistency by function, or deck fragility scores.

**Approach:** Extend `DeckCard` with optional `role` and `isCritical` fields. Add per-card inline role tagging UI in the deck version dialogs — below the textarea, once a valid deck list has been pasted. Roles are never required; the system works without them but improves with them.

**Data model change:**

```typescript
// Added to src/types/index.ts
export type CardRole =
  | 'starter' | 'engine' | 'attacker' | 'recovery'
  | 'gust' | 'stadium' | 'draw_search' | 'pivot'
  | 'tech' | 'finisher' | 'energy' | 'other'

// Extended DeckCard
export interface DeckCard {
  // ...existing fields...
  role?: CardRole
  isCritical?: boolean
}
```

No Dexie schema migration needed — `deckCards` already stores `DeckCard[]` as a JSON blob; adding optional fields is backwards-compatible.

**Changes:**

| File | Change |
|---|---|
| `src/types/index.ts` | Add `CardRole` type; extend `DeckCard` |
| `src/constants/enums.ts` | Add `CARD_ROLES` array with display labels |
| `src/pages/DeckVersions.tsx` | Add `roleMap` state; show per-card role select + critical star toggle below the decklist textarea; merge role data into `deckCards` on save; pre-populate from existing `deckCards` when editing a version |

**UI in the deck version dialog:**
- Appears automatically when parsedCards.length > 0 (deck list has been pasted)
- Shows each unique card with: quantity | name | role dropdown (native select) | ★ critical toggle
- Roles persist into `DeckCard.role` and `DeckCard.isCritical` via `resolveImport`

**What this unlocks:**
- Role-grouped prize probability: `P(at least one starter prized)`, `P(no gust available)`
- Fragility index: weighted count of critical singletons, engine redundancy gaps
- Phase 3 probability engine (requires roles to produce meaningful stats)

---

### Phase 3 — Prize & Opening Probability Engine (future)

**Requires:** Phase 2 role tagging complete and enough deck versions with tagged cards.

**What to build:**
- Hypergeometric prize probability per card: `P(at least one prized) = 1 - C(60-k, 6) / C(60, 6)`
- Probability per role: `P(all gust outs prized)`, `P(starter available)`
- Opening hand probability: `P(at least one starter in opening 7)`
- Fragility index per deck version: weighted score from critical singletons, engine redundancy, starter density

**Where to display:** Deck version detail view — a derived stats panel below the card list.

---

### Phase 4 — Theoretical vs Observed Gap (future)

**Requires:** Phase 3 probability engine + enough logged matches per deck version.

**What to build:**
- Compare theoretical consistency (from Phase 3) against observed: brick rate, setup quality distribution, win rate
- Flag versions where empirical results diverge from theoretical predictions
- Helps distinguish: bad sequencing, inconsistent self-evaluation, structural list weakness

---

### Phase 5 — Matchup-Conditioned Prize Analysis (future)

**Requires:** Phases 1–3 complete and significant logged data.

**What to build:**
- `P(loss | card X prized, matchup = Y)` — how decisive is a prized card in specific matchups
- `P(prizeImpact >= major | role = tech, matchup = Y)` — role-level prize importance by matchup
- This separates deck fragility from matchup-specific vulnerability

---

### Explicitly out of scope for all phases

- Turn-by-turn probability logging (too much friction, unreliable recall)
- Exact prize reconstruction every game (too slow for between-round logging)
- Subjective probability inputs from the user ("how unlucky was this?") — noise, not data
- New required logging fields — logging must stay fast

---

## Dependencies

```json
{
  "dependencies": {
    "dexie": "^4.0.8",
    "react": "^18.3.1",
    "react-dom": "^18.3.1",
    "react-hook-form": "^7.53.0",
    "react-router-dom": "^6.26.2",
    "uuid": "^10.0.0",
    "zod": "^3.23.8",
    "zustand": "^5.0.0"
  },
  "devDependencies": {
    "@hookform/resolvers": "^3.9.0",
    "@types/react": "^18.3.5",
    "@types/react-dom": "^18.3.0",
    "@types/uuid": "^10.0.0",
    "@vitejs/plugin-react": "^4.3.1",
    "autoprefixer": "^10.4.20",
    "postcss": "^8.4.45",
    "tailwindcss": "^3.4.10",
    "typescript": "^5.5.3",
    "vite": "^5.4.3"
  }
}
```
