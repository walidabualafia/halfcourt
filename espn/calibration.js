// Resample deviations around the planner's rate, using only earlier periods.
// For sparse players, use a compact sample of the pool's centered deviations.
export function attachVariation(board, model, period) {
  if (!model || !Number.isInteger(period)) return;
  const pool = [];
  for (const p of [...board.roster, ...(board.opponent?.roster ?? []), ...board.candidates]) {
    const games = (model.find(p.id)?.games ?? [])
      .filter((g) => g.period < period && Number.isFinite(g.fp))
      .slice(-30);
    if (games.length < 5) continue;
    const mean = games.reduce((sum, g) => sum + g.fp, 0) / games.length;
    p.errors = games.map((g) => Math.round((g.fp - mean) * 100) / 100);
    pool.push(...p.errors);
  }
  if (!pool.length) return;
  pool.sort((a, b) => a - b);
  const count = Math.min(200, pool.length);
  board.poolErrors = Array.from(
    { length: count },
    (_, i) => pool[Math.floor(((i + 0.5) * pool.length) / count)],
  );
}

export function createCalibration(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS matchup_predictions (
    league INTEGER, season INTEGER, team INTEGER, period INTEGER, opponent INTEGER,
    at INTEGER NOT NULL, win REAL NOT NULL, outcome INTEGER,
    PRIMARY KEY(league,season,team,period,opponent)
  ) WITHOUT ROWID`);
  const save = db.prepare('INSERT OR IGNORE INTO matchup_predictions VALUES(?,?,?,?,?,?,?,NULL)');
  const settle = db.prepare(`UPDATE matchup_predictions SET outcome=?
    WHERE league=? AND season=? AND team=? AND period=? AND opponent=?`);
  const rows = db.prepare(`SELECT win,outcome FROM matchup_predictions
    WHERE league=? AND season=? AND team=?`);
  return {
    settle(raw, cfg) {
      for (const game of raw.schedule ?? []) {
        if (
          !Number.isInteger(game.matchupPeriodId) ||
          !(game.matchupPeriodId < raw.status?.currentMatchupPeriod)
        )
          continue;
        const home = game.home?.teamId === cfg.teamId;
        if (!home && game.away?.teamId !== cfg.teamId) continue;
        const opponent = (home ? game.away : game.home)?.teamId;
        if (!opponent || !['HOME', 'AWAY', 'TIE'].includes(game.winner)) continue;
        // A league tiebreaker can award a winner despite identical point totals.
        const tied =
          Number.isFinite(game.home.totalPoints) && game.home.totalPoints === game.away.totalPoints;
        const outcome = Number(!tied && game.winner === (home ? 'HOME' : 'AWAY'));
        settle.run(outcome, cfg.leagueId, cfg.season, cfg.teamId, game.matchupPeriodId, opponent);
      }
    },
    record(scope, league, report, now) {
      if (
        Number.isFinite(report.win) &&
        Number.isInteger(league.period) &&
        league.board?.opponent?.id
      )
        save.run(...scope, league.period, league.board.opponent.id, now, report.win);
      const all = rows.all(...scope);
      const graded = all.filter((r) => r.outcome !== null);
      const bins = Array.from({ length: 5 }, (_, i) => {
        const group = graded.filter((r) => Math.min(4, Math.floor(r.win * 5)) === i);
        const average = (key) => group.reduce((s, r) => s + r[key], 0) / group.length;
        return group.length
          ? {
              lower: i * 20,
              n: group.length,
              expected: average('win'),
              observed: average('outcome'),
            }
          : null;
      }).filter(Boolean);
      return {
        graded: graded.length,
        pending: all.length - graded.length,
        bins,
        brier: graded.length
          ? graded.reduce((s, r) => s + (r.win - r.outcome) ** 2, 0) / graded.length
          : null,
      };
    },
  };
}
