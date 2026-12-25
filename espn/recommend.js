import { compare, planTeam, restriction, unavailable } from '../ui/waivers.js';
import { dateKey } from './board.js';

const options = { span: 'season', key: 'fp', status: 'FREEAGENT' };

// Freeze the *difference* between two optimized lineups. This also captures
// displaced bench starts, not just the box scores of the two named players.
function changes(b, keep, row, first, last, now, simulation) {
  const roster = b.roster.filter((p) => p.id !== row.drop);
  roster.push(row.player);
  const swap = planTeam(b, roster, { ...options, last, now });
  if (simulation?.evaluate) {
    // A future pickup cannot alter today's locked lineup.
    row.win = simulation.evaluate([...keep.days.slice(0, first), ...swap.days.slice(first)]);
  }
  const legs = [];
  for (let i = first; i <= last; i++) {
    const before = keep.days[i].starters;
    const after = swap.days[i].starters;
    for (const [side, other, sign] of [
      [after, before, 1],
      [before, after, -1],
    ]) {
      for (const p of side) {
        if (other.some((q) => q.id === p.id)) continue;
        const game = p.gameIds?.[i];
        if (!Number.isSafeInteger(game)) return [];
        legs.push({ game, player: p.id, sign });
      }
    }
  }
  return legs;
}

export function recommend(league, now, simulation) {
  const b = league.board;
  const pause = (reason) => ({ reason, choices: [], evaluated: 0 });
  if (league.scoring !== 'H2H_POINTS')
    return pause('Automatic rankings require H2H points. Use the category planner below.');
  if (!b || b.weeklyLock || league.poolError)
    return pause('Waiting for a daily lineup and a complete free-agent pool.');
  if (dateKey(now) !== b.today || !b.end) return pause('Waiting for current matchup dates.');
  if (!b.through || b.through < b.end.date)
    return pause('Waiting for a schedule through the matchup end.');
  const last = b.dates.indexOf(b.end.date);
  const first =
    Number.isFinite(b.firstTip) &&
    b.firstTip <= now &&
    [b.lineupLock, b.rosterLock].some((t) => t?.includes('FIRSTGAME'))
      ? 1
      : 0;
  if (last < first) return pause('No acquisition window remains in this matchup.');
  const gate = restriction(b, { ...options, first, drop: 0, now });
  if (gate) return pause(gate);
  const keep = planTeam(b, b.roster, { ...options, last, now });
  if (keep.missing)
    return pause('A roster average is missing. Check the lineup before dropping a player.');
  const drops = b.openSpot
    ? [null]
    : b.roster.filter(
        (p) =>
          p.droppable &&
          !p.protected &&
          !unavailable.has(p.injury) &&
          Number.isFinite(p.lines.season?.fp),
      );
  const ranked = [];
  let evaluated = 0;
  for (const p of drops) {
    const drop = p?.id ?? 0;
    const { rows } = compare(b, {
      ...options,
      drop,
      first,
      last: b.dates.length - 1,
      now,
      horizons: true,
    });
    for (const row of rows) {
      if (!row.games.some((d) => d <= b.end.date)) continue;
      evaluated++;
      const net = row.totals[last - first];
      if (!(net > 0)) continue;
      const horizon = (n) =>
        b.dates[n - 1] && b.dates[n - 1] <= b.through ? row.totals[n - 1 - first] : null;
      const fortnight = horizon(14),
        month = horizon(30);
      const risk = [fortnight, month].some((n) => Number.isFinite(n) && n < 0);
      ranked.push({
        drop,
        dropName: p?.name ?? null,
        add: row.player.id,
        name: row.player.name,
        nba: row.player.nba,
        injury: row.player.injury,
        rate: row.player.rate,
        net,
        fortnight,
        month,
        risk,
        starts: row.starts.filter((d) => d <= b.end.date),
        player: row.player,
      });
    }
  }
  // Show independent alternatives. Prefer positive immediate gains without a
  // known longer-term loss and keep only the best swap per incoming player.
  ranked.sort(
    (a, b) =>
      Number(a.risk) - Number(b.risk) ||
      b.net - a.net ||
      (b.month ?? 0) - (a.month ?? 0) ||
      a.add - b.add ||
      a.drop - b.drop,
  );
  const choices = [];
  for (const row of ranked) {
    if (choices.some((c) => c.add === row.add)) continue;
    const legs = changes(b, keep, row, first, last, now, simulation);
    const { player, ...choice } = row;
    choices.push({ ...choice, legs });
    if (choices.length === (simulation?.evaluate ? 12 : 3)) break;
  }
  if (simulation?.evaluate) {
    choices.sort((a, b) => Number(a.risk) - Number(b.risk) || b.win - a.win || b.net - a.net);
    choices.splice(3);
  }
  const reason = !evaluated
    ? 'No eligible free-agent swaps for these dates. Check your blacklist, protections and locks.'
    : !choices.length
      ? 'Hold. No eligible swap improves the current matchup.'
      : choices[0].risk
        ? 'Hold for now. Every positive swap loses points over a longer window.'
        : simulation?.evaluate && choices[0].win <= simulation.report.win
          ? 'Hold for now. No lower-risk pickup on the shortlist improves your simulated win chance.'
          : null;
  return {
    first: b.dates[first],
    end: b.end.date,
    estimated: b.end.estimated,
    evaluated,
    choices,
    reason,
  };
}
