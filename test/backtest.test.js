import test from 'node:test';
import assert from 'node:assert/strict';
import { backtest } from '../espn/backtest.js';
import { fetchGameLogs } from '../espn/sync.js';

const log = (scores, start = 1) =>
  scores.map((fp, i) => ({ period: start + i, fp, minutes: 30 }));
const row = (result, key) => result.rows.find((r) => r.key === key);

test('forecasts use only earlier games and match hand-computed misses', () => {
  // Five games at 10, then one at 40. The only target is game 6.
  const { all } = backtest([log([10, 10, 10, 10, 10, 40])], 10);
  assert.equal(all.games, 1);
  for (const r of all.rows) {
    assert.equal(r.miss, 30);
    assert.equal(r.bias, -30);
    assert.equal(r.minutes, 0);
  }
  // A seventh game adds two samples: from day 5 (forecast 10) and day 6 (forecast 15).
  const more = backtest([log([10, 10, 10, 10, 10, 40, 15])], 10).all;
  assert.equal(more.games, 2);
  assert.ok(Math.abs(row(more, 'season').miss - (30 + 5 + 0) / 3) < 1e-9);
  assert.equal(row(more, 'season').next, 15);
});

test('windows cover the forecast day and the days before it, then fall back to the season', () => {
  const games = [
    ...log([10, 10, 10, 10], 1), // Outside every window but the season.
    { period: 40, fp: 100, minutes: 30 },
  ];
  // Forecast day 47 is made with period 40 still inside the seven-day window.
  const inside = backtest([[...games, { period: 54, fp: 100, minutes: 30 }]], 10).all;
  // Days 47-53 can see period 54. Only day 47 keeps period 40 in the last 7 days.
  assert.ok(Math.abs(row(inside, '7').miss - (0 + 6 * 72) / 7) < 1e-9);
  assert.equal(row(inside, 'season').miss, 72);
  assert.equal(row(inside, '15').miss, 0);
  assert.equal(row(inside, '15').tied, true);
});

test('groups use the ranking known that day, and small samples report nothing', () => {
  const star = log(Array(8).fill(50));
  const late = log([10, 10, 10, 10, 10, 10, 10, 500]);
  const { top, all } = backtest([star, late], 1);
  assert.equal(top.players, 1);
  assert.equal(top.typical, 50);
  assert.equal(all.players, 2);
  assert.deepEqual(backtest([log([1, 2, 3])], 5), { top: null, all: null });
  assert.deepEqual(backtest([], 5), { top: null, all: null });
});

test('game logs are batched and keep only games the player appeared in', async () => {
  const cfg = { leagueId: 42, teamId: 1, season: 2027 };
  const game = (period, fp, minutes, extra = {}) => ({
    seasonId: 2027,
    statSplitTypeId: 5,
    statSourceId: 0,
    scoringPeriodId: period,
    appliedTotal: fp,
    stats: minutes ? { 40: minutes } : {},
    ...extra,
  });
  const stats = [
    game(3, 20, 30),
    game(1, 10, 25),
    game(2, 0, 0),
    game(4, 9, 9, { statSourceId: 1 }),
    game(5, 9, 9, { seasonId: 2026 }),
    game(0, 9, 9, { statSplitTypeId: 0 }),
  ];
  const league = (scoringType) => ({
    id: 42,
    seasonId: 2027,
    settings: { scoringSettings: { scoringType } },
    teams: [
      {
        id: 1,
        roster: {
          entries: [{ lineupSlotId: 0, playerPoolEntry: { player: { id: 1, fullName: 'One' } } }],
        },
      },
    ],
  });
  const batches = [];
  const request = (type) => async (url, { headers }) => {
    if (url.searchParams.get('view') === 'mTeam') return Response.json(league(type));
    const filter = JSON.parse(headers['X-Fantasy-Filter']).players;
    if (!filter.filterIds)
      return Response.json({
        players: Array.from({ length: 150 }, (_, i) => ({ player: { id: i + 1 } })),
      });
    batches.push(filter.filterIds.value);
    return Response.json({
      players: filter.filterIds.value.map((id) => ({ player: { id, stats: id === 1 ? stats : [] } })),
    });
  };
  const { logs, rostered } = await fetchGameLogs(cfg, request('H2H_POINTS'));
  assert.deepEqual(
    batches.map((b) => b.length),
    [100, 50],
  );
  assert.equal(new Set(batches.flat()).size, 150);
  assert.equal(rostered, 1);
  assert.deepEqual(logs, [
    [
      { period: 1, fp: 10, minutes: 25 },
      { period: 3, fp: 20, minutes: 30 },
    ],
  ]);
  await assert.rejects(fetchGameLogs(cfg, request('H2H_CATEGORY')), /points leagues only/);
});
