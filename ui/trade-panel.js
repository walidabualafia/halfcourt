import { tradeState } from './trades.js';

const el = (id) => document.getElementById(id);
const fp = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const change = (n) => (n > 0 ? '+' : '') + fp(n) + ' FP';
const date = (d) =>
  new Date(d + 'T12:00Z').toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
function add(parent, tag, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}
function gain(parent, n) {
  const node = add(parent, 'strong', change(n));
  if (n) node.className = n > 0 ? 'gain' : 'loss';
}
function list(id, team, selected = []) {
  const container = el(id);
  container.replaceChildren();
  for (const p of team.roster) {
    const label = add(container, 'label');
    const check = add(label, 'input');
    check.type = 'checkbox';
    check.value = p.id;
    check.disabled = !!p.excluded;
    check.checked = selected.includes(p.id) && !check.disabled;
    const name = add(label, 'span', p.name);
    const status = ['ACTIVE', 'NORMAL', 'HEALTHY'].includes(p.injury)
      ? ''
      : ' · ' + p.injury.replaceAll('_', ' ');
    add(name, 'small', [p.nba, ...p.positions].join(' · ') + status);
    add(label, 'b', p.excluded ? 'Excluded' : Number.isFinite(p.rate) ? fp(p.rate) : '—');
  }
}
function selected(id) {
  return Array.from(el(id).querySelectorAll('input:checked'), (p) => Number(p.value));
}
function side(team, days, ours) {
  const card = add(el('tradeResult'), 'div');
  add(card, 'h3', ours ? 'Your team' : team.name);
  gain(card, team.net);
  add(card, 'small', days + ' days · ' + team.points.map(fp).join(' → ') + ' FP');
  const metrics = add(card, 'dl');
  const lines = [
    ['Usable starts', team.starts],
    ['Flagged players', team.flags],
    ['Flexible players', team.flex],
  ];
  if (days === 30) lines.unshift(['First 7 days', change(team.week)]);
  for (const [label, value] of lines) {
    add(metrics, 'dt', label);
    add(metrics, 'dd', Array.isArray(value) ? value.join(' → ') : value);
  }
  const { crowded, lowest } = team.fit;
  if (crowded || lowest) {
    add(card, 'h3', 'Before the trade');
    if (crowded)
      add(card, 'small', 'Most bench games · ' + crowded.role + ' (' + crowded.bench + ')');
    if (lowest)
      add(card, 'small', 'Lowest FP per start · ' + lowest.role + ' (' + fp(lowest.rate) + ')');
  }
  for (const p of team.incoming) {
    add(card, 'b', 'Receive ' + p.name);
    add(
      card,
      'small',
      (p.positions.join('/') || 'UTIL') +
        ' · ' +
        p.previous +
        ' → ' +
        p.starts +
        ' starts in ' +
        p.games +
        ' games · ' +
        p.injury.replaceAll('_', ' '),
    );
  }
  if (team.drop) add(card, 'p', 'Required drop · ' + team.drop).className = 'loss';
  if (team.open) add(card, 'p', team.open + ' open roster ' + (team.open === 1 ? 'spot' : 'spots'));
  if (team.fill)
    add(
      card,
      'p',
      'Optional pickup · ' +
        team.fill.name +
        ' adds ' +
        change(team.fill.net) +
        ' beyond this trade.',
    );
}

