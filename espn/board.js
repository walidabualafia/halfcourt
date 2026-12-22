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
function dateKey(d) {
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

function calendar(schedule, now) {
  const teams = schedule?.settings?.proTeams;
  if (!Array.isArray(teams) || !teams.length)
    throw new SyncError('The NBA schedule is unavailable.');
  // Arithmetic on date keys avoids daylight-saving shifts around local midnight.
  const today = Date.parse(dateKey(now) + 'T00:00:00Z');
  const dates = Array.from({ length: 7 }, (_, i) =>
    new Date(today + (i + 1) * 86400000).toISOString().slice(0, 10),
  );
  const playing = dates.map(() => new Set());
  for (const team of teams) {
    for (const games of Object.values(team.proGamesByScoringPeriod ?? {})) {
      for (const game of games) {
        if (
          !Number.isFinite(game.date) ||
          game.validForLocking === false ||
          game.statsOfficial === true
        )
          continue;
        const day = dates.indexOf(dateKey(game.date));
        if (day >= 0) playing[day].add(game.homeProTeamId).add(game.awayProTeamId);
      }
    }
  }
  if (!playing.some((day) => day.size))
    throw new SyncError('No upcoming NBA games found in the next seven full days.');
  return { dates, playing };
}

export function buildBoard(raw, league, pool, schedule, now) {
  const measures = metrics(league, raw.settings);
  if (!measures.length)
    throw new SyncError('The board supports H2H points and positive counting categories only.');
  if (!Array.isArray(pool?.players)) throw new SyncError('ESPN did not return a player pool.');
  const { dates, playing } = calendar(schedule, now);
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
      days: playing.map((day) => day.has(p.proTeamId)),
      lines: statLines(p, league.season, measures),
    };
  }
  const team = raw.teams.find((t) => t.id === league.teamId);
  const roster = team.roster.entries
    .filter((e) => e.lineupSlotId !== 13 && e.lineupSlotId !== 14)
    .map((e) => {
      const p = e.playerPoolEntry?.player ?? e.player;
      return {
        ...profile(p),
        droppable: p.droppable !== false,
        injury: asText(p.injuryStatus) || asText(e.injuryStatus) || 'UNKNOWN',
      };
    });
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
      candidates.push({ ...player, status: item.status });
    }
  }

  const used = team.transactionCounter?.matchupAcquisitionTotals?.[league.period];
  return {
    dates,
    slots,
    measures,
    roster,
    candidates,
    scanned: Math.min(pool.players.length, poolFilter.players.limit),
    openSpot: Number.isInteger(counts[12]) && roster.length < slots.length + counts[12],
    dailyLimit: league.dailyLimit,
    used: Number.isInteger(used) ? used : null,
    weeklyLock: raw.settings.rosterSettings?.lineupLocktimeType?.includes('WEEK') === true,
  };
}
