// A daily lineup is a matching between players and starting slots. The sets
// that fit form a transversal matroid. Try higher averages first, moving a
// flexible player to another slot whenever that lets us fit one more starter.
export function bestLineup(players, slots) {
  const lineup = Array(slots.length).fill(null);
  function place(p, visited) {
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
  for (const p of [...players].sort((a, b) => b.rate - a.rate)) {
    if (Number.isFinite(p.rate) && p.rate > 0) place(p, new Set());
  }
  return lineup.filter(Boolean);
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

export function compare(board, { drop, key, span, first, last, status, search = '' }) {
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
  function rate(p) {
    const fallback = !Number.isFinite(p.lines[span]?.[key]);
    const line = p.lines[fallback ? 'season' : span];
    return { ...p, rate: line?.[key], fallback, line };
  }
  const available = (p) => !unavailable.has(p.injury);
  const rated = board.roster.filter(available).map(rate);
  const roster = rated.filter((p) => Number.isFinite(p.rate));
  const days = board.dates.slice(first, last + 1).map((date, i) => {
    const index = first + i;
    const before = roster.filter((p) => p.days[index]);
    const after = before.filter((p) => p.id !== drop);
    const keep = bestLineup(before, board.slots);
    return {
      date,
      index,
      keep: sum(keep),
      dropStarts: keep.some((p) => p.id === drop),
      after,
      without: sum(bestLineup(after, board.slots)),
    };
  });
  const rows = [];
  for (const item of board.candidates) {
    if (
      item.status !== status ||
      !available(item) ||
      !item.name.toLowerCase().includes(search.trim().toLowerCase())
    )
      continue;
    const p = rate(item);
    if (!Number.isFinite(p.rate) || !days.some((d) => p.days[d.index])) continue;
    let net = 0;
    const starts = [],
      games = [];
    for (const d of days) {
      if (!p.days[d.index]) {
        net += d.without - d.keep;
        continue;
      }
      games.push(d.date);
      const lineup = bestLineup([...d.after, p], board.slots);
      if (lineup.includes(p)) starts.push(d.date);
      net += sum(lineup) - d.keep;
    }
    rows.push({ player: p, games, starts, net: round(net) });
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
    keep: round(days.reduce((v, d) => v + d.keep, 0)),
    cost: round(days.reduce((v, d) => v + d.keep - d.without, 0)),
    dropStarts: days.filter((d) => d.dropStarts).length,
    missing: rated.filter((p) => !Number.isFinite(p.rate)).map((p) => p.name),
    out: board.roster.filter((p) => !available(p)).map((p) => p.name),
    fallback: roster.filter((p) => p.fallback).length,
  };
}
