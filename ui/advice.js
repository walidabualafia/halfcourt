const el = (id) => document.getElementById(id);
const put = (parent, tag, content, style) => {
  const node = document.createElement(tag);
  node.textContent = content;
  if (style) node.className = style;
  parent.append(node);
  return node;
};
const label = (date) =>
  new Date(date + 'T12:00Z').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
const delta = (n) =>
  Number.isFinite(n)
    ? (n > 0 ? '+' : '') + n.toLocaleString(undefined, { maximumFractionDigits: 1 })
    : '—';
const amount = (row, n) => {
  const cell = put(row, 'td', delta(n));
  if (n !== null) cell.className = n > 0 ? 'gain' : n < 0 ? 'loss' : '';
};
let pending = false;
function controls(league, update) {
  const report = league.advice;
  const players = league.teams.find((t) => t.id === league.teamId)?.roster ?? [];
  const pins = el('pins');
  pins.replaceChildren();
  el('protections').hidden = !report.revision;
  if (!report.revision) return;
  el('pinCount').textContent =
    'Protect players · ' + players.filter((p) => report.protected.includes(p.id)).length;
  for (const p of players) {
    const parent = put(pins, 'label', '');
    const box = put(parent, 'input', '');
    box.type = 'checkbox';
    box.checked = report.protected.includes(p.id);
    put(parent, 'span', p.name);
    box.onchange = async () => {
      if (pending) return;
      pending = true;
      el('saveStatus').textContent = 'Saving…';
      pins.disabled = true;
      try {
        const result = await fetch('/api/protection', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'X-Halfcourt': 'league' },
          body: JSON.stringify({ revision: report.revision, player: p.id, protect: box.checked }),
        });
        if (!result.ok) throw Error();
        update(await result.json());
        el('saveStatus').textContent = box.checked
          ? p.name + ' protected.'
          : p.name + ' removed from protection.';
        pins.disabled = false;
        pins.elements[players.indexOf(p)]?.focus();
      } catch {
        box.checked = !box.checked;
        el('saveStatus').textContent =
          'Change unconfirmed. Reload to verify before choosing a drop.';
      } finally {
        pending = false;
        pins.disabled = false;
      }
    };
  }
}

function history(entries) {
  const list = el('pastMoves');
  list.replaceChildren();
  el('pastCount').textContent = 'Decision history · ' + entries.length;
  el('noHistory').hidden = entries.length > 0;
  el('pastTable').hidden = !entries.length;
  for (const entry of entries) {
    const row = list.insertRow();
    const date = put(row, 'td', label(entry.day));
    put(date, 'small', 'to ' + label(entry.finish));
    const pair = put(row, 'td', entry.addition);
    put(pair, 'small', entry.removal ? 'Drop ' + entry.removal : 'Open spot');
    amount(row, entry.expected);
    if (entry.actual !== null) amount(row, entry.actual);
    else {
      const cell = put(row, 'td', entry.starts ? 'Pending' : 'Unavailable');
      if (entry.starts) put(cell, 'small', entry.graded + ' / ' + entry.starts + ' scored');
    }
  }
}

export function renderAdvice(league, update, inspect) {
  const report = league.advice;
  el('advice').hidden = !report;
  if (!report) return;
  controls(league, update);
  history(report.history);
  const scope = el('adviceScope');
  scope.textContent = report.first
    ? (report.estimated ? 'Estimated · ' : '') +
      label(report.first) +
      ' – ' +
      label(report.end) +
      ' ET'
    : '';
  const list = el('picks');
  list.replaceChildren();
  el('adviceNote').textContent =
    report.reason ?? 'Choose one move. Each alternative is compared with holding your roster.';
  el('pickTable').hidden = !report.choices.length;
  el('adviceBasis').textContent = report.evaluated
    ? report.evaluated.toLocaleString() +
      ' eligible comparisons · Season averages · All values in FP'
    : '';
  for (const choice of report.choices) {
    const row = list.insertRow();
    const pick = row.insertCell();
    const action = put(pick, 'button', choice.name);
    action.setAttribute('aria-label', 'Inspect ' + choice.name + ' in waiver planner');
    action.onclick = () => inspect(choice, report);
    put(pick, 'small', choice.dropName ? 'Drop ' + choice.dropName : 'Use open spot');
    if (choice.risk) put(pick, 'small', 'Long-term loss', 'loss');
    if (!['ACTIVE', 'HEALTHY', 'NORMAL'].includes(choice.injury))
      put(pick, 'small', choice.injury.replaceAll('_', ' '), 'loss');
    const dates = choice.starts.map((d) =>
      new Date(d + 'T12:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    );
    const count = put(row, 'td', String(dates.length));
    put(count, 'small', dates.join(' · '));
    amount(row, choice.net);
    amount(row, choice.fortnight);
    amount(row, choice.month);
  }
}

export function expireAdvice(league, stale) {
  const a = league?.advice;
  if (!a?.revision) return;
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const parts = Object.fromEntries(today.map((p) => [p.type, p.value]));
  const changedDay =
    league.board && league.board.today !== [parts.year, parts.month, parts.day].join('-');
  if (stale || changedDay || Date.now() >= a.expires) {
    el('pickTable').hidden = true;
    el('adviceNote').textContent =
      'Rankings paused until the next successful sync. Check current locks in ESPN.';
  } else {
    el('pickTable').hidden = !a.choices.length;
    el('adviceNote').textContent =
      a.reason ?? 'Choose one move. Each alternative is compared with holding your roster.';
  }
}
