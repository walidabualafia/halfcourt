const el = (id) => document.getElementById(id);
const percent = (n) => (100 * n).toFixed(1) + '%';
const points = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });
const date = (d) =>
  new Date(d + 'T12:00Z').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
function add(parent, tag, text) {
  const child = document.createElement(tag);
  child.textContent = text;
  parent.append(child);
  return child;
}
function chart(parent, tag, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  parent.append(node);
  return node;
}
function calibration(c) {
  el('calibration').hidden = !c;
  if (!c) return;
  const body = el('calibrationBody');
  body.replaceChildren();
  el('calibrationTitle').textContent =
    'Forecast accuracy · ' + c.graded + ' graded · ' + c.pending + ' pending';
  add(
    body,
    'p',
    'Only the first eligible hold forecast per matchup is scored. A tied score counts as no outright win. Later roster moves can change the outcome.',
  );
  if (!c.graded) return;
  add(body, 'strong', 'Brier score ' + c.brier.toFixed(3) + ' · Lower is better');
  add(
    body,
    'p',
    'Each dot compares average forecast with observed wins in a 20-point probability band. The diagonal shows perfect agreement. Small samples can be misleading.',
  );
  const group = add(body, 'div', '');
  group.className = 'calibrationGrid';
  const svg = chart(group, 'svg', {
    viewBox: '0 0 140 136',
    role: 'img',
    'aria-label': 'Predicted chance versus observed win rate',
  });
  chart(svg, 'path', { d: 'M26 8 V108 H126', stroke: 'var(--muted)', fill: 'none' });
  chart(svg, 'path', { d: 'M26 108 L126 8', stroke: 'var(--muted)', 'stroke-dasharray': '3 3' });
  for (const n of [0, 50, 100]) {
    chart(svg, 'text', { x: 22, y: 111 - n, 'text-anchor': 'end' }).textContent = n + '%';
    chart(svg, 'text', { x: 26 + n, y: 119, 'text-anchor': 'middle' }).textContent = n + '%';
  }
  chart(svg, 'text', { x: 76, y: 132, 'text-anchor': 'middle' }).textContent = 'Forecast';
  const table = add(group, 'table', '');
  const head = table.createTHead().insertRow();
  for (const name of ['Matchups', 'Forecast', 'Won']) add(head, 'th', name);
  const rows = table.createTBody();
  for (const bin of c.bins) {
    chart(svg, 'circle', {
      cx: 26 + bin.expected * 100,
      cy: 108 - bin.observed * 100,
      r: 3.2,
      fill: 'var(--wine)',
    });
    const row = rows.insertRow();
    for (const n of [bin.n, percent(bin.expected), percent(bin.observed)]) add(row, 'td', n);
  }
}

let timer;
export function renderProbability(league, stale) {
  clearTimeout(timer);
  const s = league?.simulation;
  el('probability').hidden = !s || league.scoring !== 'H2H_POINTS';
  if (el('probability').hidden) return;
  calibration(league.calibration);
  const expired =
    stale ||
    Date.now() >= league.advice.expires ||
    (league.board &&
      league.board.today !==
        new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(Date.now()));
  const reason = expired
    ? 'Waiting for the next successful sync. Check current locks in ESPN.'
    : s.reason;
  el('oddsNote').textContent =
    reason ??
    'Season rates · ' +
      s.trials.toLocaleString('en-US') +
      ' trials · ' +
      (s.estimated ? 'Estimated through ' : 'Through ') +
      date(s.end) +
      ' ET';
  el('oddsBody').hidden = !!reason;
  if (reason) return;
  timer = setTimeout(
    () => renderProbability(league, true),
    Math.max(0, league.advice.expires - Date.now()),
  );
  el('ourOdds').textContent = percent(s.win);
  el('theirOdds').textContent = percent(s.loss);
  el('tieOdds').textContent = percent(s.tie) + ' tied';
  const bar = el('oddsBar');
  bar.replaceChildren();
  let x = 0;
  for (const [n, fill] of [
    [s.win, 'var(--wine)'],
    [s.tie, 'var(--edge)'],
    [s.loss, 'var(--rival)'],
  ]) {
    chart(bar, 'rect', { x, width: n * 100, y: 0, height: 1, fill });
    x += n * 100;
  }
  for (const key of ['mine', 'rival']) {
    const side = s[key];
    el(key + 'Range').textContent =
      points(side.mean) + ' FP · ' + points(side.low) + '–' + points(side.high);
  }
  el('lastTarget').textContent =
    date(s.end) +
    ' · ' +
    (s.target < 0
      ? 'Already ahead in the median scenario before your remaining final-day starts.'
      : !s.finalStarts
        ? 'No remaining final-day starts. The median scenario needs more than ' +
          points(s.target) +
          ' additional FP to win.'
        : 'Score more than ' +
          s.target.toLocaleString('en-US', { maximumFractionDigits: 2 }) +
          ' FP in your remaining final-day starts to win the median scenario.');
  const list = el('swingList');
  list.replaceChildren();
  if (s.swings.length) add(list, 'h3', 'Your win chance if a starter plays or sits');
  for (const swing of s.swings.slice(0, 3)) {
    const row = add(list, 'div', '');
    const player = add(row, 'span', swing.name);
    add(
      player,
      'small',
      (swing.ours ? 'Your team' : 'Opponent') +
        ' · ' +
        date(swing.date) +
        ' · ' +
        swing.injury.replaceAll('_', ' '),
    );
    add(row, 'b', 'If playing · ' + percent(swing.plays));
    add(row, 'span', 'If out · ' + percent(swing.sits));
  }
  el('poolCount').textContent =
    s.pooled +
    ' projected starts use pooled scoring variation because the player has fewer than five logged appearances.';
}
