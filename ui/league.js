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
  el('content').hidden = false;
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
    if (data && updatedAt !== lastUpdate) {
      populate(data);
      lastUpdate = updatedAt;
    }
    show('sync', updatedAt ? 'Synced ' + clock.format(new Date(updatedAt)) : 'Connecting to ESPN…');
    el('warning').hidden = !error;
    if (error) {
      show('warning', (data ? 'Showing earlier data. ' : '') + error);
      show('sync', data ? 'Last success ' + clock.format(new Date(updatedAt)) : 'Sync unavailable');
    }
  } catch {
    el('warning').hidden = false;
    show('warning', 'Cannot reach the local sync service. Displayed values may be stale.');
  } finally {
    setTimeout(refresh, delay);
  }
}
refresh();
