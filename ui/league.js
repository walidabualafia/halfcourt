import { renderTrades } from './trade-panel.js';
import { renderProbability } from './probability.js';
import { renderStream } from './stream-panel.js';
import { blacklistButton, renderAdvice, expireAdvice } from './advice.js';
import { renderMatchup, afterPickup } from './matchup.js';
import { compare } from './waivers.js';
const el = (id) => document.getElementById(id);
const show = (id, text) => {
  el(id).textContent = text;
};
const fmt = (n) => (n === null ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: 2 }));
const label = (s) => s.replaceAll('_', ' ');
const clock = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const teams = el('team');
let league, lastUpdate;
function renderTeam() {
  const selected = league.teams.find((t) => t.id === Number(teams.value));
  const games = league.matchups.filter((m) =>
    [m.home, m.away].some((side) => side?.teamId === selected.id),
  );
  const matchup = games
    .map((m) => {
      const [a, b] = m.home?.teamId === selected.id ? [m.home, m.away] : [m.away, m.home];
      if (!b) return 'Bye';
      const opponent = league.teams.find((t) => t.id === b.teamId);
      const score =
        league.scoreUnit && a.score !== null && b.score !== null
          ? ' · ' + fmt(a.score) + ' – ' + fmt(b.score) + ' ' + league.scoreUnit
          : '';
      return 'vs ' + (opponent?.name ?? 'Team ' + b.teamId) + score;
    })
    .join(' / ');
  show('match', matchup || 'No head-to-head matchup reported');
  const points = league.scoring === 'H2H_POINTS';
  el('average').hidden = !points;
  const players = el('players');
  players.replaceChildren();
  for (const p of selected.roster ?? []) {
    const row = players.insertRow();
    row.insertCell().textContent = p.slot;
    const name = row.insertCell();
    name.textContent = p.name;
    const meta = document.createElement('small');
    meta.textContent = [p.nba, ...p.eligible].join(' · ');
    name.append(meta);
    const injury = row.insertCell();
    injury.textContent = label(p.injury);
    if (!['ACTIVE', 'HEALTHY', 'NORMAL', 'UNKNOWN'].includes(p.injury)) injury.className = 'flag';
    if (points) row.insertCell().textContent = fmt(p.average);
  }
  if (!selected.roster?.length) {
    const td = players.insertRow().insertCell();
    td.colSpan = points ? 4 : 3;
    td.textContent = selected.roster ? 'Roster is empty' : 'Roster unavailable';
  }
  const standings = el('standings');
  standings.replaceChildren();
  for (const team of league.teams) {
    const r = standings.insertRow();
    if (team === selected) r.className = 'selected';
    r.insertCell().textContent = team.seed || '—';
    const button = document.createElement('button');
    button.textContent = team.name + (team.id === league.teamId ? ' · You' : '');
    button.onclick = () => {
      teams.value = String(team.id);
      renderTeam();
      teams.focus();
    };
    r.insertCell().append(button);
    r.insertCell().textContent =
      team.wins === null || team.losses === null
        ? '—'
        : [team.wins, team.losses, ...(team.ties ? [team.ties] : [])].join('–');
  }
}
function populate(value) {
  const before = Number(teams.value);
  league = value;
  show('league', league.name);
  show(
    'details',
    [
      league.season + ' season',
      league.teams.length + ' teams',
      label(league.scoring),
      'Matchup ' + (league.period ?? '—'),
    ].join(' · '),
  );
  teams.replaceChildren(
    ...league.teams.map((t) => new Option(t.name + (t.id === league.teamId ? ' · You' : ''), t.id)),
  );
  teams.value = String(league.teams.some((t) => t.id === before) ? before : league.teamId);
  show('slots', league.slots.map((s) => s.count + ' × ' + s.label).join(' · ') || 'Not supplied');
  show('scoring', league.scoring === 'H2H_POINTS' ? 'Base scoring weights' : 'Scoring categories');
  show(
    'weights',
    league.weights
      .map((s) => s.label + (s.points === null ? '' : ' ' + (s.points > 0 ? '+' : '') + s.points))
      .join(' · ') || 'Not supplied',
  );
  show(
    'limit',
    league.acquisitionLimit === null
      ? 'Not supplied'
      : league.acquisitionLimit < 0
        ? 'Unlimited'
        : league.acquisitionLimit,
  );
  renderTeam();
  loadBoard();
  renderAdvice(league, accept, inspect);
  renderHistory();
  el('content').hidden = false;
}
function accept(snapshot) {
  lastUpdate = snapshot.updatedAt;
  populate(snapshot.league);
  expireAdvice(league, snapshot.error);
  renderProbability(league, snapshot.error);
  renderStream(league, snapshot.error);
  renderTrades(league, snapshot.error);
}

