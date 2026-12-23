# JSON API

The server has no login. Keep it on a trusted host, bound to loopback.

| Endpoint | Returns |
| --- | --- |
| `GET /healthz` | `{"ok":true}` when the server is up |
| `POST /api/evaluate` | A comparison for one lineup slot over one week |
| `GET /api/league` | The latest ESPN snapshot, when sync is configured |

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

The optional `league.board` includes an Eastern `today`, the planning `dates`, a matchup `end` with an `estimated` flag when available, and an `opponent` with roster and usage if reported. Player profiles include today's tip time in epoch milliseconds when scheduled. Use `dates` to index each player's `days` array. The window length varies across matchups. A player pool failure sets `league.poolError` and leaves lineup data available with no waiver candidates. The dashboard calculates assignments and projected margins locally.
