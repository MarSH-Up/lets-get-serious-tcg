# Limitless Play integration notes

Discovery findings from live probes on 2026-11-28 and 2026-11-29. M1 ships only the contract (`src/providers/types.ts`), the Zod schemas and mappers (`src/providers/limitlessPlay.schemas.ts`) and anonymized fixtures. There is no network code yet; that arrives in M3. Architecture context: spec sections 4, 6.3 and 6.5.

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
