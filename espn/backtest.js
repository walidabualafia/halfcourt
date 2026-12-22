// Replay the season. Every forecast uses only games played by the day it was made.
const horizon = 7; // The planner looks one to seven days ahead.
const minGames = 5;
const mean = (list, key) => list.reduce((n, g) => n + g[key], 0) / list.length;

// ESPN's "last 7 days" covers today and the seven days before it.
function recent(games, made, days) {
  const list = games.filter((g) => g.period >= made - days);
  return list.length ? list : games; // The planner also falls back to the season.
}
const average = (list) => ({ fp: mean(list, 'fp'), minutes: mean(list, 'minutes') });

export const methods = [
  { key: 'season', label: 'Season average', forecast: (games) => average(games) },
  ...[7, 15, 30].map((days) => ({
    key: String(days),
    label: 'Last ' + days + ' days',
    forecast: (games, made) => average(recent(games, made, days)),
  })),
  {
    key: 'blend',
    label: 'Half season, half last 15',
    forecast(games, made) {
      const a = average(games),
        b = average(recent(games, made, 15));
      return { fp: (a.fp + b.fp) / 2, minutes: (a.minutes + b.minutes) / 2 };
    },
  },
  {
    key: 'role',
    label: 'Last 15 minutes x season rate',
    forecast(games, made) {
      const season = average(games);
      const { minutes } = average(recent(games, made, 15));
      return { fp: (minutes * season.fp) / season.minutes, minutes };
    },
  },
];

// logs: one list of { period, fp, minutes } per player, oldest first. depth: how many players the league rosters.
export function backtest(logs, depth) {
  const last = Math.max(0, ...logs.flat().map((g) => g.period));
  const samples = [];
  for (let made = 1; made < last; made++) {
    const known = logs
      .map((log, player) => ({ player, log, games: log.filter((g) => g.period <= made) }))
      .filter(({ games }) => games.length >= minGames);
    // Rank on what was known that day. Today's rosters would favor players who broke out since.
    const top = new Set(
      known
        .map(({ player, games }) => ({ player, fp: mean(games, 'fp') }))
        .sort((a, b) => b.fp - a.fp)
        .slice(0, depth)
        .map((x) => x.player),
    );
    for (const { player, log, games } of known) {
      const targets = log.filter((g) => g.period > made && g.period <= made + horizon);
      if (!targets.length) continue;
      const forecasts = methods.map((m) => m.forecast(games, made));
      for (const g of targets)
        samples.push({
          player,
          top: top.has(player),
          ahead: g.period - made,
          actual: g,
          forecasts,
          id: player + ':' + g.period,
        });
    }
  }
  return {
    top: summarize(samples.filter((s) => s.top)),
    all: summarize(samples),
  };
}

function summarize(samples) {
  if (!samples.length) return null;
  const miss = (s, i) => Math.abs(s.forecasts[i].fp - s.actual.fp);
  const over = (list, value) => list.reduce((n, s) => n + value(s), 0) / list.length;
  const next = samples.filter((s) => s.ahead === 1);
  const rows = methods.map(({ key, label }, i) => ({
    key,
    label,
    index: i,
    miss: over(samples, (s) => miss(s, i)),
    next: next.length ? over(next, (s) => miss(s, i)) : null,
    bias: over(samples, (s) => s.forecasts[i].fp - s.actual.fp),
    minutes: over(samples, (s) => Math.abs(s.forecasts[i].minutes - s.actual.minutes)),
  }));
  rows.sort((a, b) => a.miss - b.miss);
  const best = rows[0].index;
  // One player supplies many overlapping samples. Group by player so the
  // margin of error reflects the number of players, not the number of rows.
  for (const row of rows) {
    const gap = row.miss - rows[0].miss;
    const groups = new Map();
    for (const s of samples)
      groups.set(
        s.player,
        (groups.get(s.player) ?? 0) + miss(s, row.index) - miss(s, best) - gap,
      );
    const error = Math.sqrt([...groups.values()].reduce((n, d) => n + d * d, 0)) / samples.length;
    row.gap = gap;
    row.margin = 2 * error;
    row.tied = gap <= row.margin;
    delete row.index;
  }
  return {
    rows,
    players: new Set(samples.map((s) => s.player)).size,
    games: new Set(samples.map((s) => s.id)).size,
    typical: over(samples, (s) => s.actual.fp),
  };
}
