// A daily lineup is a matching between players and starting slots. The sets
// that fit form a transversal matroid. Try higher averages first, moving a
// flexible player to another slot whenever that lets us fit one more starter.
function assign(players, slots, byTip = false) {
  const lineup = Array(slots.length).fill(null);
  function place(p, visited) {
    // Prefer open eligible slots before displacing another player.
    for (let i = 0; i < slots.length; i++) {
      if (!visited.has(i) && !lineup[i] && p.slots.includes(slots[i])) {
        lineup[i] = p;
        return true;
      }
    }
    for (let i = 0; i < slots.length; i++) {
      if (visited.has(i) || !p.slots.includes(slots[i])) continue;
      visited.add(i);
      if (!lineup[i] || place(lineup[i], visited)) {
        lineup[i] = p;
        return true;
      }
    }
    return false;
  }
  // Stable ties keep existing players ahead of a new pickup.
  const order = byTip ? (a, b) => a.tip - b.tip : (a, b) => b.rate - a.rate;
  for (const p of [...players].sort(order)) {
    if (Number.isFinite(p.rate) && p.rate > 0) place(p, new Set());
  }
  return lineup;
}

export function bestLineup(players, slots) {
  return assign(players, slots).filter(Boolean);
}

const sum = (starters) => starters.reduce((n, p) => n + p.rate, 0);
const round = (n) => Math.round(n * 100) / 100;
export const unavailable = new Set([
  'OUT',
  'INJURY_RESERVE',
  'SUSPENSION',
  'SUSPENDED',
  'OFS',
  'OUT_FOR_SEASON',
  'INACTIVE',
]);

function rated(p, key, span) {
  const fallback = !Number.isFinite(p.lines[span]?.[key]);
  const line = p.lines[fallback ? 'season' : span];
  return { ...p, rate: line?.[key], fallback, line };
}
const available = (p) => !unavailable.has(p.injury);
const tipped = (p, now) => Number.isFinite(p.tip) && p.tip <= now;
const allLocked = (board, type, now) =>
  Number.isFinite(board.firstTip) && board.firstTip <= now && type?.includes('FIRSTGAME');
const fixed = (board, p, now) =>
  p.lineupLocked || tipped(p, now) || allLocked(board, board.lineupLock, now);

// Only the unstarted games add to ESPN's existing score. A locked starter
// still owns a real slot and a locked bench player cannot enter the lineup.
function daily(board, roster, index, now) {
  const today = board.dates[index] === board.today;
  const locked = today ? roster.filter((p) => fixed(board, p, now)) : [];
  const reserved = board.slots.map(() => null);
  for (const p of locked) {
    const i = board.slots.findIndex((s, i) => s === p.current && !reserved[i]);
    if (i >= 0) reserved[i] = p;
  }
  const free = board.slots.filter((s, i) => !reserved[i]);
  const scheduled = roster.filter((p) => p.days[index] && !(today && tipped(p, now)));
  const ready = scheduled.filter((p) => available(p) && Number.isFinite(p.rate));
  const eligible = ready.filter((p) => !locked.includes(p));
  const fixedStarters = ready.filter((p) => reserved.includes(p));
  return { reserved, free, scheduled, ready, eligible, fixedStarters, locked };
}

export function planTeam(board, players, { key, span, last, now = Date.now() }) {
  const roster = players.map((p) => rated(p, key, span));
  const days = board.dates.slice(0, last + 1).map((date, i) => {
    const d = daily(board, roster, i, now);
    // Select by production first. Repack only those same starters, giving
    // early tips first choice of narrow positions to keep later flex options.
    const selected = bestLineup(d.eligible, d.free);
    const lineup = date === board.today ? assign(selected, d.free, true) : assign(selected, d.free);
    const starters = [...lineup.filter(Boolean), ...d.fixedStarters];
    const active = d.ready.filter((p) => board.slots.includes(p.current));
    const slots = d.reserved.map((p) => p ?? lineup.shift());
    return {
      date,
      slots,
      starters,
      locked: d.locked,
      scheduled: d.scheduled,
      roster,
      points: round(sum(starters)),
      gain: round(sum(starters) - sum(active)),
      missing: d.scheduled.filter((p) => available(p) && !Number.isFinite(p.rate)).length,
    };
  });
  return {
    days,
    games: days.reduce((n, d) => n + d.scheduled.length, 0),
    starts: days.reduce((n, d) => n + d.starters.length, 0),
    points: round(days.reduce((n, d) => n + d.points, 0)),
    missing: days.reduce((n, d) => n + d.missing, 0),
    out: roster.filter((p) => !available(p)).length,
  };
}

