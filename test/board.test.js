import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchDashboard } from '../espn/sync.js';
import { bestLineup, compare } from '../ui/waivers.js';

const cfg = { leagueId: 42, teamId: 1, season: 2027, swid: '{synthetic}', espn_s2: 'dummy-cookie' };
const now = new Date('2027-03-14T04:15:00Z'); // Mar 13 ET, before clocks change
function item(id, team, rate, status = 'FREEAGENT') {
  const line = {
    seasonId: 2027,
    statSplitTypeId: 0,
    statSourceId: 0,
    appliedAverage: rate,
    stats: { 42: 5 },
    averageStats: { 6: 7, 40: 31 },
  };
  return {
    id,
    status,
    onTeamId: 0,
    player: {
      id,
      fullName: 'Player ' + id,
      proTeamId: team,
      eligibleSlots: [0, 5, 11, 12],
      injuryStatus: 'ACTIVE',
      stats: [
        { ...line, statSourceId: 1, appliedAverage: 999 },
        line,
        { ...line, statSplitTypeId: 1, appliedAverage: rate + 3, averageStats: { 6: 9, 40: 35 } },
      ],
    },
  };
}
function fixture() {
  const entry = (x, slot) => ({ lineupSlotId: slot, playerPoolEntry: x });
  const keeper = item(2, 2, 50);
  keeper.player.droppable = false;
  const raw = {
    id: 42,
    seasonId: 2027,
    status: { currentMatchupPeriod: 3 },
    settings: {
      scoringSettings: { scoringType: 'H2H_POINTS' },
      rosterSettings: { lineupSlotCounts: { 0: 1, 12: 1, 13: 1 } },
      acquisitionSettings: { matchupAcquisitionLimit: 4 },
    },
    teams: [
      {
        id: 1,
        transactionCounter: { matchupAcquisitionTotals: { 3: 2 } },
        roster: {
          entries: [entry(item(1, 1, 30), 0), entry(keeper, 12), entry(item(3, 2, 60), 13)],
        },
      },
      { id: 2, roster: { entries: [entry(item(4, 1, 75), 0)] } },
    ],
  };
  const pool = {
    players: [
      item(4, 1, 75),
      item(5, 3, 25),
      item(5, 3, 25),
      item(6, 1, 55, 'WAIVERS'),
      item(7, 3, 65, 'ONTEAM'),
      { ...item(8, 3, 50), onTeamId: 7 },
    ],
  };
  const game = (team, date) => ({ homeProTeamId: team, awayProTeamId: 20, date: Date.parse(date) });
  const games = [
    game(1, '2027-03-15T03:30Z'),
    game(2, '2027-03-15T22:00Z'),
    game(3, '2027-03-15T22:00Z'),
    game(3, '2027-03-16T22:00Z'),
    game(3, '2027-03-17T22:00Z'),
    { ...game(3, '2027-03-18T22:00Z'), validForLocking: false },
  ];
  const schedule = {
    settings: { proTeams: [{ proGamesByScoringPeriod: { 1: games, 2: games } }] },
  };
  return { mTeam: raw, kona_player_info: pool, proTeamSchedules_wl: schedule };
}
const load = (data) =>
  fetchDashboard(cfg, async (url) => Response.json(data[url.searchParams.get('view')]), now);
const prefs = { drop: 1, key: 'fp', span: 'season', first: 0, last: 6, status: 'FREEAGENT' };

test('ESPN requests use separate scopes and only filtered data enters the board', async () => {
  const data = fixture(),
    seen = [];
  const result = await fetchDashboard(
    cfg,
    async (url, opts) => {
      const view = url.searchParams.get('view');
      seen.push(view);
      assert.equal(url.origin, 'https://lm-api-reads.fantasy.espn.com');
      assert.equal(opts.method, 'GET');
      assert.equal(opts.redirect, 'manual');
      if (view === 'proTeamSchedules_wl') {
        assert.equal(opts.headers.Cookie, undefined);
        assert.equal(url.pathname, '/apis/v3/games/fba/seasons/2027');
      } else assert.match(opts.headers.Cookie, /dummy-cookie/);
      if (view === 'kona_player_info')
        assert.deepEqual(JSON.parse(opts.headers['X-Fantasy-Filter']).players.filterStatus.value, [
          'FREEAGENT',
          'WAIVERS',
        ]);
      return Response.json(data[view]);
    },
    now,
  );
  assert.equal(seen.length, 3);
  assert.doesNotMatch(JSON.stringify(result), /synthetic|dummy-cookie|playerPoolEntry/);
  const b = result.board;
  assert.equal(b.used, 2);
  assert.deepEqual(
    b.roster.map((p) => p.id),
    [1, 2],
  );
  assert.deepEqual(
    b.candidates.map((p) => p.id),
    [5, 6],
  );
  assert.equal(b.dates[0], '2027-03-14');
  assert.equal(b.dates[6], '2027-03-20');
  assert.deepEqual(b.candidates[0].days, [false, true, true, true, false, false, false]);
  assert.equal(b.roster[0].lines[7].minutes, 35);
  assert.equal(b.roster[0].lines.season.fp, 30);
});

