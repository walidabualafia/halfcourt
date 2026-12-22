# Halfcourt

A fantasy basketball waiver planner for head-to-head points leagues. Compare a player on your roster with free agents over the coming week. Count only the games that fit in your last utility slot.

![Halfcourt showing the projected weekly gain from a waiver move](assets/waivers.png)

## Try a decision

With Node.js 26 and Make installed, run `make dev` and open [localhost on port 8080](http://127.0.0.1:8080). The application has no npm dependencies. Run `make test` to check the scoring engine and API.

1. In the example, Cam Spencer has two usable starts at 26.4 points each. Toumani Camara has three at 24. The extra start is worth a net 19.2 points.
2. Open Friday's utility slot, or switch Spencer to the 34-minute role. The recommendation changes to keeping him.
3. Edit the JSON under **Edit projections and game days** to compare your own players. Changes stay in memory until refresh. Applying a custom scenario replaces the sample role buttons with your own minutes.

The example is synthetic. No league logins, live NBA data or transactions are involved. Projections are inputs to this version, and the result is a points comparison with all other starters held fixed.

## Sync an ESPN basketball league

Run `make espn` with Node.js 26, Python 3 and Make on a trusted Mac or Linux host. Follow the prompts, then open [your league](http://127.0.0.1:8080/league). The server reads the league at startup and every 30 minutes. Inspect each roster, injury flags, standings, current matchup and league rules. The waiver planner on `/league` ranks pickups for your selected roster spot over the next seven full days. It uses historical averages and your league’s starting slots. The demo at `/` still uses separate projections.

The Jetson deployment also records a forecast for each player before tipoff and scores it against the final box score. The Mac is for development only and keeps no history. See [Forecast history](ESPN.md#forecast-history).

Run `make backtest` to see which average has predicted this season's games best. See [Backtest the averages](ESPN.md#backtest-the-averages).

Read the [private league and Jetson setup](ESPN.md) before supplying any session credentials. The integration is optional. The public demo has no access to it.

## Architecture

```mermaid
flowchart TD
    S[Shared scoring module] --> P[GitHub Pages demo]
    S --> A[Node HTTP API]
    A --> T[Tests on pull requests]
    T --> R[Version tag]
    R --> I[AMD64 and ARM64 image in GHCR]
    I --> D[Release digest in Git]
    D --> M[Ansible on the operator laptop]
    M --> J[Docker Compose on Jetson]
```

| Path | Responsibility |
| --- | --- |
| [docs/engine.js](docs/engine.js) | Validate a week, score each candidate, keep the incumbent on ties |
| [docs/](docs/) | Static demo with relative asset paths for GitHub Pages |
| [espn/](espn/) | Read ESPN basketball data, keep a filtered snapshot in memory and record forecast history |
| [ui/](ui/) | Local league dashboard, outside the public Pages directory |
| [server.js](server.js) | Serve the planner, health endpoint and JSON API |
| [test/](test/) | API contract, bad inputs, 128 weekly schedules × two rotation scenarios |
| [infra/](infra/) | SSH inventory, Docker preflight, Compose template, rollout and recovery |
| [.github/workflows/](.github/workflows/) | GitHub-hosted checks and tagged container releases |

The browser and the API import the same pure JavaScript module. The Pages demo can run without contacting your home network. The Jetson serves a private copy and offers an API for local data pipelines. Both use the CPU. A GPU can be added later for model inference if benchmarks justify it.

## API

Start the server, then run the following from another terminal in the project root.

```bash
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS --json @docs/example.json http://127.0.0.1:8080/api/evaluate
```

The first entry in `players` is the player being considered for a drop. Each other entry is a possible replacement for the entire week. Days are zero-indexed from Monday through Sunday. The `open` list describes availability after removing this slot's player. The starting `margin` is your projection minus the opponent's projection before adding this slot. Each game is rounded to the nearest tenth. A tie preserves the move, then respects the order of alternatives.

The server accepts up to 64 KiB of JSON. It has no login, persistence, analytics beacons or third-party scripts. Keep it private. Never put a league cookie, real roster export or API token under `docs/`.

## Development

- Create a feature branch. Run `make dev` and refresh the browser after UI changes.
- Add a regression test next to the behavior you change. Run `make test`.
- Open a pull request. Checks also run on pushes to main. If enabled, Pages follows the docs directory on main.
- Tag reviewed releases only. A passing release publishes an image to GHCR. An operator promotes an exact digest through Ansible.

See [Setup and operations](OPERATIONS.md) for the first push, Pages setup, release process and rollback.

## Next milestones

1. **Availability modeling** — Estimate minutes and return dates, and model waiver clearance and transaction timing.
2. **Projection models** — Beat the recorded averages on minutes and fantasy points, using only what was known before tipoff.
3. **Roster optimization** — Model multiple eligible positions and acquisition limits, then replay past decisions with the information available at lock.
4. **Matchup simulation** — Estimate uncertainty and test calibration before displaying win probabilities.
