import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildBoard } from '../espn/board.js';
import { openHistory } from '../espn/history.js';
import { normalizeLeague } from '../espn/league.js';
import { recommend } from '../espn/recommend.js';
import { makeServer } from '../server.js';
import { compare, restriction } from '../ui/waivers.js';

const cfg = { leagueId: 42, teamId: 1, season: 2027 };
const now = Date.parse('2026-12-17T16:00:00Z');
const hour = 3600000;
function fixture(bench = false) {
  const player = (id, rate) => ({
    id,
    fullName: 'Player ' + id,
    proTeamId: id,
    defaultPositionId: id,
    eligibleSlots: [0, 11],
    injuryStatus: 'ACTIVE',
    stats: [
      {
        statSourceId: 0,
        statSplitTypeId: 0,
        seasonId: 2027,
        appliedAverage: rate,
        stats: { 42: 10 },
      },
    ],
  });
  const entries = [{ lineupSlotId: 11, playerPoolEntry: { player: player(1, 20) } }];
  if (bench) entries.push({ lineupSlotId: 12, playerPoolEntry: { player: player(3, 17) } });
  const raw = {
    id: 42,
    seasonId: 2027,
    scoringPeriodId: 1,
    status: { currentMatchupPeriod: 1 },
    settings: {
      scoringSettings: { scoringType: 'H2H_POINTS' },
      rosterSettings: {
        lineupLocktimeType: 'INDIVIDUAL_GAME',
        lineupSlotCounts: { 11: 1, 12: Number(bench) },
      },
    },
    teams: [
      { id: 1, name: 'Home', roster: { entries } },
      { id: 2, name: 'Away', roster: { entries: [] } },
    ],
    schedule: [
      {
        matchupPeriodId: 1,
        home: { teamId: 1, totalPoints: 100, pointsByScoringPeriod: { 1: 0, 2: 0, 3: 0 } },
        away: { teamId: 2, totalPoints: 110 },
      },
    ],
  };
  const pool = { players: [{ status: 'FREEAGENT', player: player(2, 30) }] };
  const games = [1, 2, 3, 4].flatMap((team) =>
    (team === 4 ? [29] : [0, 5, 20]).map((i) => ({
      id: team * 100 + i,
      scoringPeriodId: i + 1,
      homeProTeamId: team,
      awayProTeamId: team + 10,
      date: now + (6 + 24 * i) * hour,
    })),
  );
  const schedule = { settings: { proTeams: [{ proGamesByScoringPeriod: { 1: games } }] } };
  const league = normalizeLeague(raw, cfg);
  league.board = buildBoard(raw, league, pool, schedule, new Date(now));
  return { raw, league, pool, schedule, games };
}

test('rank distinct pickups by playable gain, with cumulative costs and schedule coverage', () => {
  const { league } = fixture(),
    b = league.board;
  const [p] = b.candidates;
  const [c] = recommend(league, now).choices;
  assert.deepEqual([c.drop, c.add, c.net, c.fortnight, c.month, c.risk], [1, 2, 10, 20, 30, false]);
  b.through = b.dates[15];
  assert.equal(recommend(league, now).choices[0].month, null);
  b.candidates = [30, 31, 37, 32, 35].map((fp, i) => ({
    ...p,
    id: i + 10,
    lines: { season: { fp } },
  }));
  assert.deepEqual(
    recommend(league, now).choices.map((c) => c.add),
    [12, 14, 13],
  );
  b.openSpot = true;
  assert.ok(recommend(league, now).choices.every((c) => c.drop === 0 && c.net === c.rate - 20));
});

test('prefer holding over losses and warn about a short stream with a longer-term cost', () => {
  const { league } = fixture(),
    p = league.board.candidates[0];
  p.days.fill(false, 1);
  const risky = recommend(league, now);
  assert.match(risky.reason, /Hold/);
  assert.deepEqual([risky.choices[0].fortnight, risky.choices[0].month], [-10, -30]);
  p.lines.season.fp = 12;
  assert.match(recommend(league, now).reason, /No eligible swap improves/);
});

test('respect locks, availability, transaction and position limits, scoring and missing rates', () => {
  for (const edit of [
    (b) => (b.roster[0].droppable = false),
    (b) => (b.roster[0].injury = 'OUT'),
    (b) => (b.roster[0].rosterLocked = true),
    (b) => (b.candidates[0].status = 'WAIVERS'),
    (b) => (b.candidates[0].injury = 'OUT'),
    (b) => (b.candidates[0].lineupLocked = true),
    (b) => (b.transactionsLocked = true),
    (b) => (b.limit = 0),
    (b) => (b.positionLimits = { 2: 0 }),
    (b) => (b.weeklyLock = true),
    (b) => (b.roster[0].lines.season.fp = null),
    (b) => (b.candidates[0].lines.season.fp = null),
  ]) {
    const { league } = fixture();
    edit(league.board);
    assert.equal(recommend(league, now).choices.length, 0, String(edit));
  }
  const { league } = fixture();
  assert.equal(recommend(league, now + 7 * hour).choices.length, 0);
  assert.equal(recommend({ ...league, scoring: 'H2H_CATEGORY' }, now).choices.length, 0);
  assert.equal(recommend({ ...league, poolError: 'missing' }, now).choices.length, 0);
});