// A comparison is only actionable when it can begin on the selected day.
// Keep claims separate. A later window is an explicit what-if scenario.
export function restriction(board, { first, drop, status, now = Date.now() }) {
  if (drop && board.roster.some((p) => p.id === drop && p.protected))
    return 'This player is protected.';
  const current = !board.end || board.dates[first] <= board.end.date;
  if (current && board.transactionsLocked) return 'Transactions are locked for your team.';
  if (
    current &&
    (board.limit === 0 || (!board.dailyLimit && board.limit > 0 && board.used >= board.limit))
  )
    return 'No adds remaining. Keep the roster and optimize your lineup.';
  if (board.dates[first] !== board.today) return '';
  if (status === 'WAIVERS') return 'Choose a start date after the claim clears.';
  if (allLocked(board, board.rosterLock, now) || allLocked(board, board.lineupLock, now))
    return 'The first game has started. Choose a later start date.';
  const p = board.roster.find((p) => p.id === drop);
  return p && (p.rosterLocked || fixed(board, p, now))
    ? 'This player is locked today. Choose a later start date.'
    : '';
}

export function compare(
  board,
  {
    drop,
    key,
    span,
    first,
    last,
    status,
    search = '',
    now = Date.now(),
    horizons = false,
    requiredStarts = [],
  },
) {
  if (
    !board.measures.some((m) => m.key === key) ||
    !Number.isInteger(first) ||
    !Number.isInteger(last) ||
    first < 0 ||
    first > last ||
    last >= board.dates.length
  )
    throw new RangeError('Invalid comparison window or metric.');
  if (drop === 0 ? !board.openSpot : !board.roster.some((p) => p.id === drop && p.droppable))
    throw new RangeError('Select an eligible roster spot.');
  const blocked = restriction(board, { first, last, drop, status, now });
  const players = board.roster.map((p) => rated(p, key, span));
  const active = players.filter(available);
  const roster = active.filter((p) => Number.isFinite(p.rate));
  const days = board.dates.slice(first, last + 1).map((date, i) => {
    const index = first + i;
    const { free, eligible: before, fixedStarters } = daily(board, players, index, now);
    const after = before.filter((p) => p.id !== drop);
    const keep = [...bestLineup(before, free), ...fixedStarters];
    return {
      date,
      index,
      keep: sum(keep),
      dropStarts: keep.some((p) => p.id === drop),
      after,
      free,
      without: sum(bestLineup(after, free)) + sum(fixedStarters),
      fixed: sum(fixedStarters),
    };
  });
  const rows = [];
  const counts = new Map();
  for (const p of players)
    if (p.id !== drop && p.position) counts.set(p.position, (counts.get(p.position) ?? 0) + 1);
  candidate: for (const item of blocked ? [] : board.candidates) {
    if (item.blacklisted) continue;
    const cap = board.positionLimits?.[item.position];
    if (Number.isInteger(cap) && (counts.get(item.position) ?? 0) >= cap) continue;
    if (board.dates[first] === board.today && (item.rosterLocked || fixed(board, item, now)))
      continue;
    if (
      item.status !== status ||
      !available(item) ||
      !item.name.toLowerCase().includes(search.trim().toLowerCase())
    )
      continue;
    const p = rated(item, key, span);
    if (!Number.isFinite(p.rate) || !days.some((d) => p.days[d.index])) continue;
    let net = 0;
    const totals = [];
    const starts = [],
      games = [];
    for (const d of days) {
      if (!p.days[d.index]) {
        net += d.without - d.keep;
        if (horizons) totals.push(round(net));
        continue;
      }
      games.push(d.date);
      const lineup = bestLineup([...d.after, p], d.free);
      // A second same-day add must leave the first pickup a usable start.
      if (d.index === first && requiredStarts.some((id) => !lineup.some((q) => q.id === id)))
        continue candidate;
      if (lineup.includes(p)) starts.push(d.date);
      net += sum(lineup) + d.fixed - d.keep;
      if (horizons) totals.push(round(net));
    }
    rows.push({ player: p, games, starts, net: round(net), ...(horizons && { totals }) });
  }
  rows.sort(
    (a, b) =>
      b.net - a.net ||
      b.starts.length - a.starts.length ||
      b.player.rate - a.player.rate ||
      a.player.id - b.player.id,
  );
  return {
    rows,
    blocked,
    keep: round(days.reduce((v, d) => v + d.keep, 0)),
    cost: round(days.reduce((v, d) => v + d.keep - d.without, 0)),
    dropStarts: days.filter((d) => d.dropStarts).length,
    missing: active.filter((p) => !Number.isFinite(p.rate)).map((p) => p.name),
    out: board.roster.filter((p) => !available(p)).map((p) => p.name),
    fallback: roster.filter((p) => p.fallback).length,
  };
}
