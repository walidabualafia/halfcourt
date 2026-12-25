# JSON API

The server has no login. Keep it on a trusted host, bound to loopback.

| Endpoint | Returns |
| --- | --- |
| `GET /healthz` | `{"ok":true}` when the server is up |
| `POST /api/evaluate` | A comparison for one lineup slot over one week |
| `GET /api/league` | The latest ESPN snapshot, when sync is configured |
| `PUT /api/protection` | The updated snapshot after a local protection change |

Start the server with `make dev`, then run these from the project root:

```bash
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS --json @docs/example.json http://127.0.0.1:8080/api/evaluate
```

## Evaluate a week

[`docs/example.json`](docs/example.json) shows the request format.

- The first entry in `players` is the player you might drop. Every other entry is a possible replacement for the whole week.
- Days run from Monday (0) to Sunday (6).
- `open` lists the days this slot is free once its player is removed.
- `margin` is your projection minus your opponent's, before adding this slot.
- Each game is rounded to the nearest tenth. Ties keep the current player.

Requests are limited to 64 KiB. Invalid JSON returns 400, invalid values 422, the wrong content type 415 and oversized requests 413.

## League snapshot

`GET /api/league` answers only requests addressed to localhost that carry an `X-Halfcourt: league` header. This keeps other websites from reading your league through your browser.

The optional `league.board` includes an Eastern `today`, the planning `dates`, a matchup `end` with an `estimated` flag when available, and an `opponent` with roster and usage if reported. Player profiles include today's tip time in epoch milliseconds when scheduled. Use `dates` to index each player's `days` array. The window length varies across matchups. `openSpots` counts vacant non-IR slots. The streaming planner uses this count and candidate `droppable` flags to model multiple acquisitions in a local browser worker. A player pool failure sets `league.poolError` and leaves lineup data available with no waiver candidates. The dashboard calculates assignments and projected margins locally.

For the [trade analyzer](ESPN.md#trade-analyzer), `league.board.capacity` counts starters and bench spots. In daily H2H points leagues, `tradePartners` lists each other team's ID, transaction lock, reported acquisition usage and non-IR player profiles. A missing roster is null. Matchup calendars include today plus 30 future dates. Offers and comparisons stay in the browser and use the same preference revision and expiry as advice.

When enabled, `league.advice` contains a snapshot `revision`, an `expires` timestamp in milliseconds, protected player IDs, up to three `choices` and the latest 30 `history` entries. A choice's `net`, `fortnight` and `month` are fantasy-point changes versus holding through the matchup end, day 14 and day 30 respectively. Missing longer windows are null. A history entry's `actual` is null until all differing starts are graded. Zero starts means the scenario cannot be graded.

For daily H2H points leagues, `league.simulation` holds a pause `reason` or a forecast through `end`. The latter contains `trials`, `win`, `loss`, `tie`, `mine` and `rival` final scores (mean, low and high at the 10th and 90th percentiles), plus `finalStarts`, `target` (median remaining final-day points to tie), `pooled` and `swings`. Each swing's `plays` and `sits` are your win chances conditional on that starter's status. Each simulated advice choice adds `win`. Probabilities use a 0–1 scale. Ignore odds after advice expires or sync fails.

The streaming worker reuses centered prior fantasy-point samples in each board player's optional `errors` and the board's fallback `poolErrors`. Individual trials stay out of the response. `league.calibration` contains `pending` and `graded` counts, a nullable `brier` score and nonempty `bins` with lower percentage boundary, count `n`, mean `expected` probability and `observed` win rate. See [Win probability](ESPN.md#win-probability).

## Local player preferences

`PUT /api/protection` accepts up to 1 KiB of JSON with an integer `player`, the latest `revision` and exactly one of two boolean preferences.

- `protect` controls drop protection for a player on your roster.
- `blacklist` hides a current pickup candidate when true and restores a saved entry when false. `league.advice.blacklist` lists saved IDs and names, including players no longer in the pool. Both planners skip candidates with `blacklisted` set.

The endpoint requires the same localhost Host and Origin, `Content-Type: application/json` and `X-Halfcourt: league`. It updates only this server's SQLite preferences, recalculates recommendations and returns the updated league snapshot. No ESPN request is made.

A missing origin or header returns 403. A changed, expired, refreshing or failed snapshot, invalid player or invalid preference returns 409. Get a fresh snapshot before retrying. The route is unavailable without ESPN configuration.
