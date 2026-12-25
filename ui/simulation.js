import { outlook } from './matchup.js';

export const trials = 10000;
// Scenario assumptions for the next scheduled game only. ESPN supplies labels,
// not probabilities. A scratch costs the planned start with no automatic sub.
const availability = new Map([
  ['QUESTIONABLE', 0.5],
  ['DAY_TO_DAY', 0.5],
  ['DTD', 0.5],
  ['DOUBTFUL', 0.25],
  ['PROBABLE', 0.75],
]);

// A reproducible stream per player and date pairs identical starts across
// strategies. Changing a lineup cannot reroll the opponent's box scores.
function randomFor(id, date) {
  let state = Math.imul(id, 2654435761) ^ Number(date.replaceAll('-', ''));
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cents = (n) => Math.round(n * 100);
const fp = (n) => Math.round(n) / 100;
function summary(totals) {
  const sorted = totals.slice().sort();
  return {
    mean: fp(sorted.reduce((a, b) => a + b, 0) / trials),
    low: fp(sorted[trials / 10]),
    high: fp(sorted[(9 * trials) / 10]),
  };
}

export function createSimulation(league, now, span = 'season') {
  const b = league.board;
  const pause = (reason) => ({ report: { reason } });
  if (league.scoring !== 'H2H_POINTS' || !b?.end || b.weeklyLock || !b.opponent?.roster?.length)
    return pause('Requires a daily points matchup and an opponent.');
  const last = b.dates.indexOf(b.end.date);
  if (
    last < 0 ||
    b.dates[0] !== b.today ||
    !b.through ||
    b.through < b.end.date ||
    b.today !== new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(now)
  )
    return pause('Waiting for a complete matchup schedule.');
  const pair = league.matchups.find((m) =>
    [m.home, m.away].some((s) => s?.teamId === league.teamId),
  );
  if (![pair?.home, pair?.away].some((s) => s?.teamId === b.opponent.id))
    return pause('Waiting for a matching opponent and score.');
  const { mine, rival, margin, live } = outlook(league, { key: 'fp', span, last, now });
  if (live)
    return pause('A starter is playing. Projections resume after the box score is official.');
  if (margin === null) return pause('Waiting for scores and usable averages for both teams.');
  if (!mine.plan.starts && !rival.plan.starts) return pause('No projected starts remain.');
  if (!b.poolErrors?.length)
    return pause('Waiting for enough completed ESPN game logs to estimate scoring variation.');

  const cache = new Map();
  function draws(p, i) {
    const key = p.id + ':' + i;
    if (cache.has(key)) return cache.get(key);
    const random = randomFor(p.id, b.dates[i]);
    const samples = p.errors ?? b.poolErrors;
    const chance = (i === p.days.indexOf(true) && availability.get(p.injury)) || 1;
    const scores = new Float64Array(trials);
    const full = chance < 1 ? new Float64Array(trials) : null;
    for (let j = 0; j < trials; j++) {
      const score = cents(p.rate + samples[Math.floor(random() * samples.length)]);
      if (full) full[j] = score;
      scores[j] = chance === 1 || random() < chance ? score : 0;
    }
    const result = { scores, full, chance };
    cache.set(key, result);
    return result;
  }
  const uncertain = [];
  let pooled = 0;
  function totals(side, ours) {
    const total = new Float64Array(trials).fill(cents(side.score));
    const finalDay = new Float64Array(trials);
    side.plan.days.forEach(({ starters }, i) => {
      for (const p of starters) {
        const sample = draws(p, i);
        if (!p.errors) pooled++;
        if (sample.full) uncertain.push({ p, ours, i, ...sample });
        for (let j = 0; j < trials; j++) {
          total[j] += sample.scores[j];
          if (i === last) finalDay[j] += sample.scores[j];
        }
      }
    });
    return { total, finalDay };
  }
  const home = totals(mine, true),
    away = totals(rival, false);
  let wins = 0,
    ties = 0;
  const targets = new Float64Array(trials);
  for (let j = 0; j < trials; j++) {
    const diff = home.total[j] - away.total[j];
    if (diff > 0) wins++;
    if (!diff) ties++;
    // Remaining last-day production needed to draw level in this trial.
    targets[j] = home.finalDay[j] - diff;
  }
  const swings = uncertain
    .map(({ p, ours, i, scores, full, chance }) => {
      let plays = 0,
        sits = 0;
      const sign = ours ? 1 : -1;
      for (let j = 0; j < trials; j++) {
        const without = home.total[j] - away.total[j] - sign * scores[j];
        if (without > 0) sits++;
        if (without + sign * full[j] > 0) plays++;
      }
      return {
        name: p.name,
        ours,
        date: b.dates[i],
        injury: p.injury,
        chance,
        plays: plays / trials,
        sits: sits / trials,
      };
    })
    .sort((a, b) => Math.abs(b.plays - b.sits) - Math.abs(a.plays - a.sits));
  const report = {
    trials,
    win: wins / trials,
    tie: ties / trials,
    loss: (trials - wins - ties) / trials,
    mine: summary(home.total),
    rival: summary(away.total),
    swings,
    pooled,
    end: b.end.date,
    finalStarts: mine.plan.days[last].starters.length,
    estimated: b.end.estimated,
    target: fp(targets.sort()[trials / 2]),
  };

  // Reuse the baseline and only resample starts that changed. An acquired
  // player may displace an entirely different bench player on a crowded day.
  function evaluate(days) {
    const totals = home.total.slice();
    let changes = 0;
    days.forEach(({ starters }, i) => {
      const before = mine.plan.days[i].starters;
      for (const [side, other, sign] of [
        [before, starters, -1],
        [starters, before, 1],
      ]) {
        for (const p of side) {
          if (other.some((q) => q.id === p.id)) continue;
          const { scores } = draws(p, i);
          changes++;
          for (let j = 0; j < trials; j++) totals[j] += scores[j] * sign;
        }
      }
    });
    if (!changes) return report.win;
    let n = 0;
    for (let j = 0; j < trials; j++) if (totals[j] > away.total[j]) n++;
    return n / trials;
  }
  return { report, evaluate };
}
