import { nba, slot, stats, SyncError } from './league.js';

export const poolFilter = {
  players: {
    filterStatus: { value: ['FREEAGENT', 'WAIVERS'] },
    limit: 500,
    sortPercOwned: { sortPriority: 1, sortAsc: false },
  },
};

const eastern = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export function dateKey(d) {
  const parts = Object.fromEntries(
    eastern.formatToParts(d).map(({ type, value }) => [type, value]),
  );
  return [parts.year, parts.month, parts.day].join('-');
}
const round = (n) => Math.round(n * 100) / 100;
const asText = (s) => (typeof s === 'string' ? s.trim().slice(0, 120) : '');
const validSlot = (n) => Number.isInteger(n) && ((n >= 0 && n <= 11) || n === 15);
const additive = new Set([0, 1, 2, 3, 4, 5, 6, 13, 14, 15, 16, 17, 18, 37, 38, 39]);

function metrics(league, settings) {
  if (league.scoring === 'H2H_POINTS') return [{ key: 'fp', label: 'FP' }];
  if (['H2H_CATEGORY', 'H2H_MOST_CATEGORIES'].includes(league.scoring)) {
    return (settings.scoringSettings?.scoringItems ?? [])
      .filter((x) => additive.has(x.statId) && !x.isReverseItem)
      .map((x) => ({ key: String(x.statId), label: stats[x.statId] }));
  }
  return [];
}

// Source 0 is played games. Source 1 is ESPN's own projection.
export function statLines(player, year, measures, source = 0) {
  const lines = {};
  for (const s of player.stats ?? []) {
    if (s.seasonId !== year || s.statSourceId !== source) continue;
    const span = ['season', '7', '15', '30'][s.statSplitTypeId];
    if (!span) continue;
    const gp = s.stats?.[42];
    if (gp === 0) continue;
    const line = { gp: Number.isInteger(gp) ? gp : null };
    if (Number.isFinite(s.averageStats?.[40])) line.minutes = round(s.averageStats[40]);
    for (const { key } of measures) {
      const avg = key === 'fp' ? s.appliedAverage : s.averageStats?.[key];
      const total = key === 'fp' ? s.appliedTotal : s.stats?.[key];
      if (Number.isFinite(avg)) line[key] = round(avg);
      else if (gp > 0 && Number.isFinite(total)) line[key] = round(total / gp);
    }
    lines[span] = line;
  }
  return lines;
}

const dayMS = 86400000;
const shift = (key, days) => new Date(Date.parse(key) + days * dayMS).toISOString().slice(0, 10);

// ESPN's matchupPeriods lists weeks, not daily scoring IDs. Anchor scoring
// IDs to the actual ET game date, including periods with no NBA games.
function matchupEnd(raw, league, games, today) {
  const period = league.period;
  if (!period || !league.matchups.length) return null;
  const ids = (n) =>
    (raw.schedule ?? [])
      .filter((m) => m.matchupPeriodId === n)
      .flatMap((m) => [m.home, m.away].flatMap((s) => Object.keys(s?.pointsByScoringPeriod ?? {})))
      .map(Number)
      .filter((i) => Number.isSafeInteger(i) && i > 0);
  const sample =
    games.find((g) => Number.isInteger(g.scoringPeriodId) && dateKey(g.date) === today) ??
    games.find((g) => Number.isInteger(g.scoringPeriodId));
  const anchor = sample?.scoringPeriodId ?? league.scoringPeriod;
  const day = sample ? dateKey(sample.date) : today;
  const current = Number.isInteger(anchor)
    ? anchor + (Date.parse(today) - Date.parse(day)) / dayMS
    : NaN;
  const next = Math.min(...ids(period + 1));
  const last = Math.max(...ids(period));
  const final = raw.status?.finalScoringPeriod;
  // A live feed can have only elapsed scores. Never call that the end date.
  if (Number.isFinite(current)) {
    const boundary = Number.isFinite(next) ? next - 1 : last > current ? last : null;
    if (boundary !== null && boundary >= current && boundary - current < 28)
      return { date: shift(today, boundary - current), estimated: false };
    if (Number.isInteger(final) && current > final) return null;
  }
  const weeks = raw.settings.scheduleSettings?.matchupPeriods?.[period];
  const weekday = new Date(today).getUTCDay();
  let remaining = (7 - weekday) % 7;
  if (weeks?.length > 1 && Number.isFinite(current)) {
    const start = Math.min(...ids(period));
    if (Number.isFinite(start) && start <= current) {
      const began = shift(today, start - current);
      remaining = Math.max(
        remaining,
        start - current + ((7 - new Date(began).getUTCDay()) % 7) + 7 * (weeks.length - 1),
      );
    }
  }
  if (Number.isInteger(final) && Number.isFinite(current))
    remaining = Math.min(remaining, final - current);
  return { date: shift(today, Math.min(27, remaining)), estimated: true };
}