test('protections survive reopening, stay scoped and block automatic and manual drops', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'halfcourt-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'test.sqlite');
  const { league } = fixture();
  let h = openHistory(path);
  h.decisions.attach(league, cfg, now);
  const data = { player: 1, protect: true, revision: league.advice.revision };
  assert.equal(h.decisions.change(league, data, now), true);
  assert.equal(h.decisions.change(league, { ...data, protect: false }, now), false);
  h.close();
  h = openHistory(path);
  t.after(() => h.close());
  h.decisions.attach(league, cfg, now);
  assert.equal(league.advice.choices.length, 0);
  assert.match(restriction(league.board, { drop: 1, first: 0, now }), /protected/);
  for (const change of [{ teamId: 2 }, { season: 2028 }, { leagueId: 43 }]) {
    h.decisions.attach(league, { ...cfg, ...change }, now);
    assert.deepEqual(league.advice.protected, []);
    assert.equal(league.advice.choices.length, 1);
  }
});

test('freeze the original lineup difference and wait for both sides before grading', (t) => {
  const data = fixture(true),
    { league, games } = data;
  const h = openHistory(':memory:');
  t.after(() => h.close());
  h.record(data, new Date(now));
  league.board.roster[0].droppable = false;
  h.decisions.attach(league, cfg, now);
  assert.equal(league.advice.choices[0].drop, 3);
  league.board.candidates[0].lines.season.fp = 55;
  h.decisions.attach(league, cfg, now + 1);
  assert.equal(league.advice.history.length, 1);
  assert.equal(league.advice.history[0].expected, 10);
  assert.equal(league.advice.choices[0].net, 35);
  const after = new Date(now + 14 * hour);
  for (const g of games) if (g.scoringPeriodId === 1) g.statsOfficial = true;
  h.record(data, after);
  const rows = h.pending(cfg, after);
  const box = (id, fp, minutes = 30) => ({
    player: {
      id,
      stats: [
        {
          statSourceId: 0,
          statSplitTypeId: 5,
          seasonId: 2027,
          scoringPeriodId: 1,
          stats: { 40: minutes },
          appliedTotal: fp,
        },
      ],
    },
  });
  h.settle(cfg, rows, { players: [box(1, 22), box(3, 40), box(2, undefined)] });
  h.decisions.attach(league, cfg, +after);
  assert.equal(league.advice.history[0].actual, null);
  assert.equal(league.advice.history[0].graded, 1);
  h.settle(cfg, h.pending(cfg, after), { players: [{ player: { id: 2, stats: [] } }] });
  assert.deepEqual(
    h.pending(cfg, after).map((r) => r.player),
    [2],
  );
  h.settle(cfg, h.pending(cfg, after), { players: [box(2, 0, 0)] });
  h.decisions.attach(league, cfg, +after);
  assert.equal(
    league.advice.history[0].actual,
    -22,
    'DNP against displaced starter, not the bench drop',
  );
});

test('local protection API requires origin, header, a current snapshot and roster membership', async (t) => {
  const h = openHistory(':memory:');
  t.after(() => h.close());
  const { league } = fixture();
  h.decisions.attach(league, cfg, now);
  const snapshot = { league };
  const app = makeServer(
    { snapshot: () => snapshot },
    { change: (l, d) => h.decisions.change(l, d, now) },
  ).listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => app.close());
  const origin = 'http://127.0.0.1:' + app.address().port;
  const update = { player: 1, protect: true, revision: league.advice.revision };
  const put = async (body = update, headers = {}) =>
    (
      await fetch(origin + '/api/protection', {
        method: 'PUT',
        body: JSON.stringify(body),
        headers: {
          origin,
          'Content-Type': 'application/json',
          'X-Halfcourt': 'league',
          ...headers,
        },
      })
    ).status;
  assert.equal(await put(update, { origin: 'https://example.org' }), 403);
  assert.equal(await put(update, { 'X-Halfcourt': '' }), 403);
  assert.equal(await put({ ...update, player: 2 }), 409);
  assert.equal(await put({ ...update, protect: 'yes' }), 409);
  assert.equal(await put({ ...update, extra: 'x'.repeat(1100) }), 413);
  snapshot.refreshing = true;
  assert.equal(await put(), 409);
  snapshot.refreshing = false;
  assert.equal(await put(), 200);
  assert.equal(await put(), 409);
  const hide = { player: 2, blacklist: true, revision: league.advice.revision };
  assert.equal(await put({ ...hide, player: 1 }), 409);
  assert.equal(await put({ ...hide, protect: false }), 409);
  assert.equal(await put({ ...hide, blacklist: 'true' }), 409);
  assert.equal(await put({ ...hide, blacklist: false }), 409);
  assert.equal(await put(hide, { origin: 'https://example.org' }), 403);
  assert.equal(await put({ ...hide, name: 'untrusted' }), 200);
  assert.equal(await put(hide), 409);
  assert.equal(league.advice.blacklist[0].name, 'Player 2');
  assert.deepEqual(league.advice.protected, [1]);
});