function inspect(choice, advice) {
  el('drop').value = String(choice.drop);
  el('pool').value = 'FREEAGENT';
  el('span').value = 'season';
  el('search').value = choice.name;
  el('first').value = advice.first;
  el('last').value = el('cutoff').value = advice.end;
  customWindow = false;
  renderBoard();
  el('board').scrollIntoView({ block: 'start' });
  el('drop').focus({ preventScroll: true });
}
teams.onchange = renderTeam;
async function refresh() {
  let delay = 60000;
  try {
    const result = await fetch('/api/league', {
      cache: 'no-store',
      headers: { 'X-Halfcourt': 'league' },
    });
    if (!result.ok) throw Error();
    const { league: data, error, updatedAt, refreshing } = await result.json();
    if (refreshing) delay = 2500;
    if (data && (updatedAt !== lastUpdate || data.advice?.revision !== league?.advice?.revision)) {
      populate(data);
      lastUpdate = updatedAt;
    } else if (data && league?.board) {
      // Clocks advance between ESPN syncs. Expire started games locally.
      renderBoard();
    }
    expireAdvice(league, error);
    renderProbability(league, error);
    renderStream(league, error);
    renderTrades(league, error);
    show('sync', updatedAt ? 'Synced ' + clock.format(new Date(updatedAt)) : 'Connecting to ESPN…');
    el('warning').hidden = !error;
    if (error) {
      show('warning', (data ? 'Showing earlier data. ' : '') + error);
      show('sync', data ? 'Last success ' + clock.format(new Date(updatedAt)) : 'Sync unavailable');
    }
  } catch {
    expireAdvice(league, true);
    renderProbability(league, true);
    renderStream(league, true);
    renderTrades(league, true);
    el('warning').hidden = false;
    show('warning', 'Cannot reach the local sync service. Displayed values may be stale.');
  } finally {
    setTimeout(refresh, delay);
  }
}

const dayLabel = (date) =>
  new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(date + 'T12:00Z'));
const shortDay = (date) =>
  ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(date + 'T12:00Z').getUTCDay()];
const signed = (n) => (n > 0 ? '+' : '') + fmt(n);
let rowLimit = 10;

function fill(id, choices) {
  const select = el(id),
    prev = select.value;
  select.replaceChildren(...choices.map(([v, title]) => new Option(title, String(v))));
  if (choices.some(([v]) => String(v) === prev)) select.value = prev;
}

let periodKey,
  customWindow = false;
function matchDates() {
  const b = league.board;
  const first =
    b.dates[0] === b.today &&
    (el('pool').value === 'WAIVERS' ||
      (b.firstTip &&
        b.firstTip <= Date.now() &&
        (b.rosterLock.includes('FIRSTGAME') || b.lineupLock.includes('FIRSTGAME')))) &&
    el('cutoff').value > b.today
      ? 1
      : 0;
  el('first').value = b.dates[first];
  el('last').value = el('cutoff').value;
}
function loadBoard() {
  const b = league.board;
  const mine = league.teams.find((t) => t.id === league.teamId);
  show('myTeam', mine.name + ' · Your roster');
  show(
    'limitLabel',
    league.dailyLimit ? 'Acquisition limit per scoring period' : 'Acquisition limit per matchup',
  );
  el('planner').hidden = !b || b.weeklyLock;
  el('overview').hidden = el('daily').hidden = el('planner').hidden;
  el('comparison').hidden = true;
  if (!b || b.weeklyLock) {
    show(
      'boardNote',
      b?.weeklyLock
        ? 'Weekly lineups cannot be optimized with daily moves.'
        : league.boardError || 'Waiting for player data.',
    );
    return;
  }
  el('poolWarning').hidden = !league.poolError;
  show('poolWarning', league.poolError ?? '');
  show(
    'boardNote',
    league.poolError
      ? 'Waivers unavailable. Your roster and schedule are still available.'
      : 'Choose a player to compare against keeping your current lineup. ' +
          b.scanned +
          ' ESPN pool entries checked.',
  );
  const spots = b.roster
    .filter((p) => p.droppable && !p.protected)
    .map((p) => [p.id, p.name + ' · ' + p.nba]);
  if (b.openSpot) spots.unshift([0, 'Use empty spot']);
  fill('drop', [['', 'Choose a spot…'], ...spots]);
  fill(
    'metric',
    b.measures.map((m) => [m.key, m.label]),
  );
  // The adjustment needs game logs, which can fail separately from the board.
  const injuries = el('span').querySelector('[value=injuries]');
  injuries.disabled = ![...b.roster, ...b.candidates].some((p) => p.lines.injuries);
  if (injuries.disabled && el('span').value === 'injuries') el('span').value = 'season';
  const dates = b.dates
    .slice(0, Math.max(8, b.end?.estimated ? 15 : 0, b.dates.indexOf(b.end?.date) + 1))
    .map((d) => [d, dayLabel(d)]);
  const key = league.period + '-' + b.today;
  const reset = periodKey !== key;
  if (reset) customWindow = false;
  periodKey = key;
  const prev = el('cutoff').value;
  fill('cutoff', dates);
  if (reset || !b.dates.includes(prev)) el('cutoff').value = b.end?.date ?? dates.at(-1)[0];
  fill('first', dates);
  fill('last', dates.slice().reverse());
  if (!customWindow) matchDates();
  if (el('last').value < el('first').value) el('last').value = dates.at(-1)[0];
  renderBoard();
}

