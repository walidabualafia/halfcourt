import { planTeam, unavailable } from './waivers.js';

const el = (id) => document.getElementById(id);
const write = (id, value) => {
  el(id).textContent = value;
};
const fmt = (n) =>
  Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: 1 }) : '—';
const tip = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
});
const label = (date) =>
  new Date(date + 'T12:00Z').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
const append = (parent, tag, text, style) => {
  const child = document.createElement(tag);
  child.textContent = text;
  if (style) child.className = style;
  parent.append(child);
  return child;
};

function adds(b, used) {
  if (b.limit === null) return '—';
  if (b.limit < 0) return '∞';
  if (b.limit === 0) return '0';
  if (b.dailyLimit) return b.limit + '/day';
  return used === null ? '—' : Math.max(0, b.limit - used);
}

export function outlook(league, options) {
  const b = league.board;
  const mine = planTeam(b, b.roster, options);
  const rival = b.opponent;
  const other = rival?.roster?.length ? planTeam(b, rival.roster, options) : null;
  const match = league.matchups.find((m) =>
    [m.home, m.away].some((s) => s?.teamId === league.teamId),
  );
  const [home, away] =
    match?.home?.teamId === league.teamId ? [match.home, match.away] : [match?.away, match?.home];
  const live = [...b.roster, ...(rival?.roster ?? [])].some(
    (p) =>
      b.slots.includes(p.current) &&
      p.tip &&
      p.tip <= (options.now ?? Date.now()) &&
      p.days[0] &&
      b.dates[0] === b.today,
  );
  const points = league.scoring === 'H2H_POINTS';
  const complete =
    other &&
    !mine.missing &&
    !other.missing &&
    !live &&
    points &&
    Number.isFinite(home?.score) &&
    Number.isFinite(away?.score);
  function side(id, plan, score, used) {
    return {
      name: league.teams.find((t) => t.id === id)?.name,
      plan,
      score,
      adds: adds(b, used),
      total: complete ? Math.round((score + plan.points) * 100) / 100 : null,
    };
  }
  return {
    mine: side(league.teamId, mine, home?.score, b.used),
    rival: other ? side(rival.id, other, away?.score, rival.used) : null,
    live,
    points,
    margin: complete
      ? Math.round((home.score + mine.points - away.score - other.points) * 100) / 100
      : null,
  };
}

function showDay(board, day, unit) {
  const today = day.date === board.today;
  write('dayTitle', (today ? 'Today' : 'Your lineup') + ' · ' + label(day.date));
  write(
    'dayValue',
    day.starters.length +
      (day.starters.length === 1 ? ' start · ' : ' starts · ') +
      fmt(day.points) +
      ' ' +
      unit +
      ' left',
  );
  const rows = el('dailySlots');
  rows.replaceChildren();
  const starters = day.slots.filter(Boolean);
  const incoming = starters.filter((p) => !board.slots.includes(p.current));
  const outgoing = day.roster.filter(
    (p) => board.slots.includes(p.current) && !starters.includes(p),
  );
  const names = (list) => list.map((p) => p.name).join(', ');
  const warnings = day.scheduled.filter(
    (p) => !day.locked.includes(p) && board.slots.includes(p.current) && unavailable.has(p.injury),
  );
  const notices = [];
  if (today && warnings.length)
    notices.push('Unavailable in active slots · ' + names(warnings) + '.');
  if (today && incoming.length) {
    notices.push('Start ' + names(incoming) + '.');
    if (outgoing.length) notices.push('Bench ' + names(outgoing) + '.');
    if (day.gain > 0) notices.push('Estimated gain +' + fmt(day.gain) + ' ' + unit + '.');
  } else if (!day.scheduled.length) notices.push('No unstarted games on your active roster.');
  else if (today) notices.push('No higher-scoring starts found among unlocked players.');
  else
    notices.push(
      'Suggested starters based on the current roster. Check the lineup again on game day.',
    );
  const ir = day.roster.filter(
    (p) =>
      ['OUT', 'INJURY_RESERVE', 'OFS', 'OUT_FOR_SEASON'].includes(p.injury) &&
      !day.locked.includes(p),
  );
  if (today && board.freeIR && ir.length)
    notices.push('Open IR spot. Check ESPN eligibility for ' + names(ir) + '.');
  if (day.missing) notices.push(day.missing + ' without an average. Verify manually.');
  write('action', notices.join(' '));
  function row(slot, p) {
    const r = rows.insertRow();
    r.insertCell().textContent = slot;
    const name = r.insertCell();
    name.textContent = p?.name ?? 'Open';
    const locked = day.locked.includes(p);
    const badges = [];
    if (p) {
      if (locked) badges.push('Locked');
      if (!['ACTIVE', 'NORMAL', 'HEALTHY'].includes(p.injury))
        badges.push(p.injury.replaceAll('_', ' '));
      if (today && !locked && incoming.includes(p)) {
        badges.push('Start');
        r.className = 'pick';
      }
      if (today && !locked && outgoing.includes(p)) badges.push('Currently starting');
      append(name, 'small', [p.nba, ...badges].join(' · '));
    }
    r.insertCell().textContent = today && p?.tip ? tip.format(p.tip) : '—';
    r.insertCell().textContent =
      p && day.scheduled.includes(p) && !unavailable.has(p.injury) ? fmt(p.rate) : '—';
  }
  day.slots.forEach((p, i) => row(board.slotLabels[i], p));
  for (const p of day.roster)
    if (
      !starters.includes(p) &&
      (day.scheduled.includes(p) || day.locked.includes(p) || (today && outgoing.includes(p)))
    )
      row('BE', p);
}

