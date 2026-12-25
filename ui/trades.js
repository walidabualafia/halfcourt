import { bestLineup, unavailable } from './waivers.js';

const round = (n) => Math.round(n * 100) / 100;
const active = (p) => !unavailable.has(p.injury);
const shapes = [
  [1, 1],
  [2, 1],
  [1, 2],
  [2, 2],
  [3, 2],
  [2, 3],
];
const eastern = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' });

export function tradeState(league, now = Date.now()) {
  const b = league?.board,
    a = league?.advice;
  if (league?.scoring !== 'H2H_POINTS' || !b?.tradePartners?.length || b.weeklyLock)
    return { reason: 'Trades require a daily H2H points league with other rosters.' };
  if (!a?.revision || !(a.expires > now) || b.today !== eastern.format(now))
    return { reason: 'Waiting for a fresh league snapshot and player preferences.' };
  if (b.transactionsLocked) return { reason: 'Your team has transactions locked.' };
  const first = b.dates[0] === b.today ? 1 : 0;
  const covers = (n) => !!b.dates[first + n - 1] && b.through >= b.dates[first + n - 1];
  if (!covers(7)) return { reason: 'Waiting for seven complete schedule days after today.' };
  const days = covers(30) ? 30 : 7;
  const blocked = new Set((a.blacklist ?? []).map((p) => p.id));
  const pinned = new Set(a.protected);
  const caps = Object.keys(b.positionLimits ?? {}).length > 0;
  function player(p) {
    return {
      ...p,
      rate: p.lines.season?.fp,
      excluded:
        p.protected || pinned.has(p.id) || blocked.has(p.id) || p.blacklisted || p.rosterLocked,
    };
  }
  function team(t) {
    const roster = (t.roster ?? []).map(player);
    const name = league.teams.find((u) => u.id === t.id)?.name ?? 'Team ' + t.id;
    const reason = t.locked
      ? 'Transactions are locked.'
      : !roster.length ||
          roster.length > b.capacity ||
          new Set(roster.map((p) => p.id)).size !== roster.length
        ? 'Roster or capacity is incomplete.'
        : roster.some(
              (p) =>
                !p.id ||
                (caps && !p.position) ||
                !p.slots.length ||
                (active(p) && !Number.isFinite(p.rate)),
            )
          ? 'Player eligibility, positions or season rates are missing.'
          : null;
    return { id: t.id, roster, name, reason, used: t.used };
  }
  const mine = team({ id: league.teamId, roster: b.roster, used: b.used });
  if (mine.reason) return { reason: mine.reason };
  const partners = b.tradePartners.map(team);
  const ownIds = new Set(mine.roster.map((p) => p.id));
  for (const partner of partners) {
    if (partner.roster.some((p) => ownIds.has(p.id)))
      partner.reason = 'Conflicting player ownership. Wait for the next sync.';
  }
  const free = league.poolError
    ? []
    : b.candidates
        .map(player)
        .filter(
          (p) =>
            p.status === 'FREEAGENT' &&
            !p.excluded &&
            active(p) &&
            p.rate > 0 &&
            (!caps || p.position),
        );
  return {
    mine,
    partners,
    free,
    days,
    first,
    b,
    start: b.dates[first],
    end: b.dates[first + days - 1],
  };
}

// Tomorrow onward, each day is unlocked. Use the same slot matching as the
// lineup planner, including flexible slots and players displaced to the bench.
function project(ctx, roster, detail = false) {
  let points = 0,
    starts = 0,
    week = 0;
  const usage = new Map();
  for (let i = ctx.first; i < ctx.first + ctx.days; i++) {
    const playing = roster.filter((p) => p.days[i] && active(p));
    for (const p of bestLineup(playing, ctx.b.slots)) {
      points += p.rate;
      starts++;
      if (detail) usage.set(p.id, (usage.get(p.id) ?? 0) + 1);
    }
    if (i === ctx.first + 6) week = round(points);
  }
  return { points: round(points), week, starts, usage };
}
function legal(b, roster) {
  if (roster.length > b.capacity) return false;
  for (const [pos, max] of Object.entries(b.positionLimits ?? {}))
    if (roster.filter((p) => p.position === Number(pos)).length > max) return false;
  return true;
}
function replacement(ctx, team, roster, after) {
  const b = ctx.b;
  if (
    b.limit === 0 ||
    (!b.dailyLimit && b.limit > 0 && team.used >= b.limit && ctx.start <= b.end?.date)
  )
    return null;
  let best = after.points,
    add = null;
  for (const p of ctx.free) {
    const next = [...roster, p];
    if (!legal(b, next)) continue;
    const score = project(ctx, next);
    if (score.points > best) {
      best = score.points;
      add = { name: p.name, net: round(best - after.points), injury: p.injury };
    }
  }
  return add;
}

