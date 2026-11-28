# Pokémon Tracker — Stats & Probability Plan

## Context

We already have a strong MVP foundation for match logging:

- local-first storage in IndexedDB via Dexie
- sessions, decks, deck versions, and match logs
- per-game logging for BO3
- first/second, setup quality, brick level, causes of loss
- prize impact, key prized cards, and playaround quality
- CSV export for later analysis

This is enough to start collecting meaningful data now.

The next step is **not** adding lots of new manual fields. The next step is adding a **computed stats layer** on top of the existing model.

---

## Core principle

We should separate three types of information:

### 1. Observed data
What the user directly logs after a game.

Examples:
- result
- first or second
- setup quality
- brick level
- prize impact
- key prized cards
- turning point
- loss cause

### 2. Derived metrics
Metrics calculated from observed data.

Examples:
- win rate by matchup
- win rate going first vs second
- avoidable loss rate
- decisive prize frequency
- win rate by deck version

### 3. Probability estimates
Metrics computed from deck composition and card roles.

Examples:
- probability a 1-of is in prizes
- probability at least one copy of a 2-of is prized
- probability of opening at least one Basic
- probability of opening a preferred starter
- probability of seeing a key out by turn 2 or turn 3

These should be **computed automatically**, not entered manually.

---

## What probabilities are worth adding

## 1. Prize probabilities by card

We should compute the probability that one or more copies of a card are in prizes based on deck composition.

For a 60-card deck with 6 prize cards, for a card with `k` copies:

```tex
P(at least one prized) = 1 - C(60-k, 6) / C(60, 6)
```

Useful baselines:
- 1-of: ~10%
- 2-of: ~19%
- 3-of: ~27%
- 4-of: ~35%

### Why this matters
This gives us a prior expectation for deck fragility.

### What to compute
- probability at least one copy is prized
- probability exactly N copies are prized
- expected prized copies

### Important
Do **not** ask the user to enter these.
They should be derived automatically from `deckCards` or the imported deck list.

---

## 2. Opening consistency probabilities

This is one of the highest-value additions.

We should compute things like:
- probability of opening at least one Basic
- probability of opening a preferred starter
- probability of seeing a specific card by turn 2
- probability of accessing an out by turn 3

### Why this matters
We already track:
- `setupQuality`
- `brickLevel`

That means we can compare:
- **theoretical consistency**
- **observed consistency**

This gap is strategically useful.

If theory says the deck is consistent but observed logs show frequent bad setups, then the issue may be:
- bad sequencing
- bad mulligan interpretation
- contextual list weakness
- inconsistent self-evaluation of setup quality

---

## 3. Prize impact outcomes

We already collect:
- `prizeImpactLevel`
- `prizePlayaroundQuality`
- `keyPrizedCards`
- `result`

That means we can later compute:
- `P(loss | prizeImpact = decisive)`
- `P(win | key card prized)`
- `P(win | key card prized AND playaround = well_played)`

### Why this matters
This separates:
- deck fragility
- pilot adaptation quality

That is much more valuable than just knowing that a key card was prized.

---

## 4. Role-based probability analysis

This is more useful than card-name-only analysis.

Instead of only asking whether a specific card was prized, we should classify cards by **strategic role**.

Suggested roles:
- starter
- engine
- attacker
- recovery
- gust
- stadium
- draw/search
- pivot
- tech
- finisher
- energy

### What this enables
We can compute:
- probability at least one recovery piece is prized
- probability all gust outs are unavailable
- probability an engine piece is partially locked in prizes
- probability a matchup-specific tech is prized

### Why this matters
The real question is not only:
> What card was prized?

The better question is:
> What strategic function was missing?

---

## What else should be considered

## A. Theoretical vs observed gap

For each deck version, we should compare:
- theoretical prize probabilities
- theoretical opening probabilities
- observed brick rate
- observed setup quality distribution
- observed win rate

This helps avoid overreacting to anecdotes or short runs.

---

## B. Access probability, not just draw probability

A lot of decks do not care only about drawing a card directly.
They care about **accessing an effect** through:
- search
- draw engine
- recursion
- redundancy

