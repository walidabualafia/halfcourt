<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg" />
    <img src="assets/banner-light.svg" alt="Halfcourt. Which pickup actually fits?" width="100%" />
  </picture>
</p>

<p align="center">
  <a href="https://github.com/walidabualafia/halfcourt/actions/workflows/check.yml"><img src="https://github.com/walidabualafia/halfcourt/actions/workflows/check.yml/badge.svg?branch=main" alt="Check status" /></a>
  <a href="https://github.com/walidabualafia/halfcourt/tags"><img src="https://img.shields.io/github/v/tag/walidabualafia/halfcourt?label=version&color=791c39" alt="Latest version" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/npm_dependencies-0-12664a" alt="Zero npm dependencies" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-5c606b" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="https://walidabualafia.github.io/halfcourt/"><b>Live demo</b></a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="ESPN.md">Connect ESPN</a> ·
  <a href="OPERATIONS.md">Self-host</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

A better player doesn't help if they play on nights when your lineup is already full. Halfcourt syncs your ESPN fantasy basketball league, works out your best lineup for each day, and ranks free agents by the points they would **actually add**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/planner-dark.png" />
  <img src="assets/planner-light.png" alt="The waiver planner ranking free agents by net fantasy points, with minutes gained from injured teammates" />
</picture>

<p align="center"><sub>Sample league with fictional players.</sub></p>

## What it does

- **Plans the current matchup.** Compare remaining starts and projected points with your opponent, see today's suggested lineup and check whether a pickup can close the gap.
- **Estimates your chance of winning.** Run 10,000 simulations of a daily H2H points matchup, see which injuries matter most and compare plans by win chance. [These odds are experimental](ESPN.md#win-probability).
- **Plans a sequence of pickups.** Choose how many acquisitions to spend and see dated adds, drops, usable starts and projected points versus holding your roster.
- **Ranks today's moves.** Protect your core, blacklist unwanted pickups, see up to three free-agent swaps for your H2H points matchup and check what each costs over 14 and 30 days. Decision history grades the saved lineups against holding.
- **Finds trades that help both teams.** [Build a trade or search the league](ESPN.md#trade-analyzer) for better starting lineups. See each team's projected points, starts, required drops and possible free-agent replacements.
- **Counts usable starts.** Solves the daily lineup across every eligible position, so a crowded Wednesday counts for what it's worth.
- **Sees opportunity.** Estimates the minutes a player gains when regular teammates are out, and names who is missing.
- **Keeps score of itself.** Locks forecasts before tipoff, then grades them against final box scores.
- **Shows its evidence.** `make backtest` replays the season using only what was known on each day.
- **Stays private.** Runs on your hardware, only reads from ESPN and never makes a move for you.
- **Stays small.** Plain JavaScript on Node.js with built-in SQLite. No npm packages, no build step.

## Quick start

Try the [live demo](https://walidabualafia.github.io/halfcourt/), or run it with [Node.js](https://nodejs.org) 26 and Make:

```bash
git clone https://github.com/walidabualafia/halfcourt.git
cd halfcourt
make dev
```

Prefer Docker? This runs the same demo:

```bash
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/walidabualafia/halfcourt:v0.3.0
```

Open <http://127.0.0.1:8080>. To use your own league, public or private, run this from the clone:

```bash
make espn
```

The setup asks for your team URL, then serves your dashboard at <http://127.0.0.1:8080/league>. Private leagues need two ESPN session cookies, which stay on your machine. Read [Connect ESPN](ESPN.md) first.

## Does it work?

We test ideas before trusting them. This is the typical miss for one game, forecast one to seven days ahead, for the players a 10-team league would roster:

| Forecast | Typical miss | |
| --- | ---: | --- |
| **Season average** | **11.03 FP** | The default |
| Season + injuries | 11.05 FP | A tie overall |
| Last 30 days | 11.11 FP | |
| Last 15 days | 11.45 FP | |
| Last 7 days | 12.20 FP | Chasing hot weeks costs you |

<sub>One H2H points league, 3,415 player-games averaging 32 FP, 2026–27 season through December 21.</sub>

The injury model earns its place on short-term pickups. For players it raised by a point or more over the next three days, the season average said 16.6, the model said 18.5 and they scored **18.6**. Single games remain noisy, and [the limits are documented](ESPN.md#season--injuries).

## How it works

```mermaid
flowchart LR
    E[ESPN league, pool<br/>and schedule] --> S[Sync<br/>every 30 min]
    S --> M[Injury model]
    M --> O[Lineup optimizer]
    S --> O
    O --> D[Dashboard]
    M --> H[(Forecast history<br/>SQLite)]
    S --> H
    H --> D
```

| Path | What lives there |
| --- | --- |
| [`espn/`](espn/) | League sync, injury model, backtest and forecast history |
| [`ui/`](ui/) | League dashboard and the lineup optimizer |
| [`docs/`](docs/) | The public demo, hosted on GitHub Pages |
| [`server.js`](server.js) | HTTP server and [JSON API](API.md) |
| [`infra/`](infra/) | Ansible and Docker Compose deployment |
| [`test/`](test/) | Tests, including an exhaustive check of the optimizer |

## Self-host it

Halfcourt runs around the clock on an NVIDIA Jetson at home. Version tags build AMD64 and ARM64 images, and Ansible deploys an exact image digest with health checks and rollback. The container has a read-only filesystem, no Linux capabilities and no open network port. See [Setup and operations](OPERATIONS.md).

## Roadmap

- [x] ESPN league sync and daily lineup optimizer
- [x] Forecast history and season backtest
- [x] Minutes gained from injured teammates
- [x] Daily pickup rankings, protected players and decision history
- [x] Multi-move planning within weekly add limits
- [x] Experimental matchup simulation and forecast accuracy tracking
- [ ] Validate and recalibrate win probabilities against completed matchups
- [x] Two-team trade analysis and league-wide trade discovery

See the [changelog](CHANGELOG.md) for what has shipped.

## Contributing

Bug reports, ideas and pull requests are welcome. Start with the [contributing guide](CONTRIBUTING.md). Report security problems [privately](SECURITY.md), and never post ESPN cookies or league exports.

## License

[MIT](LICENSE). Halfcourt is an independent project, not affiliated with or endorsed by ESPN or the NBA. It relies on an unofficial ESPN interface that can change without notice.