let chosen;
// The baseline already includes optimized starters. Apply only the marginal
// gain of the swap, and only if it covers the remainder of this matchup.
export function afterPickup(margin, net, end, through, last) {
  if (margin === null || !(net > 0) || !end || end.date !== through || last !== through) return '';
  const next = Math.round((margin + net) * 100) / 100;
  const before = margin < 0 ? 'deficit' : margin > 0 ? 'lead' : 'tie';
  const result =
    next === 0
      ? 'a tie'
      : (next < 0 ? 'a deficit of ' : 'a lead of ') + fmt(Math.abs(next)) + ' FP';
  return (
    'Projected ' + before + ' → ' + result + (end.estimated ? ' (estimated matchup end)' : '') + '.'
  );
}

export function renderMatchup(league, options, unit, source) {
  const b = league.board;
  const { mine, rival, margin, live, points } = outlook(league, options);
  const cutoff = b.dates[options.last];
  const estimate = b.end?.date === cutoff && b.end?.estimated;
  write('periodTitle', league.period ? 'Matchup ' + league.period : 'Schedule');
  write(
    'margin',
    margin === null
      ? !rival
        ? 'Your remaining schedule'
        : !points
          ? unit + ' outlook'
          : live
            ? 'Games in progress'
            : 'Remaining starts'
      : margin === 0
        ? 'Projected tie'
        : 'Projected ' + (margin > 0 ? 'lead' : 'deficit') + ' · ' + fmt(Math.abs(margin)) + ' FP',
  );
  write(
    'basis',
    [
      !b.end || b.end.date !== cutoff
        ? 'Custom window'
        : estimate
          ? 'Estimated end · verify in ESPN'
          : 'ESPN matchup dates',
      source,
      'Optimized daily lineups',
    ].join('  ·  '),
  );
  const rows = el('versus');
  rows.replaceChildren();
  for (const side of [mine, rival].filter(Boolean)) {
    const r = rows.insertRow();
    const { plan } = side;
    const name = r.insertCell();
    name.textContent = side.name;
    append(
      name,
      'small',
      (side === mine ? 'You' : 'Opponent') +
        ' · ' +
        side.adds +
        (side.adds === 1 ? ' add · ' : ' adds · ') +
        plan.out +
        ' out',
      'compact',
    );
    for (const value of [
      fmt(side.score),
      plan.games,
      plan.starts,
      fmt(plan.points),
      fmt(side.total),
      side.adds,
      plan.out,
    ])
      r.insertCell().textContent = value;
  }
  const notes = [
    'Games and starts count unstarted games. Left shows estimated ' + unit + ' from those starts.',
  ];
  if (live) notes.push('Final totals paused until started games are official.');
  if (!points) notes.push('Score counts categories won. Only ' + unit + ' is projected.');
  if (!rival) notes.push('No opponent roster available.');
  if (mine.plan.missing || rival?.plan.missing)
    notes.push('Some players lack averages. Totals withheld.');
  const diff = mine.plan.starts - rival?.plan.starts;
  if (diff)
    notes.unshift(
      'You have ' +
        Math.abs(diff) +
        (diff > 0 ? ' more' : ' fewer') +
        (Math.abs(diff) === 1 ? ' usable start.' : ' usable starts.'),
    );
  if (mine.adds === 0) notes.push('No adds left. Focus on lineup changes.');
  if (b.dailyLimit) notes.push('Daily adds show the cap.');
  write('scoreNote', notes.join(' '));
  const strip = el('daystrip');
  strip.replaceChildren();
  if (!mine.plan.days.some((d) => d.date === chosen)) chosen = b.dates[0];
  mine.plan.days.forEach((day, i) => {
    const button = append(strip, 'button', '');
    append(
      button,
      'span',
      day.date === b.today ? 'Today' : label(day.date).split(',')[0] + ' ' + day.date.slice(-2),
    );
    append(button, 'strong', day.starters.length + ' / ' + day.scheduled.length);
    append(button, 'small', fmt(day.points) + ' ' + unit);
    button.title = label(day.date) + ' · usable starts / games';
    button.setAttribute(
      'aria-label',
      label(day.date) +
        ', ' +
        day.starters.length +
        ' starts in ' +
        day.scheduled.length +
        ' games, ' +
        fmt(day.points) +
        ' ' +
        unit,
    );
    button.setAttribute('aria-pressed', String(chosen === day.date));
    if (day.date === chosen) showDay(b, day, unit);
    button.onclick = () => {
      chosen = day.date;
      for (const sibling of strip.children)
        sibling.setAttribute('aria-pressed', String(sibling === button));
      showDay(b, day, unit);
      el('assignments').open = true;
    };
  });
  write('lineRate', unit);
  return margin;
}