This means a later version should model:
- direct copies
- searchable copies
- recoverable copies
- effective outs

The strategic question is often not:
> Did I draw the card?

It is:
> Did I have access to the effect?

---

## C. Known vs unknown prize state

A prized card matters differently depending on whether the player identified it early.

There is a difference between:
- a card being prized
- suspecting it is prized early
- confirming it in midgame
- discovering it too late
- misplaying because of wrong assumptions

### Suggested future field
- `prizeKnowledgeTiming`
  - opening
  - midgame
  - late
  - never confirmed

### Why this matters
It helps separate:
- bad luck
- weak adaptation
- poor information management

---

## D. Matchup-conditioned card importance

A prized card does not have the same value in every matchup.

Examples:
- gust prized may be manageable in one matchup
- the same gust effect may be decisive in another
- a tech only matters in a narrow set of pairings

### Later analysis should support
- `P(loss | card X prized, matchup = Y)`
- `P(prizeImpact >= major | role = tech, matchup = Y)`

This is more useful than generic prize narratives.

---

## What we should add next

## 1. Computed deck stats per deck version

For each deck version, compute and store a derived stats object.

Suggested values:
- total Basics
- total preferred starters
- total draw/search outs
- total gust outs
- total recovery outs
- total pivot outs
- total stadium outs
- count of critical singletons
- count of critical 2-ofs
- prize-risk summary by role

### Why
This becomes the base probability engine.

---

## 2. Role tagging for deck cards

Extend `deckCards` so each card can optionally include metadata such as:
- `role`
- `isCritical`
- `isStarter`
- `isEngine`
- `isTech`
- `isRecovery`
- `isGust`

### Why
This enables better probability and fragility analysis without making logging slower.

---

## 3. Fragility index per deck version

We can build a simple internal score that estimates structural fragility.

Example ingredients:
- number of critical 1-ofs
- scarcity of engine redundancy
- scarcity of recovery
- risk of starter failure
- overdependence on narrow techs

### Why
This is not perfect science, but it is useful for comparing builds.

---

## 4. Expected opening quality model

We should map deck-level opening probabilities against observed setup quality and brick rate.

### Why
Right now setup quality is logged per game, but there is no deck-level expected baseline attached to it.

This would let us compare builds more honestly.

---

## What we should not add yet

## 1. Turn-by-turn probability logging
Too much friction.
Too much hindsight rewriting.
Low reliability.

## 2. Exact prize reconstruction every game
Too slow for between-round logging.
Likely to produce inconsistent data.

## 3. Subjective probability inputs from the user
Examples:
- “How unlucky was this?”
- “How likely did this feel?”

This is noise, not good data.

## 4. Too many new manual fields
The app is strongest when logging stays fast.
If we keep adding inputs, the product will become annoying and people will stop using it correctly.

---

## Current model — strengths

What is already strong:
- versioned deck tracking
- per-game logging for BO3
- first vs second tracking
- setup quality and brick level
- loss cause tracking
- prize impact and playaround fields
- session type tracking
- CSV export discipline

This is already enough to start learning from live data.

---

## Current model — biggest gaps

What is still missing:
- theoretical consistency layer
- role-based deck model
- structured opponent archetype normalization
- prize knowledge timing
- automatic probability engine derived from deck version

---

## Recommended implementation order

### Phase 1
- normalize opponent deck input
- improve archetype selector
- keep variant as optional text

### Phase 2
- add role tagging to `deckCards`
- define critical cards and strategic roles

### Phase 3
- compute prize probabilities from deck version
- compute opening consistency probabilities

### Phase 4
- compare theoretical probabilities vs observed outcomes
- measure deck fragility vs actual performance

### Phase 5
- add matchup-conditioned prize importance analysis
- add more advanced access/effective outs logic

---

## Final recommendation

The next real upgrade is **not** more manual logging complexity.
It is a **computed stats layer from deck versions**.

That gives us:
- better deck evaluation
- better build comparison
- better interpretation of prize events
- better consistency analysis
- better separation between variance and pilot issues

If we do this right, the app stays fast for logging while becoming much stronger analytically.
