import { createSimulation } from './simulation.js';
import { compare, planTeam, unavailable } from './waivers.js';

// One lane per acquisition count keeps the option of waiting alive. Bound the
// search on long matchups. The result is the best plan explored, not a proof
// of optimality over all possible ESPN transactions.
const width = 6;
const round = (n) => Math.round(n * 100) / 100;
export function budgetFor(b) {
  if (b.limit === 0) return 0;
  return !b.dailyLimit && b.limit > 0 && Number.isInteger(b.used) && b.used >= 0
    ? Math.max(0, b.limit - b.used)
    : null;
}

export function maxBudget(b) {
  if (b.limit === 0) return 0;
  if (!(b.limit > 0)) return 12;
  const days = b.dates.indexOf(b.end.date) + 1;
  return Math.min(12, b.dailyLimit ? days * b.limit : (budgetFor(b) ?? b.limit));
}

function shortlist(b, i, last, options) {
  const players = b.candidates
    .filter(
      (p) =>
        p.status === 'FREEAGENT' &&
        !p.blacklisted &&
        p.days[i] &&
        !unavailable.has(p.injury) &&
        !(i === 0 && (p.rosterLocked || p.lineupLocked || (p.tip != null && p.tip <= options.now))),
    )
    .map((p) => ({
      p,
      rate: p.lines[options.span]?.fp ?? p.lines.season?.fp,
      games: p.days.slice(i, last + 1).filter(Boolean).length,
    }))
    .filter((x) => Number.isFinite(x.rate) && x.rate > 0)
    .sort((a, b) => b.rate - a.rate || a.p.id - b.p.id);
  const selected = new Set(players.slice(0, 16));
  for (const slot of new Set(b.slots)) {
    const best = players.find((x) => x.p.slots.includes(slot));
    if (best) selected.add(best);
  }
  players.sort((a, b) => b.rate * b.games - a.rate * a.games);
  for (const x of players.slice(0, 8)) selected.add(x);
  return Array.from(selected, (x) => x.p);
}

// Same-day move order is immaterial once the resulting roster and exclusions
// agree. Only a plan with higher banked production can improve that state.
function prune(lane) {
  const sorted = lane.sort((a, b) => b.net - a.net || a.today - b.today);
  const kept = [],
    seen = new Set();
  for (const state of sorted) {
    const key =
      state.roster
        .map((p) => p.id)
        .sort()
        .join(',') +
      '|' +
      state.moves
        .map((m) => m.add.id)
        .sort()
        .join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(state);
    if (kept.length === width) break;
  }
  return kept;
}

function replay(b, state, base, options, simulation) {
  const lineups = [];
  const roster = [...b.roster];
  const moves = state.moves.map(({ day, add, drop }) => ({
    date: b.dates[day],
    add: add.name,
    id: add.id,
    nba: add.nba,
    injury: add.injury,
    drop: drop?.name ?? null,
    dropId: drop?.id ?? null,
    starts: [],
  }));
  const active = new Map(),
    days = [];
  let plan = base,
    points = 0,
    starts = 0;
  for (let i = 0; i <= options.last; i++) {
    let changed = false;
    state.moves.forEach((m, j) => {
      if (m.day !== i) return;
      changed = true;
      if (m.drop) {
        roster.splice(
          roster.findIndex((p) => p.id === m.drop.id),
          1,
        );
        active.delete(m.drop.id);
      }
      roster.push(m.add);
      active.set(m.add.id, moves[j]);
    });
    if (changed) plan = planTeam(b, roster, options);
    const day = plan.days[i],
      hold = base.days[i];
    if (simulation?.evaluate) lineups.push(day);
    const streaming = [];
    for (const p of day.starters) {
      if (!active.has(p.id)) continue;
      active.get(p.id).starts.push(day.date);
      streaming.push(p.name);
    }
    points += day.points;
    starts += day.starters.length;
    days.push({
      date: day.date,
      holding: hold.points,
      planned: day.points,
      net: round(day.points - hold.points),
      streaming,
    });
  }
  const net = round(points - base.points);
  // After the last move, hold the resulting roster for each longer window.
  const extended = { ...options, last: 29 };
  const final = planTeam(b, roster, extended);
  const original = planTeam(b, b.roster, extended);
  function horizon(n) {
    if (!b.dates[n - 1] || b.dates[n - 1] > b.through) return null;
    let change = 0;
    for (let i = 0; i < n; i++) {
      if (days[i]) change += days[i].net;
      else {
        if (final.days[i].missing || original.days[i].missing) return null;
        change += final.days[i].points - original.days[i].points;
      }
    }
    return round(change);
  }
  return {
    moves,
    days,
    ...(simulation?.evaluate && {
      win: simulation.evaluate(lineups),
      baseline: simulation.report.win,
    }),
    net,
    holding: base.points,
    planned: round(points),
    extraStarts: starts - base.starts,
    fortnight: horizon(14),
    month: horizon(30),
  };
}

