# Let's Get Serious: Plan

The original MVP plan (a mobile-first match logger) has long been delivered and is no longer maintained here. The living roadmap is the architecture spec:

**`docs/superpowers/specs/2026-11-29-lgs-competitive-lab-architecture-design.md`**

It fixes the contracts every milestone shares (series, statistics, archetypes, plans, sync). Each milestone has its own design and implementation plan under `docs/superpowers/`. Data and statistics definitions live in `DATA_MODEL.md`; environment variables in `ENVIRONMENT.md`.

## Milestone status

| Milestone | Scope | Status |
|---|---|---|
| M1 | Data integrity and foundation (series, version identity, reconciliation) | Done (v1.5.0) |
| M2 | Testing Lab: manual testing plans, progress, baseline analysis, templates, bundle v3 | Done (v1.6.0), merged into the M3 line; pending the Chrome and sync checks |
| M3 | Meta intelligence foundation: Limitless Play cache and sync queue, archetype mapping, competitive periods, official import, bundle v4 | Done (v1.7.0), pending the Chrome check and the browser confirmations in `LIMITLESS_INTEGRATION.md` |
| M4 | Connected testing: matchup matrix, trends, archetype page, benchmarking ("You vs the field"), meta snapshots, plans from the meta, bundle v5 | Done (v1.8.0), pending the Chrome check and the Dexie Cloud sync check for `metaSnapshots` (`docs/sync-verification.md`, M4 section) |
| M5a | Card knowledge foundation: TCGdex builder, committed artifact format, pure lookups and coverage, Settings "Card data" section | Done (v1.9.0), pending the owner's network steps: the TCGdex probe, the first real artifact build (then run `server/ai/cardKnowledgeArtifact.test.ts`, which checks the real file only once it exists) and the checks listed in `CARD_KNOWLEDGE.md` ("Pending verification by the owner"), plus the Chrome check |
| M5b | Deck intelligence | Planned |
| M6 | AI review foundation: parser v2 with anonymization, one-game manual review through a stateless server function with closed read-only data tools, `aiReviews` with per-finding feedback, consent, dev mock, eval fixtures, bundle v6 | Done (v1.10.0), off in production: pending the Chrome check with the dev mock and the owner's checklist in `AI_REVIEW.md` (sync scenarios S-AI1 to S-AI4, OpenAI project with an enforced hard limit, Vercel variables, the blocking database binding check before `DATABASE_CLAIM_VERIFIED` can be set, one real review) |
| M7 | Strategic review | Planned |
| M8 | Player intelligence (skill objectives) | Planned |

Priority order: M1, M2, M3, M4, M5a, M6, M7, M5b, M8.
