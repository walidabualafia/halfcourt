# Changelog

Versions follow [semantic versioning](https://semver.org).

## Unreleased

- Build a streaming plan for the remaining matchup with a user-selected add budget, per-day starting slots, projected margins and longer-term costs.
- Respect daily and matchup limits, eligible players, protections and blacklists throughout each proposed sequence.

- Rank up to three individual free-agent moves in daily H2H points leagues and compare their matchup, 14-day and 30-day gains with holding.
- Blacklist unwanted pickups in both rankings. Search the pool or restore hidden players from the league dashboard.
- Protect players from automatic and manual drops. Inspect a suggested swap in the waiver planner.
- Save hypothetical lineup differences and grade them from official results. Retry incomplete box scores.
- Keep a private SQLite history by default with `make espn`. Use `HALFCOURT_HISTORY_FILE=:memory:` for temporary sessions.
- Compare remaining starts, scores and projected margins for the current matchup.
- See today's starting slots, bench alternatives, tip times and locks. Select another day to preview its lineup.
- Default waiver dates to the matchup window, with a rolling seven-day option. Show how an eligible pickup changes the projected margin.
- Keep the lineup available during player pool outages and settle pending forecasts after the final scheduled game.

## [0.3.0] - 2026-12-22

### Added

- **Season + injuries** forecasts, which estimate minutes gained when regular teammates are out.
- `make backtest`, which replays the season to compare forecast methods.

### Changed

- The container memory limit is now 512 MB.

## [0.2.0] - 2026-12-21

The first published release.

### Added

- ESPN league sync for public and private leagues.
- Waiver planner that ranks pickups by usable starts across your daily lineups.
- Forecast history, scored against final box scores.
- AMD64 and ARM64 images, with an Ansible deployment and rollback.

[0.3.0]: https://github.com/walidabualafia/halfcourt/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/walidabualafia/halfcourt/releases/tag/v0.2.0