let task, revision, timer;
export function renderTrades(league, stale) {
  const panel = el('trades'),
    scan = el('tradeScan'),
    compare = el('tradeCompare'),
    picker = el('tradePartner');
  const status = el('tradeStatus'),
    count = el('tradeCount'),
    ideas = el('tradeIdeas'),
    result = el('tradeResult');
  const visible =
    league?.scoring === 'H2H_POINTS' &&
    league.board?.tradePartners?.length &&
    !league.board.weeklyLock;
  panel.hidden = !visible;
  const a = league?.advice;
  if (
    visible &&
    !stale &&
    revision &&
    revision === a?.revision &&
    Date.now() < a.expires &&
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York' }).format(Date.now()) ===
      league.board.today
  )
    return;
  clearTimeout(timer);
  revision = null;
  function stop() {
    task?.terminate();
    task = null;
    scan.textContent = 'Find trades';
    compare.disabled = false;
  }
  stop();
  ideas.replaceChildren();
  result.replaceChildren();
  count.textContent = status.textContent = el('tradeDates').textContent = '';
  el('tradeControls').hidden = true;
  if (!visible) return;
  const ctx = tradeState(league);
  if (stale || ctx.reason) {
    el('tradeHint').textContent = stale
      ? 'Trade analysis paused until the next successful sync.'
      : ctx.reason;
    return;
  }
  revision = a.revision;
  timer = setTimeout(() => renderTrades(league, true), Math.max(0, a.expires - Date.now()));
  el('tradeDates').textContent =
    date(ctx.start) + ' – ' + date(ctx.end) + ' ET · ' + ctx.days + ' days';
  el('tradeHint').textContent =
    'Find deals that improve both starting lineups, or build your own. ' +
    (ctx.days === 7 ? 'Only seven full days are available. ' : '') +
    'Protected, locked and blacklisted players are excluded.';
  const last = picker.value;
  picker.replaceChildren(...ctx.partners.map((t) => new Option(t.name, t.id)));
  if (ctx.partners.some((t) => String(t.id) === last)) picker.value = last;
  const partner = () => ctx.partners.find((t) => t.id === Number(picker.value));
  function reset() {
    if (task) {
      stop();
      count.textContent = '';
    }
    status.textContent =
      partner().reason ??
      'Try 1 for 1, 2 for 1, 2 for 2 or 3 for 2. Lists show season FP per game.';
    result.replaceChildren();
  }
  function populate(offer) {
    if (offer) picker.value = String(offer.partnerId);
    list('tradeSend', ctx.mine, offer?.send);
    list('tradeReceive', partner(), offer?.receive);
    reset();
  }
  populate();
  picker.onchange = () => {
    list('tradeReceive', partner());
    reset();
  };
  el('tradeSend').onchange = el('tradeReceive').onchange = reset;
  function displayIdeas(data) {
    count.textContent =
      data.count.toLocaleString() +
      (data.count === 1 ? ' deal' : ' deals') +
      ' checked across ' +
      data.teams +
      (data.teams === 1 ? ' team. ' : ' teams. ') +
      (data.offers.length ? 'Select an offer to compare lineups.' : 'No mutual gain found.') +
      (data.skipped.length ? ' Skipped · ' + data.skipped.join(', ') : '');
    const names = (team, ids) =>
      ids.map((id) => team.roster.find((p) => p.id === id).name).join(', ');
    for (const offer of data.offers) {
      const team = ctx.partners.find((t) => t.id === offer.partnerId);
      const button = add(ideas, 'button');
      const title = add(button, 'span', team.name);
      add(title, 'small', 'Send ' + names(ctx.mine, offer.send));
      add(title, 'small', 'Receive ' + names(team, offer.receive));
      for (const [label, n] of [
        ['You', offer.mine.net],
        ['Partner', offer.theirs.net],
      ]) {
        const cell = add(button, 'span');
        add(cell, 'small', label);
        gain(cell, n);
      }
      button.onclick = () => {
        el('tradeBuilder').open = true;
        populate(offer);
        run(offer);
        el('tradeBuilder').scrollIntoView({ block: 'start' });
      };
    }
  }
  function run(offer) {
    if (task) {
      stop();
      count.textContent = 'Canceled.';
      status.textContent = '';
      return;
    }
    if (tradeState(league).reason) return renderTrades(league, true);
    const message = offer ? status : count;
    if (offer) result.replaceChildren();
    else {
      ideas.replaceChildren();
      status.textContent = '';
      result.replaceChildren();
    }
    message.textContent = offer ? 'Comparing starting lineups…' : 'Checking the league…';
    scan.textContent = 'Cancel';
    compare.disabled = true;
    const failed = () => {
      stop();
      message.textContent = 'Trade analysis failed. Try again after refreshing.';
    };
    try {
      const worker = new Worker(new URL('./trade-worker.js', import.meta.url), { type: 'module' });
      task = worker;
      worker.onerror = () => {
        if (task === worker) failed();
      };
      worker.onmessage = ({ data }) => {
        if (task !== worker) return;
        stop();
        if (tradeState(league).reason) return renderTrades(league, true);
        if (data.reason) {
          message.textContent = data.reason;
          return;
        }
        if (!offer) {
          displayIdeas(data);
          return;
        }
        status.textContent =
          data.mine.net > 0 && data.theirs.net > 0
            ? 'Both teams gain projected points.'
            : 'At least one team projects to score as much or more by holding.';
        side(data.mine, ctx.days, true);
        side(data.theirs, ctx.days, false);
      };
      const { board, teamId, teams, scoring, poolError } = league;
      const { revision, expires, blacklist, protected: pins } = a;
      worker.postMessage({
        league: {
          board,
          teamId,
          scoring,
          poolError,
          teams: teams.map(({ id, name }) => ({ id, name })),
          advice: { revision, expires, blacklist, protected: pins },
        },
        offer,
        now: Date.now(),
      });
    } catch {
      failed();
    }
  }
  scan.onclick = () => run();
  compare.onclick = () =>
    run({
      partnerId: partner().id,
      send: selected('tradeSend'),
      receive: selected('tradeReceive'),
    });
  el('tradeControls').hidden = false;
}
