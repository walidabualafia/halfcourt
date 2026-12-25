import { budgetFor, maxBudget } from './stream.js';
import { outlook } from './matchup.js';

const el = (id) => document.getElementById(id);
const date = (d) =>
  new Date(d + 'T12:00Z').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
const fp = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const signed = (n) => (n > 0 ? '+' : '') + fp(n);
function append(parent, tag, text) {
  const child = document.createElement(tag);
  child.textContent = text;
  parent.append(child);
  return child;
}
function display(league, result, options) {
  el('streamStatus').textContent = result.reason ?? '';
  if (!result.moves.length) return;
  const { moves, days, holding, planned, net, extraStarts } = result;
  const { margin } = outlook(league, { ...options, key: 'fp', last: days.length - 1 });
  const adds = moves.length;
  el('streamSummary').textContent =
    signed(net) +
    ' FP · ' +
    adds +
    ' of ' +
    options.budget +
    (options.budget === 1 ? ' add' : ' adds') +
    ' · ' +
    signed(extraStarts) +
    (Math.abs(extraStarts) === 1 ? ' start' : ' starts');
  el('streamStatus').textContent =
    fp(holding) +
    ' → ' +
    fp(planned) +
    ' remaining FP' +
    (margin === null ? '' : ' · Projected margin ' + signed(margin) + ' → ' + signed(margin + net));
  if (Number.isFinite(result.win)) {
    el('streamStatus').textContent +=
      ' · Win chance ' +
      (100 * result.baseline).toFixed(1) +
      '% → ' +
      (100 * result.win).toFixed(1) +
      '%';
  }
  const cost = el('streamCost');
  const risk = [result.fortnight, result.month].some((n) => Number.isFinite(n) && n < 0);
  const windowPoints = (n) => (Number.isFinite(n) ? signed(n) + ' FP' : '—');
  cost.textContent =
    (risk ? 'Longer-term loss · ' : 'If you keep the last roster · ') +
    '14 days ' +
    windowPoints(result.fortnight) +
    ' · 30 days ' +
    windowPoints(result.month);
  cost.classList.toggle('loss', risk);
  const list = el('streamMoves');
  list.replaceChildren();
  for (const move of moves) {
    const step = append(list, 'li', '');
    append(step, 'strong', date(move.date));
    const pair = append(step, 'div', '');
    append(pair, 'b', 'Add ' + move.add + ' · ' + move.nba);
    if (!['ACTIVE', 'HEALTHY', 'NORMAL'].includes(move.injury))
      append(pair, 'small', move.injury.replaceAll('_', ' '));
    append(pair, 'span', move.drop ? 'Drop ' + move.drop : 'Use open spot');
    append(step, 'span', 'Starts · ' + move.starts.map(date).join(' / '));
  }
  const body = el('streamDays');
  body.replaceChildren();
  for (const d of days) {
    const row = body.insertRow();
    const cell = append(row, 'td', date(d.date));
    if (d.streaming.length) append(cell, 'small', d.streaming.join(', '));
    append(row, 'td', fp(d.holding));
    append(row, 'td', fp(d.planned));
    append(row, 'td', signed(d.net)).className = d.net > 0 ? 'gain' : d.net < 0 ? 'loss' : '';
  }
  el('streamOutput').hidden = false;
}

let worker = null,
  revision = null,
  timer,
  budgetKey = null;
function clearPlan(message = '') {
  worker?.terminate();
  worker = null;
  el('streamOutput').hidden = true;
  el('streamStatus').textContent = message;
  el('streamRun').textContent = 'Build plan';
}

function choices(select, max, initial) {
  select.replaceChildren(new Option('Choose…', ''));
  for (let i = 0; i <= max; i++) select.add(new Option(String(i), String(i)));
  select.value = initial === null ? '' : String(initial);
}