test('net gain accounts for the replacement bench player and unusable games', async () => {
  const b = (await load(fixture())).board;
  const result = compare(b, prefs);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].net, 20);
  assert.equal(result.keep, 80);
  assert.equal(result.cost, 30);
  assert.deepEqual(result.rows[0].starts, ['2027-03-16', '2027-03-17']);
  assert.equal(compare(b, { ...prefs, last: 1 }).rows[0].net, -30);
  assert.equal(compare(b, { ...prefs, status: 'WAIVERS' }).rows[0].net, 25);
  assert.equal(compare(b, { ...prefs, span: '7' }).rows[0].net, 23);
  assert.throws(() => compare(b, { ...prefs, drop: 2 }), RangeError);
  assert.throws(() => compare(b, { ...prefs, drop: 0 }), RangeError);
  assert.throws(() => compare(b, { ...prefs, first: 4, last: 2 }), RangeError);
  b.roster[0].days[1] = true;
  b.roster[0].lines.season.fp = 60;
  assert.equal(compare(b, prefs).cost, 70);
});

test('free spot, unavailable players, missing averages and fallback are explicit', async () => {
  const b = (await load(fixture())).board;
  b.openSpot = true;
  delete b.candidates[0].lines[7];
  b.roster[1].injury = 'OUT';
  const result = compare(b, { ...prefs, drop: 0, span: '7' });
  assert.equal(result.rows[0].net, 75);
  assert.equal(result.rows[0].player.fallback, true);
  assert.deepEqual(result.out, ['Player 2']);
  b.candidates[0].injury = 'OUT';
  assert.equal(compare(b, prefs).rows.length, 0);
  b.roster[0].lines = {};
  assert.deepEqual(compare(b, prefs).missing, ['Player 1']);
});

test('category leagues use the selected counting stat and exclude percentages and reversed categories', async () => {
  const data = fixture();
  data.mTeam.settings.scoringSettings = {
    scoringType: 'H2H_CATEGORY',
    scoringItems: [
      { statId: 6 },
      { statId: 19 },
      { statId: 11, isReverseItem: true },
      { statId: 3, isReverseItem: true },
    ],
  };
  const b = (await load(data)).board;
  assert.deepEqual(b.measures, [{ key: '6', label: 'REB' }]);
  assert.equal(compare(b, { ...prefs, key: '6' }).rows[0].net, 7);
  assert.throws(() => compare(b, prefs), RangeError);
});

test('secondary failures keep the roster and never expose an upstream body', async () => {
  const data = fixture();
  const result = await fetchDashboard(
    cfg,
    async (url) =>
      url.searchParams.has('view', 'kona_player_info')
        ? new Response('dummy-cookie', { status: 429 })
        : Response.json(data[url.searchParams.get('view')]),
    now,
  );
  assert.equal(result.teams.length, 2);
  assert.equal(result.board.roster.length, 2);
  assert.deepEqual(result.board.candidates, []);
  assert.match(result.poolError, /rate limited/);
  assert.doesNotMatch(JSON.stringify(result), /dummy-cookie/);
  const ended = await load({ ...data, proTeamSchedules_wl: { settings: { proTeams: [{}] } } });
  assert.match(ended.boardError, /No upcoming/);
});

test('daily matching agrees with exhaustive enumeration, including flex slots and ties', () => {
  function optimum(players, slots) {
    if (!slots.length || !players.length) return 0;
    const [slot, ...rest] = slots;
    let best = optimum(players, rest);
    for (const p of players)
      if (p.slots.includes(slot))
        best = Math.max(
          best,
          p.rate +
            optimum(
              players.filter((q) => q !== p),
              rest,
            ),
        );
    return best;
  }
  let seed = 394;
  const random = (n) => {
    seed = (seed * 16807) % 2147483647;
    return seed % n;
  };
  for (let i = 0; i < 300; i++) {
    const slots = [0, 1, 5, 11];
    const players = Array.from({ length: 6 }, () => ({
      rate: random(11) - 2,
      slots: slots.filter(() => random(2)),
    }));
    const actual = bestLineup(players, slots);
    assert.equal(
      actual.reduce((n, p) => n + p.rate, 0),
      optimum(players, slots),
    );
    assert.equal(new Set(actual).size, actual.length);
  }
});
