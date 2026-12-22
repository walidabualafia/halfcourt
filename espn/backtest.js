import { absenceModel, adjust, horizon, minGames } from './absences.js';

// Replay the season. Every forecast uses only games played by the day it was made.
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
  {
    key: 'injuries',
    label: 'Season + injuries',
    forecast: (games, made, gains) => adjust(average(games), gains.known),
  },
  {
    // Not usable in practice. Shows the most that better injury news could add.
    key: 'perfect',
    label: 'Season + perfect injury news',
    hypothetical: true,
    forecast: (games, made, gains) => adjust(average(games), gains.perfect),
  },
];

// players: the shape described in absences.js. depth: how many players the league rosters.
export function backtest(players, depth) {
  const model = absenceModel(players);
  const last = Math.max(0, ...players.flatMap((p) => p.games.map((g) => g.period)));
  const samples = [];
  for (let made = 1; made < last; made++) {
    const known = players
      .map((player) => ({
        player,
        log: player.games,
        games: player.games.filter((g) => g.period <= made),
      }))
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
      const team = games.at(-1).team;
      const knownGain = model.gainThen(player, team, made);
      for (const g of targets) {
        const gains = {
          known: knownGain,
          perfect: g.team === team ? model.gainKnowing(player, team, made, g.period) : 0,
        };
        const forecasts = methods.map((m) => m.forecast(games, made, gains));
        samples.push({
          player,
          top: top.has(player),
          ahead: g.period - made,
          actual: g,
          forecasts,
          id: player.id + ':' + g.period,
        });
      }
    }
  }
  return {
    top: summarize(samples.filter((s) => s.top)),
    all: summarize(samples),
    // Picked by the forecast itself, before the result was known.
    boosted: summarize(samples.filter((s) => s.forecasts[boost].fp - s.forecasts[0].fp >= 1)),
  };
}

const boost = methods.findIndex((m) => m.key === 'injuries');

function summarize(samples) {
  if (!samples.length) return null;
  const miss = (s, i) => Math.abs(s.forecasts[i].fp - s.actual.fp);
  const over = (list, value) => list.reduce((n, s) => n + value(s), 0) / list.length;
  const next = samples.filter((s) => s.ahead === 1);
  const rows = methods.map(({ key, label, hypothetical = false }, i) => ({
    key,
    label,
    hypothetical,
    index: i,
    miss: over(samples, (s) => miss(s, i)),
    next: next.length ? over(next, (s) => miss(s, i)) : null,
    bias: over(samples, (s) => s.forecasts[i].fp - s.actual.fp),
    minutes: over(samples, (s) => Math.abs(s.forecasts[i].minutes - s.actual.minutes)),
  }));
  rows.sort((a, b) => a.hypothetical - b.hypothetical || a.miss - b.miss);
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