export function renderStream(league, stale) {
  const b = league?.board,
    a = league?.advice;
  const visible = league?.scoring === 'H2H_POINTS' && b?.end && !b.weeklyLock && a?.revision;
  const panel = el('stream');
  panel.hidden = !visible;
  if (!visible) {
    clearTimeout(timer);
    revision = null;
    clearPlan();
    return;
  }
  const run = el('streamRun'),
    budget = el('streamBudget'),
    today = el('streamToday'),
    span = el('streamSpan');
  const daily = b.dailyLimit && b.limit > 0,
    remaining = budgetFor(b);
  const max = maxBudget(b);
  const expired = () =>
    Date.now() >= a.expires ||
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(Date.now()) !==
      b.today;
  const pause =
    stale || expired()
      ? 'Plan paused until the next successful sync.'
      : league.poolError || !a.first
        ? a.reason || 'Waiting for a complete board.'
        : null;
  if (pause) {
    clearTimeout(timer);
    revision = null;
    el('streamControls').hidden = true;
    el('streamHint').textContent = '';
    el('streamScope').textContent = '';
    clearPlan(pause);
    return;
  }
  if (revision === a.revision) return;
  clearTimeout(timer);
  clearPlan();
  revision = a.revision;
  el('streamScope').textContent =
    (b.end.estimated ? 'Estimated · ' : '') + 'Through ' + date(b.end.date) + ' ET';
  el('streamControls').hidden = false;
  el('todayControl').hidden = !daily;
  el('streamHint').textContent =
    remaining !== null
      ? remaining +
        (remaining === 1 ? ' matchup add left.' : ' matchup adds left.') +
        (remaining > 1 ? ' Set a lower budget to save moves.' : '')
      : daily
        ? 'Daily cap of ' + b.limit + '. Enter today’s remaining adds and a total budget.'
        : 'Enter the number of adds you can spend this matchup. Verify remaining adds in ESPN.';
  const key = [b.today, b.end.date, league.teamId, remaining, b.limit, daily].join('/');
  const previous = budgetKey === key && budget.value !== '' ? Number(budget.value) : null;
  budgetKey = key;
  choices(budget, max, previous ?? (remaining === null ? null : max));
  choices(today, daily ? Math.min(12, b.limit) : 0, daily ? null : 0);
  span.options[1].disabled = ![...b.roster, ...b.candidates].some((p) => p.lines.injuries);
  if (span.selectedOptions[0]?.disabled) span.value = 'season';
  function validate() {
    clearPlan();
    run.disabled = budget.value === '' || today.value === '' || budget.value === '0';
    if (budget.value === '0')
      el('streamStatus').textContent = 'Hold your roster and save your adds.';
  }
  const objective = el('streamObjective');
  objective.options[1].disabled = !league.simulation?.trials;
  if (objective.options[1].disabled) objective.value = 'points';
  budget.onchange = today.onchange = span.onchange = objective.onchange = validate;
  validate();
  timer = setTimeout(() => renderStream(league, true), Math.max(0, a.expires - Date.now()));
  run.onclick = () => {
    if (worker) {
      clearPlan();
      return;
    }
    if (expired()) {
      renderStream(league, true);
      return;
    }
    clearPlan('Comparing lineups…');
    const options = {
      budget: Number(budget.value),
      today: Number(today.value),
      span: span.value,
      objective: objective.value,
      now: Date.now(),
    };
    const failed = () => clearPlan('Unable to build a plan. Reload and try again.');
    try {
      const task = new Worker(new URL('./stream-worker.js', import.meta.url), { type: 'module' });
      worker = task;
      run.textContent = 'Cancel';
      task.onerror = () => {
        if (worker === task) failed();
      };
      task.onmessage = ({ data }) => {
        if (worker !== task) return;
        if (expired()) {
          renderStream(league, true);
          return;
        }
        clearPlan();
        display(league, data, options);
      };
      const { scoring, teams, teamId, matchups, simulation } = league;
      task.postMessage({
        league: {
          board: b,
          scoring,
          teams: teams.map(({ id, name }) => ({ id, name })),
          teamId,
          matchups,
          simulation,
        },
        options,
      });
    } catch {
      failed();
    }
  };
}