// History can be unavailable while the lineup still works.
function renderHistory() {
  const { accuracy: a, historyError } = league;
  el('history').hidden = !a && !historyError;
  if (el('history').hidden) return;
  show('historyScope', a?.since ? 'Recording since ' + clock.format(new Date(a.since)) : '');
  const notes = [];
  if (historyError) notes.push(historyError);
  if (a?.scored)
    notes.push(
      a.scored.toLocaleString() +
        ' player-games scored, the same set for every row. Forecasts lock before tipoff.' +
        ' Positive bias means the forecast ran high.',
    );
  else if (a) notes.push(a.games + ' games forecast. Accuracy appears once results are final.');
  if (a?.sat)
    notes.push(a.sat.toLocaleString() + ' forecasts excluded because the player did not play.');
  show('historyNote', notes.join(' '));
  el('accuracy').hidden = !a?.scored;
  const body = el('methods');
  body.replaceChildren();
  for (const m of a?.methods ?? []) {
    const row = body.insertRow();
    row.insertCell().textContent = m.label;
    row.insertCell().textContent = fmt(m.miss);
    row.insertCell().textContent = signed(m.bias);
    row.insertCell().textContent = fmt(m.minutes);
  }
}

function renderBoard() {
  const b = league.board;
  if (!b || b.weeklyLock) return;
  const now = Date.now();
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(now);
  if (b.today !== today) {
    for (const id of ['overview', 'daily', 'planner']) el(id).hidden = true;
    show('boardNote', 'Waiting for a fresh ESPN schedule for today. Check the sync time.');
    return;
  }
  const key = el('metric').value;
  const unit = b.measures.find((m) => m.key === key).label;
  const span = el('span').value;
  const margin = renderMatchup(
    league,
    { key, span, now, last: b.dates.indexOf(el('cutoff').value) },
    unit,
    el('span').selectedOptions[0].textContent,
  );
  const claim = el('pool').value === 'WAIVERS';
  const limit = league.acquisitionLimit;
  const rules = [];
  if (el('metric').value !== 'fp')
    rules.push('One counting stat at a time. Other categories can decline.');
  if (limit !== null && limit >= 0) {
    if (b.dailyLimit)
      rules.push(
        limit +
          (limit === 1 ? ' add' : ' adds') +
          ' per scoring period. Check remaining eligibility in ESPN.',
      );
    else if (b.used !== null)
      rules.push(Math.max(0, limit - b.used) + ' of ' + limit + ' adds left this matchup.');
    else rules.push('Matchup limit ' + limit + '. Check remaining adds in ESPN.');
  }
  if (claim) rules.push('Hypothetical claims only. Set the start date after waiver clearance.');
  if (b.end && el('last').value > el('cutoff').value)
    rules.push('Includes games beyond the dashboard window.');
  if (!customWindow && el('first').value > b.today)
    rules.push('Starts tomorrow. Today’s games excluded.');

  show('limits', rules.join(' '));
  el('limits').hidden = !rules.length;
  const selected = el('drop').value;
  el('comparison').hidden = !selected || Boolean(league.poolError);
  if (el('comparison').hidden) return;
  const { rows, blocked, keep, cost, dropStarts, out, missing, fallback } = compare(b, {
    now,
    drop: Number(selected),
    key,
    span: el('span').value,
    first: b.dates.indexOf(el('first').value),
    last: b.dates.indexOf(el('last').value),
    status: el('pool').value,
    search: el('search').value,
  });
  if (blocked) {
    el('limits').hidden = false;
    show('limits', blocked);
    el('comparison').hidden = true;
    return;
  }
  const top = rows[0];
  const prefix = el('search').value.trim() ? 'Filtered results · ' : '';

  const note = top
    ? top.net > 0
      ? top.player.name + ' · ' + signed(top.net) + ' ' + unit + ' vs. keeping your lineup'
      : 'Keeping your lineup matches or beats these options.'
    : 'No matching players with games and averages in this window.';
  show('insight', prefix + note);
  const effect = afterPickup(margin, top?.net, b.end, el('cutoff').value, el('last').value);
  if (effect) {
    const impact = document.createElement('div');
    impact.textContent = effect;
    el('insight').append(impact);
  }
  const detail = document.createElement('small');
  detail.textContent =
    'Optimized roster ' +
    fmt(keep) +
    ' ' +
    unit +
    ' · Spot contributes ' +
    fmt(cost) +
    ' ' +
    unit +
    ' across ' +
    dropStarts +
    ' starts';
  el('insight').append(detail);
  show('count', Math.min(rowLimit, rows.length) + ' of ' + rows.length + ' options');
  show('perGame', unit + '/G');
  const table = el('rankings');
  table.replaceChildren();
  el('more').hidden = rows.length <= rowLimit;
  for (const { player: p, net, starts, games } of rows.slice(0, rowLimit)) {
    const row = table.insertRow();
    function cell(primary, secondary) {
      const td = row.insertCell();
      td.textContent = primary;
      if (secondary) {
        const sub = document.createElement('small');
        sub.textContent = secondary;
        td.append(sub);
      }
      return td;
    }
    const flag = ['NORMAL', 'ACTIVE', 'HEALTHY'].includes(p.injury) ? '' : label(p.injury);
    const nameCell = cell(p.name, [p.nba, p.positions.join('/'), flag].filter(Boolean).join(' · '));
    blacklistButton(nameCell, p, league.advice, accept);
    cell(
      fmt(p.rate),
      [p.line.gp !== null ? p.line.gp + ' GP' : '', p.fallback ? 'Season' : '']
        .filter(Boolean)
        .join(' · '),
    );
    const mins = p.line.minutes,
      base = p.lines.season?.minutes;
    const delta =
      Number.isFinite(mins) &&
      Number.isFinite(base) &&
      el('span').value !== 'season' &&
      !p.fallback;
    const change = delta ? Math.round((mins - base) * 10) / 10 : 0;
    const out = change > 0 && p.line.out?.length ? ' · ' + p.line.out.join(', ') + ' out' : '';
    cell(fmt(mins ?? null), delta ? signed(change) + out : '');
    cell(starts.length + ' / ' + games.length, starts.map(shortDay).join(' '));
    cell(signed(net)).className = net > 0 ? 'gain' : '';
  }
  const extra = [];

  if (out.length) extra.push('Assumed unavailable · ' + out.join(', '));
  if (missing.length) extra.push('No usable average, excluded · ' + missing.join(', '));
  if (fallback) extra.push('Season fallback for ' + fallback + ' roster players');
  show('caveat', extra.join('. '));
}
el('cutoff').onchange = el('thisPeriod').onclick = () => {
  customWindow = false;
  matchDates();
  renderBoard();
};
el('seven').onclick = () => {
  const b = league.board;
  customWindow = true;
  const i = b.dates[0] === b.today ? 1 : 0;
  el('first').value = b.dates[i];
  el('last').value = b.dates[i + 6];
  renderBoard();
};
for (const id of ['drop', 'pool', 'first', 'last', 'span', 'metric', 'search']) {
  el(id).addEventListener(id === 'search' ? 'input' : 'change', () => {
    if (el('last').value < el('first').value)
      el(id === 'first' ? 'last' : 'first').value = el(id).value;
    rowLimit = 10;
    renderBoard();
  });
}
el('more').onclick = () => {
  rowLimit += 10;
  renderBoard();
};
refresh();
