// ESPN fantasy basketball (FBA) identifiers. Unknown IDs stay visible.
const slots = [
  'PG',
  'SG',
  'SF',
  'PF',
  'C',
  'G',
  'F',
  'SG/SF',
  'G/F',
  'PF/C',
  'F/C',
  'UTIL',
  'BE',
  'IR',
  null,
  'Rookie',
];
export const nba =
  'FA ATL BOS NOP CHI CLE DAL DEN DET GSW HOU IND LAC LAL MIA MIL MIN BKN NYK ORL PHI PHX POR SAC SAS OKC UTA WAS TOR MEM CHA'.split(
    ' ',
  );
export const stats =
  'PTS BLK STL AST OREB DREB REB EJ FF PF TF TO DQ FGM FGA FTM FTA 3PM 3PA FG% FT% 3P% eFG% FGMI FTMI 3PMI APG BPG MPG PPG RPG SPG TOPG 3PG PPM AST/TO STR DD TD QD MIN GS GP'.split(
    ' ',
  );
export const slot = (id) => slots[id] ?? 'Slot ' + (id ?? '?');
const text = (value) => (typeof value === 'string' ? value.trim().slice(0, 120) : '');
const num = (v) => (Number.isFinite(v) ? v : null);
const array = (v) => (Array.isArray(v) ? v : []);
const positive = (v) => Number.isSafeInteger(v) && v > 0;
export class SyncError extends Error {}

export function validateConfig(input) {
  const { leagueId, season, teamId, swid, espn_s2 } = input ?? {};
  if (
    !positive(leagueId) ||
    !positive(teamId) ||
    !positive(season) ||
    season < 2018 ||
    season > 2100
  )
    throw new SyncError('Check the numeric league ID, team ID and season end year.');
  if (swid !== undefined || espn_s2 !== undefined) {
    for (const val of [swid, espn_s2]) {
      if (
        typeof val !== 'string' ||
        !/^[^;,\s"\\]+$/.test(val) ||
        /[^!-~]/.test(val) ||
        val.length > 12000
      )
        throw new SyncError(
          'Private access needs both valid cookie values. Run make espn-config again.',
        );
    }
  }
  return { leagueId, season, teamId, swid, espn_s2 };
}

function player(entry, season, points) {
  const p = entry?.playerPoolEntry?.player ?? entry?.player;
  if (!positive(p?.id ?? entry?.playerId) || !text(p?.fullName))
    throw new SyncError('ESPN returned an incomplete player record.');
  const seasonStats = array(p.stats).find(
    (s) => s.seasonId === season && s.statSplitTypeId === 0 && s.statSourceId === 0,
  );
  return {
    id: p.id ?? entry.playerId,
    name: text(p.fullName),
    nba: nba[p.proTeamId] ?? '—',
    eligible: array(p.eligibleSlots)
      .filter((i) => Number.isInteger(i) && i >= 0 && i <= 4)
      .map(slot),
    slot: slot(num(entry.lineupSlotId)),
    injury: text(p.injuryStatus) || text(entry.injuryStatus) || 'UNKNOWN',
    average: points ? num(seasonStats?.appliedAverage) : null,
  };
}

// Construct an allowlist of fields. Never retain raw records, members or owner IDs.
export function normalizeLeague(data, config) {
  const { leagueId, season, teamId } = validateConfig(config);
  if (
    data?.id !== leagueId ||
    data.seasonId !== season ||
    (data.gameId != null && data.gameId !== 3)
  )
    throw new SyncError('ESPN returned a different league, sport or season. Check your settings.');
  const settings = data.settings;
  if (!settings || !Array.isArray(data.teams) || !data.teams.length)
    throw new SyncError('ESPN returned no teams or settings. Check access and season.');
  const period = num(data.status?.currentMatchupPeriod);
  const scoring = text(settings.scoringSettings?.scoringType) || 'UNKNOWN';
  const points = scoring === 'H2H_POINTS';
  const category = ['H2H_CATEGORY', 'H2H_MOST_CATEGORIES'].includes(scoring);
  const teams = data.teams
    .map((t) => {
      if (!positive(t?.id)) throw new SyncError('ESPN returned an invalid team.');
      const record = t.record?.overall;
      const entries = t.roster?.entries;
      const fallback = [text(t.location), text(t.nickname)].filter(Boolean).join(' ');
      return {
        id: t.id,
        name: text(t.name) || fallback || 'Team ' + t.id,
        wins: num(record?.wins),
        losses: num(record?.losses),
        ties: num(record?.ties),
        seed: num(t.playoffSeed),
        waiver: num(t.waiverRank),
        roster: Array.isArray(entries) ? entries.map((e) => player(e, season, points)) : null,
      };
    })
    .sort((a, b) => (a.seed || Infinity) - (b.seed || Infinity) || a.id - b.id);
  const mine = teams.find((t) => t.id === teamId);
  if (!mine) throw new SyncError('Team ID not found in this league. Check the My Team URL.');
  if (!mine.roster)
    throw new SyncError('Your roster is missing. Check draft status or league access.');
  const side = (s) =>
    positive(s?.teamId)
      ? {
          teamId: s.teamId,
          score: points ? num(s.totalPoints) : category ? num(s.cumulativeScore?.wins) : null,
        }
      : null;
  const matchups =
    period === null
      ? []
      : array(data.schedule)
          .filter((m) => m.matchupPeriodId === period)
          .map((m) => ({ home: side(m.home), away: side(m.away) }));
  return {
    name: text(settings.name) || 'ESPN Fantasy Basketball',
    season,
    teamId,
    period,
    scoring,
    scoreUnit: points ? 'points' : category ? 'categories won' : null,
    scoringPeriod: num(data.scoringPeriodId),
    teams,
    matchups,
    acquisitionLimit: num(settings.acquisitionSettings?.matchupAcquisitionLimit),
    slots: Object.entries(settings.rosterSettings?.lineupSlotCounts ?? {})
      .filter(([, v]) => positive(v))
      .map(([id, count]) => ({ label: slot(Number(id)), count })),
    weights: array(settings.scoringSettings?.scoringItems)
      .filter((s) => Number.isInteger(s?.statId))
      .map((s) => ({
        label: stats[s.statId] ?? 'Stat ' + s.statId,
        points: points ? num(s.points) : null,
      })),
  };
}