function calendar(schedule, now, raw, league) {
  const teams = schedule?.settings?.proTeams;
  if (!Array.isArray(teams) || !teams.length)
    throw new SyncError('The NBA schedule is unavailable.');
  const today = dateKey(now);
  const games = teams
    .flatMap((t) => Object.values(t.proGamesByScoringPeriod ?? {}).flat())
    .filter((g) => Number.isFinite(g.date) && g.validForLocking !== false && !g.startTimeTBD);
  const end = matchupEnd(raw, league, games, today);
  const tonight = games.filter((g) => dateKey(g.date) === today);
  const includeToday = Boolean(end || tonight.length);
  // Trade comparisons need 30 full days beginning tomorrow.
  const last = Math.max(end ? 30 : 7, end ? (Date.parse(end.date) - Date.parse(today)) / dayMS : 0);
  const dates = Array.from({ length: last + 1 }, (_, i) => shift(today, i));
  if (!includeToday) dates.shift();
  const playing = dates.map(() => new Set());
  const gamesByDay = dates.map(() => new Map());
  const coverage = games.reduce((max, g) => Math.max(max, g.date), 0);
  const through = coverage ? dateKey(coverage) : null;
  const tips = new Map();
  let firstTip = null;

  for (const g of games) {
    const date = dateKey(g.date);
    const day = dates.indexOf(date);
    if (day < 0) continue;
    if (date === today) {
      firstTip = Math.min(firstTip ?? Infinity, g.date);

      for (const id of [g.homeProTeamId, g.awayProTeamId]) tips.set(id, g.date);
    }
    if (!g.statsOfficial) {
      playing[day].add(g.homeProTeamId).add(g.awayProTeamId);
      if (Number.isSafeInteger(g.id))
        for (const team of [g.homeProTeamId, g.awayProTeamId]) gamesByDay[day].set(team, g.id);
    }
  }
  if (!playing.some((d) => d.size) && !tonight.length && !end)
    throw new SyncError('No upcoming NBA games found in the next seven full days.');
  return { dates, playing, gamesByDay, through, tips, today, firstTip, end };
}
export function buildBoard(raw, league, pool, schedule, now) {
  const measures = metrics(league, raw.settings);
  if (!measures.length)
    throw new SyncError('The board supports H2H points and positive counting categories only.');
  if (!Array.isArray(pool?.players)) throw new SyncError('ESPN did not return a player pool.');
  const { dates, playing, gamesByDay, through, tips, today, firstTip, end } = calendar(
    schedule,
    now,
    raw,
    league,
  );
  const counts = raw.settings.rosterSettings?.lineupSlotCounts ?? {};
  const slots = Object.entries(counts).flatMap(([id, count]) =>
    validSlot(+id) && Number.isInteger(count) && count > 0 && count <= 50
      ? Array(count).fill(+id)
      : [],
  );
  if (!slots.length || slots.length > 50) throw new SyncError('Starting slots are unavailable.');
  function profile(p) {
    return {
      id: p.id,
      name: asText(p.fullName),
      nba: nba[p.proTeamId] ?? '—',
      slots: (p.eligibleSlots ?? []).filter(validSlot),
      positions: (p.eligibleSlots ?? []).filter((n) => validSlot(n) && n < 5).map(slot),
      injury: asText(p.injuryStatus) || 'UNKNOWN',
      tip: tips.get(p.proTeamId) ?? null,
      position: Number.isInteger(p.defaultPositionId) ? p.defaultPositionId : null,
      gameIds: gamesByDay.map((day) => day.get(p.proTeamId) ?? null),
      days: playing.map((day) => day.has(p.proTeamId)),
      lines: statLines(p, league.season, measures),
    };
  }
  const team = raw.teams.find((t) => t.id === league.teamId);
  const sides = league.matchups
    .flatMap((m) =>
      m.home?.teamId === league.teamId
        ? [m.away]
        : m.away?.teamId === league.teamId
          ? [m.home]
          : [],
    )
    .filter(Boolean);
  const opponent = raw.teams.find((t) => t.id === sides[0]?.teamId);
  const rosterFor = (team) =>
    team.roster.entries
      .filter((e) => e.lineupSlotId !== 13 && e.lineupSlotId !== 14)
      .map((e) => {
        const p = e.playerPoolEntry?.player ?? e.player;
        return {
          ...profile(p),
          id: p.id ?? e.playerId,
          current: e.lineupSlotId,
          lineupLocked: e.playerPoolEntry?.lineupLocked === true,
          rosterLocked: e.playerPoolEntry?.rosterLocked === true,
          droppable: p.droppable !== false,
          injury: asText(p.injuryStatus) || asText(e.injuryStatus) || 'UNKNOWN',
        };
      });
  const roster = rosterFor(team);
  if (
    !roster.length ||
    !roster.some((p) =>
      Object.keys(p.lines).some((span) =>
        measures.some((m) => Number.isFinite(p.lines[span][m.key])),
      ),
    )
  ) {
    throw new SyncError('ESPN has not supplied usable roster averages for this scoring format.');
  }
  const seen = new Set(league.teams.flatMap((t) => (t.roster ?? []).map((p) => p.id)));
  const candidates = [];
  for (const item of pool.players.slice(0, poolFilter.players.limit)) {
    const p = item?.player;
    if (
      !poolFilter.players.filterStatus.value.includes(item?.status) ||
      item.onTeamId > 0 ||
      !Number.isSafeInteger(p?.id) ||
      p.id <= 0 ||
      !asText(p.fullName) ||
      seen.has(p.id) ||
      p.active === false
    )
      continue;
    seen.add(p.id);
    const player = profile(p);
    if (player.days.some(Boolean) && player.slots.some((s) => slots.includes(s))) {
      candidates.push({
        ...player,
        status: item.status,
        droppable: p.droppable !== false,
        rosterLocked: item.rosterLocked === true,
        lineupLocked: item.lineupLocked === true,
      });
    }
  }

  const usage = (t) => {
    const counts = t?.transactionCounter?.matchupAcquisitionTotals;
    return Number.isInteger(counts?.[league.period]) ? counts[league.period] : null;
  };
  const rules = raw.settings.rosterSettings;
  const used = usage(team);
  return {
    dates,
    today,
    firstTip,
    capacity: slots.length + (counts[12] ?? 0),
    tradePartners:
      league.scoring === 'H2H_POINTS' && !rules.lineupLocktimeType?.includes('WEEK')
        ? raw.teams
            .filter((t) => t.id !== team.id)
            .map((t) => ({
              id: t.id,
              locked: t.isTransactionLocked === true,
              used: usage(t),
              roster: Array.isArray(t.roster?.entries) ? rosterFor(t) : null,
            }))
        : [],
    end,
    lineupLock: asText(rules?.lineupLocktimeType),
    rosterLock: asText(rules?.rosterLocktimeType),
    transactionsLocked: team.isTransactionLocked === true,
    freeIR: Math.max(
      0,
      (counts[13] ?? 0) - team.roster.entries.filter((e) => e.lineupSlotId === 13).length,
    ),
    through,
    positionLimits: Object.fromEntries(
      Object.entries(rules.positionLimits ?? {}).filter(
        ([id, n]) => Number(id) > 0 && Number.isInteger(n) && n >= 0,
      ),
    ),
    slotLabels: slots.map(slot),
    limit: league.acquisitionLimit,
    opponent: opponent
      ? {
          id: opponent.id,
          used: usage(opponent),
          roster: Array.isArray(opponent.roster?.entries) ? rosterFor(opponent) : null,
        }
      : null,
    slots,
    measures,
    roster,
    candidates,
    scanned: Math.min(pool.players.length, poolFilter.players.limit),
    openSpots: Number.isInteger(counts[12])
      ? Math.max(0, slots.length + counts[12] - roster.length)
      : 0,
    openSpot: Number.isInteger(counts[12]) && roster.length < slots.length + counts[12],
    dailyLimit: league.dailyLimit,
    used: Number.isInteger(used) ? used : null,
    weeklyLock: raw.settings.rosterSettings?.lineupLocktimeType?.includes('WEEK') === true,
  };
}
