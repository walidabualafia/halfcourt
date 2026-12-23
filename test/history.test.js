import test from 'node:test';
import assert from 'node:assert/strict';
import { openHistory } from '../espn/history.js';
import { fetchDashboard } from '../espn/sync.js';
import { absenceModel } from '../espn/absences.js';

const cfg = { leagueId: 42, teamId: 1, season: 2027 };
const tip = Date.parse('2027-03-15T23:00Z');
const at = (hours) => new Date(tip + hours * 3600000);

function player(id, team, rate, { espn = rate + 5 } = {}) {
  const line = (split, source, fp, minutes) => ({
    seasonId: 2027,
    statSplitTypeId: split,
    statSourceId: source,
    appliedAverage: fp,
    stats: { 42: 5 },
    averageStats: { 40: minutes },
  });
  const stats = [0, 1, 2, 3].map((split) => line(split, 0, rate + split, 30));
  if (espn !== null) stats.push(line(0, 1, espn, 33));
  return {
    id,
    fullName: 'Player ' + id,
    proTeamId: team,
    eligibleSlots: [0, 11],
    injuryStatus: 'ACTIVE',
    stats,
  };
}
function fixture() {
  const game = (id, home, date, period) => ({
    id,
    homeProTeamId: home,
    awayProTeamId: home + 10,
    date,
    scoringPeriodId: period,
    statsOfficial: false,
  });
  return {
    raw: {
      id: 42,
      seasonId: 2027,
      status: { currentMatchupPeriod: 3 },
      settings: {
        scoringSettings: { scoringType: 'H2H_POINTS' },
        rosterSettings: { lineupSlotCounts: { 0: 1, 12: 1 } },
      },
      teams: [
        {
          id: 1,
          roster: { entries: [{ lineupSlotId: 0, playerPoolEntry: { player: player(1, 1, 30) } }] },
        },
      ],
    },
    pool: {
      players: [player(2, 1, 20), player(3, 11, 10, { espn: null })].map((p) => ({
        player: p,
        status: 'FREEAGENT',
      })),
    },
    games: [game(100, 1, tip, 50), game(101, 2, tip + 86400000 * 3, 53)],
    results: null,
  };
}
// Serves each view the way ESPN does. Result requests are the ones naming players.
function sync(data, history, now) {
  const seen = [];
  const request = async (url, { headers }) => {
    const view = url.searchParams.get('view');
    if (view === 'mTeam') return Response.json(data.raw);
    if (view === 'proTeamSchedules_wl')
      return Response.json({
        settings: { proTeams: [{ proGamesByScoringPeriod: { 1: data.games } }] },
      });
    const filter = JSON.parse(headers['X-Fantasy-Filter']).players;
    if (!filter.filterIds) return Response.json(data.pool);
    seen.push(filter);
    return data.results
      ? Response.json({ players: data.results })
      : new Response('', { status: 503 });
  };
  // With no game logs, the injury forecast equals the season average.
  const model = async () => absenceModel([]);
  return fetchDashboard(cfg, request, now, history, model).then((league) => ({ league, seen }));
}
const box = (id, fp, minutes) => ({
  player: {
    id,
    stats: [
      {
        seasonId: 2027,
        statSplitTypeId: 5,
        statSourceId: 0,
        scoringPeriodId: 50,
        appliedTotal: fp,
        stats: minutes ? { 40: minutes } : {},
      },
    ],
  },
});

test('the last forecast before tipoff is scored, on player-games every method covered', async () => {
  const history = openHistory(':memory:');
  const data = fixture();
  await sync(data, history, at(-10));
  // A later average replaces the early one.
  data.raw.teams[0].roster.entries[0].playerPoolEntry.player = player(1, 1, 40);
  const before = await sync(data, history, at(-1));
  assert.equal(before.league.accuracy.scored, 0);
  assert.equal(before.league.accuracy.games, 1, 'games beyond 36 hours are not forecast');
  assert.equal(before.league.accuracy.since, at(-1).toISOString());

  // Anything learned after tipoff must not reach the forecast.
  data.raw.teams[0].roster.entries[0].playerPoolEntry.player = player(1, 1, 99);
  await sync(data, history, at(1));
  data.games[0].statsOfficial = true;
  assert.equal((await sync(data, history, at(3))).seen.length, 0, 'waits for final box scores');

  data.results = [box(1, 50, 35), box(2, 0), box(3, 12, 20)];
  const { league, seen } = await sync(data, history, at(8));
  assert.deepEqual(seen[0].filterIds.value, [1, 2, 3]);
  assert.equal(seen[0].limit, undefined);
  const { accuracy } = league;
  // Player 2 did not play. Player 3 has no ESPN projection.
  assert.equal(accuracy.scored, 1);
  assert.equal(accuracy.sat, 1);
  assert.deepEqual(
    accuracy.methods.map((m) => [m.key, m.miss, m.bias, m.minutes]),
    [
      ['espn', 5, -5, 2],
      ['30', 7, -7, 5],
      ['15', 8, -8, 5],
      ['7', 9, -9, 5],
      ['season', 10, -10, 5],
      ['injuries', 10, -10, 5],
    ],
  );
  assert.equal((await sync(data, history, at(9))).seen.length, 0, 'each result is fetched once');
  history.close();
});

test('failed or incomplete results are retried and never counted as missed games', async () => {
  const history = openHistory(':memory:');
  const data = fixture();
  await sync(data, history, at(-1));
  data.games[0].statsOfficial = true;
  const failed = await sync(data, history, at(8));
  assert.match(failed.league.historyError, /temporarily unavailable/);
  assert.ok(failed.league.board, 'the planner still works');
  assert.equal(failed.league.accuracy.sat, 0);
  data.results = [box(1, 50, 35)];
  await sync(data, history, at(9));
  const { seen } = await sync(data, history, at(10));
  assert.deepEqual(seen[0].filterIds.value, [2, 3]);
  assert.equal((await sync(data, history, at(24 * 30))).seen.length, 0, 'gives up after 21 days');
  history.close();
});

test('postponed games are not forecast, and history is optional', async () => {
  const history = openHistory(':memory:');
  const data = fixture();
  await sync(data, history, at(-10));
  data.games[0].validForLocking = false;
  assert.equal((await sync(data, history, at(-9))).league.accuracy.games, 0);
  history.close();
  const closed = await sync(data, history, at(-8));
  assert.match(closed.league.historyError, /not updated/);
  assert.ok(closed.league.board);
  const off = await sync(data, null, at(-8));
  assert.equal(off.league.accuracy, undefined);
  assert.equal(off.league.historyError, undefined);
});

test('season-end settlement continues when there is no future waiver schedule', async () => {
  const history = openHistory(':memory:');
  const data = fixture();
  data.games = data.games.slice(0, 1);
  await sync(data, history, at(-10));
  data.games[0].statsOfficial = true;
  data.results = [box(1, 50, 35), box(2, 0), box(3, 12, 20)];
  const { league } = await sync(data, history, at(28));
  assert.match(league.boardError, /No upcoming/);
  assert.equal(league.accuracy.scored, 1);
  history.close();
});