function side(ctx, team, send, receive, detail) {
  const keep = team.roster.filter((p) => !send.includes(p));
  const swapped = [...keep, ...receive];
  const needsDrop = swapped.length > ctx.b.capacity;
  const drops = needsDrop ? keep.filter((p) => !p.excluded && p.droppable && active(p)) : [null];
  let best;
  for (const drop of drops) {
    const roster = drop ? swapped.filter((p) => p !== drop) : swapped;
    if (!legal(ctx.b, roster)) continue;
    const after = project(ctx, roster, detail);
    if (!best || after.points > best.after.points) best = { roster, after, drop };
  }
  if (!best) return null;
  const { roster, after, drop } = best,
    before = team.before;
  const net = round(after.points - before.points);
  if (!detail) return { net };
  const flags = (list) =>
    list.filter((p) => !['ACTIVE', 'HEALTHY', 'NORMAL'].includes(p.injury)).length;
  const flexible = (list) => list.filter((p) => p.positions.length > 1).length;
  return {
    name: team.name,
    fit: positionFit(ctx, team),
    net,
    week: round(after.week - before.week),
    starts: [before.starts, after.starts],
    points: [before.points, after.points],
    flags: [flags(team.roster), flags(roster)],
    flex: [flexible(team.roster), flexible(roster)],
    open: ctx.b.capacity - roster.length,
    drop: drop?.name,
    fill: send.length > receive.length ? replacement(ctx, team, roster, after) : null,
    incoming: receive.map((p) => ({
      name: p.name,
      positions: p.positions,
      injury: p.injury,
      games: p.days.slice(ctx.first, ctx.first + ctx.days).filter(Boolean).length,
      starts: after.usage.get(p.id) ?? 0,
    })),
  };
}

function compare(ctx, partner, give, get, detail) {
  const mine = side(ctx, ctx.mine, give, get, detail);
  if (!mine) return null;
  const theirs = side(ctx, partner, get, give, detail);
  if (!theirs) return null;
  if (detail) {
    mine.incoming.forEach((p, i) => (p.previous = partner.before.usage.get(get[i].id) ?? 0));
    theirs.incoming.forEach((p, i) => (p.previous = ctx.mine.before.usage.get(give[i].id) ?? 0));
  }
  return { mine, theirs };
}
// Group by primary position so a multi-eligible player contributes once.
// Only played slots contribute to the positional scoring average.
function positionFit(ctx, team) {
  const groups = new Map();
  for (const p of team.roster) {
    if (!active(p) || !(p.rate > 0)) continue;
    const role = ['PG', 'SG', 'SF', 'PF', 'C'][p.position - 1] ?? p.positions[0];
    if (!role) continue;
    const group = groups.get(role) ?? { role, bench: 0, starts: 0, points: 0 };
    const starts = team.before.usage.get(p.id) ?? 0;
    group.bench += p.days.slice(ctx.first, ctx.first + ctx.days).filter(Boolean).length - starts;
    group.starts += starts;
    group.points += p.rate * starts;
    groups.set(role, group);
  }
  const positions = [...groups.values()];
  const crowded = positions.filter((g) => g.bench > 0).sort((a, b) => b.bench - a.bench)[0];
  const used = positions
    .filter((g) => g.starts)
    .sort((a, b) => a.points / a.starts - b.points / b.starts);
  return {
    crowded: crowded && { role: crowded.role, bench: crowded.bench },
    lowest:
      used.length > 1 ? { role: used[0].role, rate: round(used[0].points / used[0].starts) } : null,
  };
}
function prepare(ctx, team) {
  team.before = project(ctx, team.roster, true);
}
export function analyzeTrade(league, { partnerId, send, receive }, now = Date.now()) {
  const ctx = tradeState(league, now);
  if (ctx.reason) return ctx;
  const partner = ctx.partners.find((t) => t.id === partnerId);
  if (!partner || partner.reason) return { reason: partner?.reason ?? 'Select a trade partner.' };
  if (
    !Array.isArray(send) ||
    !Array.isArray(receive) ||
    !shapes.some(([a, b]) => a === send.length && b === receive.length)
  )
    return { reason: 'Choose a 1-for-1, 2-for-1, 2-for-2 or 3-for-2 trade in either direction.' };
  const give = send.map((id) => ctx.mine.roster.find((p) => p.id === id));
  const get = receive.map((id) => partner.roster.find((p) => p.id === id));
  if (
    new Set([...send, ...receive]).size !== send.length + receive.length ||
    [...give, ...get].some((p) => !p || p.excluded)
  )
    return { reason: 'Check ownership, duplicate players, protections, locks and the blacklist.' };
  prepare(ctx, ctx.mine);
  prepare(ctx, partner);
  return (
    compare(ctx, partner, give, get, true) ?? {
      reason: 'No legal roster fits both teams. Check position caps and eligible drops.',
    }
  );
}

