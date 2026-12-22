// Estimate the minutes a player gains when regular teammates are out.
//
// players: [{ id, group, games: [{ period, team, fp, minutes }] }], games played
// only, oldest first. group is 0 for guards, 1 for forwards, 2 for centers.
const regular = 12; // Average minutes before an absence counts.
export const minGames = 5;
export const horizon = 7; // The planner looks one to seven days ahead.

// Players near a full workload have little left to gain, and players outside
// the rotation rarely enter it. Chosen on the first half of 2026-27 backtests.
const room = (minutes) => (Math.max(0, 34 - minutes) / 10) * Math.min(1, minutes / 15);

export function absenceModel(players) {
  const teams = new Map();
  for (const p of players) {
    p.played = new Set(p.games.map((g) => g.period));
    for (const g of p.games) {
      if (!teams.has(g.team)) teams.set(g.team, { periods: new Set(), members: new Set() });
      teams.get(g.team).periods.add(g.period);
      teams.get(g.team).members.add(p);
    }
  }
  for (const t of teams.values()) t.periods = [...t.periods].sort((a, b) => a - b);

  // What was known about a player after the games of day `made`.
  function known(p, made, least = 3) {
    let n = 0,
      minutes = 0,
      team;
    for (const g of p.games) {
      if (g.period > made) break;
      n++;
      minutes += g.minutes;
      team = g.team;
    }
    return n >= least ? { team, minutes: minutes / n } : null;
  }

  // Average minutes left behind by absent regulars, by position group.
  function vacated(team, made, absent) {
    const total = [0, 0, 0];
    for (const p of teams.get(team)?.members ?? []) {
      if (!absent(p)) continue;
      const k = known(p, made);
      if (k?.team === team && k.minutes >= regular) total[p.group] += k.minutes;
    }
    return total;
  }
  const cache = new Map();
  function actual(team, period) {
    const key = team + ':' + period;
    if (!cache.has(key))
      cache.set(
        key,
        vacated(team, period - 1, (p) => !p.played.has(period)),
      );
    return cache.get(key);
  }

  // Compare with the absences already reflected in the player's own average.
  function features(p, made, team, now) {
    const k = known(p, made, minGames);
    if (!k) return null;
    const usual = [0, 0, 0];
    let n = 0;
    for (const g of p.games) {
      if (g.period > made) break;
      if (g.team !== team) continue;
      n++;
      actual(team, g.period).forEach((v, i) => (usual[i] += v));
    }
    if (!n) return null;
    const extra = now.map((v, i) => v - usual[i] / n);
    const same = extra[p.group];
    const scale = room(k.minutes) / 24;
    return {
      minutes: k.minutes,
      x: [same * scale, (extra[0] + extra[1] + extra[2] - same) * scale],
    };
  }

  // Minutes left by regulars who missed the team's latest game, other than `p`.
  // This was public on day `made`, while past injury reports are unavailable.
  const missing = new Map();
  function missedLatest(p, team, made) {
    const key = team + ':' + made;
    if (!missing.has(key)) {
      const latest = teams.get(team)?.periods.findLast((d) => d <= made);
      const absent = (q) => latest !== undefined && !q.played.has(latest);
      missing.set(key, { total: vacated(team, made, absent), absent });
    }
    const { total, absent } = missing.get(key);
    if (!absent(p)) return total;
    const own = vacated(team, made, (q) => q === p);
    return total.map((v, i) => v - own[i]);
  }

  // Learn from the forecasts the planner makes: absences known on one day,
  // minutes played over the next seven. Some teammates return in that time, so
  // fitting to who actually sat out would promise too many minutes.
  const rows = [];
  for (const p of players) {
    const first = p.games[minGames - 1]?.period ?? Infinity;
    for (let made = first; made < p.games.at(-1).period; made++) {
      const targets = p.games.filter((g) => g.period > made && g.period <= made + horizon);
      if (!targets.length) continue;
      const { team } = known(p, made);
      const f = features(p, made, team, missedLatest(p, team, made));
      if (f) for (const g of targets) rows.push({ period: g.period, x: f.x, y: g.minutes - f.minutes });
    }
  }
  rows.sort((a, b) => a.period - b.period);
  // Least squares with two weights, using only games finished by day `made`.
  const fits = new Map();
  function fit(made) {
    if (fits.has(made)) return fits.get(made);
    let a = 5,
      b = 0,
      d = 5,
      u = 0,
      v = 0,
      n = 0;
    for (const { period, x, y } of rows) {
      if (period > made) break;
      a += x[0] * x[0];
      b += x[0] * x[1];
      d += x[1] * x[1];
      u += x[0] * y;
      v += x[1] * y;
      n++;
    }
    const det = a * d - b * b;
    const weights = n < 1000 ? [0, 0] : [(d * u - b * v) / det, (a * v - b * u) / det];
    fits.set(made, weights);
    return weights;
  }

  function gain(p, team, made, now) {
    const f = features(p, made, team, now);
    if (!f) return 0;
    const w = fit(made);
    return Math.min(12, Math.max(-0.4 * f.minutes, w[0] * f.x[0] + w[1] * f.x[1]));
  }

  const byId = new Map(players.map((p) => [p.id, p]));
  return {
    // Minutes gained on `team`, given a test for who is out. Uses games through `made`.
    gain: (p, team, made, absent) => gain(p, team, made, vacated(team, made, absent)),
    // The same for a past day, from who missed the latest game.
    gainThen: (p, team, made) => gain(p, team, made, missedLatest(p, team, made)),
    // The same, with perfect knowledge of who played that day.
    gainKnowing: (p, team, made, period) =>
      gain(p, team, made, vacated(team, made, (q) => !q.played.has(period))),
    find: (id) => byId.get(id),
    isRegular(p, team) {
      const k = known(p, Infinity);
      return k?.team === team && k.minutes >= regular;
    },
  };
}

export function adjust(line, minutes) {
  if (!(line.minutes > 0)) return { ...line };
  const total = Math.max(0, line.minutes + minutes);
  return { ...line, minutes: total, fp: (line.fp * total) / line.minutes };
}

const round = (n) => Math.round(n * 100) / 100;

// people: Map of id -> { name, team, out, season }, as reported by ESPN now.
// Returns a line for everyone with a season average, so accuracy is comparable.
export function injuryLines(model, people) {
  const out = new Map();
  for (const [id, { name, team, out: isOut }] of people) {
    const p = isOut && model.find(id);
    if (p && model.isRegular(p, team)) out.set(id, { name, team });
  }
  const lines = new Map();
  for (const [id, { team, season }] of people) {
    if (!Number.isFinite(season?.fp)) continue;
    const p = model.find(id);
    const gain = p ? model.gain(p, team, Infinity, (q) => q.id !== id && out.has(q.id)) : 0;
    const line = adjust(season, gain);
    lines.set(id, {
      ...line,
      fp: round(line.fp),
      ...(Number.isFinite(line.minutes) && { minutes: round(line.minutes) }),
      gain: line.minutes > 0 ? round(line.minutes - season.minutes) : 0,
      out: [...out].filter(([q, o]) => q !== id && o.team === team).map(([, o]) => o.name),
    });
  }
  return lines;
}