export function streamPlan(
  league,
  { budget, today = 0, span = 'season', now = Date.now(), objective = 'points' } = {},
) {
  const b = league.board;
  const pause = (reason) => ({ reason, moves: [], days: [] });
  if (league.scoring !== 'H2H_POINTS' || !b || b.weeklyLock || league.poolError || !b.end)
    return pause('A daily points matchup with a current player pool is required.');
  const last = b.dates.indexOf(b.end.date);
  if (
    last < 0 ||
    !b.through ||
    b.through < b.end.date ||
    b.dates[0] !== b.today ||
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(now) !== b.today
  )
    return pause('Waiting for the current matchup schedule.');
  if (b.transactionsLocked) return pause('Transactions are locked for your team.');
  const remaining = budgetFor(b);
  if (remaining === 0 || budget === 0) return pause('No adds left to plan. Hold your roster.');
  if (!Number.isInteger(budget) || budget < 1 || budget > maxBudget(b))
    return pause('Choose a budget within your remaining adds.');
  const daily = b.dailyLimit && b.limit > 0;
  if (daily && (!Number.isInteger(today) || today < 0 || today > b.limit))
    return pause('Verify today’s remaining adds.');
  const options = { key: 'fp', span, now, last, status: 'FREEAGENT' };
  const base = planTeam(b, b.roster, options);
  if (base.missing)
    return pause('A roster average is missing. Check your lineup before planning drops.');
  const lanes = Array.from({ length: budget + 1 }, () => []);
  lanes[0].push({
    roster: b.roster,
    open: b.openSpots ?? Number(b.openSpot),
    net: 0,
    moves: [],
    today: 0,
  });
  let best = lanes[0][0];
  for (let day = 0; day <= last; day++) {
    const cap = daily ? (day === 0 ? today : b.limit) : budget;
    if (!cap) continue;
    const pool = shortlist(b, day, last, options);
    if (!pool.length) continue;
    for (const lane of lanes) for (const state of lane) state.today = 0;
    for (let used = 0; used <= budget; used++) {
      lanes[used] = prune(lanes[used]);
      for (const state of lanes[used]) {
        if (state.net > best.net || (state.net === best.net && used < best.moves.length))
          best = state;
        if (used === budget || state.today >= cap) continue;
        const candidates = pool.filter((p) => !state.moves.some((m) => m.add.id === p.id));
        if (!candidates.length) continue;
        const roster = state.roster;
        const requiredStarts = state.moves.filter((m) => m.day === day).map((m) => m.add.id);
        const drops = state.open
          ? [null]
          : roster.filter(
              (p) =>
                p.droppable &&
                !p.protected &&
                !unavailable.has(p.injury) &&
                Number.isFinite(p.lines[span]?.fp ?? p.lines.season?.fp) &&
                !state.moves.some((m) => m.day === day && m.add.id === p.id),
            );
        const view = { ...b, roster, candidates, openSpot: state.open > 0 };
        for (const drop of drops) {
          const { rows } = compare(view, {
            ...options,
            drop: drop?.id ?? 0,
            first: day,
            requiredStarts,
          });
          for (const row of rows) {
            // Delay each acquisition until there is a usable start.
            if (row.starts[0] !== b.dates[day]) continue;
            const add = row.player;
            lanes[used + 1].push({
              roster: [...roster.filter((p) => p !== drop), add],
              open: Math.max(0, state.open - 1),
              today: state.today + 1,
              net: round(state.net + row.net),
              moves: [...state.moves, { day, drop, add }],
            });
          }
        }
      }
    }
  }
  const simulation = league.simulation?.trials ? createSimulation(league, now, span) : null;
  if (objective === 'win') {
    if (!simulation?.evaluate)
      return pause('Win chances unavailable. Choose points to build a plan.');
    // Test the surviving sequences with paired draws. Always include holding.
    let selected = replay(b, lanes[0][0], base, options, simulation);
    for (const state of lanes.slice(1).flat()) {
      const trial = replay(b, state, base, options, simulation);
      if (
        trial.win > selected.win ||
        (trial.win === selected.win &&
          trial.moves.length === selected.moves.length &&
          trial.net > selected.net)
      )
        selected = trial;
    }
    if (!selected.moves.length)
      selected.reason = 'Hold. No shortlisted plan improves your simulated win chance.';
    return selected;
  }
  const result = replay(b, best, base, options, simulation);
  if (result.net > 0) return result;
  const hold = best.moves.length ? replay(b, lanes[0][0], base, options) : result;
  return { ...hold, reason: 'Hold. No plan found beats your current lineup.' };
}