// Reward the smaller of the two gains as well as our own. No assumption about
// the other manager's willingness to accept or a future free-agent signing.
function rank(a, b) {
  const score = (r) => r.mine.net + Math.min(r.mine.net, r.theirs.net);
  const size = (r) => r.send.length + r.receive.length;
  return score(b) - score(a) || b.theirs.net - a.theirs.net || size(a) - size(b);
}
function search(ctx, partner) {
  prepare(ctx, partner);
  const pool = (t) =>
    t.roster.filter(
      (p) =>
        !p.excluded &&
        active(p) &&
        p.rate > 0 &&
        p.days.slice(ctx.first, ctx.first + ctx.days).some(Boolean),
    );
  const send = pool(ctx.mine),
    receive = pool(partner);
  const seen = new Set(),
    results = [];
  function check(give, get) {
    const key = (arr) =>
      arr
        .map((p) => p.id)
        .sort()
        .join(',');
    const id = key(give) + '/' + key(get);
    if (seen.has(id)) return;
    seen.add(id);
    const result = compare(ctx, partner, give, get, false);
    if (result) results.push({ ...result, send: give, receive: get });
  }
  for (const p of send) for (const q of receive) check([p], [q]);
  // Combine promising singles, then try adding an underused player to
  // either side of the strongest equal-size packages. Bound the search.
  const singles = results.sort(rank).slice(0, 12);
  for (const a of singles)
    for (const b of singles) {
      if (a.send[0] !== b.send[0] && a.receive[0] !== b.receive[0])
        check([...a.send, ...b.send], [...a.receive, ...b.receive]);
    }
  const doubles = results.filter((r) => r.send.length === 2).sort(rank);
  const spare = (pool, team) =>
    pool
      .slice()
      .sort(
        (a, b) =>
          (team.before.usage.get(a.id) ?? 0) * a.rate - (team.before.usage.get(b.id) ?? 0) * b.rate,
      );
  const outgoing = spare(send, ctx.mine),
    incoming = spare(receive, partner);
  for (const r of [...singles.slice(0, 4), ...doubles.slice(0, 4)]) {
    for (const p of outgoing.filter((p) => !r.send.includes(p)).slice(0, 2))
      check([...r.send, p], r.receive);
    for (const q of incoming.filter((q) => !r.receive.includes(q)).slice(0, 2))
      check(r.send, [...r.receive, q]);
  }
  const best = results.filter((r) => r.mine.net > 0 && r.theirs.net > 0).sort(rank)[0];
  return {
    count: results.length,
    offer: best && {
      partnerId: partner.id,
      team: partner.name,
      send: best.send.map((p) => p.id),
      receive: best.receive.map((p) => p.id),
      mine: best.mine,
      theirs: best.theirs,
    },
  };
}
export function discoverTrades(league, now = Date.now()) {
  const ctx = tradeState(league, now);
  if (ctx.reason) return ctx;
  prepare(ctx, ctx.mine);
  const offers = [],
    skipped = [];
  let count = 0;
  for (const partner of ctx.partners) {
    if (partner.reason) {
      skipped.push(partner.name);
      continue;
    }
    const result = search(ctx, partner);
    count += result.count;
    if (result.offer) offers.push(result.offer);
  }
  offers.sort(rank);
  return { offers, skipped, count, teams: ctx.partners.length - skipped.length };
}
