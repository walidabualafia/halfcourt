// Pure domain code shared by the GitHub Pages demo and the private API.
// The first player is the incumbent. Every alternative costs one move.
export function evaluate(input) {
  const { open, margin, players } = input ?? {};
  if (!Array.isArray(open) || open.length !== 7 || open.some((v) => typeof v !== 'boolean'))
    throw new TypeError('Open must contain seven booleans from Monday to Sunday.');
  if (!Number.isFinite(margin) || Math.abs(margin) > 100000)
    throw new TypeError('Enter the projected margin before this roster slot.');
  if (!Array.isArray(players) || players.length < 2 || players.length > 100)
    throw new TypeError('Include one roster player and 1 to 99 alternatives.');

  const names = new Set();
  const rows = players.map((player) => {
    const { name, minutes, rate, games } = player ?? {};
    if (typeof name !== 'string' || !name.trim() || name.length > 60 || names.has(name.trim()))
      throw new TypeError('Use a distinct player name of 1–60 characters.');
    names.add(name.trim());
    if (
      !Number.isFinite(minutes) ||
      minutes < 0 ||
      minutes > 72 ||
      !Number.isFinite(rate) ||
      rate < 0 ||
      rate > 20
    )
      throw new TypeError('Minutes must be 0–72 and fantasy points per minute must be 0–20.');
    if (
      !Array.isArray(games) ||
      new Set(games).size !== games.length ||
      games.some((d) => !Number.isInteger(d) || d < 0 || d > 6)
    )
      throw new TypeError('Use unique game days from 0 (Monday) to 6 (Sunday).');
    const starts = games.filter((day) => open[day]).length;
    // Keep integer tenths for comparisons. Round each game once.
    const tenths = Math.round(minutes * rate * 10);
    return {
      name: name.trim(),
      minutes,
      games,
      starts,
      perGame: tenths / 10,
      total: (tenths * starts) / 10,
    };
  });
  const best = rows.reduce((a, b) => (b.total > a.total ? b : a));
  const difference = (a, b) => (Math.round(a * 10) - Math.round(b * 10)) / 10;
  return {
    action: best === rows[0] ? 'Keep' : 'Add',
    recommended: best.name,
    gain: difference(best.total, rows[0].total),
    projectedMargin: difference(margin, -best.total),
    holdMargin: difference(margin, -rows[0].total),
    rows,
  };
}