test('after a first-game lock, exclude today and count the remaining starts once', () => {
  const { league } = fixture(),
    b = league.board;
  b.lineupLock = 'FIRSTGAME';
  b.end.date = b.dates[6];
  const report = recommend(league, now + 7 * hour);
  assert.equal(report.first, b.dates[1]);
  assert.deepEqual(report.choices[0].starts, [b.dates[5]]);
  assert.deepEqual(
    report.choices[0].legs.map((s) => s.game),
    [205, 105],
  );
  assert.equal(report.choices[0].net, 10);
  b.through = b.dates[4];
  assert.equal(recommend(league, now + 7 * hour).choices.length, 0);
});

test('a saved start outside the forecast window still gets a box score after a roster change', (t) => {
  const data = fixture(),
    { league, games } = data;
  const h = openHistory(':memory:');
  t.after(() => h.close());
  league.board.end.date = league.board.dates[6];
  h.record(data, new Date(now));
  h.decisions.attach(league, cfg, now);
  const after = new Date(now + (24 * 5 + 14) * hour);
  for (const game of games) if (game.scoringPeriodId === 6) game.statsOfficial = true;
  data.pool.players = [];
  h.record(data, after);
  assert.deepEqual(
    h.pending(cfg, after).map((r) => r.player),
    [1, 2],
  );
});

test('missing scores cannot block later players behind the ESPN batch limit', (t) => {
  const data = fixture();
  const h = openHistory(':memory:');
  t.after(() => h.close());
  const item = data.pool.players[0];
  data.pool.players = Array.from({ length: 405 }, (_, i) => ({
    ...item,
    player: { ...item.player, id: i + 10 },
  }));
  h.record(data, new Date(now));
  const after = new Date(now + 14 * hour);
  for (const game of data.games) if (game.scoringPeriodId === 1) game.statsOfficial = true;
  h.record(data, after);
  const first = h.pending(cfg, after);
  const second = h.pending(cfg, after);
  assert.equal(first.length, 400);
  assert.equal(new Set([...first, ...second].map((r) => r.player)).size, 406);
});

test('blacklist filters pickups by ID before ranking and leaves history and starters intact', (t) => {
  const h = openHistory(':memory:');
  t.after(() => h.close());
  const { league } = fixture();
  const b = league.board,
    [first] = b.candidates;
  for (const id of [4, 5, 6])
    b.candidates.push({ ...first, id, lines: { season: { fp: 32 - id } } });
  h.decisions.attach(league, cfg, now);
  const change = (blacklist) =>
    h.decisions.change(league, { player: 2, blacklist, revision: league.advice.revision }, now);
  const ids = () => league.advice.choices.map((c) => c.add);
  assert.deepEqual(ids(), [2, 4, 5]);
  const saved = league.advice.history[0];
  assert.equal(change(true), true);
  assert.deepEqual(ids(), [4, 5, 6]);
  assert.equal(league.advice.evaluated, 3);
  assert.ok(
    league.advice.history.some(
      (entry) => entry.at === saved.at && entry.expected === saved.expected,
    ),
  );
  assert.equal(b.roster[0].protected, false);
  const results = (status) =>
    compare(b, {
      key: 'fp',
      span: 'season',
      drop: 1,
      first: status === 'WAIVERS' ? 1 : 0,
      last: 5,
      status,
      now,
      search: first.name,
    }).rows.map((r) => r.player.id);
  assert.deepEqual(results('FREEAGENT'), [4, 5, 6], 'same name still allowed for a different ID');
  first.status = 'WAIVERS';
  assert.deepEqual(results('WAIVERS'), []);
  assert.equal(change(false), true);
  assert.deepEqual(results('WAIVERS'), [2]);
  first.status = 'FREEAGENT';
  h.decisions.attach(league, cfg, now);
  assert.deepEqual(ids(), [2, 4, 5]);
});

test('blacklist survives server restarts and can be undone after leaving the pool', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'halfcourt-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'test.sqlite');
  const { league } = fixture();
  let h = openHistory(path);
  h.decisions.attach(league, cfg, now);
  const change = (blacklist) =>
    h.decisions.change(league, { player: 2, blacklist, revision: league.advice.revision }, now);
  assert.equal(change(true), true);
  h.close();
  h = openHistory(path);
  t.after(() => h.close());
  for (const scope of [{ teamId: 2 }, { leagueId: 245 }, { season: 2028 }]) {
    h.decisions.attach(league, { ...cfg, ...scope }, now);
    assert.equal(league.advice.choices[0].add, 2);
    assert.equal(change(false), false);
  }
  h.decisions.attach(league, cfg, now);
  assert.deepEqual(league.advice.choices, []);
  delete league.board;
  h.decisions.attach(league, cfg, now);
  assert.equal(league.advice.blacklist[0].name, 'Player 2');
  assert.equal(change(false), true);
  league.board = fixture().league.board;
  h.decisions.attach(league, cfg, now);
  assert.deepEqual(league.advice.blacklist, []);
  assert.equal(league.advice.choices[0].add, 2);
});
